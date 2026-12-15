"""Variant-owned sparse corrections over canonical real inputs.

The immutable variant revisions hold the manual audit trail. Canonical source
revisions remain independent and are never published by this editor.
"""
from copy import deepcopy
from datetime import datetime, timezone
import json
import uuid
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.time_series_catalog import TIME_SERIES_SIGNAL_CATALOG
from app.time_series_bindings import BindingMutationError
from app.input_variants import canonical_variant_periods
from app.linkable_objects import LinkableObjectError
from app.variant_revisions import VariantRevisionConflict, ensure_revision, fingerprint, revisions, _record


class RealLayerPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start: str
    end: str
    value: float | None = Field(strict=True, allow_inf_nan=False)


class RealLayerRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int
    variant_id: int
    expected: str
    unit: str
    changes: list[RealLayerPoint] = Field(min_length=1, max_length=100000)
    reason: str = Field(min_length=1, max_length=1000)
    confirm: bool = False


class RealLayerRow(BaseModel):
    start: str
    end: str
    original: float | None
    manual: float | None
    effective: float | None
    provenance: str


class RealLayers(BaseModel):
    expected: str
    signal_id: int
    object_id: int
    signal_key: str
    unit: str
    timezone: str
    original_revision_id: int
    original_content_hash: str
    manual_revision_id: str | None
    manual_content_hash: str
    rows: list[RealLayerRow]
    history: list[dict]
    validation_rules: dict


def identity(object_id, signal_key):
    return f"{object_id}:{signal_key}"


def instant(value):
    result = datetime.fromisoformat(value)
    if result.tzinfo is None:
        raise ValueError("Cada intervalo requiere un offset explícito.")
    return result.astimezone(timezone.utc)


def interval(start, end):
    return instant(start).isoformat() + "/" + instant(end).isoformat()


def regular_grid(original):
    periods = canonical_variant_periods(original)
    anchor = instant(periods[0]["timestamp_start"])
    step = instant(periods[0]["timestamp_end"]) - anchor
    if all(instant(p["timestamp_end"]) - instant(p["timestamp_start"]) == step
           and (instant(p["timestamp_start"]) - anchor) % step == step * 0 for p in periods):
        return anchor, step
    return None


def reference(store, scenario_id, case_id, variant_id, object_id, signal_key, data_class="real"):
    if store.get_or_create_case_for_scenario(scenario_id)["id"] != case_id:
        raise KeyError("El caso no pertenece al escenario.")
    store.get_case_input_variant_for_case(case_id, variant_id)
    try:
        obj = store.get_linkable_object(object_id)
    except LinkableObjectError as error:
        raise KeyError("El activo no pertenece al contexto autorizado.") from error
    if obj["project_id"] != store.get_scenario(scenario_id)["project_id"]:
        raise KeyError("El activo no pertenece al contexto autorizado.")
    revision = ensure_revision(store, scenario_id, variant_id)
    ref = next((r for r in revision["configuration"]["series_references"]
                if r.get("linkable_object_id") == object_id and r["signal_key"] == signal_key), None)
    if ref is None or ref["mode"] != "canonical":
        raise ValueError("Selecciona una fuente real canónica compatible desde Datos.")
    binding = store.read_case_binding(scenario_id=scenario_id, variant_id=variant_id, binding_id=ref["binding_id"])
    from app.mesa_input_sources import selected_sources
    ref = selected_sources(store, revision, ref)["real" if data_class == "real" else "projected"]
    if ref is None:
        raise ValueError(f"Selecciona una fuente {data_class} para editar sus capas.")
    original = resolve_original(store, scenario_id, variant_id, ref, binding)
    if original["data_class_key"] != data_class:
        raise ValueError(f"Las capas requieren una fuente clasificada como {data_class}.")
    return revision, ref, binding, original


