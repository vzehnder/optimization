"""Manage the existing rolling scheduler from a scenario's production desk."""
import json
from datetime import datetime, timezone
from typing import Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.mesa_modes import production_for_case
from app.schedules import (next_fixed_range_fire_time, parse_schedule_datetime,
                           resolve_schedule_range, validate_production_schedule)


def production_preparation(store, scenario_id, production, start, end, *, compiling_rules=False):
    from app import mesa_execution, mesa_hydraulic_execution
    fields = {"case_id": production["case_id"], "variant_id": production["variant_id"],
              "range_start": start, "range_end": end, "resolution_hours": production["resolution_hours"]}
    if production["model_contract"] == "bess_system_dispatch.v3":
        payload = mesa_hydraulic_execution.MesaHydraulicRequest(**fields)
        document, metadata, preview = mesa_hydraulic_execution.prepare(store, scenario_id, payload,
                                                                       compiling_rules=compiling_rules)
    else:
        payload = mesa_execution.MesaExecutionRequest(**fields, timezone=production["timezone"])
        document, metadata, preview = mesa_execution.prepare(store, scenario_id, payload, compiling_rules=compiling_rules)
    return payload, document, metadata, preview


def authorize_dispatch(store, schedule):
    if store.get_run_schedule(schedule["id"]) != schedule or not schedule["is_active"]:
        raise ValueError("La programación cambió durante la preparación del disparo.")
    if schedule["created_by"] == "internal_analyst":
        return {"email": "internal_analyst"}
    actor = store.get_user_by_email(schedule["created_by"])
    if not actor["is_active"] or actor["role"] != "admin":
        raise ValueError("El responsable de la programación ya no tiene permiso de administrador.")
    return actor


def materialize_tick(store, production, schedule, tick, automation, validator):
    from app.variant_revisions import lock_execution, create_execution
    scenario_id = schedule["scenario_id"]
    args = (store, scenario_id, production, tick["range_start"], tick["range_end"])
    with store._lock:
        authorize_dispatch(store, schedule)
        payload, document, metadata, preview = production_preparation(*args)
    result = validator.validate_text(json.dumps(document, allow_nan=False, sort_keys=True))
    if not result.ok:
        raise ValueError(result.message)
    with store._lock, store._run_materialization_transaction():
        lock_execution(store, scenario_id, production["variant_id"])
        store.connection.execute("UPDATE run_schedules SET id = id WHERE id = ?", (schedule["id"],))
        existing = store.get_run_schedule_tick(tick["id"])
        if existing["run_id"] or existing["status"] == "failed" or existing["updated_at"] != tick["updated_at"]:
            return existing, False
        actor = authorize_dispatch(store, schedule)
        if production["model_contract"] == "bess_system_dispatch.v3":
            from app.mesa_hydraulic_execution import lock_hydraulic_price_sources
            lock_hydraulic_price_sources(store, scenario_id)
        _, _, _, current = production_preparation(*args)
        if current["preparation_hash"] != preview["preparation_hash"]:
            raise ValueError("Las entradas cambiaron durante la validación del disparo.")
        run = create_execution(store, scenario_id=scenario_id, case_id=production["case_id"],
            variant_id=production["variant_id"], document=document, validation=result, actor=actor, payload=payload,
            metadata={**metadata, "preparation_hash": preview["preparation_hash"]}, automation=automation,
            source_id=metadata.get("source_scenario_version_id"))
        store.connection.execute("UPDATE run_schedule_ticks SET scenario_version_id = ?, run_id = ? WHERE id = ?",
                                 (run["scenario_version_id"], run["id"], tick["id"]))
        return store.get_run_schedule_tick(tick["id"]), True


class ProductionScheduleSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cadence: Literal["hourly", "daily", "weekly"]
    next_run_at: str
    rolling_start_offset_hours: float = Field(allow_inf_nan=False)
    rolling_duration_hours: float = Field(gt=0, allow_inf_nan=False)


class ProductionSchedule(ProductionScheduleSettings):
    model_config = ConfigDict(extra="ignore")
    id: int
    case_input_variant_id: int
    range_start: str
    range_end: str
    is_active: bool
    last_fired_at: str | None
    updated_at: str


class ProductionScheduleUpdate(ProductionScheduleSettings):
    is_active: bool
    expected_updated_at: str


class ProductionScheduleTick(BaseModel):
    id: int
    schedule_id: int
    due_at: str
    fired_at: str
    range_start: str
    range_end: str
    status: str
    run_id: int | None
    scenario_version_id: int | None
    error_message: str | None


class ProductionScheduleList(BaseModel):
    schedules: list[ProductionSchedule]
    ticks: list[ProductionScheduleTick]


