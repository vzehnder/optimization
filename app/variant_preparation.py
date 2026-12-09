"""Resolve saved variant inputs for both mesa previews and executable documents."""
from copy import deepcopy
from datetime import timedelta
import math

from app.hydraulic_simulation import _instant, _resample
from app.mesa_excel_inputs import ExcelInputs, SHEET_NAMES, configured_hydraulic_flows
from app.input_variants import canonical_variant_periods, materialize_variant_time_series, resolve_bound_signal_series
from app.required_signals import discover_required_signals, evaluate_variant_completeness, MissingRequiredSignalsError
from app.variant_revisions import VariantRevisionConflict, model_for_revision, fingerprint


def source_for_reference(store, scenario_id, variant_id, ref, *, apply_adjustments=True):
    from app.mesa_real_layers import is_layered_reference, effective_source
    from app.variant_revisions import current
    saved = current(store, variant_id)
    if is_layered_reference(store, ref, saved):
        return effective_source(store, scenario_id, variant_id, ref)
    label = f"{ref.get('entity_id') or 'sistema'} / {ref['signal_key']}"
    if ref["mode"] == "canonical":
        binding = store.read_case_binding(scenario_id=scenario_id, variant_id=variant_id, binding_id=ref["binding_id"])
        if (binding["status"] != "active" or binding["state"] not in {"valid_current", "valid_pinned"}
                or binding["set_revision_id"] != ref["set_revision_id"] or binding["bound_content_hash"] != ref["content_hash"]):
            raise VariantRevisionConflict(f"Entrada {label}: vínculo incompleto o desactualizado ({binding['state']}). Revisa Datos y vuelve a validar.")
        revision = store.read_canonical_revision(ref["set_revision_id"])
        actual_hash = store._stream_canonical_content_hash(revision_id=revision["id"], revision_timezone=revision["timezone"],
            timestamp_convention=revision["timestamp_convention"], data_class_key=revision["data_class_key"])
        if revision["state"] != "sealed" or actual_hash.removeprefix("sha256:") != ref["content_hash"].removeprefix("sha256:"):
            raise VariantRevisionConflict(f"Entrada {label}: la revisión no está sellada o su huella cambió.")
        values = revision["values"].get(ref["source_signal_key"], [])
        if len(values) != len(revision["periods"]):
            raise ValueError(f"Entrada {label}: faltan valores en la revisión elegida.")
        source = {"id": ref["time_series_set_id"], "periods": canonical_variant_periods(revision), "timezone": revision["timezone"],
            "values": [{"period_index": p["period_index"], "signal_key": ref["signal_key"], "value_numeric": v}
                for p, v in zip(revision["periods"], values)]}
        provenance = {**ref, "revision_number": revision["revision_number"], "timezone": revision["timezone"],
                      "data_class_key": revision["data_class_key"]}
    elif ref["mode"] == "legacy":
        project_id = store.get_scenario(scenario_id)["project_id"]
        live = store.get_time_series_set(project_id, ref["time_series_set_id"])
        if (live["content_hash"] != ref["content_hash"] or live["revision_number"] != ref["revision_number"]
                or store.evaluate_time_series_set_staleness(project_id, live["id"])["stale"]):
            raise VariantRevisionConflict(f"Entrada {label}: la fuente cambió o está desactualizada. Actualiza el vínculo y guarda una revisión.")
        source = deepcopy(ref["snapshot"])
        provenance = {key: value for key, value in ref.items() if key != "snapshot"}
        provenance["timezone"] = source["timezone"]
        provenance["data_class_key"] = source.get("data_kind")
    else:
        raise ValueError(f"Entrada {label}: modo de fuente desconocido.")
    from app.mesa_table_adjustments import reference_key, interval_key
    changes = (saved or {}).get("configuration", {}).get("table_adjustments", {}).get(reference_key(ref), {})
    if changes and apply_adjustments:
        by_period = {p["period_index"]: interval_key(p["timestamp_start"], p["timestamp_end"]) for p in source["periods"]}
        for value in source["values"]:
            key = by_period[value["period_index"]]
            if value["signal_key"] == ref["signal_key"] and key in changes:
                value["value_numeric"] = changes[key]
        provenance["table_adjustments"] = changes
    return source, provenance


