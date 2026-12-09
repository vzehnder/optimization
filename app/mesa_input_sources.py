"""Per-input real/forecast selection, stored in immutable variant revisions."""
from copy import deepcopy
from typing import Literal

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict

from app.variant_revisions import ensure_revision, fingerprint, VariantRevisionConflict, _record


class InputSourcesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int
    variant_id: int
    expected: str
    policy: Literal["prefer_real", "projected_only"]
    real_signal_id: int | None
    projected_signal_id: int | None
    confirm: bool = False


class InputSource(BaseModel):
    signal_id: int
    name: str
    revision_id: int
    content_hash: str


class InputSources(BaseModel):
    expected: str
    policy: Literal["prefer_real", "projected_only"]
    real: InputSource | None
    projected: InputSource | None
    candidates: list[dict] = []


class InputSelectionRow(BaseModel):
    start: str
    end: str
    real: float | None
    projected: float | None
    effective: float | None
    original: float | None = None
    manual: float | None = None
    selected_class: Literal["real", "projected"] | None
    provenance: str


class InputSourceEntry(BaseModel):
    object_id: int
    object_name: str
    signal_key: str
    name: str
    unit: str


def list_inputs(store, scenario_id, case_id, variant_id):
    from app.time_series_catalog import TIME_SERIES_SIGNAL_CATALOG
    if store.get_or_create_case_for_scenario(scenario_id)["id"] != case_id:
        raise KeyError("El caso no pertenece al escenario.")
    store.get_case_input_variant_for_case(case_id, variant_id)
    revision = ensure_revision(store, scenario_id, variant_id)
    names = {"import_price_usd_per_mwh": "Precio de compra", "export_price_usd_per_mwh": "Precio de venta",
        "price_usd_per_mwh": "CMg", "load_demand_mw": "Demanda", "renewable_available_power_mw": "Disponibilidad renovable",
        "hydro_inflow_m3s": "Aporte hidro simple", "natural_inflow_m3s": "Aporte natural", "minimum_flow_m3s": "Caudal mínimo"}
    return [{"object_id": ref["linkable_object_id"], "object_name": store.get_linkable_object(ref["linkable_object_id"])["display_name"],
             "signal_key": ref["signal_key"], "name": names[ref["signal_key"]], "unit": TIME_SERIES_SIGNAL_CATALOG[ref["signal_key"]].unit}
            for ref in revision["configuration"]["series_references"]
            if ref["mode"] == "canonical" and ref.get("revision_mode") == "current" and ref["signal_key"] in names]


def resolve_input(store, *, scenario_id, case_id, variant_id, object_id, signal_key, range_start=None, range_end=None,
                  include_empty_intervals=True):
    from app.mesa_real_layers import read_layers, instant, interval, regular_grid
    revision, ref, _ = input_context(store, scenario_id, case_id, variant_id, object_id, signal_key)
    selected = selected_sources(store, revision, ref)
    if (range_start is None) != (range_end is None):
        raise ValueError("Indica inicio y fin exclusivo del rango.")
    layers = {}
    for key, kind in (("real", "real"), ("projected", "forecast")):
        if selected[key]:
            layers[key] = read_layers(store, scenario_id=scenario_id, case_id=case_id, variant_id=variant_id,
                object_id=object_id, signal_key=signal_key, data_class=kind, range_start=range_start, range_end=range_end,
                include_empty_intervals=include_empty_intervals)
    if not layers:
        raise ValueError(f"Entrada {ref.get('entity_id') or object_id} / {signal_key}: selecciona una fuente real o proyectada.")
    if len(layers) == 2:
        real, projected = layers["real"], layers["projected"]
        grids = [regular_grid(store.read_canonical_revision(layer["original_revision_id"])) for layer in (real, projected)]
        if real["timezone"] != projected["timezone"] or (all(grids) and
                (grids[0][1] != grids[1][1] or (grids[0][0] - grids[1][0]) % grids[0][1] != grids[0][1] * 0)):
            raise ValueError("Las fuentes real y proyectada deben compartir zona y grilla; no se remuestrean silenciosamente.")
    if range_start is None and len(layers) == 2 and include_empty_intervals:
        start = min((r["start"] for layer in layers.values() for r in layer["rows"]), key=instant)
        end = max((r["end"] for layer in layers.values() for r in layer["rows"]), key=instant)
        for key in layers:
            layers[key] = read_layers(store, scenario_id=scenario_id, case_id=case_id, variant_id=variant_id,
                object_id=object_id, signal_key=signal_key, data_class="real" if key == "real" else "forecast",
                range_start=start, range_end=end)
    indexed = {key: {interval(r["start"], r["end"]): r for r in layer["rows"]} for key, layer in layers.items()}
    intervals = sorted(set().union(*(set(rows) for rows in indexed.values())))
    previous_end = None
    rows = []
    from app.mesa_table_adjustments import reference_key
    key = reference_key(ref)
    adjustments = revision["configuration"].get("table_adjustments", {}).get(key, {})
    for item in intervals:
        values = {key: indexed.get(key, {}).get(item, {}) for key in ("real", "projected")}
        point = next(v for v in values.values() if v)
        if previous_end is not None and instant(point["start"]) < previous_end:
            raise ValueError("Las fuentes tienen intervalos superpuestos incompatibles.")
        previous_end = instant(point["end"])
        chosen = "real" if selected["policy"] == "prefer_real" and values["real"].get("effective") is not None else "projected"
        value = values[chosen].get("effective")
        manual = adjustments.get(item)
        rows.append({"start": point["start"], "end": point["end"],
            "real": values["real"].get("effective"), "projected": values["projected"].get("effective"),
            "original": values[chosen].get("original"), "manual": manual,
            "effective": manual if manual is not None else value, "selected_class": chosen if value is not None else None,
            "provenance": "manual" if manual is not None else values[chosen].get("provenance", "missing")})
    return {"policy": selected["policy"], "layers": layers, "rows": rows,
            "adjustment_key": key, "adjustment_version": fingerprint([selected["policy"], adjustments,
                {k: [v["original_content_hash"], v["manual_content_hash"]] for k, v in layers.items()}]),
            "unit": next(iter(layers.values()))["unit"], "timezone": next(iter(layers.values()))["timezone"]}