def register_routes(app, store, require_admin, current_email, validator):
    path = "/api/scenarios/{scenario_id}/mesa/production/schedules"

    def context(request, scenario_id):
        require_admin(request)
        try:
            case = store.get_or_create_case_for_scenario(scenario_id)
        except KeyError as error:
            raise HTTPException(404, str(error)) from error
        production = production_for_case(store, case["id"])
        if not production:
            raise HTTPException(409, "Activa producción antes de programar ejecuciones.")
        return production

    @app.get(path, response_model=ProductionScheduleList)
    def schedules(request: Request, scenario_id: int):
        with store._lock:
            production = context(request, scenario_id)
            schedules = store.list_run_schedules(variant_id=production["variant_id"])
            ticks = store.connection.execute("""
                SELECT t.id, t.schedule_id, t.due_at, t.fired_at, t.range_start, t.range_end,
                       t.scenario_version_id, t.run_id, t.error_payload_json,
                       CASE WHEN t.status = 'failed' THEN t.status ELSE COALESCE(r.status, t.status) END AS status,
                       COALESCE(NULLIF(t.error_message, ''), r.error_message) AS error_message
                FROM run_schedule_ticks t JOIN run_schedules s ON s.id = t.schedule_id
                LEFT JOIN runs r ON r.id = t.run_id
                WHERE s.case_input_variant_id = ? AND s.range_mode = 'rolling'
                ORDER BY t.id DESC""", (production["variant_id"],)).fetchall()
            history = [dict(t) for t in ticks]
            for record in history:
                if json.loads(record.pop("error_payload_json")).get("code") == "delivery_pending":
                    record["status"] = "delivery_pending"
            return {"schedules": [s for s in schedules if s["range_mode"] == "rolling"], "ticks": history}

    @app.post(path, response_model=ProductionSchedule, status_code=201)
    def create(request: Request, scenario_id: int, payload: ProductionScheduleSettings):
        with store._lock:
            production = context(request, scenario_id)
        from app.rule_operations import validate_activation
        validate_activation(store.component_rule_repository, production["variant_id"],
                            getattr(request.state, "current_user", None) or {}, validator.validate_text)
        with store._lock:
            try:
                anchor = parse_schedule_datetime(payload.next_run_at, field_name="Anclaje").astimezone(timezone.utc).isoformat()
                return store.create_run_schedule(scenario_id=scenario_id, case_input_variant_id=production["variant_id"],
                    display_name="Producción", range_mode="rolling", range_start=anchor, range_end=anchor,
                    created_by=current_email(request), **{**payload.model_dump(), "next_run_at": anchor})
            except (ValueError, OverflowError) as error:
                raise HTTPException(400, str(error)) from error

    @app.put(path + "/{schedule_id}", response_model=ProductionSchedule)
    def update(request: Request, scenario_id: int, schedule_id: int, payload: ProductionScheduleUpdate):
        with store._lock, store._run_materialization_transaction():
            production = context(request, scenario_id)
            row = store.connection.execute("""UPDATE run_schedules SET id = id
                WHERE id = ? AND case_input_variant_id = ? AND range_mode = 'rolling'""",
                (schedule_id, production["variant_id"]))
            if row.rowcount != 1:
                raise HTTPException(404, "Programación inexistente en esta producción.")
            saved = store.get_run_schedule(schedule_id)
            if saved["updated_at"] != payload.expected_updated_at:
                raise HTTPException(409, "La programación cambió. Actualiza antes de guardar.")
            now = datetime.now(timezone.utc)
            try:
                anchor = parse_schedule_datetime(payload.next_run_at, field_name="Anclaje").astimezone(timezone.utc)
                due = anchor.isoformat()
                if payload.is_active and not saved["is_active"] and anchor <= now:
                    due = next_fixed_range_fire_time(cadence=payload.cadence, due_at=due, now=now.isoformat())
                fields = payload.model_dump()
                resolved = resolve_schedule_range(schedule={**fields, "range_mode": "rolling"}, due_at=due)
                validate_production_schedule(store, production, resolved["start"], resolved["end"], payload.cadence, True)
                previous = store.connection.execute("SELECT due_at FROM run_schedule_ticks WHERE schedule_id = ? ORDER BY id DESC LIMIT 1",
                                                    (schedule_id,)).fetchone()
                if (previous and datetime.fromisoformat(due) != datetime.fromisoformat(saved["next_run_at"])
                        and datetime.fromisoformat(due) <= datetime.fromisoformat(previous["due_at"])):
                    raise ValueError("El próximo disparo debe ser posterior al último registrado.")
            except (ValueError, OverflowError) as error:
                raise HTTPException(400, str(error)) from error
            store.connection.execute("""UPDATE run_schedules SET cadence = ?, next_run_at = ?, range_start = ?,
                range_end = ?, rolling_start_offset_hours = ?, rolling_duration_hours = ?, is_active = ?,
                updated_at = ?, updated_by = ? WHERE id = ?""",
                (payload.cadence, due, resolved["start"], resolved["end"], payload.rolling_start_offset_hours,
                 payload.rolling_duration_hours, int(payload.is_active), now.isoformat(), current_email(request), schedule_id))
            return store.get_run_schedule(schedule_id)
