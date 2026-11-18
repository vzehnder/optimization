"""One immutable production assignment per case; existing variants stay analysis."""
from datetime import datetime, timedelta, timezone
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.variant_revisions import assert_revision, lock_execution, model_for_revision, VariantRevisionConflict
from app.time_series_bindings import BindingMutationError


class ProductionActivation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int = Field(gt=0)
    source_variant_id: int = Field(gt=0)
    expected_revision_id: int = Field(gt=0)
    resolution_hours: float = Field(gt=0, allow_inf_nan=False)
    timezone: str
    grid_anchor: str


class ProductionConfiguration(BaseModel):
    case_id: int
    variant_id: int
    source_variant_id: int
    source_revision_id: int
    resolution_hours: float
    timezone: str
    grid_anchor: str
    model_contract: str
    activated_at: str
    activated_by: str


class ProductionState(BaseModel):
    production: ProductionConfiguration | None
    output_status: Literal["empty", "available"] = "empty"


def initialize(store):
    with store._lock, store._database_transaction():
        store.connection.execute("CREATE UNIQUE INDEX IF NOT EXISTS variants_id_case ON case_input_variants(id, case_id)")
        store.connection.execute("""CREATE TABLE IF NOT EXISTS mesa_production (
            case_id INTEGER PRIMARY KEY REFERENCES optimization_cases(id) ON DELETE CASCADE,
            variant_id INTEGER NOT NULL UNIQUE,
            source_variant_id INTEGER NOT NULL,
            source_revision_id INTEGER NOT NULL REFERENCES case_input_variant_revisions(id),
            resolution_hours DOUBLE PRECISION NOT NULL CHECK (resolution_hours > 0),
            timezone TEXT NOT NULL,
            grid_anchor TEXT NOT NULL,
            model_contract TEXT NOT NULL,
            activated_at TEXT NOT NULL,
            activated_by TEXT NOT NULL,
            FOREIGN KEY (variant_id, case_id) REFERENCES case_input_variants(id, case_id),
            FOREIGN KEY (source_variant_id, case_id) REFERENCES case_input_variants(id, case_id),
            CHECK (variant_id <> source_variant_id)
        )""")
        store.connection.execute("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?) ON CONFLICT (name) DO NOTHING",
                                 ("mesa_production_v1", datetime.now(timezone.utc).isoformat()))


def production_for_case(store, case_id):
    row = store.connection.execute("SELECT * FROM mesa_production WHERE case_id = ?", (case_id,)).fetchone()
    return dict(row) if row else None


def operating_mode(store, case_id, variant_id):
    production = production_for_case(store, case_id)
    return "production" if production and production["variant_id"] == variant_id else "analysis"


def validate_grid(store, variant_id, start, end, resolution_hours, zone_name=None):
    variant = store.get_case_input_variant(variant_id)
    production = production_for_case(store, variant["case_id"])
    if not production or production["variant_id"] != variant_id:
        return
    _validate_grid(production, start, end, resolution_hours, zone_name)


def _validate_grid(production, start, end, resolution_hours, zone_name=None):
    message = "El período, la zona y la resolución deben respetar la grilla de producción."
    if resolution_hours != production["resolution_hours"] or (zone_name is not None and zone_name != production["timezone"]):
        raise ValueError(message)
    from app.mesa_execution import local_datetime
    zone = ZoneInfo(zone_name or "UTC")  # Existing hydraulic requests use the UTC clock.
    anchor = datetime.fromisoformat(production["grid_anchor"]).astimezone(timezone.utc)
    step = timedelta(hours=production["resolution_hours"])
    instants = [local_datetime(value, zone).astimezone(timezone.utc) for value in (start, end)]
    if instants[0] >= instants[1] or any((instant - anchor) % step != timedelta(0) for instant in instants):
        raise ValueError(message)


def run_lineage(store, version, lineage):
    """Persist the purpose at creation, never derive old runs from today's mode."""
    result = dict(lineage or {})
    origin = result.get("input_variant") or version["generation_metadata"].get("input_variant")
    result["purpose"] = "analysis"
    if origin and origin.get("id"):
        variant_id = origin["id"]
        case = store._get_case_for_schedule(scenario_id=version["scenario_id"], case_input_variant_id=variant_id)
        result["input_variant"] = origin
        result["purpose"] = operating_mode(store, case["id"], variant_id)
        if result["purpose"] == "production":
            production = production_for_case(store, case["id"])
            document = version["system_case_json"]
            if document.get("schema_version") != production["model_contract"]:
                raise ValueError("El contrato del modelo no corresponde a la producción activa.")
            periods = document.get("time_series", [])
            if not periods:
                raise ValueError("La grilla de producción necesita un horizonte no vacío.")
            from app.mesa_execution import local_datetime
            zone = ZoneInfo(production["timezone"] if document["schema_version"] != "bess_system_dispatch.v3" else "UTC")
            cursor = None
            for period in periods:
                start = local_datetime(period["timestamp"], zone).astimezone(timezone.utc)
                end = start + timedelta(hours=period["duration_hours"])
                if cursor is not None and start != cursor:
                    raise ValueError("El horizonte debe ser continuo sobre la grilla de producción.")
                _validate_grid(production, start.isoformat(), end.isoformat(), period["duration_hours"])
                cursor = end
            result["production_grid"] = production
            from app.mesa_runtime import execution_environment
            result["execution_environment"] = execution_environment(document["schema_version"])
    return result