def electrical_excel_periods(excel, document, start, end, zone, resolution):
    if zone != excel.zone.key:
        raise ValueError(f"La zona de las entradas del Excel es {excel.zone.key}.")
    lower, upper = _instant(start), _instant(end)
    if (resolution != excel.step.total_seconds() / 3600 or (lower - excel.start) % excel.step
            or (upper - lower) % excel.step):
        raise ValueError("El período y la resolución deben coincidir con los intervalos de la plantilla.")
    resolved, provenance = {}, []
    # Electrical v1/v2 use one market price per direction across all grid connections.
    first_grid = {}
    separate = any(kind == "grid" and signal in {"import_price_usd_per_mwh", "export_price_usd_per_mwh"}
                   for kind, _, signal in excel.columns)
    for req in discover_required_signals(document, separate_grid_prices=separate):
        kind, entity, signal = req.entity_type, req.entity_id, req.signal_key
        rows = excel.rows(kind, entity, signal, lower, upper)
        provenance.append(excel.lineage(kind, entity, signal))
        if kind == "grid" and signal in first_grid:
            other = first_grid[signal]
            for row, saved in zip(rows, resolved[(signal, kind, other)], strict=True):
                if row["value"] != saved[signal]:
                    at = _instant(row["timestamp"]).astimezone(excel.zone).isoformat()
                    raise ValueError(f"{SHEET_NAMES[signal]} difiere entre {other} y {entity} en {at} "
                                     f"({zone}). El modelo eléctrico requiere un precio común por intervalo.")
            continue
        if kind == "grid":
            first_grid[signal] = entity
        resolved[(signal, kind, entity)] = [
            {"timestamp": row["timestamp"], "duration_hours": resolution, signal: row["value"]} for row in rows]
    return materialize_variant_time_series(resolved), provenance


def electrical_document(store, scenario_id, variant_id, revision, start, end, zone, resolution):
    from app.mesa_modes import operating_mode
    production = operating_mode(store, store.get_case_input_variant(variant_id)["case_id"], variant_id) == "production"
    document = model_for_revision(store, revision)
    if dataset := revision["configuration"].get("excel_inputs"):
        document["time_series"], provenance = electrical_excel_periods(
            ExcelInputs(store, dataset, revision["configuration"].get("table_adjustments")), document, start, end, zone, resolution)
        return document, provenance
    refs = revision["configuration"]["series_references"]
    required = discover_required_signals(document, separate_grid_prices=any(r["mode"] == "canonical" for r in refs))
    missing = [status for status in evaluate_variant_completeness(required, refs) if not status.bound]
    if missing:
        raise MissingRequiredSignalsError(missing)
    resolved, provenance = {}, []
    for ref in refs:
        source, lineage = source_for_reference(store, scenario_id, variant_id, ref)
        if source["timezone"] != zone:
            raise ValueError(f"La zona de las entradas es {source['timezone']}. Usa esa zona; no se reinterpretan las horas del modelo.")
        try:
            resolved[(ref["signal_key"], ref.get("entity_type"), ref.get("entity_id"))] = resolve_bound_signal_series(
                source, ref["signal_key"], start, end, utc_timestamps=production)
        except ValueError as error:
            raise ValueError(f"Entrada {ref.get('entity_id') or 'sistema'} / {ref['signal_key']}: {error}") from error
        provenance.append({**lineage, "validated_range": {"start": start, "end": end}})
    document["time_series"] = materialize_variant_time_series(resolved)
    if any(p["duration_hours"] != resolution for p in document["time_series"]):
        raise ValueError("La resolución debe coincidir con cada intervalo de entrada; no se aplica remuestreo.")
    return document, provenance