def resolve_original(store, scenario_id, variant_id, ref, binding=None):
    binding = binding or store.read_case_binding(scenario_id=scenario_id, variant_id=variant_id, binding_id=ref["binding_id"])
    if ref.get("source_selection"):
        from app.mesa_input_sources import candidate_reference
        kind = store.read_canonical_revision(ref["set_revision_id"], with_values=False)["data_class_key"]
        candidate = candidate_reference(store, scenario_id, variant_id, ref, binding, ref["signal_id"], kind)
        binding = {**binding, "signal_id": ref["signal_id"], "set_revision_id": ref["set_revision_id"],
                   "catalog_association_id": None, "revision": {"mode": "current", "current_revision_id": candidate["set_revision_id"]}}
    if (binding["status"] != "active" or binding["revision"]["mode"] != "current"
            or binding["state"] == "invalid" or binding["signal_id"] != ref["signal_id"]
            or binding["set_revision_id"] != ref["set_revision_id"]):
        raise VariantRevisionConflict("La fuente no está vigente. Revisa el vínculo en Datos.")
    original = store.read_canonical_revision(binding["revision"]["current_revision_id"])
    operation = {"client_operation_id": "real-effective", "action": "create",
        "linkable_object_id": binding["object"]["id"], "binding_role_key": binding["binding_role"]["key"],
        "signal_id": ref["signal_id"], "revision": {"mode": "current", "revision_id": original["id"],
        "content_hash": original["content_hash"]}, "catalog_association_id": binding["catalog_association_id"],
        "reason_code": "effective_real_read"}
    context = store._canonical_binding_context(scenario_id=scenario_id, variant_id=variant_id)
    result, observation = store._prevalidate_case_binding_create(operation, context=context)
    errors = [e for e in result["errors"] if not (e["code"] == "TS_LINK_CONFLICT"
              and e["context"].get("binding_id") == binding["binding_id"])]
    if (errors or observation["variant"]["variant_dependency_fingerprint"]
            != binding["validation"]["variant_dependency_fingerprint"]):
        raise VariantRevisionConflict(f"La fuente real no supera la validación de identidad, alcance o compatibilidad: {errors}")
    previous = store.read_canonical_revision(ref["set_revision_id"])
    def contract(source):
        signal = next(s for s in source["signals"] if s["signal_id"] == ref["signal_id"])
        return [source["timezone"], source["timestamp_convention"], source["data_class_key"],
                *[signal[k] for k in ("semantic_type_key", "unit_key", "aggregation", "signal_role")]]
    if contract(original) != contract(previous) or original["data_class_key"] not in {"real", "forecast"}:
        raise VariantRevisionConflict("La nueva original cambió de contrato temporal, clase o unidad.")
    grid = regular_grid(previous)
    if grid and any(instant(p["timestamp_end"]) - instant(p["timestamp_start"]) != grid[1]
                    or (instant(p["timestamp_start"]) - grid[0]) % grid[1] != grid[1] * 0
                    for p in canonical_variant_periods(original)):
        raise VariantRevisionConflict("La nueva original cambió la grilla de intervalos; revisa su contrato en Datos.")
    actual_hash = store._stream_canonical_content_hash(revision_id=original["id"], revision_timezone=original["timezone"],
        timestamp_convention=original["timestamp_convention"], data_class_key=original["data_class_key"])
    if original["state"] != "sealed" or actual_hash.removeprefix("sha256:") != original["content_hash"].removeprefix("sha256:"):
        raise VariantRevisionConflict("La original no está sellada o su huella cambió.")
    return original


