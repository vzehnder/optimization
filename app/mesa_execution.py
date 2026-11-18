"""Electrical mesa preparation over the existing variant, snapshot and worker chain."""

import hashlib
import json
from datetime import datetime, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.run_progress import read_run_progress
from app.time_series_bindings import BindingMutationError
from app.variant_staleness import VariantStaleError
from app.variant_revisions import (VariantRevisionConflict, ensure_revision, assert_revision,
    fingerprint, create_execution, lock_execution, replay_receipt)
from app.variant_preparation import electrical_document
from app.mesa_initial_states import InitialState


class MesaExecutionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int = Field(gt=0)
    variant_id: int = Field(gt=0)
    range_start: str
    range_end: str
    timezone: str
    resolution_hours: float = Field(gt=0, allow_inf_nan=False)
    timeout_seconds: int = Field(default=300, ge=1)
    variant_revision_id: int | None = Field(default=None, gt=0)


class MesaExecutionRunRequest(MesaExecutionRequest):
    expected_preparation_hash: str = Field(min_length=64, max_length=64)
    idempotency_key: str = Field(min_length=1, max_length=160)


class MesaExecutionPreview(BaseModel):
    preparation_hash: str
    period_count: int
    range_start: str
    range_end: str
    timezone: str
    resolution_hours: float
    model_contract: str
    series_bindings: list[dict]
    initial_states: list[InitialState]
    variant_revision_id: int
    base_scenario_version_id: int | None = None


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def context(store, scenario_id, case_id, variant_id):
    case = store.get_or_create_case_for_scenario(scenario_id)
    if case["id"] != case_id:
        raise HTTPException(404, "El caso no pertenece al escenario.")
    return store.get_case_input_variant_for_case(case_id, variant_id)


def local_datetime(value, zone):
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is not None:
        return parsed.astimezone(zone)
    candidates = {candidate.utcoffset(): candidate for fold in (0, 1)
                  if (candidate := parsed.replace(tzinfo=zone, fold=fold)).astimezone(timezone.utc)
                  .astimezone(zone).replace(tzinfo=None) == parsed}
    if not candidates:
        raise ValueError(f"La hora {value} no existe en {zone.key} por el cambio de hora.")
    if len(candidates) != 1:
        raise ValueError(f"La hora {value} es ambigua en {zone.key}; indica un offset explícito.")
    return next(iter(candidates.values()))


def prepare(store, scenario_id, payload, *, revalidate_legacy=False, compiling_rules=False):
    variant = context(store, scenario_id, payload.case_id, payload.variant_id)
    from app.mesa_modes import validate_grid
    validate_grid(store, payload.variant_id, payload.range_start, payload.range_end, payload.resolution_hours, payload.timezone)
    if store.read_hydraulic_case_inventory(scenario_id):
        raise ValueError("La preparación eléctrica no corresponde a la red hidráulica de este caso. Actualiza la mesa y usa Preparar ejecución para seleccionar la versión fuente y validar la red.")
    revision = ensure_revision(store, scenario_id, payload.variant_id)
    if payload.variant_revision_id is not None:
        assert_revision(store, payload.variant_id, payload.variant_revision_id)
    try:
        zone = ZoneInfo(payload.timezone)
    except (ZoneInfoNotFoundError, ValueError) as error:
        raise ValueError("Selecciona una zona horaria IANA válida.") from error
    start_dt, end_dt = local_datetime(payload.range_start, zone), local_datetime(payload.range_end, zone)
    if start_dt.astimezone(timezone.utc) >= end_dt.astimezone(timezone.utc):
        raise ValueError("El inicio debe ser anterior al fin exclusivo.")
    start, end = start_dt.isoformat(), end_dt.isoformat()
    from app.rule_applications import guard_uncompiled_run
    if not compiling_rules:
        guard_uncompiled_run(store, variant_id=payload.variant_id)
    from app.mesa_real_layers import assert_bindings_executable
    assert_bindings_executable(store, scenario_id, payload.variant_id)
    document, series = electrical_document(store, scenario_id, payload.variant_id, revision, start, end,
                                           payload.timezone, payload.resolution_hours)
    from app.mesa_initial_states import apply_initial_states
    initial_states = apply_initial_states(store, scenario_id, payload.variant_id, document, start)
    if document.get("schema_version") not in {"bess_system_dispatch.v1", "bess_system_dispatch.v2"}:
        raise ValueError("La ejecución eléctrica admite modelos v1/v2.")
    metadata = {"kind": "case_input_variant", "series_bindings": series, "initial_states": initial_states,
                "input_variant": {"id": payload.variant_id, "display_name": variant["display_name"]},
                "variant_revision_id": revision["id"],
                "variant_base": revision["configuration"]["base_scenario_version_id"] or fingerprint(revision["configuration"]["base_model"]),
                "date_range": {"start": start, "end": end},
                "mesa_execution": MesaExecutionRequest(**payload.model_dump(include=set(MesaExecutionRequest.model_fields))).model_dump()}
    metadata["mesa_execution"]["variant_revision_id"] = revision["id"]
    preview_hash = digest({"document": document, "metadata": metadata})
    preview = {"preparation_hash": preview_hash, "period_count": len(document["time_series"]),
               "range_start": start, "range_end": end, "timezone": payload.timezone,
               "resolution_hours": payload.resolution_hours, "model_contract": document["schema_version"],
               "series_bindings": metadata["series_bindings"], "variant_revision_id": revision["id"],
               "initial_states": initial_states,
               "base_scenario_version_id": revision["configuration"]["base_scenario_version_id"]}
    return document, metadata, preview