def hydraulic_document(store, scenario_id, variant_id, revision, payload):
    document = model_for_revision(store, revision)
    if document.get("schema_version") != "bess_system_dispatch.v3":
        raise ValueError("La variante requiere una red hidráulica v3 como base.")
    params = revision["configuration"]["parameters"]
    objective = params.get("objective", document.get("hydraulic_objective", "energy"))
    start, end = _instant(payload.range_start), _instant(payload.range_end)
    step = timedelta(hours=payload.resolution_hours)
    if step.total_seconds() <= 0 or end <= start:
        raise ValueError("El período y la resolución deben ser positivos.")
    count = (end - start) / step
    if not math.isclose(count, round(count), abs_tol=1e-8) or not 1 <= count <= 100000:
        raise ValueError("El período debe contener entre 1 y 100000 pasos completos de la resolución seleccionada.")
    periods = [{"timestamp": (start + i * step).isoformat(), "duration_hours": payload.resolution_hours, "natural_inflow_m3s": {}}
        for i in range(round(count))]
    provenance, seen = [], set()
    plants = {p["id"] for p in document["hydraulic_network"].get("plants", [])
              if not p.get("non_modeled", False) and p.get("units")}
    required = {(field, entity) for field in ("natural_inflow_m3s", "minimum_flow_m3s")
        for p in document["time_series"] for entity in p.get(field, {})}
    required.update((r.signal_key, r.entity_id) for r in discover_required_signals(document)
                    if r.entity_type in {"hydraulic_node", "hydraulic_reach"})
    references = revision["configuration"]["series_references"]
    dataset = revision["configuration"].get("excel_inputs")
    if dataset:
        excel = ExcelInputs(store, dataset, revision["configuration"].get("table_adjustments"))
        targets = {(r.entity_type, r.entity_id, r.signal_key) for r in discover_required_signals(document)}
        targets.update(configured_hydraulic_flows(document, dataset["columns"]))
        for field, entity in required:
            targets.add(("hydraulic_node" if field == "natural_inflow_m3s" else "hydraulic_reach", entity, field))
        references = [{"mode": "excel", "entity_type": kind, "entity_id": entity, "signal_key": signal}
                      for kind, entity, signal in sorted(targets)]
    price_refs = [r for r in references if r["signal_key"] in {"price_usd_per_mwh", "export_price_usd_per_mwh"}]
    scoped_prices = not price_refs or any(r.get("entity_type") == "hydraulic_plant" for r in price_refs)
    for ref in references:
        key, entity = ref["signal_key"], ref.get("entity_id")
        if key in {"price_usd_per_mwh", "export_price_usd_per_mwh"}:
            if objective != "market_value":
                continue
            if ref.get("entity_type") == "hydraulic_plant":
                field = "plant_price_usd_per_mwh"
                if entity not in plants:
                    raise ValueError(f"CMg de {entity}: la central no pertenece a la base ejecutable de esta variante.")
            else:
                if scoped_prices:
                    continue  # A per-plant configuration must be complete on its own.
                field, entity = "price_usd_per_mwh", None
        elif key in {"natural_inflow_m3s", "hydro_inflow_m3s", "minimum_flow_m3s"}:
            field = "natural_inflow_m3s" if key == "hydro_inflow_m3s" else key
        else:
            raise ValueError(f"Entrada {entity or 'sistema'} / {key}: señal incompatible con la red hidráulica.")
        identity = (field, entity if field != "price_usd_per_mwh" else None)
        collection = "nodes" if field == "natural_inflow_m3s" else "reaches"
        if field not in {"price_usd_per_mwh", "plant_price_usd_per_mwh"} and entity not in {n["id"] for n in document["hydraulic_network"].get(collection, [])}:
            raise ValueError(f"Entrada {entity} / {key}: el objeto no pertenece a la base de esta variante.")
        if identity in seen:
            raise ValueError(f"Entrada {entity or 'sistema'} / {key}: hay más de un vínculo para la señal.")
        seen.add(identity)
        if ref["mode"] == "excel":
            rows = excel.rows(ref["entity_type"], entity, key, start, end)
            lineage = excel.lineage(ref["entity_type"], entity, key)
        elif ref["mode"] == "inherit":
            try:
                rows = [{**p, "value": inherited_value(p, field, entity)} for p in document["time_series"]]
            except KeyError as error:
                raise ValueError(f"Entrada {entity or 'sistema'} / {key}: faltan valores heredados de la base.") from error
            from app.mesa_table_adjustments import reference_key, interval_key
            changes = revision["configuration"].get("table_adjustments", {}).get(reference_key(ref), {})
            if changes:
                for row in rows:
                    left = _instant(row["timestamp"])
                    period_key = interval_key(left.isoformat(), (left + timedelta(hours=row["duration_hours"])).isoformat())
                    row["value"] = changes.get(period_key, row["value"])
            lineage = {**ref, "source_scenario_version_id": revision["configuration"]["base_scenario_version_id"],
                "content_hash": fingerprint(rows), "timezone": "UTC"}
        else:
            source, lineage = source_for_reference(store, scenario_id, variant_id, ref)
            values = {v["period_index"]: v["value_numeric"] for v in source["values"] if v["signal_key"] == key}
            rows = []
            for period in source["periods"]:
                if _instant(period["timestamp_start"]) >= end or _instant(period["timestamp_end"]) <= start:
                    continue
                if period["period_index"] not in values:
                    raise ValueError(f"Entrada {entity or 'sistema'} / {key}: falta el intervalo {period['timestamp_start']} / {period['timestamp_end']}.")
                rows.append({"timestamp": period["timestamp_start"], "duration_hours": period["duration_hours"],
                             "value": values[period["period_index"]]})
        try:
            values = _resample(rows, start, end, step, maximum=field == "minimum_flow_m3s")
        except ValueError as error:
            raise ValueError(f"Entrada {entity or 'sistema'} / {key}: {error}") from error
        if "input_selection" in lineage:
            lineage["input_selection"]["transformation"] = "minimum_flow_max" if field == "minimum_flow_m3s" else "duration_weighted_mean; finer_steps_constant"
            lineage["input_selection"]["resolution_hours"] = payload.resolution_hours
        for period, value in zip(periods, values):
            if field == "price_usd_per_mwh":
                period[field] = value
            else:
                period.setdefault(field, {})[entity] = value
        provenance.append({**lineage, "validated_range": {"start": start.isoformat(), "end": end.isoformat()}})
    if objective == "market_value":
        if scoped_prices:
            required.update(("plant_price_usd_per_mwh", plant) for plant in plants)
        else:
            required.add(("price_usd_per_mwh", None))
    missing = required - seen
    if missing:
        raise ValueError("Entradas sin vínculo ni herencia explícita: " + ", ".join(f"{entity or 'sistema'} / {field}" for field, entity in sorted(missing, key=str)))
    water = {n["id"]: n["reservoir"].get("terminal_water_value_usd_per_hm3", 0)
        for n in document["hydraulic_network"]["nodes"] if n["type"] == "reservoir"}
    if objective == "energy" and any(value > 0 for value in water.values()):
        raise ValueError("Para maximizar energía usa valores del agua iguales a cero; los valores en USD/hm³ requieren ingresos con CMg.")
    document["time_series"], document["hydraulic_objective"] = periods, objective
    metadata = {"objective": objective, "resolution_hours": payload.resolution_hours,
        "terminal_water_values_usd_per_hm3": water,
        "mip_rel_gap": document.get("solver", {}).get("options", {}).get("mip_rel_gap", 0.0001),
        "resampling": "duration_weighted_mean; minimum_flow_max; finer_steps_constant"}
    return document, provenance, metadata


