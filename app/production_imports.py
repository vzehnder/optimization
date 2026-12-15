"""Scenario-owned imports. Each query publishes a separate immutable variant revision."""
from contextlib import contextmanager
from dataclasses import asdict
from datetime import datetime, timedelta, timezone
import json
import logging
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from app import production_postgres as pg
from app.mesa_excel_inputs import ACTUAL_GENERATION, ExcelInputs, SHEET_NAMES
from app.mesa_modes import production_for_case
from app.mesa_variant_template import template_columns, replace_excel_inputs, prefilled_values
from app.reservoir_curves import ELEVATION, reservoir_curves
from app.variant_revisions import (current, create_excel_variant, ensure_revision, lock_execution,
                                   model_for_revision, _record)


def now():
    return datetime.now(timezone.utc)


def initialize(store):
    store.connection.executescript("""
        CREATE TABLE IF NOT EXISTS production_import_settings (
            scenario_id INTEGER PRIMARY KEY REFERENCES scenarios(id) ON DELETE CASCADE,
            credentials TEXT, frequency_minutes INTEGER, next_due TEXT, config_version INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS production_import_queries (
            scenario_id INTEGER NOT NULL REFERENCES scenarios(id) ON DELETE CASCADE,
            series_key TEXT NOT NULL, period_sql TEXT NOT NULL, data_sql TEXT NOT NULL,
            last_success TEXT, last_error TEXT, attempt TEXT,
            PRIMARY KEY (scenario_id, series_key)
        );
    """)
    store.connection.commit()


@contextmanager
def writing(store, scenario_id):
    with store._lock, store._run_materialization_transaction():
        lock_execution(store, scenario_id)
        yield


def columns_for(store, sid, revision):
    model = model_for_revision(store, revision)
    return template_columns(store, sid, revision, model, allow_empty=True)


def flat_columns(columns):
    return {c.key(signal): {**asdict(c), "signal_key": signal}
            for signal, entries in columns.items() for c in entries}