def read_layers(store, *, scenario_id, case_id, variant_id, object_id, signal_key, range_start=None, range_end=None,
                data_class="real", include_empty_intervals=True):
    revision, ref, binding, original = reference(store, scenario_id, case_id, variant_id, object_id, signal_key, data_class)
    adjustments_key = "real_adjustments" if data_class == "real" else "projected_adjustments"
    key = identity(object_id, signal_key)
    manual = revision["configuration"].get(adjustments_key, {}).get(key, {})
    if manual and manual["signal_id"] != ref["signal_id"]:
        raise VariantRevisionConflict("La fuente vinculada cambió; revisa los ajustes antes de reutilizarlos.")
    points = manual.get("points", {})
    originals = {}
    for period, value in zip(canonical_variant_periods(original), original["values"][ref["source_signal_key"]]):
        start, end = period["timestamp_start"], period["timestamp_end"]
        originals[interval(start, end)] = value
    intervals = set(originals) | set(points)
    cursor = instant(range_start) if range_start else min(instant(key.split("/")[0]) for key in intervals)
    stop = instant(range_end) if range_end else max(instant(key.split("/")[1]) for key in intervals)
    if (range_start is None) != (range_end is None) or stop <= cursor:
        raise ValueError("Indica inicio y fin exclusivo con zona horaria.")
    grid = regular_grid(original) if include_empty_intervals else None
    if grid:
        anchor, step = grid
        if (cursor - anchor) % step != step * 0 or (stop - anchor) % step != step * 0:
            raise ValueError("El rango debe estar alineado con la grilla de la fuente real.")
        if (stop - cursor) / step > 100000:
            raise ValueError("Consulta como máximo 100000 intervalos.")
        intervals = []
        while cursor < stop:
            intervals.append((cursor, cursor + step))
            cursor += step
    else:
        intervals = [(instant(k.split("/")[0]), instant(k.split("/")[1])) for k in sorted(intervals)
                     if instant(k.split("/")[0]) < stop and instant(k.split("/")[1]) > cursor]
    rows = []
    for cursor, end in intervals:
        start_text, end_text = cursor.astimezone(ZoneInfo(original["timezone"])).isoformat(), end.astimezone(ZoneInfo(original["timezone"])).isoformat()
        point_key = interval(start_text, end_text)
        value = originals.get(point_key)
        correction = points.get(point_key)
        rows.append({"start": start_text, "end": end_text, "original": value, "manual": correction,
                     "effective": correction if correction is not None else value,
                     "provenance": "manual" if correction is not None else "original" if value is not None else "missing"})
    signal = next(s for s in original["signals"] if s["signal_id"] == ref["signal_id"])
    descriptor = next(s for s in store.get_time_series_classification_catalog()["time_series_semantic_types"]
                      if s["semantic_key"] == signal["semantic_type_key"])
    history, seen = [], set()
    for item in revisions(store, variant_id):
        change = item["configuration"].get(adjustments_key, {}).get(key)
        if change and change["token"] not in seen:
            seen.add(change["token"])
            history.append({"revision_id": f"{variant_id}:{change['token']}",
                            **{k: change[k] for k in ("created_at", "created_by", "reason", "changes")}})
    return {"expected": fingerprint({"variant": revision["id"], "original": original["content_hash"],
                                      "binding": binding}),
            "signal_id": ref["signal_id"], "object_id": object_id, "signal_key": signal_key,
            "unit": TIME_SERIES_SIGNAL_CATALOG[signal_key].unit, "timezone": original["timezone"],
            "original_revision_id": original["id"], "original_content_hash": original["content_hash"],
            "manual_revision_id": f"{variant_id}:{manual['token']}" if manual else None,
            "manual_content_hash": fingerprint(points), "rows": rows, "history": history,
            "validation_rules": json.loads(descriptor["validation_rules_json"])}


