"""Retire superseded production outputs after their durable consolidation."""
import json
import os
from datetime import timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from app.variant_revisions import fingerprint


# The worker also writes an input snapshot, resolved model, model metadata and
# diagnostic logs. The optional Plotly report embeds historical dispatch values.
OUTPUT_FILES = {"summary_json": "summary.json", "dispatch_csv": "dispatch.csv",
                "asset_dispatch_csv": "asset_dispatch.csv", "dispatch_report_html": "dispatch_report.html"}
AUDIT_FILES = {"system_case.json", "system_case_resolved.json", "model_metadata.json",
               "progress.jsonl", "solver.log", "stdout.log", "stderr.log"}
RETIRED = "Resultados históricos retirados por retención. Para recalcularlos, reproduce la corrida desde su snapshot."
REMOVING = "Retirada de resultados históricos en curso. Puedes consultar los intervalos vigentes en producción."


def provenance_hash(run, version):
    return fingerprint([run["materialized_lineage"], version["generation_metadata"]])


def restriction(store, run_id):
    row = store.connection.execute("SELECT retention_status FROM mesa_production_requests WHERE run_id = ?", (run_id,)).fetchone()
    if row and row["retention_status"] == "retired":
        return 410, RETIRED
    if row and row["retention_status"] == "removing":
        return 409, REMOVING
    return None


def queue_overlaps(store, request, first, last):
    owners = store.connection.execute("""SELECT DISTINCT run_id, request_order FROM mesa_production_intervals
        WHERE case_id = ? AND start BETWEEN ? AND ?""", (request["case_id"], first, last)).fetchall()
    displaced = {r["run_id"] if r["request_order"] < request["request_order"] else request["run_id"] for r in owners}
    for run_id in displaced:
        store.connection.execute("""UPDATE mesa_production_requests SET retention_status = 'pending'
            WHERE run_id = ? AND retention_status = 'eligible'""", (run_id,))


def lock_request(store, run_id):
    clause = " FOR UPDATE" if store.database_backend == "postgresql" else ""
    return store.connection.execute("SELECT * FROM mesa_production_requests WHERE run_id = ?" + clause, (run_id,)).fetchone()


def verify_materialization(store, request, run):
    from app.mesa_execution import local_datetime

    version = store.get_scenario_version(run["scenario_version_id"])
    document = version["system_case_json"]
    lineage = run["materialized_lineage"]
    if (run["purpose"] != "production" or run["status"] != "succeeded" or request["status"] != "consolidated"
            or request["scenario_version_id"] != version["id"] or not document.get("time_series")
            or fingerprint(document) != request["snapshot_hash"] or not lineage.get("execution_environment")
            or provenance_hash(run, version) != request["provenance_hash"]):
        raise ValueError("No se pudo verificar el snapshot de entrada y su procedencia.")
    zone = ZoneInfo("UTC" if document["schema_version"] == "bess_system_dispatch.v3" else lineage["production_grid"]["timezone"])
    periods = document["time_series"]
    starts = [local_datetime(p["timestamp"], zone).astimezone(timezone.utc) for p in periods]
    rows = store.connection.execute("""SELECT * FROM mesa_production_intervals
        WHERE case_id = ? AND start BETWEEN ? AND ? ORDER BY start""",
        (request["case_id"], starts[0].isoformat(), starts[-1].isoformat())).fetchall()
    if len(rows) != len(periods):
        raise ValueError("Faltan intervalos consolidados en el horizonte.")
    replaced = False
    for period, start, row in zip(periods, starts, rows):
        end = start + timedelta(hours=period["duration_hours"])
        if (row["start"] != start.isoformat() or row["end"] != end.isoformat()
                or row["request_order"] < request["request_order"]):
            raise ValueError("El horizonte consolidado está incompleto.")
        if row["run_id"] == run["id"]:
            if fingerprint(json.loads(row["values_json"])) != row["values_hash"]:
                raise ValueError("Los valores vigentes no coinciden con los materializados.")
        else:
            replaced = True
    if not replaced:
        raise ValueError("La corrida conserva todo su horizonte.")


def output_paths(store, run, artifact_root):
    root = Path(artifact_root).resolve()
    run_id = run["id"]
    owned = root / "runs" / str(run_id) / "outputs"
    if owned.resolve() != owned:
        raise ValueError("La ruta de salidas no pertenece a la corrida.")
    candidates = []
    for artifact in store.list_run_artifacts(run_id):
        filename = OUTPUT_FILES.get(artifact["artifact_type"])
        if filename:
            candidates.append((Path(artifact["path"]), filename))
    if run["summary_path"]:
        candidates.append((Path(run["summary_path"]), "summary.json"))
    if run["output_dir"]:
        for filename in OUTPUT_FILES.values():
            directory = Path(run["output_dir"])
            if filename == "dispatch_report.html":
                directory /= "plots"
            path = directory / filename
            if path.exists():
                candidates.append((path, filename))
    paths = set()
    for path, filename in candidates:
        path = path.absolute()
        if (path.resolve() != path or not path.is_relative_to(root) or path.name.lower() in AUDIT_FILES
                or path.suffix.lower() != Path(filename).suffix
                or (path.is_relative_to(root / "runs") and not path.is_relative_to(owned))):
            raise ValueError("La ruta registrada no identifica una salida propia de la corrida.")
        paths.add(path)
    # Include the worker's on-disk output even if its catalog entry was lost.
    def traversal_error(error):
        raise error

    if owned.exists():
        for directory, subdirs, files in os.walk(owned, onerror=traversal_error):
            for name in subdirs + files:
                candidate = Path(directory) / name
                if candidate.is_symlink() or candidate.resolve() != candidate.absolute():
                    raise ValueError("Hay un enlace a otra ruta en las salidas de la corrida.")
                if name in OUTPUT_FILES.values():
                    paths.add(candidate)
    return sorted(paths)