def latest_run(store, scenario_id, variant_id):
    for run in store.list_scenario_runs(scenario_id):
        execution = run.get("materialized_lineage", {}).get("mesa_execution", {})
        if run["purpose"] != "replica" and execution.get("variant_id") == variant_id:
            return run
    return None


def replay_run(store, scenario_id, payload, actor):
    context(store, scenario_id, payload.case_id, payload.variant_id)
    accepted = replay_receipt(store, scenario_id, payload, actor)
    if accepted:
        return accepted
    for run in store.list_scenario_runs(scenario_id):
        receipt = run.get("materialized_lineage", {}).get("mesa_request", {})
        if receipt.get("key") == payload.idempotency_key and receipt.get("actor_id") == actor["id"]:
            hashes = {digest(payload.model_dump())}
            if payload.variant_revision_id is None:
                hashes.add(digest(payload.model_dump(exclude={"variant_revision_id"})))
            if "timeout_seconds" not in payload.model_fields_set:
                hashes.add(digest(payload.model_dump(exclude={"timeout_seconds"})))
                if payload.variant_revision_id is None:
                    hashes.add(digest(payload.model_dump(exclude={"timeout_seconds", "variant_revision_id"})))
            if receipt["hash"] not in hashes:
                raise HTTPException(409, "La clave de solicitud ya se usó con otra preparación. Vuelve a validar.")
            return run
    return None


def register_mesa_execution_routes(app, store, validation_service, queue, artifact_root):
    def translated(action):
        try:
            return action()
        except KeyError as error:
            raise HTTPException(404, str(error)) from error
        except (BindingMutationError, VariantStaleError, VariantRevisionConflict) as error:
            raise HTTPException(409, f"La preparación cambió o tiene vínculos inválidos: {error}. Revisa Datos y vuelve a validar.") from error
        except ValueError as error:
            raise HTTPException(400, str(error)) from error

    def validated(document):
        result = validation_service.validate_text(json.dumps(document, sort_keys=True))
        if not result.ok:
            raise HTTPException(400, result.message)
        return result

    @app.get("/api/scenarios/{scenario_id}/mesa/execution")
    def execution_state(scenario_id: int, case_id: int, variant_id: int):
        def read():
            with store._lock:
                context(store, scenario_id, case_id, variant_id)
                run = latest_run(store, scenario_id, variant_id)
            return {"run": {**run, "progress": read_run_progress(run, artifact_root)} if run else None}
        return translated(read)

    @app.post("/api/scenarios/{scenario_id}/mesa/execution/preview", response_model=MesaExecutionPreview)
    def execution_preview(scenario_id: int, payload: MesaExecutionRequest):
        def preview():
            with store._lock:
                document, _, result = prepare(store, scenario_id, payload, revalidate_legacy=True)
            validated(document)
            return result
        return translated(preview)

    @app.post("/api/scenarios/{scenario_id}/mesa/execution/runs", status_code=201)
    def execution_run(scenario_id: int, payload: MesaExecutionRunRequest, request: Request):
        def launch():
            actor = getattr(request.state, "current_user", None) or {"id": None, "email": "internal_analyst", "display_name": "Internal analyst"}
            with store._lock:
                existing = replay_run(store, scenario_id, payload, actor)
                if existing:
                    return existing
                document, metadata, preview = prepare(store, scenario_id, payload)
                if preview["preparation_hash"] != payload.expected_preparation_hash:
                    raise HTTPException(409, "La preparación cambió. Vuelve a validar antes de ejecutar.")
            result = validated(document)
            with store._lock, store._run_materialization_transaction():
                lock_execution(store, scenario_id, payload.variant_id)
                existing = replay_run(store, scenario_id, payload, actor)
                if existing:
                    return existing
                _, _, current = prepare(store, scenario_id, payload)
                if current["preparation_hash"] != payload.expected_preparation_hash:
                    raise HTTPException(409, "La preparación cambió durante la validación. Vuelve a validar.")
                run = create_execution(store, scenario_id=scenario_id, case_id=payload.case_id,
                    variant_id=payload.variant_id, document=document,
                    metadata={**metadata, "preparation_hash": preview["preparation_hash"]},
                    validation=result, payload=payload, actor=actor)
            queue.enqueue(run["id"])
            return run
        return translated(launch)
