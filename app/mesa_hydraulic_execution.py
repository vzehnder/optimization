"""Hydraulic mesa execution from an explicit immutable v3 source version."""

import json
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.hydraulic_simulation import HydraulicSimulationRequest, prepare_hydraulic_simulation
from app.mesa_execution import digest
from app.run_progress import read_run_progress
from app.variant_revisions import (VariantRevisionConflict, ensure_revision, assert_revision,
    create_execution, lock_execution, replay_receipt)
from app.variant_preparation import hydraulic_document
from app.time_series_bindings import BindingMutationError


class MesaHydraulicRequest(HydraulicSimulationRequest):
    model_config = ConfigDict(extra="forbid")
    case_id: int = Field(gt=0)
    source_scenario_version_id: int | None = Field(default=None, gt=0)
    variant_id: int | None = Field(default=None, gt=0)
    variant_revision_id: int | None = Field(default=None, gt=0)
    timeout_seconds: int = Field(default=300, ge=1)


class MesaHydraulicRunRequest(MesaHydraulicRequest):
    expected_preparation_hash: str = Field(min_length=64, max_length=64)
    idempotency_key: str = Field(min_length=1, max_length=160)


class MesaHydraulicComponent(BaseModel):
    entity_id: str
    component_type: str
    name: str


class MesaHydraulicSource(BaseModel):
    id: int | None
    version_number: int | None
    objective: str
    range_start: str
    range_end: str
    resolution_hours: float
    terminal_water_values_usd_per_hm3: dict[str, float]
    mip_rel_gap: float
    components: list[MesaHydraulicComponent]


class MesaHydraulicSources(BaseModel):
    sources: list[MesaHydraulicSource]


def describe_source(source, dataset=None):
    document = source["system_case_json"]
    network = document["hydraulic_network"]
    periods = document["time_series"]
    def instant(value):
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return (parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)
    if dataset:
        start = instant(dataset["start"])
        step = timedelta(minutes=dataset["resolution_minutes"])
        end = start + dataset["count"] * step
    else:
        start = instant(periods[0]["timestamp"]) if periods else None
        end = instant(periods[-1]["timestamp"]) + timedelta(hours=periods[-1]["duration_hours"]) if periods else None
        step = timedelta(hours=periods[0]["duration_hours"] if periods else 1)
    return {"id": source["id"], "version_number": source["version_number"],
        "objective": document.get("hydraulic_objective", "energy"),
        "range_start": start.isoformat() if start else "", "range_end": end.isoformat() if end else "",
        "resolution_hours": step.total_seconds() / 3600,
        "terminal_water_values_usd_per_hm3": {n["id"]: n["reservoir"].get("terminal_water_value_usd_per_hm3", 0)
            for n in network["nodes"] if n["type"] == "reservoir"},
        "mip_rel_gap": document.get("solver", {}).get("options", {}).get("mip_rel_gap", 0.0001),
        "components": [{"entity_id": n["id"], "name": n.get("display_name") or n.get("name", n["id"]),
            "component_type": n["type"] if collection == "nodes" else kind}
            for collection, kind in (("nodes", "node"), ("plants", "plant"), ("units", "unit"), ("reaches", "reach"))
            for n in network.get(collection, [])]}


def revision_source(store, revision):
    config = revision["configuration"]
    version_id = config["base_scenario_version_id"]
    if version_id:
        source = store.get_scenario_version(version_id)
    elif config.get("excel_inputs"):
        source = {"id": None, "version_number": None, "system_case_json": config.get("base_model") or {}}
    else:
        return None
    if "hydraulic_network" in source["system_case_json"]:
        return describe_source(source, config.get("excel_inputs"))


def case_context(store, scenario_id, case_id):
    if store.get_or_create_case_for_scenario(scenario_id)["id"] != case_id:
        raise HTTPException(404, "El caso no pertenece al escenario.")


def lock_hydraulic_price_sources(store, scenario_id):
    if store.database_backend == "postgresql":
        project_id = store.get_scenario(scenario_id)["project_id"]
        store.connection.execute("SELECT id FROM time_series_sets WHERE project_id = ? ORDER BY id FOR UPDATE",
                                 (project_id,)).fetchall()