def case_context(store, scenario_id, case_id):
    if store.get_or_create_case_for_scenario(scenario_id)["id"] != case_id:
        raise KeyError("El caso no pertenece al escenario.")


def activate(store, scenario_id, payload, actor):
    with store._lock, store._run_materialization_transaction():
        case_context(store, scenario_id, payload.case_id)
        lock_execution(store, scenario_id, payload.source_variant_id)
        store.get_case_input_variant_for_case(payload.case_id, payload.source_variant_id)
        source = assert_revision(store, payload.source_variant_id, payload.expected_revision_id)
        try:
            step = timedelta(hours=payload.resolution_hours)
        except OverflowError as error:
            raise ValueError("La resolución no representa un intervalo temporal válido.") from error
        if step <= timedelta(0):
            raise ValueError("La resolución debe representar al menos un microsegundo.")
        try:
            zone = ZoneInfo(payload.timezone)
        except (ZoneInfoNotFoundError, ValueError) as error:
            raise ValueError("Selecciona una zona horaria IANA válida.") from error
        anchor = datetime.fromisoformat(payload.grid_anchor)
        if anchor.tzinfo is None:
            raise ValueError("El anclaje debe incluir un offset explícito.")
        anchor = anchor.astimezone(zone).isoformat()
        document = model_for_revision(store, source)
        contract = document.get("schema_version")
        if contract not in {"bess_system_dispatch.v1", "bess_system_dispatch.v2", "bess_system_dispatch.v3"}:
            raise ValueError("El modelo no admite producción en la mesa.")
        existing = production_for_case(store, payload.case_id)
        if existing:
            if (existing["source_variant_id"], existing["source_revision_id"], existing["resolution_hours"], existing["timezone"], existing["grid_anchor"]) != (
                    payload.source_variant_id, payload.expected_revision_id, payload.resolution_hours, payload.timezone, anchor):
                raise VariantRevisionConflict("Producción ya está activada con otra configuración. Su grilla es fija.")
            return {"production": existing}
        nested = getattr(store, "_mesa_transaction_active", False)
        store._mesa_transaction_active = True
        try:
            clone = store.clone_case_input_variant(case_id=payload.case_id, source_variant_id=payload.source_variant_id,
                                                   display_name="Producción", created_by=actor)
        finally:
            store._mesa_transaction_active = nested
        store.connection.execute("""INSERT INTO mesa_production
            (case_id, variant_id, source_variant_id, source_revision_id, resolution_hours, timezone,
             grid_anchor, model_contract, activated_at, activated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (payload.case_id, clone["id"], payload.source_variant_id, source["id"], payload.resolution_hours,
             payload.timezone, anchor, contract, datetime.now(timezone.utc).isoformat(), actor))
        return {"production": production_for_case(store, payload.case_id)}


def register_routes(app, store):
    def translated(action):
        try:
            return action()
        except VariantRevisionConflict as error:
            raise HTTPException(409, str(error)) from error
        except BindingMutationError as error:
            raise HTTPException(409, "La variante fuente contiene vínculos que ya no se pueden copiar. Revisa sus fuentes y vuelve a activar producción.") from error
        except KeyError as error:
            raise HTTPException(404, str(error)) from error
        except ValueError as error:
            raise HTTPException(400, str(error)) from error

    @app.get("/api/scenarios/{scenario_id}/mesa/production", response_model=ProductionState)
    def read(scenario_id: int, case_id: int):
        def action():
            with store._lock:
                case_context(store, scenario_id, case_id)
                has_output = store.connection.execute("SELECT 1 FROM mesa_production_intervals WHERE case_id = ? LIMIT 1", (case_id,)).fetchone()
                return {"production": production_for_case(store, case_id), "output_status": "available" if has_output else "empty"}
        return translated(action)

    @app.post("/api/scenarios/{scenario_id}/mesa/production", status_code=201, response_model=ProductionState)
    def create(scenario_id: int, payload: ProductionActivation, request: Request):
        actor = getattr(request.state, "current_user", None) or {}
        return translated(lambda: activate(store, scenario_id, payload, actor.get("email", "internal_analyst")))
