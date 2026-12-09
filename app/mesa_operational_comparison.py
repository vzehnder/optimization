"""Current effective measurements against durable operational output; no forecasts."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import uuid
from typing import Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.mesa_modes import case_context, production_for_case, _validate_grid
from app.mesa_production_outputs import read_outputs, ProductionOutputPoint
from app.mesa_real_layers import instant, identity, interval, RealLayerPoint
from app.mesa_measurements import measurement_detail, local_measurement_ids
from app.mesa_excel_inputs import ExcelInputs
from app.reservoir_curves import ELEVATION
from app.input_variants import canonical_variant_periods
from app.variant_revisions import ensure_revision, fingerprint, VariantRevisionConflict, revisions, model_for_revision, _record


SIGNALS = {"bess_discharge_power_mw": ("bess_discharge_power", "mw", "mean"),
           "bess_charge_power_mw": ("bess_charge_power", "mw", "mean"),
           "renewable_used_power_mw": ("renewable_generation", "mw", "mean"),
           "renewable_curtailed_power_mw": ("renewable_curtailment", "mw", "mean"),
           "bess_stored_energy_mwh": ("stored_energy", "mwh", "last"),
           "hydro_storage_volume_hm3": ("reservoir_volume", "hm3", "last"),
           "hydro_reservoir_elevation_masl": ("reservoir_elevation", "m", "last"),
           "hydro_generation_power_mw": ("hydro_generation", "mw", "mean"),
           "hydro_turbine_flow_m3s": ("hydro_turbine_flow", "m3_per_s", "mean"),
           "hydro_spill_flow_m3s": ("hydro_spill_flow", "m3_per_s", "mean"),
           "hydraulic_flow_m3s": ("hydraulic_flow", "m3_per_s", "mean")}
STATE_KEYS = {"bess_stored_energy_mwh": "battery_energy_mwh", "hydro_storage_volume_hm3": "reservoir_volume_hm3"}


def layer_key(object_id, signal_key):
    return identity(object_id, STATE_KEYS.get(signal_key, signal_key))


def source_config(signal_key):
    return "initial_state_sources" if signal_key in STATE_KEYS else "operational_measurements"


def point_key(target, start, end):
    return instant(end).isoformat() if target["temporal_convention"] == "period_end" else interval(start, end)


class OperationalRow(BaseModel):
    start: str
    end: str
    at: str | None = None
    original: float | None = None
    manual: float | None = None
    effective: float | None = None
    provenance: str = "missing"
    optimal: float | None = None
    difference: float | None = None
    optimal_origin: ProductionOutputPoint


class OperationalMeasurement(BaseModel):
    signal_id: int
    time_series_set_id: int
    source_signal_key: str
    name: str
    revision_id: int
    content_hash: str
    timezone: str
    timestamp_convention: Literal["period_start", "period_end"]


class OperationalComparison(BaseModel):
    expected: str
    object_id: int
    signal_key: str
    unit: str
    temporal_convention: str
    source: OperationalMeasurement | None = None
    candidates: list[OperationalMeasurement] = Field(default_factory=list)
    rows: list[OperationalRow]
    error: str = ""
    manual_revision_id: str | None = None
    manual_content_hash: str
    history: list[dict] = Field(default_factory=list)


class OperationalSourceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int
    range_start: str
    range_end: str
    expected: str
    signal_id: int | None = Field(default=None, gt=0)
    timestamp_convention: Literal["period_start", "period_end"]
    confirm: bool = False


class OperationalManualRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int
    range_start: str
    range_end: str
    expected: str
    unit: str
    changes: list[RealLayerPoint] = Field(min_length=1, max_length=100000)
    reason: str = Field(min_length=1, max_length=1000)
    confirm: bool = False


def measurement(store, scenario_id, target, signal_id, production=None, selected=None):
    detail = measurement_detail(store, scenario_id, target["object_id"], signal_id)
    source_set = store.read_canonical_set(detail["set"]["id"])
    project_id = store.get_scenario(scenario_id)["project_id"]
    if ((detail["owner"]["project_id"] != project_id and detail["set"]["visibility_scope"] != "global")
            or source_set.get("owner_linkable_object_id") not in (None, target["object_id"])):
        raise KeyError("La medición no pertenece al contexto autorizado.")
    semantic, unit, aggregation = SIGNALS[target["signal_key"]]
    contract = detail["contract"]
    if (contract["semantic_type"]["key"] != semantic or contract["unit"]["key"] != unit
            or contract["aggregation"] != aggregation or contract["data_class"]["key"] != "real"
            or contract["signal_role"] != "input" or detail["identity"]["status"] != "active"
            or detail["set"]["status"] == "archived"
            or any(contract[k]["status"] != "active" for k in ("semantic_type", "unit", "data_class"))):
        raise ValueError("Selecciona una medición real de magnitud, unidad y agregación compatibles; no se admiten proyecciones.")
    revision = store.read_canonical_revision(detail["current_revision"]["id"])
    actual = store._stream_canonical_content_hash(revision_id=revision["id"], revision_timezone=revision["timezone"],
        timestamp_convention=revision["timestamp_convention"], data_class_key=revision["data_class_key"])
    if revision["state"] != "sealed" or actual.removeprefix("sha256:") != revision["content_hash"].removeprefix("sha256:"):
        raise VariantRevisionConflict("La medición no está sellada o su huella cambió.")
    source = {"signal_id": signal_id, "time_series_set_id": detail["set"]["id"],
        "source_signal_key": detail["identity"]["series_key"], "name": detail["identity"]["display_name"],
        "revision_id": revision["id"], "content_hash": revision["content_hash"],
        "timezone": revision["timezone"], "timestamp_convention": revision["timestamp_convention"]}
    if selected and any(source[k] != selected[k] for k in ("timezone", "timestamp_convention")):
        raise VariantRevisionConflict("La medición cambió de zona o convención temporal; revisa la asociación.")
    if aggregation == "mean":
        step, anchor = timedelta(hours=production["resolution_hours"]), instant(production["grid_anchor"])
        for period in canonical_variant_periods(revision):
            start, end = instant(period["timestamp_start"]), instant(period["timestamp_end"])
            if end - start != step or (start - anchor) % step:
                raise ValueError("La medición no coincide con los intervalos de producción; no se remuestrea ni interpola.")
    return source, revision


def context(store, scenario_id, case_id, object_id, signal_key, start, end):
    case_context(store, scenario_id, case_id)
    production = production_for_case(store, case_id)
    if not production:
        raise KeyError("Producción no está activada.")
    _validate_grid(production, start, end, production["resolution_hours"])
    if store.database_backend == "postgresql":
        store.connection.execute("SELECT case_id FROM mesa_production WHERE case_id = ? FOR SHARE", (case_id,)).fetchone()
    outputs = read_outputs(store, production, instant(start), instant(end))
    target = next((s for s in outputs["series"] if s["object_id"] == object_id and s["signal_key"] == signal_key), None)
    if target is None or signal_key not in SIGNALS:
        raise KeyError("El activo y la variable no pertenecen a esta salida de producción.")
    return production, target, ensure_revision(store, scenario_id, production["variant_id"])


def read_comparison(store, scenario_id, case_id, object_id, signal_key, range_start, range_end, *, candidates=True):
    production, target, revision = context(store, scenario_id, case_id, object_id, signal_key, range_start, range_end)
    key = layer_key(object_id, signal_key)
    selected = revision["configuration"].get(source_config(signal_key), {}).get(key)
    manual = revision["configuration"].get("real_adjustments", {}).get(key, {})
    corrections = manual.get("points", {})
    source, observed, error = None, {}, ""
    if selected:
        try:
            source, original = measurement(store, scenario_id, target, selected["signal_id"], production, selected)
            observed = {(instant(p["timestamp_start" if source["timestamp_convention"] == "period_start" else "timestamp_end"]).isoformat()
                         if target["temporal_convention"] == "period_end" else interval(p["timestamp_start"], p["timestamp_end"])): value for p, value in
                        zip(canonical_variant_periods(original), original["values"][source["source_signal_key"]])}
        except (KeyError, ValueError) as exc:
            error, source = str(exc), selected
    dataset = revision["configuration"].get("excel_inputs")
    excel = ExcelInputs(store, dataset) if dataset and not selected and signal_key in ("hydro_generation_power_mw", ELEVATION) else None
    original_origin = "excel" if excel else "original"
    rows = []
    for point in target["points"]:
        position = point_key(target, point["start"], point["end"])
        real = observed.get(position)
        if excel:
            if signal_key == ELEVATION:
                real = excel.sample_at(target["entity_type"], target["entity_id"], ELEVATION, instant(point["end"]))
            else:
                real = excel.mean_generation(target["entity_type"], target["entity_id"], instant(point["start"]), instant(point["end"]))
        correction = corrections.get(position)
        effective = correction if correction is not None else real
        rows.append({"start": point["start"], "end": point["end"],
                     "at": point["end"] if target["temporal_convention"] == "period_end" else None,
                     "original": real, "manual": correction, "effective": effective,
                     "provenance": "manual" if correction is not None else original_origin if real is not None else "missing",
                     "optimal": point["value"], "optimal_origin": point,
                     "difference": point["value"] - effective if effective is not None and point["value"] is not None and not error else None})
    history, seen = [], set()
    for item in revisions(store, production["variant_id"]):
        change = item["configuration"].get("real_adjustments", {}).get(key)
        if change and change["token"] not in seen:
            seen.add(change["token"])
            history.append({"revision_id": f"{production['variant_id']}:{change['token']}",
                            **{k: change[k] for k in ("created_at", "created_by", "reason", "changes")}})
    result = {"object_id": object_id, "signal_key": signal_key, "unit": target["unit"],
              "temporal_convention": target["temporal_convention"], "source": source, "rows": rows, "error": error,
              "manual_content_hash": fingerprint(corrections), "history": history,
              "manual_revision_id": f"{production['variant_id']}:{manual['token']}" if manual else None,
              "expected": fingerprint({"revision": revision["id"], "source": source, "error": error})}
    if candidates:
        result["candidates"], cursor = [], None
        while True:
            page = store.read_catalog_page(limit=200, cursor=cursor, filters={"data_class_key": ["real"],
                "semantic_type_key": [SIGNALS[signal_key][0]]})
            for item in page["items"]:
                try:
                    result["candidates"].append(measurement(store, scenario_id, target, item["signal_id"], production)[0])
                except (KeyError, ValueError):
                    continue
            cursor = page["page"]["next_cursor"]
            if not cursor:
                break
        for signal_id in local_measurement_ids(store, scenario_id, object_id):
            try:
                result["candidates"].append(measurement(store, scenario_id, target, signal_id, production)[0])
            except (KeyError, ValueError):
                continue
    return result


def save_source(store, scenario_id, object_id, signal_key, payload, actor):
    with store._lock, store._run_materialization_transaction():
        production, target, _ = context(store, scenario_id, payload.case_id, object_id, signal_key, payload.range_start, payload.range_end)
        store._lock_canonical_run_inputs(variant_id=production["variant_id"])
        current = read_comparison(store, scenario_id, payload.case_id, object_id, signal_key, payload.range_start, payload.range_end, candidates=False)
        if current["expected"] != payload.expected:
            raise VariantRevisionConflict("La medición o la variante cambió. Recarga y compara antes de guardar.")
        if not payload.confirm:
            raise ValueError("Confirma la medición y su convención temporal.")
        source = None
        if payload.signal_id:
            source = measurement(store, scenario_id, target, payload.signal_id, production)[0]
            store._lock_canonical_set(source["time_series_set_id"])
            source = measurement(store, scenario_id, target, payload.signal_id, production)[0]
            if source["timestamp_convention"] != payload.timestamp_convention:
                raise ValueError("La convención temporal declarada no coincide con la medición.")
        revision = ensure_revision(store, scenario_id, production["variant_id"])
        config = deepcopy(revision["configuration"])
        manual = config.get("real_adjustments", {}).get(layer_key(object_id, signal_key), {})
        if signal_key not in STATE_KEYS and manual.get("points") and manual.get("signal_id") != payload.signal_id:
            raise ValueError("Retira los ajustes de la medición anterior antes de cambiar la fuente.")
        config.setdefault(source_config(signal_key), {})[layer_key(object_id, signal_key)] = source
        _record(store, production["variant_id"], config, actor, revision)
        return read_comparison(store, scenario_id, payload.case_id, object_id, signal_key, payload.range_start, payload.range_end)


def save_manual(store, scenario_id, object_id, signal_key, payload, actor):
    production, target, _ = context(store, scenario_id, payload.case_id, object_id, signal_key, payload.range_start, payload.range_end)
    store._lock_canonical_run_inputs(variant_id=production["variant_id"])
    current = read_comparison(store, scenario_id, payload.case_id, object_id, signal_key, payload.range_start, payload.range_end, candidates=False)
    if payload.expected != current["expected"]:
        raise VariantRevisionConflict("La medición o la variante cambió. Recarga y compara antes de guardar.")
    if not payload.confirm or not payload.reason.strip() or payload.unit != current["unit"]:
        raise ValueError("Conserva la unidad, confirma el ajuste e indica su motivo.")
    revision = ensure_revision(store, scenario_id, production["variant_id"])
    config = deepcopy(revision["configuration"])
    key = layer_key(object_id, signal_key)
    previous = config.get("real_adjustments", {}).get(key, {})
    points = deepcopy(previous.get("points", {}))
    allowed = {interval(r["start"], r["end"]) for r in current["rows"]}
    for change in payload.changes:
        position = point_key(target, change.start, change.end)
        if interval(change.start, change.end) not in allowed:
            raise ValueError("El ajuste debe pertenecer a los intervalos consultados de producción.")
        if change.value is not None and change.value < 0 and signal_key != "hydro_reservoir_elevation_masl":
            raise ValueError("La medición no admite valores negativos.")
        if signal_key in STATE_KEYS:
            from app.mesa_initial_states import state_targets, limit_error
            state = next((s for s, _, _ in state_targets(store, scenario_id, model_for_revision(store, revision))
                          if s["object_id"] == object_id and s["signal_key"] == STATE_KEYS[signal_key]), None)
            if state is None:
                raise ValueError("El estado ya no pertenece al modelo vigente.")
            if error := limit_error(state, change.value):
                raise ValueError(error)
        if change.value is None:
            points.pop(position, None)
        else:
            points[position] = change.value
    if points != previous.get("points", {}):
        config.setdefault("real_adjustments", {})[key] = {"points": points, "token": uuid.uuid4().hex,
            "signal_id": current["source"]["signal_id"] if current["source"] else None,
            "created_at": datetime.now(timezone.utc).isoformat(), "created_by": actor,
            "reason": payload.reason.strip(), "changes": [c.model_dump() for c in payload.changes]}
        _record(store, production["variant_id"], config, actor, revision)
    return read_comparison(store, scenario_id, payload.case_id, object_id, signal_key, payload.range_start, payload.range_end)


def register_routes(app, store):
    def translated(action):
        try:
            with store._lock, store._run_materialization_transaction():
                return action()
        except KeyError as error:
            raise HTTPException(404, str(error)) from error
        except VariantRevisionConflict as error:
            raise HTTPException(409, str(error)) from error
        except ValueError as error:
            raise HTTPException(400, str(error)) from error

    @app.get("/api/scenarios/{scenario_id}/mesa/production/comparison/{object_id}/{signal_key}", response_model=OperationalComparison)
    def read(scenario_id: int, case_id: int, object_id: int, signal_key: str, range_start: str, range_end: str):
        return translated(lambda: read_comparison(store, scenario_id, case_id, object_id, signal_key, range_start, range_end))

    @app.post("/api/scenarios/{scenario_id}/mesa/production/comparison/{object_id}/{signal_key}/source", response_model=OperationalComparison, status_code=201)
    def source(scenario_id: int, object_id: int, signal_key: str, payload: OperationalSourceRequest, request: Request):
        actor = getattr(request.state, "current_user", None) or {"email": "internal_analyst"}
        return translated(lambda: save_source(store, scenario_id, object_id, signal_key, payload, actor["email"]))

    @app.post("/api/scenarios/{scenario_id}/mesa/production/comparison/{object_id}/{signal_key}/manual", response_model=OperationalComparison, status_code=201)
    def manual(scenario_id: int, object_id: int, signal_key: str, payload: OperationalManualRequest, request: Request):
        actor = getattr(request.state, "current_user", None) or {"email": "internal_analyst"}
        return translated(lambda: save_manual(store, scenario_id, object_id, signal_key, payload, actor["email"]))