def attach_snapshot_selection(series, metadata):
    """Annotate frozen chart/table values without consulting mutable sources."""
    for signal in series:
        if signal["role"] != "input":
            continue
        source = next((source for source in metadata.get("series_bindings", [])
            if source.get("signal_key") == signal["signal_key"]
            and source.get("entity_id", source.get("object_key")) == signal["entity_id"]
            and source.get("entity_type", source.get("object_type_key")) == signal["entity_type"]), {})
        selection = source.get("input_selection")
        for side in ("before", "after"):
            if signal.get(side):
                signal[side]["data_class_key"] = source.get("data_class_key", source.get("data_kind"))
                if selection:
                    signal[side].update(input_policy=selection["policy"], input_selection_rows=selection["rows"])


def input_context(store, scenario_id, case_id, variant_id, object_id, signal_key):
    if store.get_or_create_case_for_scenario(scenario_id)["id"] != case_id:
        raise KeyError("El caso no pertenece al escenario.")
    store.get_case_input_variant_for_case(case_id, variant_id)
    revision = ensure_revision(store, scenario_id, variant_id)
    ref = next((r for r in revision["configuration"]["series_references"]
                if r.get("linkable_object_id") == object_id and r["signal_key"] == signal_key), None)
    if ref is None:
        raise KeyError("La entrada no pertenece a la variante.")
    if ref["mode"] != "canonical" or ref.get("revision_mode") != "current":
        raise ValueError("Selecciona una fuente canónica actual desde Datos.")
    binding = store.read_case_binding(scenario_id=scenario_id, variant_id=variant_id, binding_id=ref["binding_id"])
    if binding["status"] != "active" or binding["state"] == "invalid" or binding["signal_id"] != ref["signal_id"]:
        raise VariantRevisionConflict("El vínculo de la entrada cambió; revisa Datos.")
    return revision, ref, binding


def selected_sources(store, revision, ref):
    key = f"{ref['linkable_object_id']}:{ref['signal_key']}"
    saved = revision["configuration"].get("input_sources", {}).get(key)
    if saved:
        if saved["binding_signal_id"] != ref["signal_id"]:
            raise VariantRevisionConflict("El vínculo cambió; revisa las fuentes y sus ajustes.")
        return saved
    kind = store.read_canonical_revision(ref["set_revision_id"], with_values=False)["data_class_key"]
    return {"policy": "prefer_real", "real": ref if kind == "real" else None,
            "projected": ref if kind == "forecast" else None, "binding_signal_id": ref["signal_id"]}


def candidate_reference(store, scenario_id, variant_id, ref, binding, signal_id, kind):
    if signal_id is None:
        return None
    detail = store.read_catalog_input_detail(signal_id)
    current = detail["current_revision"]
    operation = {"client_operation_id": "input-source", "action": "create",
        "linkable_object_id": ref["linkable_object_id"], "binding_role_key": binding["binding_role"]["key"],
        "signal_id": signal_id, "revision": {"mode": "current", "revision_id": current["id"],
        "content_hash": current["content_hash"]}, "catalog_association_id": None,
        "reason_code": "variant_input_selected"}
    result, observation = store._prevalidate_case_binding_create(operation,
        context=store._canonical_binding_context(scenario_id=scenario_id, variant_id=variant_id))
    errors = [e for e in result["errors"] if not (e["code"] == "TS_LINK_CONFLICT"
              and e["context"].get("binding_id") == binding["binding_id"])]
    if errors or detail["contract"]["data_class"]["key"] != kind:
        raise ValueError(f"Fuente {kind} incompatible o no autorizada para esta entrada.")
    if observation["variant"]["variant_dependency_fingerprint"] != binding["validation"]["variant_dependency_fingerprint"]:
        raise VariantRevisionConflict("La configuración de la variante cambió; revalida el vínculo en Datos.")
    return {**ref, "signal_id": signal_id, "time_series_set_id": detail["set"]["id"],
            "source_signal_key": detail["identity"]["series_key"], "set_revision_id": current["id"],
            "content_hash": current["content_hash"], "source_selection": True}