def prepare(store, scenario_id, payload, *, compiling_rules=False):
    case_context(store, scenario_id, payload.case_id)
    if payload.variant_id is not None:
        from app.rule_applications import guard_uncompiled_run
        if not compiling_rules:
            guard_uncompiled_run(store, variant_id=payload.variant_id)
        variant = store.get_case_input_variant_for_case(payload.case_id, payload.variant_id)
        from app.mesa_modes import validate_grid
        validate_grid(store, payload.variant_id, payload.range_start, payload.range_end, payload.resolution_hours)
        from app.mesa_real_layers import assert_bindings_executable
        assert_bindings_executable(store, scenario_id, payload.variant_id)
        revision = ensure_revision(store, scenario_id, payload.variant_id)
        if payload.variant_revision_id is not None:
            assert_revision(store, payload.variant_id, payload.variant_revision_id)
        config = revision["configuration"]
        source_id = config["base_scenario_version_id"]
        saved_excel_network = config.get("excel_inputs") and (config.get("base_model") or {}).get("hydraulic_network")
        if source_id is None and not saved_excel_network:
            raise ValueError("Valida y promueve la red en el editor hidráulico del escenario antes de ejecutar.")
        if payload.source_scenario_version_id is not None and payload.source_scenario_version_id != source_id:
            raise VariantRevisionConflict("La versión fuente no coincide con la base guardada de la variante.")
        if source_id is not None and store.get_scenario_version(source_id, include_document=False)["scenario_id"] != scenario_id:
            raise HTTPException(404, "La base de la variante no pertenece al escenario.")
        document, series, options = hydraulic_document(store, scenario_id, payload.variant_id, revision, payload)
        from app.mesa_initial_states import apply_initial_states
        initial_states = apply_initial_states(store, scenario_id, payload.variant_id, document, payload.range_start)
        for key in ("objective", "mip_rel_gap", "terminal_water_values_usd_per_hm3"):
            if key in payload.model_fields_set and getattr(payload, key) != options[key]:
                raise VariantRevisionConflict("Hay cambios de parámetros sin guardar. Guarda o descarta antes de validar.")
        parameters = revision["configuration"]["parameters"]
        for key, default in (("price_time_series_set_id", None), ("price_signal_key", "price_usd_per_mwh")):
            if key in payload.model_fields_set and getattr(payload, key) != parameters.get(key, default):
                raise VariantRevisionConflict("Hay cambios de CMg sin guardar. Guarda o descarta antes de validar.")
        metadata = {"kind": "case_input_variant", "input_variant": {"id": variant["id"], "display_name": variant["display_name"]},
            "variant_revision_id": revision["id"], "variant_base": source_id or digest(config["base_model"]), "source_scenario_version_id": source_id,
            "series_bindings": series, "date_range": {"start": document["time_series"][0]["timestamp"],
                "end": (datetime.fromisoformat(document["time_series"][-1]["timestamp"]) + timedelta(hours=payload.resolution_hours)).isoformat()},
            "hydraulic_simulation": options, "initial_states": initial_states,
            "mesa_hydraulic_execution": {**payload.model_dump(exclude={"expected_preparation_hash", "idempotency_key"}),
                "variant_revision_id": revision["id"], "source_scenario_version_id": source_id, **options}}
        fingerprint = digest({"document": document, "metadata": metadata})
        return document, metadata, {"preparation_hash": fingerprint, "period_count": len(document["time_series"]),
            "preview_periods": document["time_series"][:12], "generation_metadata": metadata,
            "variant_revision_id": revision["id"], "base_scenario_version_id": source_id}
    if payload.source_scenario_version_id is None:
        raise ValueError("Selecciona una variante de entrada o una versión guardada.")
    source = store.get_scenario_version(payload.source_scenario_version_id)
    if source["scenario_id"] != scenario_id:
        raise HTTPException(404, "La versión fuente no pertenece al escenario.")
    source, document, metadata, fingerprint = prepare_hydraulic_simulation(store, source["id"], payload)
    try:
        diagram_revision = store.get_hydraulic_diagram(scenario_id)["revision"]
    except KeyError:
        diagram_revision = None
    # Revalidate the user's preparation after a case edit, even when its
    # explicitly selected source version is immutable. Accepted retries are
    # resolved before this check and retain their original snapshot.
    metadata["mesa_hydraulic_diagram_revision"] = diagram_revision
    fingerprint = digest({"source_preparation": fingerprint, "diagram_revision": diagram_revision,
                          "timeout_seconds": payload.timeout_seconds})
    metadata["mesa_hydraulic_execution"] = payload.model_dump(exclude={"expected_preparation_hash", "idempotency_key"})
    preview = {"preparation_hash": fingerprint, "period_count": len(document["time_series"]),
        "preview_periods": document["time_series"][:12], "generation_metadata": metadata}
    return document, metadata, preview