def save_layers(store, *, scenario_id, object_id, signal_key, payload, actor, data_class="real"):
    with store._lock, store._run_materialization_transaction():
        store._lock_canonical_run_inputs(variant_id=payload.variant_id)
        context = dict(scenario_id=scenario_id, case_id=payload.case_id, variant_id=payload.variant_id,
                       object_id=object_id, signal_key=signal_key, data_class=data_class)
        current = read_layers(store, **context)
        if current["expected"] != payload.expected:
            raise VariantRevisionConflict("La original o la variante cambió. Recarga y compara antes de guardar.")
        if payload.unit != current["unit"] or not payload.confirm or not payload.reason.strip():
            raise ValueError("Conserva la unidad, confirma el alcance e indica un motivo.")
        revision = ensure_revision(store, scenario_id, payload.variant_id)
        config = deepcopy(revision["configuration"])
        key = identity(object_id, signal_key)
        adjustments_key = "real_adjustments" if data_class == "real" else "projected_adjustments"
        previous = config.get(adjustments_key, {}).get(key, {})
        points = deepcopy(previous.get("points", {}))
        allowed = {interval(row["start"], row["end"]) for row in current["rows"]}
        grid = regular_grid(store.read_canonical_revision(current["original_revision_id"]))
        for change in payload.changes:
            point_key = interval(change.start, change.end)
            aligned = grid and instant(change.end) - instant(change.start) == grid[1] and (instant(change.start) - grid[0]) % grid[1] == grid[1] * 0
            if point_key not in allowed and not aligned:
                raise ValueError("El intervalo debe pertenecer a la grilla de la fuente real.")
            rules = current["validation_rules"]
            if change.value is not None and (("minimum" in rules and change.value < rules["minimum"])
                    or ("maximum" in rules and change.value > rules["maximum"])):
                number = next((i + 1 for i, row in enumerate(current["rows"]) if interval(row["start"], row["end"]) == point_key), change.start)
                limits = ", ".join(f"{label} {rules[key]} {payload.unit}" for key, label in (("minimum", "mínimo"), ("maximum", "máximo")) if key in rules)
                raise ValueError(f"Valor inválido en intervalo {number}: {limits}.")
            if change.value is None:
                points.pop(point_key, None)
            else:
                points[point_key] = change.value
        if points == previous.get("points", {}):
            return current
        config.setdefault(adjustments_key, {})[key] = {
            "signal_id": current["signal_id"], "points": points, "token": uuid.uuid4().hex,
            "created_at": datetime.now(timezone.utc).isoformat(), "created_by": actor,
            "reason": payload.reason.strip(), "changes": [p.model_dump() for p in payload.changes]}
        _record(store, payload.variant_id, config, actor, revision)
        return read_layers(store, **context)


def project_layers(store, components, *, scenario_id, case_id, variant_id, revision, range_start=None, range_end=None):
    refs = {identity(r.get("linkable_object_id"), r["signal_key"]): r
            for r in revision["configuration"]["series_references"] if r["mode"] == "canonical"}
    for component in components:
        for series in [component["series"], *component.get("additional_series", [])]:
            key = identity(component["linkable_object_id"], series["signal_key"])
            ref = refs.get(key)
            if not ref and series["signal_key"] == "price_usd_per_mwh" and series.get("role") == "input":
                from app.variant_preparation import plant_price_reference
                ref = plant_price_reference(revision["configuration"]["series_references"],
                                            component.get("parent_entity_id") or component["entity_id"])
            if (not ref or series.get("role", "input") != "input" or series.get("run_id")
                    or not component.get("is_active", True) or not is_layered_reference(store, ref, revision)):
                continue
            series["real_layers"] = True
            try:
                from app.mesa_input_sources import resolve_input
                selection = resolve_input(store, scenario_id=scenario_id, case_id=case_id, variant_id=variant_id,
                                     object_id=ref["linkable_object_id"], signal_key=ref["signal_key"],
                                     range_start=range_start, range_end=range_end)
            except (ValueError, KeyError) as error:
                series.update(points=[], editable=False, status="unavailable" if isinstance(error, (KeyError, VariantRevisionConflict)) else "no_coverage", message=str(error))
                continue
            layers = next(iter(selection["layers"].values()))
            original = store.read_canonical_revision(layers["original_revision_id"], with_values=False)
            series.update(points=[{"start": r["start"], "end": r["end"], "value": r["effective"]}
                                  for r in selection["rows"] if r["effective"] is not None],
                          source="selected_effective" if "projected" in selection["layers"] else "real_effective", status="available", message="",
                          editable=(component["linkable_object_id"] == ref["linkable_object_id"]
                                    and series["signal_key"] == ref["signal_key"]),
                          revision_id=original["id"], revision_number=original["revision_number"],
                          content_hash=original["content_hash"], signal_id=ref["signal_id"],
                          time_series_set_id=ref["time_series_set_id"], timezone=original["timezone"],
                          real_layer_rows=[{**r, "manual": r["effective"] if r["provenance"] == "manual" else None}
                                           for r in selection["rows"]], adjustment_key=selection["adjustment_key"],
                          adjustment_rules=layers["validation_rules"], adjustment_object_id=ref["linkable_object_id"],
                          adjustment_signal_key=ref["signal_key"],
                          adjustment_version=selection["adjustment_version"],
                          input_sources=True, input_policy=selection["policy"], input_selection_rows=selection["rows"],
                          manual_revision_id=layers["manual_revision_id"])
            if not series["points"]:
                series.update(status="no_coverage", message="Sin datos efectivos para el período; revisa las fuentes o completa la capa manual seleccionada.")