def read_sources(store, *, scenario_id, case_id, variant_id, object_id, signal_key):
    revision, ref, binding = input_context(store, scenario_id, case_id, variant_id, object_id, signal_key)
    selected = selected_sources(store, revision, ref)
    result = {"policy": selected["policy"]}
    for key in ("real", "projected"):
        source = selected[key]
        detail = store.read_catalog_input_detail(source["signal_id"]) if source else None
        result[key] = {"signal_id": source["signal_id"], "name": detail["identity"]["display_name"],
            "revision_id": detail["current_revision"]["id"], "content_hash": detail["current_revision"]["content_hash"]} if detail else None
    result["expected"] = fingerprint({"revision": revision["id"], "binding": binding, "sources": result})
    result["candidates"] = []
    cursor = None
    while True:
        page = store.read_catalog_page(limit=200, cursor=cursor, filters={
            "data_class_key": ["real", "forecast"], "context_linkable_object_id": object_id,
            "context_binding_role_key": binding["binding_role"]["key"], "context_usage": "execution",
            "context_scenario_id": scenario_id, "context_variant_id": variant_id, "compatibility": "allowed"})
        result["candidates"].extend({"signal_id": item["signal_id"], "name": item["display_name"],
            "data_class": "real" if item["data_class_key"] == "real" else "projected"} for item in page["items"]
            if item.get("owner_linkable_object_id") in (None, object_id))
        cursor = page["page"]["next_cursor"]
        if not cursor:
            break
    return result


def save_sources(store, *, scenario_id, object_id, signal_key, payload, actor):
    with store._lock, store._run_materialization_transaction():
        store._lock_canonical_run_inputs(variant_id=payload.variant_id)
        context = dict(scenario_id=scenario_id, case_id=payload.case_id, variant_id=payload.variant_id,
                       object_id=object_id, signal_key=signal_key)
        if read_sources(store, **context)["expected"] != payload.expected:
            raise VariantRevisionConflict("Las fuentes o la variante cambiaron. Recarga antes de guardar.")
        if not payload.confirm:
            raise ValueError("Confirma las fuentes y la política de esta entrada.")
        if payload.real_signal_id is None and payload.projected_signal_id is None:
            raise ValueError("Conserva al menos una fuente real o proyectada para esta entrada.")
        revision, ref, binding = input_context(store, **context)
        config = deepcopy(revision["configuration"])
        selection = {"policy": payload.policy, "binding_signal_id": ref["signal_id"]}
        for key, kind, signal_id in (("real", "real", payload.real_signal_id),
                                     ("projected", "forecast", payload.projected_signal_id)):
            selection[key] = candidate_reference(store, scenario_id, payload.variant_id, ref, binding, signal_id, kind)
        config.setdefault("input_sources", {})[f"{object_id}:{signal_key}"] = selection
        _record(store, payload.variant_id, config, actor, revision)
        resolve_input(store, **context)
        return read_sources(store, **context)


def register_routes(app, store):
    def translated(action):
        try:
            return action()
        except KeyError as error:
            raise HTTPException(404, str(error)) from error
        except VariantRevisionConflict as error:
            raise HTTPException(409, str(error)) from error
        except ValueError as error:
            raise HTTPException(400, str(error)) from error

    @app.get("/api/scenarios/{scenario_id}/mesa/input-sources", response_model=list[InputSourceEntry])
    def inputs(scenario_id: int, case_id: int, variant_id: int):
        with store._lock:
            return translated(lambda: list_inputs(store, scenario_id, case_id, variant_id))

    @app.get("/api/scenarios/{scenario_id}/mesa/inputs/{object_id}/{signal_key}/sources", response_model=InputSources)
    def read(scenario_id: int, object_id: int, signal_key: str, case_id: int, variant_id: int):
        with store._lock:
            return translated(lambda: read_sources(store, scenario_id=scenario_id, case_id=case_id,
                variant_id=variant_id, object_id=object_id, signal_key=signal_key))

    @app.post("/api/scenarios/{scenario_id}/mesa/inputs/{object_id}/{signal_key}/sources", response_model=InputSources, status_code=201)
    def save(scenario_id: int, object_id: int, signal_key: str, payload: InputSourcesRequest, request: Request):
        actor = getattr(request.state, "current_user", None) or {"email": "internal_analyst"}
        return translated(lambda: save_sources(store, scenario_id=scenario_id, object_id=object_id,
            signal_key=signal_key, payload=payload, actor=actor["email"]))