def protected_files(store, run_id, paths):
    # A registered artifact or original source can have a second owner. Compare
    # resolved paths so a relative alias cannot break its download contract.
    targets = {p.resolve() for p in paths}
    names = {p.name.lower() for p in targets}
    protected = {}
    if not targets:
        return protected
    placeholders = ", ".join("?" for _ in OUTPUT_FILES)
    rows = store.connection.execute(f"""SELECT path, run_id, artifact_type FROM run_artifacts
        WHERE run_id <> ? OR artifact_type NOT IN ({placeholders})""", (run_id, *OUTPUT_FILES))
    for row in rows.fetchall():
        path = Path(row["path"])
        if (path.name.lower() in names or path.is_symlink()) and path.resolve() in targets:
            protected[path.resolve()] = f"{path.name} conservado por la corrida #{row['run_id']}."
    for row in store.connection.execute("SELECT id, stored_path FROM time_series_sources WHERE stored_path <> ''").fetchall():
        path = Path(row["stored_path"])
        if (path.name.lower() in names or path.is_symlink()) and path.resolve() in targets:
            protected[path.resolve()] = f"{path.name} conservado por la fuente de entrada #{row['id']}."
    # Historical runs can refer to a solver directory or summary directly,
    # even when there is no corresponding entry in run_artifacts.
    by_dir = {}
    for path in targets:
        if path.name in OUTPUT_FILES.values() and path.exists():
            directory = path.parent.parent if path.name == "dispatch_report.html" and path.parent.name == "plots" else path.parent
            by_dir.setdefault(directory, []).append(path)
    rows = store.connection.execute("""SELECT id, output_dir, summary_path FROM runs WHERE id <> ?
        AND (output_dir IS NOT NULL OR summary_path IS NOT NULL)""", (run_id,))
    for row in rows.fetchall():
        shared = by_dir.get(Path(row["output_dir"]).resolve(), []) if row["output_dir"] else []
        if row["summary_path"] and (summary := Path(row["summary_path"]).resolve()) in targets:
            shared = [*shared, summary]
        for path in shared:
            protected[path] = f"{path.name} conservado por la referencia de resultados de la corrida #{row['id']}."
    return protected


def process_run(store, run_id, artifact_root):
    # Commit the intent before touching files. Readers, publications and index
    # writers see the same barrier even if the process dies halfway through.
    with store._run_materialization_transaction():
        request = lock_request(store, run_id)
        if request["retention_status"] not in ("pending", "removing"):
            return
        run = store.get_run(run_id)
        verify_materialization(store, request, run)
        paths = output_paths(store, run, artifact_root)
        protected = protected_files(store, run_id, paths)
        publication = store.connection.execute("SELECT id FROM publications WHERE run_id = ? ORDER BY id LIMIT 1", (run_id,)).fetchone()
        if publication:
            reason = f"Conservado por la publicación #{publication['id']}."
            if request["retention_status"] == "removing":
                raise ValueError(f"Retirada interrumpida. {reason}")
            # Dashboards consume the registered result surfaces and can rebuild
            # their indexes from them. Extra worker copies have no such contract.
            published = {Path(a["path"]).resolve() for a in store.list_run_artifacts(run_id)}
            for path in paths:
                if path not in published and path not in protected:
                    path.unlink(missing_ok=True)
            store.connection.execute("""UPDATE mesa_production_requests SET retention_status = 'protected',
                retention_detail = ? WHERE run_id = ?""", (reason, run_id))
            return
        store.connection.execute("UPDATE mesa_production_requests SET retention_status = 'removing' WHERE run_id = ?", (run_id,))
    with store._run_materialization_transaction():
        if lock_request(store, run_id)["retention_status"] != "removing":
            return
        for path in paths:
            if path not in protected:
                path.unlink(missing_ok=True)
        for table in ("run_dispatch_result_rows", "run_dispatch_result_indexes", "run_asset_dispatch_result_rows",
                      "run_asset_dispatch_result_indexes", "run_summary_result_indexes"):
            store.connection.execute(f"DELETE FROM {table} WHERE run_id = ?", (run_id,))
        store.connection.execute("""UPDATE mesa_production_requests SET retention_status = 'retired',
            retention_detail = ? WHERE run_id = ?""", (" ".join(sorted(set(protected.values()))), run_id))


def process_pending(store, case_id, artifact_root):
    requests = store.connection.execute("""SELECT run_id FROM mesa_production_requests WHERE case_id = ?
        AND retention_status IN ('pending', 'removing') ORDER BY request_order""", (case_id,)).fetchall()
    for row in requests:
        try:
            process_run(store, row["run_id"], artifact_root)
        except Exception as error:
            with store._run_materialization_transaction():
                store.connection.execute("""UPDATE mesa_production_requests SET retention_detail = ?
                    WHERE run_id = ? AND retention_status IN ('pending', 'removing')""", (str(error), row["run_id"]))