def is_real_reference(store, ref):
    return (ref["mode"] == "canonical" and ref.get("revision_mode") == "current"
            and store.read_canonical_revision(ref["set_revision_id"], with_values=False)["data_class_key"] == "real")


def is_layered_reference(store, ref, revision=None):
    return (ref["mode"] == "canonical" and ref.get("revision_mode") == "current"
            and ((revision is not None and identity(ref.get("linkable_object_id"), ref["signal_key"])
                  in revision["configuration"].get("input_sources", {}))
                 or store.read_canonical_revision(ref["set_revision_id"], with_values=False)["data_class_key"] in {"real", "forecast"}))


def assert_bindings_executable(store, scenario_id, variant_id):
    revision = ensure_revision(store, scenario_id, variant_id)
    if revision["configuration"].get("excel_inputs", {}).get("source") == "postgresql":
        return  # The executable imports are pinned to this revision, including their overrides.
    refs = {r.get("binding_id"): r for r in revision["configuration"]["series_references"] if is_layered_reference(store, r, revision)}
    blocked = store._open_c4_variant_anomalies(variant_id=variant_id)
    for binding in store.read_case_bindings(scenario_id=scenario_id, variant_id=variant_id)["items"]:
        if binding["status"] != "active":
            continue
        if binding["binding_id"] in refs:
            effective_source(store, scenario_id, variant_id, refs[binding["binding_id"]])
        elif binding["state"] not in {"valid_current", "valid_pinned"}:
            blocked.append({"binding_id": binding["binding_id"], "state": binding["state"]})
    if blocked:
        raise BindingMutationError("TS_BINDING_EXECUTION_BLOCKED", details=blocked)


def effective_source(store, scenario_id, variant_id, ref):
    case_id = store.get_or_create_case_for_scenario(scenario_id)["id"]
    from app.mesa_input_sources import resolve_input
    selection = resolve_input(store, scenario_id=scenario_id, case_id=case_id, variant_id=variant_id,
                         object_id=ref["linkable_object_id"], signal_key=ref["signal_key"])
    layers = next(iter(selection["layers"].values()))
    source = {"id": ref["time_series_set_id"], "timezone": layers["timezone"],
        "periods": [{"period_index": i, "timestamp_start": r["start"], "timestamp_end": r["end"],
                     "duration_hours": (instant(r["end"]) - instant(r["start"])).total_seconds() / 3600}
                    for i, r in enumerate(selection["rows"])],
        "values": [{"period_index": i, "signal_key": ref["signal_key"], "value_numeric": r["effective"]}
                   for i, r in enumerate(selection["rows"]) if r["effective"] is not None]}
    lineage = {**ref, "set_revision_id": layers["original_revision_id"], "content_hash": layers["original_content_hash"],
        "timezone": layers["timezone"], "real_layers": {k: layers[k] for k in
        ("object_id", "signal_id", "signal_key", "unit", "timezone", "original_revision_id", "original_content_hash",
         "manual_revision_id", "manual_content_hash", "rows")}}
    fields = ("object_id", "signal_id", "signal_key", "unit", "timezone", "original_revision_id",
              "original_content_hash", "manual_revision_id", "manual_content_hash", "rows")
    lineage["input_selection"] = {**selection, "layers": {
        key: {field: layer[field] for field in fields} for key, layer in selection["layers"].items()},
        "transformation": "exact_intervals"}
    if "real" not in selection["layers"]:
        lineage.pop("real_layers", None)
    return source, lineage