def inherited_value(period, field, entity):
    if field == "plant_price_usd_per_mwh":
        if "plant_price_usd_per_mwh" in period:
            return period[field][entity]
        return period["price_usd_per_mwh"]  # Explicit inheritance from an older common-price base.
    return period[field][entity] if entity else period[field]


def plant_price_reference(references, plant_id):
    prices = [r for r in references if r["signal_key"] in {"price_usd_per_mwh", "export_price_usd_per_mwh"}]
    scoped = [r for r in prices if r.get("entity_type") == "hydraulic_plant"]
    return next((r for r in scoped if r.get("entity_id") == plant_id), None) if scoped else next(iter(prices), None)


def hydraulic_inventory(store, scenario_id, revision, live_items):
    """Project the same frozen topology and unsampled inputs shown by preparation."""
    document = model_for_revision(store, revision)
    network = document["hydraulic_network"]
    live = {item["technical_key"]: item for item in live_items}
    items = []
    for collection, kind, entity_type in (("nodes", "node", "hydraulic_node"), ("plants", "plant", "hydraulic_plant"),
            ("units", "unit", "hydraulic_unit"), ("reaches", "reach", "hydraulic_reach")):
        for entity in network.get(collection, []):
            item = {**live.get(entity["id"], {}), **deepcopy(entity),
                "technical_key": entity["id"], "display_name": entity.get("name", live.get(entity["id"], {}).get("display_name", entity["id"])),
                "component_type": entity["type"] if kind == "node" else kind, "entity_type": entity_type,
                "is_active": True, "base_entity_id": live.get(entity["id"], {}).get("base_entity_id"),
                "case_entity_id": live.get(entity["id"], {}).get("case_entity_id"),
                "from_node_key": entity.get("from_node"), "to_node_key": entity.get("to_node"),
                "intake_node_key": entity.get("intake_node"), "discharge_node_key": entity.get("discharge_node"),
                "parent_entity_id": entity.get("plant_id")}
            if kind == "plant":
                item["plant"] = deepcopy(entity)
                item["units"] = [{"technical_key": key} for key in entity.get("units", [])]
            if kind in {"node", "reach"}:
                key = "natural_inflow_m3s" if kind == "node" else "minimum_flow_m3s"
                ref = next((r for r in revision["configuration"]["series_references"] if r["signal_key"] == key and r.get("entity_id") == entity["id"]), None)
                item["variant_input"] = projected_series(store, scenario_id, revision, ref, document, key)
                if kind == "reach" and ref:
                    item["minimum_flow_series"] = True
            items.append(item)
    return items