def replay(store, scenario_id, payload, actor):
    case_context(store, scenario_id, payload.case_id)
    if payload.variant_id:
        store.get_case_input_variant_for_case(payload.case_id, payload.variant_id)
    accepted = replay_receipt(store, scenario_id, payload, actor)
    if accepted:
        return accepted
    for run in store.list_scenario_runs(scenario_id):
        receipt = run.get("materialized_lineage", {}).get("mesa_hydraulic_request", {})
        if receipt.get("key") == payload.idempotency_key and receipt.get("actor_id") == actor.get("id"):
            hashes = {digest(payload.model_dump())}
            if payload.variant_id is None and payload.variant_revision_id is None:
                hashes.add(digest(payload.model_dump(exclude={"variant_id", "variant_revision_id"})))
            if "timeout_seconds" not in payload.model_fields_set:
                hashes.add(digest(payload.model_dump(exclude={"timeout_seconds"})))
                if payload.variant_id is None and payload.variant_revision_id is None:
                    hashes.add(digest(payload.model_dump(exclude={"timeout_seconds", "variant_id", "variant_revision_id"})))
            if receipt["hash"] not in hashes:
                raise HTTPException(409, "La clave de solicitud ya se usó con otra preparación. Vuelve a validar.")
            return run
    return None


def register_mesa_hydraulic_execution_routes(app, store, validation_service, queue, artifact_root):
    def translated(action):
        try:
            return action()
        except KeyError as error:
            raise HTTPException(404, str(error)) from error
        except (VariantRevisionConflict, BindingMutationError) as error:
            raise HTTPException(409, str(error)) from error
        except (ValueError, OverflowError) as error:
            raise HTTPException(400, str(error)) from error

    def validated(document):
        result = validation_service.validate_text(json.dumps(document, allow_nan=False))
        if not result.ok:
            raise HTTPException(400, result.message)
        return result

    @app.get("/api/scenarios/{scenario_id}/mesa/hydraulic-execution/sources", response_model=MesaHydraulicSources)
    def sources(scenario_id: int, case_id: int, variant_id: int):
        def read():
            with store._lock:
                case_context(store, scenario_id, case_id)
                store.get_case_input_variant_for_case(case_id, variant_id)
                source = revision_source(store, ensure_revision(store, scenario_id, variant_id))
                return {"sources": [source] if source else []}
        return translated(read)

    @app.get("/api/scenarios/{scenario_id}/mesa/hydraulic-execution")
    def state(scenario_id: int, case_id: int, variant_id: int | None = None):
        def read():
            with store._lock:
                case_context(store, scenario_id, case_id)
                if variant_id:
                    store.get_case_input_variant_for_case(case_id, variant_id)
                run = next((r for r in store.list_scenario_runs(scenario_id)
                    if r["purpose"] != "replica" and r.get("materialized_lineage", {}).get("mesa_hydraulic_execution", {}).get("case_id") == case_id
                    and (variant_id is None or r.get("materialized_lineage", {}).get("input_variant", {}).get("id") == variant_id)), None)
            return {"run": {**run, "progress": read_run_progress(run, artifact_root)} if run else None}
        return translated(read)

    @app.post("/api/scenarios/{scenario_id}/mesa/hydraulic-execution/preview")
    def preview(scenario_id: int, payload: MesaHydraulicRequest):
        def read():
            with store._lock:
                document, _, result = prepare(store, scenario_id, payload)
            validated(document)
            return result
        return translated(read)

    @app.post("/api/scenarios/{scenario_id}/mesa/hydraulic-execution/runs", status_code=201)
    def launch(scenario_id: int, payload: MesaHydraulicRunRequest, request: Request):
        def execute():
            actor = getattr(request.state, "current_user", None) or {}
            with store._lock:
                existing = replay(store, scenario_id, payload, actor)
                if existing:
                    return existing
                document, metadata, preview = prepare(store, scenario_id, payload)
                if preview["preparation_hash"] != payload.expected_preparation_hash:
                    raise HTTPException(409, "La preparación cambió. Vuelve a validar antes de ejecutar.")
            validation = validated(document)
            with store._lock, store._run_materialization_transaction():
                lock_execution(store, scenario_id, payload.variant_id)
                existing = replay(store, scenario_id, payload, actor)
                if existing:
                    return existing
                lock_hydraulic_price_sources(store, scenario_id)
                _, _, current = prepare(store, scenario_id, payload)
                if current["preparation_hash"] != payload.expected_preparation_hash:
                    raise HTTPException(409, "La preparación cambió durante la validación. Vuelve a validar.")
                run = create_execution(store, scenario_id=scenario_id, case_id=payload.case_id,
                    variant_id=payload.variant_id, document=document,
                    metadata={**metadata, "preparation_hash": preview["preparation_hash"]},
                    validation=validation, payload=payload, actor=actor, source_id=metadata["source_scenario_version_id"])
            queue.enqueue(run["id"])
            return run
        return translated(execute)
