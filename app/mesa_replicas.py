"""Inspect frozen production inputs and enqueue independent historical replicas."""
from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.mesa_modes import case_context
from app.mesa_runtime import execution_environment
from app.run_progress import read_run_progress
from app.results import ResultReadError, result_artifact_path
from app.variant_revisions import fingerprint, lock_execution, replay_receipt, save_receipt


class ReplicaRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int = Field(gt=0)
    idempotency_key: str = Field(min_length=1, max_length=160)


class ReplicaReceipt(ReplicaRequest):
    original_run_id: int


class ReplicaRun(BaseModel):
    id: int
    scenario_version_id: int
    original_run_id: int
    purpose: str
    status: str
    progress: dict
    error_message: str | None


class ProductionHistory(BaseModel):
    current_intervals: int
    total_intervals: int
    dispatch_status: str
    reproduction_status: str
    reason: str | None
    retention_detail: str = ""


def history_records(store, case_id):
    rows = store.connection.execute("""SELECT r.run_id, r.snapshot_hash, r.status, r.retention_status, r.retention_detail,
        COALESCE(i.n, 0) AS current_intervals,
        EXISTS(SELECT 1 FROM run_asset_dispatch_result_indexes a WHERE a.run_id = r.run_id) AS indexed
        FROM mesa_production_requests r
        LEFT JOIN (SELECT run_id, COUNT(*) AS n FROM mesa_production_intervals WHERE case_id = ? GROUP BY run_id) i
            ON r.run_id = i.run_id
        WHERE r.case_id = ?""", (case_id, case_id)).fetchall()
    return {row["run_id"]: row for row in rows}


def history_state(store, run, version, record, environment, artifact_root):
    status, reason = eligibility(run, version, record, environment)
    dispatch = "unavailable"
    if record and record["retention_status"] in ("retired", "removing"):
        dispatch = record["retention_status"]
    elif run["status"] == "succeeded":
        if record and record["indexed"]:
            dispatch = "available"
        else:
            artifacts = {a["artifact_type"]: a for a in store.list_run_artifacts(run["id"])}
            try:
                result_artifact_path(artifacts, "asset_dispatch_csv", artifact_root, display_name="asset_dispatch.csv")
                dispatch = "available"
            except ResultReadError:
                pass
    return ProductionHistory(current_intervals=record["current_intervals"] if record else 0,
        total_intervals=len(version["system_case_json"].get("time_series", [])), dispatch_status=dispatch,
        reproduction_status=status, reason=reason, retention_detail=record["retention_detail"] if record else "")


class ReplicaSnapshot(BaseModel):
    scenario_version_id: int
    snapshot_hash: str | None
    document: dict | None
    provenance: dict
    replicas: list[ReplicaRun]
    reproduction_status: str
    reason: str | None


def eligibility(run, version, record, environment):
    document = version["system_case_json"]
    if not document.get("time_series") or not record or fingerprint(document) != record["snapshot_hash"]:
        return "missing_inputs", "Las entradas históricas faltan o su huella no coincide con el snapshot."
    historical = run["materialized_lineage"].get("execution_environment")
    if not historical:
        return "incompatible_runtime", "La corrida histórica carece de un entorno de ejecución registrado."
    if historical != environment:
        return "incompatible_runtime", "El entorno disponible no coincide con el motor y solver históricos."
    return "ready", None


def original_snapshot(store, scenario_id, case_id, run_id):
    try:
        case_context(store, scenario_id, case_id)
        run = store.get_run(run_id)
        if run["purpose"] != "production" or run["materialized_lineage"].get("production_grid", {}).get("case_id") != case_id:
            raise KeyError("La corrida no pertenece a esta producción.")
        version = store.get_scenario_version(run["scenario_version_id"])
        if version["scenario_id"] != scenario_id:
            raise KeyError("El snapshot no pertenece al escenario.")
        record = store.connection.execute("SELECT snapshot_hash FROM mesa_production_requests WHERE run_id = ? AND case_id = ?",
                                          (run_id, case_id)).fetchone()
        return run, version, record
    except KeyError as error:
        raise HTTPException(404, str(error)) from error


def register_routes(app, store, queue, artifact_root):
    path = "/api/scenarios/{scenario_id}/mesa/production/runs/{run_id}/replicas"

    def describe(run):
        return {**run, "original_run_id": run["materialized_lineage"]["original_run_id"],
                "progress": read_run_progress(run, artifact_root)}

    @app.get(path, response_model=ReplicaSnapshot)
    def inspect(scenario_id: int, run_id: int, case_id: int):
        with store._lock:
            run, version, record = original_snapshot(store, scenario_id, case_id, run_id)
            status, reason = eligibility(run, version, record, execution_environment(version["system_case_json"].get("schema_version")))
            return {"scenario_version_id": version["id"], "snapshot_hash": record["snapshot_hash"] if record else None,
                    "document": version["system_case_json"] if status != "missing_inputs" else None,
                    "reproduction_status": status, "reason": reason,
                    "provenance": {**version["generation_metadata"], **run["materialized_lineage"]},
                    "replicas": [describe(child) for child in store.list_scenario_runs(scenario_id)
                                 if child["purpose"] == "replica" and
                                 child["materialized_lineage"].get("original_run_id") == run_id]}

    @app.post(path, response_model=ReplicaRun, status_code=201)
    def launch(scenario_id: int, run_id: int, payload: ReplicaRequest, request: Request):
        actor = getattr(request.state, "current_user", None) or {}
        receipt = ReplicaReceipt(**payload.model_dump(), original_run_id=run_id)
        with store._lock, store._run_materialization_transaction():
            lock_execution(store, scenario_id)
            original, version, record = original_snapshot(store, scenario_id, payload.case_id, run_id)
            existing = replay_receipt(store, scenario_id, receipt, actor)
            if existing:
                return describe(existing)
            _, reason = eligibility(original, version, record, execution_environment(version["system_case_json"].get("schema_version")))
            if reason:
                raise HTTPException(409, reason)
            run = store.create_run(scenario_version_id=version["id"], replica_of=original["id"],
                triggered_by=actor.get("email", "internal_analyst"), triggered_by_user_id=actor.get("id"),
                triggered_by_display_name=actor.get("display_name"), commit=False)
            save_receipt(store, scenario_id, receipt, actor, run["id"])
        try:
            queue.enqueue(run["id"])
        except (RuntimeError, OSError) as error:
            message = "La cola no pudo iniciar la réplica. Puedes solicitar una nueva ejecución."
            with store._lock:
                run = store.get_run(run["id"])
                if run["status"] == "queued":
                    run = store.mark_run_failed(run["id"], exit_code=None, stdout="", stderr=str(error),
                        error_payload={"code": "REPLICA_QUEUE_UNAVAILABLE", "message": message})
        return describe(run)
