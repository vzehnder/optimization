"""Interval overrides owned by an immutable input variant revision."""
from copy import deepcopy
import json

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.mesa_real_layers import RealLayerPoint
from app.hydraulic_simulation import _instant
from app.variant_revisions import VariantRevisionConflict, _record, ensure_revision, fingerprint


def input_key(kind, entity, signal):
    return json.dumps([kind, entity, signal], separators=(",", ":"), ensure_ascii=False)


def reference_key(ref):
    return input_key(ref.get("entity_type"), ref.get("entity_id"), ref["signal_key"])


def interval_key(start, end):
    # Legacy sources can carry offset-free UTC timestamps.
    return _instant(start).isoformat() + "/" + _instant(end).isoformat()


def annotate(series, key, manual, source_version, rows):
    for row in rows:
        value = manual.get(interval_key(row["start"], row["end"])) if manual else None
        row["manual"] = value
        row["effective"] = value if value is not None else row["original"]
        row["provenance"] = "manual" if value is not None else "original" if row["original"] is not None else "missing"
    series.update(adjustment_key=key, adjustment_version=fingerprint([source_version, manual]),
                  real_layer_rows=rows, points=[{"start": r["start"], "end": r["end"], "value": r["effective"]}
                  for r in rows if r["effective"] is not None])


def project_references(components, revision):
    config = revision["configuration"]
    refs = config["series_references"]
    for component in components:
        if not component.get("is_active", True):
            continue
        for series in [component["series"], *component.get("additional_series", [])]:
            if series.get("role", "input") != "input" or series.get("run_id") or series.get("adjustment_key"):
                continue
            if series["status"] != "available":
                continue
            signal = series["signal_key"]
            ref = next((r for r in refs if r["signal_key"] == signal and
                (r.get("entity_type"), r.get("entity_id")) == (component["entity_type"], component["entity_id"])), None)
            if ref is None and signal == "price_usd_per_mwh":
                from app.variant_preparation import plant_price_reference
                ref = plant_price_reference(refs, component.get("parent_entity_id") or component["entity_id"])
            if ref:
                key = reference_key(ref)
            elif series.get("source") in {"hydraulic_legacy", "generic"}:
                # A default desk can show diagram flows before a base is selected.
                # Their object and signal identity also applies to inherited execution inputs.
                key = input_key(component["entity_type"], component["entity_id"], signal)
            else:
                continue
            rows = [{"start": p["start"], "end": p["end"], "original": p["value"]}
                    for p in series["points"]]
            annotate(series, key, config.get("table_adjustments", {}).get(key, {}),
                     [series.get("content_hash"), config.get("base_scenario_version_id")], rows)


class TableAdjustmentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int
    variant_id: int
    input_key: str
    expected: str
    changes: list[RealLayerPoint] = Field(min_length=1, max_length=100000)


def clear_source_adjustments(store, scenario_id, payload, component, series, actor):
    """An older source-specific adjustment visible in the cell can also be cleared there."""
    from app.mesa_real_layers import RealLayerRequest, read_layers, save_layers
    selected = {interval_key(r["start"], r["end"]): r for r in series.get("input_selection_rows", [])}
    clears = {}
    for change in payload.changes:
        row = selected.get(interval_key(change.start, change.end), {})
        if change.value is None and row.get("provenance") == "manual" and row.get("manual") is None:
            clears.setdefault(row["selected_class"], []).append(change)
    for source_class, changes in clears.items():
        context = dict(scenario_id=scenario_id, object_id=series.get("adjustment_object_id", component["linkable_object_id"]),
                       signal_key=series.get("adjustment_signal_key", series["signal_key"]),
                       data_class="real" if source_class == "real" else "forecast")
        layers = read_layers(store, **context, case_id=payload.case_id, variant_id=payload.variant_id)
        save_layers(store, **context, actor=actor, payload=RealLayerRequest(case_id=payload.case_id,
            variant_id=payload.variant_id, unit=series["unit"], expected=layers["expected"], changes=changes,
            reason="Ajuste retirado desde la tabla", confirm=True))


def save_adjustments(store, scenario_id, payload, actor):
    from app.optimization_mesa import read_mesa
    with store._lock, store._run_materialization_transaction():
        store._lock_canonical_run_inputs(variant_id=payload.variant_id)
        mesa = read_mesa(store, scenario_id=scenario_id, case_id=payload.case_id, variant_id=payload.variant_id)
        entry = next(((c, s) for c in mesa["components"] for s in [c["series"], *c.get("additional_series", [])]
                      if s.get("adjustment_key") == payload.input_key), None)
        if entry is None:
            raise ValueError("La columna debe ser una entrada vigente de esta variante.")
        component, series = entry
        if series["adjustment_version"] != payload.expected:
            raise VariantRevisionConflict("La entrada cambió. Recarga la tabla y revisa los ajustes antes de guardar.")
        if series.get("input_sources"):
            clear_source_adjustments(store, scenario_id, payload, component, series, actor)
        revision = ensure_revision(store, scenario_id, payload.variant_id)
        config = deepcopy(revision["configuration"])
        columns = config.setdefault("table_adjustments", {})
        points = columns.setdefault(payload.input_key, {})
        allowed = {interval_key(row["start"], row["end"]) for row in series["real_layer_rows"]}
        rules = series.get("adjustment_rules", {})
        signal = series["signal_key"]
        curve = None
        if signal == "hydro_reservoir_elevation_masl" and config.get("excel_inputs", {}).get("reservoir_input") == signal:
            from app.reservoir_curves import reservoir_curves
            from app.variant_revisions import model_for_revision
            curve = reservoir_curves(model_for_revision(store, revision)).get((component["entity_type"], component["entity_id"]))
        for change in payload.changes:
            key = interval_key(change.start, change.end)
            if key not in allowed:
                raise ValueError("Cada ajuste debe coincidir con un intervalo de la entrada.")
            if change.value is None:
                points.pop(key, None)
            else:
                if ("minimum" in rules and change.value < rules["minimum"]) or ("maximum" in rules and change.value > rules["maximum"]):
                    raise ValueError(f"El valor en {change.start} está fuera de los límites de la entrada.")
                if change.value < 0 and signal in {"minimum_flow_m3s", "natural_inflow_m3s", "hydro_inflow_m3s",
                        "load_demand_mw", "renewable_available_power_mw", "hydro_actual_generation_mw",
                        "battery_energy_mwh", "reservoir_volume_hm3"}:
                    raise ValueError(f"El valor en {change.start} debe ser mayor o igual a cero.")
                if curve:
                    curve.volume(change.value)
                points[key] = change.value
        if not points:
            columns.pop(payload.input_key)
        if not columns:
            config.pop("table_adjustments")
        return _record(store, payload.variant_id, config, actor, revision)["id"]


def register_routes(app, store):
    @app.post("/api/scenarios/{scenario_id}/mesa/table-adjustments")
    def save(scenario_id: int, payload: TableAdjustmentRequest, request: Request) -> int:
        actor = getattr(request.state, "current_user", None) or {"email": "internal_analyst"}
        try:
            return save_adjustments(store, scenario_id, payload, actor["email"])
        except KeyError as error:
            raise HTTPException(404, str(error)) from error
        except VariantRevisionConflict as error:
            raise HTTPException(409, str(error)) from error
        except ValueError as error:
            raise HTTPException(400, str(error)) from error