def projected_series(store, scenario_id, revision, ref, document, key):
    from app.time_series_catalog import TIME_SERIES_SIGNAL_CATALOG
    series = {"signal_key": key, "name": {"natural_inflow_m3s": "Aporte natural", "minimum_flow_m3s": "Caudal mínimo"}.get(key, "CMg"),
        "unit": TIME_SERIES_SIGNAL_CATALOG[key].unit, "role": "input", "status": "unbound", "points": [],
        "message": "Entrada sin vínculo ni herencia explícita en la variante.", "timezone": "UTC"}
    if ref is None:
        return series
    if ref["mode"] == "inherit":
        entity = ref.get("entity_id")
        points = []
        for period in document["time_series"]:
            field = "plant_price_usd_per_mwh" if key == "price_usd_per_mwh" and ref.get("entity_type") == "hydraulic_plant" else key
            try:
                value = inherited_value(period, field, entity)
            except KeyError:
                value = None
            if value is None:
                return {**series, "status": "unavailable", "message": "La base no contiene todos los valores heredados."}
            start = _instant(period["timestamp"])
            points.append({"start": start.isoformat(), "end": (start + timedelta(hours=period["duration_hours"])).isoformat(), "value": value})
        return {**series, "status": "available", "message": "", "source": "inherited_base", "points": points}
    try:
        source, lineage = source_for_reference(store, scenario_id, revision["variant_id"], ref, apply_adjustments=False)
    except (ValueError, KeyError) as error:
        return {**series, "status": "unavailable", "message": str(error)}
    values = {v["period_index"]: v["value_numeric"] for v in source["values"] if v["signal_key"] == ref["signal_key"]}
    return {**series, "status": "available", "message": "", "source": "variant_revision", "timezone": source["timezone"],
        "data_class_key": lineage.get("data_class_key"),
        "revision_id": ref.get("set_revision_id"), "revision_number": lineage.get("revision_number"),
        "content_hash": ref["content_hash"], "time_series_set_id": ref["time_series_set_id"], "signal_id": ref.get("signal_id"),
        "binding_state": "valid_pinned" if ref.get("revision_mode") == "pinned" else "valid_current" if ref["mode"] == "canonical" else "legacy",
        "points": [{"start": p["timestamp_start"], "end": p["timestamp_end"], "value": values[p["period_index"]]}
                   for p in source["periods"] if p["period_index"] in values]}