def adjusted_variant_sources(store, scenario_id, variant_id):
    """Keep older run/rule entry points from bypassing saved mesa corrections."""
    revision = ensure_revision(store, scenario_id, variant_id)
    if not any(revision["configuration"].get(key) for key in ("real_adjustments", "projected_adjustments", "input_sources", "table_adjustments")):
        return {}
    try:
        assert_bindings_executable(store, scenario_id, variant_id)
        from app.mesa_table_adjustments import reference_key
        from app.variant_preparation import source_for_reference
        return {ref["binding_id"]: source_for_reference(store, scenario_id, variant_id, ref)
                for ref in revision["configuration"]["series_references"] if ref["mode"] == "canonical"
                and (is_layered_reference(store, ref, revision)
                     or reference_key(ref) in revision["configuration"].get("table_adjustments", {}))}
    except (ValueError, KeyError) as error:
        raise BindingMutationError("TS_BINDING_EXECUTION_BLOCKED", details=[{"reason": str(error)}]) from error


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

    @app.get("/api/scenarios/{scenario_id}/mesa/inputs/{object_id}/{signal_key}/real-layers", response_model=RealLayers)
    def read(scenario_id: int, object_id: int, signal_key: str, case_id: int, variant_id: int,
             range_start: str | None = None, range_end: str | None = None):
        with store._lock:
            return translated(lambda: read_layers(store, scenario_id=scenario_id, case_id=case_id,
                variant_id=variant_id, object_id=object_id, signal_key=signal_key,
                range_start=range_start, range_end=range_end))

    @app.post("/api/scenarios/{scenario_id}/mesa/inputs/{object_id}/{signal_key}/real-layers", response_model=RealLayers, status_code=201)
    def save(scenario_id: int, object_id: int, signal_key: str, payload: RealLayerRequest, request: Request):
        actor = getattr(request.state, "current_user", None) or {"email": "internal_analyst"}
        return translated(lambda: save_layers(store, scenario_id=scenario_id, object_id=object_id,
            signal_key=signal_key, payload=payload, actor=actor["email"]))

    @app.get("/api/scenarios/{scenario_id}/mesa/inputs/{object_id}/{signal_key}/projected-layers", response_model=RealLayers)
    def read_projected(scenario_id: int, object_id: int, signal_key: str, case_id: int, variant_id: int,
                       range_start: str | None = None, range_end: str | None = None):
        with store._lock:
            return translated(lambda: read_layers(store, scenario_id=scenario_id, case_id=case_id,
                variant_id=variant_id, object_id=object_id, signal_key=signal_key,
                range_start=range_start, range_end=range_end, data_class="forecast"))

    @app.post("/api/scenarios/{scenario_id}/mesa/inputs/{object_id}/{signal_key}/projected-layers", response_model=RealLayers, status_code=201)
    def save_projected(scenario_id: int, object_id: int, signal_key: str, payload: RealLayerRequest, request: Request):
        actor = getattr(request.state, "current_user", None) or {"email": "internal_analyst"}
        return translated(lambda: save_layers(store, scenario_id=scenario_id, object_id=object_id,
            signal_key=signal_key, payload=payload, actor=actor["email"], data_class="forecast"))