def empty_grid(zone, minutes, model):
    tz = ZoneInfo(zone)
    periods = model.get("time_series") or []
    start = datetime.fromisoformat(periods[0]["timestamp"]) if periods else now()
    start = start.replace(tzinfo=timezone.utc) if start.tzinfo is None else start
    start = datetime.combine(start.astimezone(tz).date(), datetime.min.time(), tz).astimezone(timezone.utc)
    return {"timezone": zone, "resolution_minutes": minutes, "start": start.isoformat(),
            "count": max(1, int(1440 // minutes)), "source": "postgresql",
            "initial_empty": True, "reservoir_input": ELEVATION}


def default_production(store, sid):
    with store._lock:
        ready = store.connection.execute("""SELECT p.* FROM mesa_production p JOIN optimization_cases c ON c.id=p.case_id
            WHERE c.scenario_id=? AND p.model_contract<>'pending'""", (sid,)).fetchone()
        if ready:
            return dict(ready)
    with writing(store, sid):
        case = store.get_or_create_case_for_scenario(sid)
        production = production_for_case(store, case["id"])
        if production and production["model_contract"] != "pending":
            return production
        base = store.get_or_create_default_input_variant(case["id"], commit=False)
        source = ensure_revision(store, sid, base["id"])
        try:
            source = ensure_revision(store, sid, base["id"], require_model=True)
            # Parameters in the scenario model apply. Analysis-only overrides belong to their variant.
            source = {**source, "configuration": {**source["configuration"], "parameters": {}}}
            model = model_for_revision(store, source)
        except ValueError:
            model = {}
        zone = production["timezone"] if production else "America/Santiago"
        minutes = round(production["resolution_hours"] * 60) if production else 60
        grid = empty_grid(zone, minutes, model)
        definitions = list(flat_columns(columns_for(store, sid, source)).values()) if model else []
        values = [[None] * grid["count"] for _ in definitions]
        contract = model.get("schema_version", "pending")
        if production:
            if not model:
                return production
            variant_id = production["variant_id"]
            old = current(store, variant_id)
            dataset = {**grid, "columns": definitions, "dataset_variant_id": variant_id}
            config = {**old["configuration"], "base_model": source["configuration"]["base_model"],
                      "base_scenario_version_id": source["configuration"]["base_scenario_version_id"],
                      "parameters": source["configuration"]["parameters"], "excel_inputs": dataset}
            # The pending revision has no columns. Give the populated revision its own dataset.
            dataset["import_id"] = uuid.uuid4().hex
            store.connection.execute("INSERT INTO mesa_excel_reimports VALUES (?, ?, ?)",
                                     (dataset["import_id"], variant_id, json.dumps(values)))
            _record(store, variant_id, config, "system:production", old)
            store.connection.execute("UPDATE mesa_production SET model_contract=?, source_revision_id=?, grid_anchor=? WHERE case_id=?",
                                     (contract, source["id"], grid["start"], case["id"]))
        else:
            revision = create_excel_variant(store, case["id"], "Producción", source, "system:production",
                                            grid, definitions, values)
            store.connection.execute("""INSERT INTO mesa_production
                (case_id,variant_id,source_variant_id,source_revision_id,resolution_hours,timezone,grid_anchor,
                 model_contract,activated_at,activated_by) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                (case["id"], revision["variant_id"], base["id"], source["id"], minutes / 60, zone,
                 grid["start"], contract, now().isoformat(), "system:production"))
        return production_for_case(store, case["id"])


def settings(store, sid):
    row = store.connection.execute("SELECT * FROM production_import_settings WHERE scenario_id=?", (sid,)).fetchone()
    return dict(row) if row else {"credentials": None, "frequency_minutes": None, "config_version": 0}


def series_queries(store, sid):
    return [dict(row) for row in store.connection.execute(
        "SELECT series_key,period_sql,data_sql,last_success,last_error FROM production_import_queries WHERE scenario_id=? ORDER BY series_key",
        (sid,)).fetchall()]


def is_grid_editable(store, sid, production):
    if production["activated_by"] != "system:production":
        return False
    used = store.connection.execute("SELECT 1 FROM production_import_queries WHERE scenario_id=? AND last_success IS NOT NULL",
                                    (sid,)).fetchone()
    config = current(store, production["variant_id"])["configuration"]
    return not used and not config.get("table_adjustments")


def status(store, sid, admin):
    with store._lock:
        production = default_production(store, sid)
        config = settings(store, sid)
        existing = {q["series_key"]: q for q in series_queries(store, sid)}
        revision = current(store, production["variant_id"])
        columns = {} if production["model_contract"] == "pending" else flat_columns(columns_for(store, sid, revision))
        return {"variant_id": production["variant_id"], "connected": bool(config["credentials"]), "admin": admin,
                "frequency_minutes": config["frequency_minutes"], "timezone": production["timezone"],
                "resolution_minutes": production["resolution_hours"] * 60,
                "grid_editable": is_grid_editable(store, sid, production),
                "series": [{"key": key, "name": c["name"], "entity_id": c["entity_id"], "label": SHEET_NAMES[c["signal_key"]],
                            "unit": c["unit"], **existing.get(key, {})} for key, c in columns.items()]}


def set_connection(store, sid, credentials):
    token = pg.encrypt_credentials(credentials)
    pg.test_connection(credentials)
    with writing(store, sid):
        store.connection.execute("""INSERT INTO production_import_settings (scenario_id,credentials,config_version)
            VALUES (?,?,1) ON CONFLICT (scenario_id) DO UPDATE SET credentials=excluded.credentials,
            config_version=production_import_settings.config_version+1""", (sid, token))


def set_schedule(store, sid, payload):
    production = default_production(store, sid)
    with writing(store, sid):
        production = production_for_case(store, production["case_id"])
        if payload.timezone != production["timezone"] or payload.resolution_minutes != production["resolution_hours"] * 60:
            if not is_grid_editable(store, sid, production):
                raise ValueError("La grilla ya tiene datos o ajustes guardados.")
            try:
                ZoneInfo(payload.timezone)
            except (ZoneInfoNotFoundError, ValueError):
                raise ValueError("Indica una zona horaria IANA válida.") from None
            rev = current(store, production["variant_id"])
            model = model_for_revision(store, rev) if production["model_contract"] != "pending" else {}
            grid = empty_grid(payload.timezone, payload.resolution_minutes, model)
            old = rev["configuration"]["excel_inputs"]
            definitions = old["columns"]
            dataset = {**old, **grid, "import_id": uuid.uuid4().hex}
            store.connection.execute("INSERT INTO mesa_excel_reimports VALUES (?,?,?)",
                (dataset["import_id"], rev["variant_id"], json.dumps([[None] * grid["count"] for _ in definitions])))
            _record(store, rev["variant_id"], {**rev["configuration"], "excel_inputs": dataset}, "system:production-grid", rev)
            store.connection.execute("UPDATE mesa_production SET resolution_hours=?,timezone=?,grid_anchor=? WHERE case_id=?",
                (payload.resolution_minutes / 60, payload.timezone, grid["start"], production["case_id"]))
        due = (now() + timedelta(minutes=payload.frequency_minutes)).isoformat() if payload.frequency_minutes else None
        store.connection.execute("""INSERT INTO production_import_settings (scenario_id,frequency_minutes,next_due,config_version)
            VALUES (?,?,?,1) ON CONFLICT (scenario_id) DO UPDATE SET frequency_minutes=excluded.frequency_minutes,
            next_due=excluded.next_due,config_version=production_import_settings.config_version+1""",
            (sid, payload.frequency_minutes, due))


def save_query(store, sid, payload):
    production = default_production(store, sid)
    pg.import_query(payload.period_sql, payload.data_sql)
    with writing(store, sid):
        revision = ensure_revision(store, sid, production["variant_id"])
        if payload.key not in flat_columns(columns_for(store, sid, revision)):
            raise ValueError("Selecciona una serie que pertenezca al modelo.")
        store.connection.execute("""INSERT INTO production_import_queries (scenario_id,series_key,period_sql,data_sql)
            VALUES (?,?,?,?) ON CONFLICT (scenario_id,series_key) DO UPDATE SET period_sql=excluded.period_sql,
            data_sql=excluded.data_sql,attempt=NULL,last_error=NULL""",
            (sid, payload.key, payload.period_sql, payload.data_sql))


def freeze_existing_inputs(store, sid, production, revision, columns, start, step, count):
    """Capture an already active, pre-import production variant before its first range replacement."""
    from app.optimization_mesa import read_mesa, _instant
    from app.mesa_table_adjustments import input_key, interval_key
    components = read_mesa(store, scenario_id=sid, case_id=production["case_id"],
                           variant_id=revision["variant_id"])["components"]
    bounds = [start, start + count * step]
    overrides = {}
    for component in components:
        for series in [component["series"], *component.get("additional_series", [])]:
            if series.get("role", "input") == "output":
                continue
            points = series.get("input_selection_rows") or series.get("real_layer_rows") or series.get("points") or []
            key = input_key(component["entity_type"], component["entity_id"], series["signal_key"])
            for p in points:
                left, right = _instant(p["start"], series.get("timezone")), _instant(p["end"], series.get("timezone"))
                bounds.extend((left, right))
                if p.get("provenance") == "manual":
                    overrides.setdefault(key, {})[interval_key(left.isoformat(), right.isoformat())] = p
    # Grid prices need not have a standalone chart. Include their original coverage as well.
    from app.variant_preparation import source_for_reference
    for ref in revision["configuration"]["series_references"]:
        if ref["mode"] == "inherit":
            continue
        source, lineage = source_for_reference(store, sid, revision["variant_id"], ref, apply_adjustments=False)
        periods = source["periods"]
        if periods:
            bounds.extend((_instant(periods[0]["timestamp_start"], source["timezone"]),
                           _instant(periods[-1]["timestamp_end"], source["timezone"])))
        for c in columns.get(ref["signal_key"], []):
            if c.entity_type == "grid" and ref.get("entity_id") in (None, c.entity_id):
                manual = overrides.setdefault(c.key(ref["signal_key"]), {})
                for row in lineage.get("input_selection", {}).get("rows", []):
                    if row.get("provenance") == "manual":
                        manual[interval_key(row["start"], row["end"])] = row
    first = start + ((min(bounds) - start) // step) * step
    size = -((first - max(bounds)) // step)
    if size > pg.MAX_INTERVALS:
        raise ValueError("La cobertura combinada supera el máximo de intervalos de la variante.")
    model = model_for_revision(store, revision)
    cells = prefilled_values(store, sid, revision, columns, (first, step, size), reservoir_curves(model))
    definitions = flat_columns(columns)
    values = []
    config = revision["configuration"].copy()
    adjustments = dict(config.get("table_adjustments", {}))
    for key, col in definitions.items():
        source = cells.get((col["entity_type"], col["entity_id"], col["signal_key"]), {})
        samples = [source.get(i) for i in range(size)]
        for interval, p in overrides.get(key, {}).items():
            index = (datetime.fromisoformat(interval.split("/")[0]) - first) // step
            samples[index] = p["original"]
            adjustments.setdefault(key, {})[interval] = p["effective"]
        values.append(samples)
    dataset = {"timezone": production["timezone"], "start": first.isoformat(), "count": size,
               "resolution_minutes": step.total_seconds() / 60, "reservoir_input": ELEVATION,
               "columns": list(definitions.values()), "dataset_variant_id": revision["variant_id"], "import_id": uuid.uuid4().hex}
    store.connection.execute("INSERT INTO mesa_excel_reimports VALUES (?,?,?)",
                             (dataset["import_id"], revision["variant_id"], json.dumps(values, allow_nan=False)))
    return {**revision, "configuration": {**config, "excel_inputs": dataset, "table_adjustments": adjustments}}


def publish(store, sid, production, key, start, values, actor):
    revision = ensure_revision(store, sid, production["variant_id"])
    columns = columns_for(store, sid, revision)
    col = flat_columns(columns).get(key)
    if not col:
        raise ValueError("La serie ya no pertenece al modelo.")
    curves = reservoir_curves(model_for_revision(store, revision))
    if col["signal_key"] == ELEVATION:
        curve = curves.get((col["entity_type"], col["entity_id"]))
        if curve:
            for value in values:
                if value is not None:
                    curve.volume(value)
    if col["signal_key"] in {ACTUAL_GENERATION, "load_demand_mw", "minimum_flow_m3s", "natural_inflow_m3s",
                            "hydro_inflow_m3s", "renewable_available_power_mw", "battery_energy_mwh"} and any(
                                v is not None and v < 0 for v in values):
        raise ValueError("Esta serie solo admite valores mayores o iguales a cero.")
    step = timedelta(hours=production["resolution_hours"])
    if not revision["configuration"].get("excel_inputs"):
        revision = freeze_existing_inputs(store, sid, production, revision, columns, start, step, len(values))
    old = revision["configuration"]["excel_inputs"]
    if timedelta(minutes=old["resolution_minutes"]) != step and revision["configuration"].get("table_adjustments"):
        raise ValueError("La resolución de los ajustes existentes difiere de la grilla de Producción.")
    if old.get("source") == "postgresql" and not old.get("initial_empty"):
        previous = ExcelInputs(store, old)
        index, remainder = divmod(start - previous.start, previous.step)
        samples = previous.originals.get((col["entity_type"], col["entity_id"], col["signal_key"]))
        if (samples is not None and previous.step == step and not remainder and index >= 0
                and samples[index:index + len(values)] == values):
            return
    grid = {"timezone": production["timezone"], "start": start.isoformat(), "count": len(values),
            "resolution_minutes": step.total_seconds() / 60, "source": "postgresql",
            "configured_inputs": list(flat_columns(columns).values())}
    if old.get("reservoir_input"):
        grid["reservoir_input"] = old["reservoir_input"]
    replace_excel_inputs(store, revision, actor, grid, [col], [values], curves)


def refresh(store, sid, actor):
    production = default_production(store, sid)
    with writing(store, sid):
        production = production_for_case(store, production["case_id"])
        config = settings(store, sid)
        queries = series_queries(store, sid)
    if not config["credentials"] or not queries:
        raise ValueError("Configura la conexión y guarda al menos una consulta.")
    credentials = pg.decrypt_credentials(config["credentials"])
    for q in queries:
        token = uuid.uuid4().hex
        key = q["series_key"]
        with writing(store, sid):
            claimed = store.connection.execute("""UPDATE production_import_queries SET attempt=?
                WHERE scenario_id=? AND series_key=? AND period_sql=? AND data_sql=?""",
                (token, sid, key, q["period_sql"], q["data_sql"]))
            if not claimed.rowcount:
                continue
        try:
            query = pg.import_query(q["period_sql"], q["data_sql"])
            start, values = pg.read_series(credentials, query, production)
            with writing(store, sid):
                if settings(store, sid)["config_version"] != config["config_version"]:
                    raise ValueError("La configuración cambió durante la carga. Vuelve a actualizar.")
                updated = store.connection.execute("""UPDATE production_import_queries SET attempt=NULL,last_success=?,last_error=NULL
                    WHERE scenario_id=? AND series_key=? AND attempt=?""", (now().isoformat(), sid, key, token))
                if updated.rowcount:
                    publish(store, sid, production, key, start, values, actor)
        except Exception as exc:
            message = str(exc) if isinstance(exc, ValueError) else "No se pudo publicar la serie."
            with writing(store, sid):
                store.connection.execute("""UPDATE production_import_queries SET attempt=NULL,last_error=?
                    WHERE scenario_id=? AND series_key=? AND attempt=?""", (message, sid, key, token))


def refresh_due(store):
    cutoff = now()
    with store._lock:
        due = store.connection.execute("""SELECT scenario_id FROM production_import_settings
            WHERE next_due<=? AND credentials IS NOT NULL AND EXISTS (SELECT 1 FROM production_import_queries q
            WHERE q.scenario_id=production_import_settings.scenario_id)""", (cutoff.isoformat(),)).fetchall()
    for row in due:
        sid = row["scenario_id"]
        with writing(store, sid):
            config = settings(store, sid)
            if not config.get("next_due") or config["next_due"] > cutoff.isoformat():
                continue
            next_due = cutoff + timedelta(minutes=config["frequency_minutes"])
            store.connection.execute("UPDATE production_import_settings SET next_due=? WHERE scenario_id=?", (next_due.isoformat(), sid))
        try:
            refresh(store, sid, "system:production-import")
        except ValueError:
            logging.getLogger(__name__).warning("Importación programada sin completar para el escenario %d", sid)


async def scheduler(store, stop):
    import asyncio
    while not stop.is_set():
        try:
            await asyncio.to_thread(refresh_due, store)
        except Exception:
            logging.getLogger(__name__).error("No se pudo revisar la programación de importaciones.")
        try:
            await asyncio.wait_for(stop.wait(), timeout=15)
        except TimeoutError:
            pass


class ConnectionForm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    host: str = Field(min_length=1, max_length=253, pattern=r"^[a-zA-Z0-9.:-]+$")
    port: int = Field(default=5432, ge=1, le=65535)
    dbname: str = Field(min_length=1, max_length=128, pattern=r"^[^=/\\]+$")
    user: str = Field(min_length=1, max_length=128)
    password: SecretStr = Field(min_length=1)


class QueryForm(BaseModel):
    key: str = Field(min_length=1, max_length=1024)
    period_sql: str = Field(min_length=1, max_length=32000)
    data_sql: str = Field(min_length=1, max_length=64000)


class SettingsForm(BaseModel):
    frequency_minutes: int | None = Field(default=None, ge=1, le=525600)
    timezone: str = Field(min_length=1, max_length=100)
    resolution_minutes: float = Field(gt=0, le=1440, allow_inf_nan=False)


class ImportSeries(BaseModel):
    key: str
    name: str
    entity_id: str
    label: str
    unit: str
    period_sql: str | None = None
    data_sql: str | None = None
    last_success: str | None = None
    last_error: str | None = None


class ImportStatus(BaseModel):
    variant_id: int
    connected: bool
    admin: bool
    frequency_minutes: int | None
    timezone: str
    resolution_minutes: float
    grid_editable: bool
    series: list[ImportSeries]


def register_routes(app, store, require_admin):
    path = "/api/scenarios/{scenario_id}/mesa/production/imports"

    @contextmanager
    def errors():
        try:
            yield
        except KeyError:
            raise HTTPException(404, "Escenario o serie no disponible.") from None
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @app.get(path, response_model=ImportStatus)
    def get(scenario_id: int, request: Request):
        admin = (request.state.current_user or {}).get("role") == "admin" or not app.state.auth_enabled
        with errors():
            return status(store, scenario_id, admin)

    @app.put(path + "/connection", status_code=204)
    def connection(scenario_id: int, form: ConnectionForm, request: Request):
        require_admin(request)
        with errors():
            store.get_scenario(scenario_id)
            set_connection(store, scenario_id, {**form.model_dump(exclude={"password"}), "password": form.password.get_secret_value()})

    @app.put(path + "/settings", status_code=204)
    def configure(scenario_id: int, form: SettingsForm):
        with errors():
            if not form.resolution_minutes.is_integer():
                prod = default_production(store, scenario_id)
                if form.resolution_minutes != prod["resolution_hours"] * 60:
                    raise ValueError("La resolución debe expresarse en minutos enteros.")
            set_schedule(store, scenario_id, form)

    @app.put(path + "/query", status_code=204)
    def query(scenario_id: int, form: QueryForm):
        with errors():
            save_query(store, scenario_id, form)

    @app.post(path + "/refresh", status_code=204)
    def run(scenario_id: int, request: Request):
        with errors():
            refresh(store, scenario_id, (request.state.current_user or {}).get("email", "internal_analyst"))
