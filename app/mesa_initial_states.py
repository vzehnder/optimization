"""Real initial states at an exact instant, owned by an input variant."""
from copy import deepcopy
from datetime import datetime, timezone
import uuid
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from app.mesa_real_layers import instant, identity
from app.mesa_excel_inputs import ExcelInputs, SHEET_NAMES
from app.reservoir_curves import ELEVATION, VOLUME, reservoir_curves
from app.mesa_measurements import measurement_detail, local_measurement_ids
from app.input_variants import canonical_variant_periods
from app.variant_revisions import ensure_revision, model_for_revision, fingerprint, VariantRevisionConflict, revisions, _record


class InitialState(BaseModel):
    object_id: int | None
    entity_id: str
    name: str
    signal_key: str
    unit: str
    at: str
    minimum: float
    maximum: float
    inherited_value: float | None
    original: float | None = None
    manual: float | None = None
    effective: float | None = None
    provenance: str = "missing"
    error: str = ""
    manual_revision_id: str | None = None
    manual_content_hash: str
    history: list[dict] = Field(default_factory=list)
    source: dict | None = None
    candidates: list[dict] = Field(default_factory=list)


class InitialStates(BaseModel):
    expected: str
    items: list[InitialState]


class InitialManualRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int = Field(gt=0)
    variant_id: int = Field(gt=0)
    at: str
    expected: str
    unit: str
    value: float | None = Field(strict=True, allow_inf_nan=False)
    reason: str = Field(min_length=1, max_length=1000)
    confirm: bool = False


class InitialSourceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    case_id: int = Field(gt=0)
    variant_id: int = Field(gt=0)
    at: str
    expected: str
    signal_id: int | None = Field(default=None, gt=0)
    timestamp_convention: Literal["period_start", "period_end"]
    confirm: bool = False


def state_targets(store, scenario_id, document, *, volume_from_elevation=False):
    objects = {(o["object_type_key"], o["object_key"]): o for o in store.list_linkable_objects(
        project_id=store.get_scenario(scenario_id)["project_id"])}
    targets = []
    for node in document.get("nodes", []):
        if node["type"] == "battery":
            targets.append((node, node, "component:battery", "initial_energy_mwh", "battery_energy_mwh", "MWh", "energy"))
        elif node["type"] == "hydro":
            targets.append((node, node, "component:hydro", "initial_storage_hm3", "reservoir_volume_hm3", "hm³", "storage"))
    for node in document.get("hydraulic_network", {}).get("nodes", []):
        if node["type"] == "reservoir":
            targets.append((node, node["reservoir"], "hydraulic_node", "initial_storage_hm3", "reservoir_volume_hm3", "hm³", "storage"))
    result = []
    for node, parameters, kind, field, signal_key, unit, prefix in targets:
        obj = objects.get((kind, node["id"]))
        if obj is None and not (volume_from_elevation and signal_key == VOLUME):
            raise ValueError(f"El activo {node['id']} no tiene identidad vinculable en el caso.")
        result.append(({"object_id": obj["id"] if obj else None, "entity_id": node["id"], "entity_type": kind,
            "name": node.get("display_name") or node.get("name") or (obj["display_name"] if obj else node["id"]),
            "signal_key": signal_key, "unit": unit,
            "minimum": parameters[f"{prefix}_min_{'mwh' if prefix == 'energy' else 'hm3'}"],
            "maximum": parameters[f"{prefix}_max_{'mwh' if prefix == 'energy' else 'hm3'}"],
            "inherited_value": parameters.get(field)}, parameters, field))
    return result


def limit_error(state, value):
    if value is not None and not state["minimum"] <= value <= state["maximum"]:
        return (f"Estado inicial {state['entity_id']} / {state['signal_key']} fuera de límites: "
                f"{state['minimum']}–{state['maximum']} {state['unit']}.")
    return ""


def state_source(store, scenario_id, target, signal_id, convention=None):
    detail = measurement_detail(store, scenario_id, target["object_id"], signal_id)
    source_set = store.read_canonical_set(detail["set"]["id"])
    project_id = store.get_scenario(scenario_id)["project_id"]
    if ((detail["owner"]["project_id"] != project_id and detail["set"]["visibility_scope"] != "global")
            or source_set.get("owner_linkable_object_id") not in (None, target["object_id"])):
        raise KeyError("La medición no pertenece al contexto autorizado.")
    contract = detail["contract"]
    energy = target["signal_key"] == "battery_energy_mwh"
    if (contract["semantic_type"]["key"] != ("stored_energy" if energy else "reservoir_volume")
            or contract["unit"]["key"] != ("mwh" if energy else "hm3")
            or contract["data_class"]["key"] != "real" or contract["aggregation"] != "last"
            or contract["signal_role"] != "input"
            or detail["identity"]["status"] != "active" or detail["set"]["status"] == "archived"
            or any(contract[k]["status"] != "active" for k in ("semantic_type", "unit", "data_class"))):
        raise ValueError("El estado requiere una medición real compatible de energía/volumen, unidad exacta y muestra de estado (last), sin promedios ni proyecciones.")
    revision = store.read_canonical_revision(detail["current_revision"]["id"])
    if convention is not None and revision["timestamp_convention"] != convention:
        raise VariantRevisionConflict("La convención temporal de la medición cambió; confirma inicio o fin de período.")
    actual = store._stream_canonical_content_hash(revision_id=revision["id"], revision_timezone=revision["timezone"],
        timestamp_convention=revision["timestamp_convention"], data_class_key=revision["data_class_key"])
    if revision["state"] != "sealed" or actual.removeprefix("sha256:") != revision["content_hash"].removeprefix("sha256:"):
        raise VariantRevisionConflict("La medición no está sellada o su huella cambió.")
    return {"signal_id": signal_id, "time_series_set_id": detail["set"]["id"],
        "source_signal_key": detail["identity"]["series_key"], "name": detail["identity"]["display_name"],
        "revision_id": revision["id"], "content_hash": revision["content_hash"],
        "timezone": revision["timezone"], "timestamp_convention": revision["timestamp_convention"]}, revision


def state_candidates(store, scenario_id, target):
    result, cursor = [], None
    while True:
        page = store.read_catalog_page(limit=200, cursor=cursor, filters={"data_class_key": ["real"],
            "semantic_type_key": ["stored_energy" if target["signal_key"] == "battery_energy_mwh" else "reservoir_volume"]})
        for item in page["items"]:
            try:
                source, _ = state_source(store, scenario_id, target, item["signal_id"])
                result.append(source)
            except (KeyError, ValueError):
                continue
        cursor = page["page"]["next_cursor"]
        if not cursor:
            break
    for signal_id in local_measurement_ids(store, scenario_id, target["object_id"]):
        try:
            result.append(state_source(store, scenario_id, target, signal_id)[0])
        except (KeyError, ValueError):
            continue
    return result


def read_states(store, scenario_id, case_id, variant_id, at, *, include_candidates=False, document=None):
    if store.get_or_create_case_for_scenario(scenario_id)["id"] != case_id:
        raise KeyError("El caso no pertenece al escenario.")
    store.get_case_input_variant_for_case(case_id, variant_id)
    revision = ensure_revision(store, scenario_id, variant_id)
    timestamp = instant(at).isoformat()
    dataset = revision["configuration"].get("excel_inputs")
    excel = ExcelInputs(store, dataset, revision["configuration"].get("table_adjustments")) if dataset else None
    items = []
    if document is None:
        document = model_for_revision(store, revision)
    derived = bool(excel and excel.volume_from_elevation)
    curves = reservoir_curves(document) if derived else {}
    for target, _, _ in state_targets(store, scenario_id, document, volume_from_elevation=derived):
        kind = target.pop("entity_type")
        if derived and target["signal_key"] == VOLUME:
            level = excel.sample_at(kind, target["entity_id"], ELEVATION, instant(at))
            volume = None
            local = instant(at).astimezone(excel.zone).isoformat()
            error = f"Falta Cota de embalse de {target['entity_id']} al inicio {local} ({excel.zone.key})."
            if level is not None:
                try:
                    volume = curves[(kind, target["entity_id"])].volume(level)
                    error = limit_error(target, volume)
                except ValueError as exc:
                    error = f"{target['entity_id']}: {exc}"
            raw = excel.sample_at(kind, target["entity_id"], ELEVATION, instant(at), original=True)
            correction = excel.manual_at(kind, target["entity_id"], ELEVATION, instant(at))
            original_volume = curves[(kind, target["entity_id"])].volume(raw) if raw is not None else None
            items.append({**target, "at": timestamp, "original": original_volume, "effective": volume,
                "manual": volume if correction is not None else None, "provenance": "excel_elevation", "error": error,
                "manual_content_hash": fingerprint({timestamp: correction} if correction is not None else {}),
                "source": {"signal_key": ELEVATION, "value": level, "original": raw, "manual": correction,
                           "unit": "m", "dataset_variant_id": excel.variant_id, "origin": excel.source}})
            continue
        key = identity(target["object_id"], target["signal_key"])
        manual = revision["configuration"].get("real_adjustments", {}).get(key, {})
        points = manual.get("points", {})
        value = points.get(timestamp)
        source, original, source_error = None, None, ""
        selected = revision["configuration"].get("initial_state_sources", {}).get(key)
        origin = "original"
        if selected and not (excel and excel.source == "postgresql"):
            try:
                source, observed = state_source(store, scenario_id, target, selected["signal_id"], selected["timestamp_convention"])
                boundary = "timestamp_start" if source["timestamp_convention"] == "period_start" else "timestamp_end"
                matches = [v for p, v in zip(canonical_variant_periods(observed), observed["values"][source["source_signal_key"]])
                           if instant(p[boundary]).isoformat() == timestamp]
                if len(matches) > 1:
                    raise ValueError("La medición tiene más de un estado para el mismo instante.")
                original = matches[0] if matches else None
            except (ValueError, KeyError) as error:
                source_error = f"{target['entity_id']} / {target['signal_key']}: {error}"
                source = {**selected, "error": source_error}
        elif excel:
            original = excel.sample_at(kind, target["entity_id"], target["signal_key"], instant(at), original=True)
            origin = excel.source
            if origin == "postgresql":
                source = {"origin": origin}
        if excel:
            table_value = excel.manual_at(kind, target["entity_id"], target["signal_key"], instant(at))
            if table_value is not None:
                value = table_value
        effective = value if value is not None else original
        missing = f"Falta estado inicial real: {target['entity_id']} / {target['signal_key']} en {timestamp}."
        if excel and not selected:
            local = instant(at).astimezone(excel.zone).isoformat()
            missing = f"Falta {SHEET_NAMES[target['signal_key']]} de {target['entity_id']} al inicio {local} ({excel.zone.key})."
        history, seen = [], set()
        for item in revisions(store, variant_id):
            change = item["configuration"].get("real_adjustments", {}).get(key)
            if change and change["token"] not in seen:
                seen.add(change["token"])
                history.append({"revision_id": f"{variant_id}:{change['token']}",
                    **{k: change[k] for k in ("created_at", "created_by", "reason", "changes")}})
        items.append({**target, "at": timestamp, "original": original, "manual": value, "effective": effective,
            "provenance": "manual" if value is not None else origin if original is not None else "missing",
            "error": source_error or limit_error(target, effective) or ("" if effective is not None else missing),
            "manual_revision_id": f"{variant_id}:{manual['token']}" if manual else None,
            "manual_content_hash": fingerprint(points), "history": history, "source": source})
    expected = fingerprint({"revision": revision["id"], "items": items})
    if include_candidates:
        for state in items:
            if state["provenance"] != "excel_elevation" and (state["source"] or {}).get("origin") != "postgresql":
                state["candidates"] = state_candidates(store, scenario_id, state)
    return {"expected": expected, "items": items}


def save_source(store, scenario_id, object_id, signal_key, payload, actor):
    with store._lock, store._run_materialization_transaction():
        store._lock_canonical_run_inputs(variant_id=payload.variant_id)
        current = read_states(store, scenario_id, payload.case_id, payload.variant_id, payload.at)
        if current["expected"] != payload.expected:
            raise VariantRevisionConflict("La medición o la variante cambió. Recarga antes de guardar.")
        state = next((s for s in current["items"] if s["object_id"] == object_id and s["signal_key"] == signal_key), None)
        if state is None:
            raise KeyError("El estado no pertenece al caso y variante.")
        if (state["source"] or {}).get("origin") == "postgresql":
            raise ValueError("La fuente de esta serie se configura en Datos de Producción.")
        if state["provenance"] == "excel_elevation":
            raise ValueError("El volumen se calcula desde la hoja Cota de embalse de la variante Excel.")
        if not payload.confirm:
            raise ValueError("Confirma la medición y su convención temporal.")
        source = state_source(store, scenario_id, state, payload.signal_id, payload.timestamp_convention)[0] if payload.signal_id else None
        if source:
            store._lock_canonical_set(source["time_series_set_id"])
            source = state_source(store, scenario_id, state, payload.signal_id, payload.timestamp_convention)[0]
        revision = ensure_revision(store, scenario_id, payload.variant_id)
        config = deepcopy(revision["configuration"])
        config.setdefault("initial_state_sources", {})[identity(object_id, signal_key)] = source
        _record(store, payload.variant_id, config, actor, revision)
        return read_states(store, scenario_id, payload.case_id, payload.variant_id, payload.at, include_candidates=True)


def save_manual(store, scenario_id, object_id, signal_key, payload, actor):
    with store._lock, store._run_materialization_transaction():
        store._lock_canonical_run_inputs(variant_id=payload.variant_id)
        current = read_states(store, scenario_id, payload.case_id, payload.variant_id, payload.at)
        if current["expected"] != payload.expected:
            raise VariantRevisionConflict("La medición o la variante cambió. Recarga antes de guardar.")
        state = next((s for s in current["items"] if s["object_id"] == object_id and s["signal_key"] == signal_key), None)
        if state is None:
            raise KeyError("El estado no pertenece al caso y variante.")
        if state["provenance"] == "excel_elevation":
            raise ValueError("El volumen se calcula desde la hoja Cota de embalse de la variante Excel.")
        if payload.unit != state["unit"] or not payload.confirm or not payload.reason.strip():
            raise ValueError("Conserva la unidad, confirma el ajuste e indica su motivo.")
        if error := limit_error(state, payload.value):
            raise ValueError(error)
        revision = ensure_revision(store, scenario_id, payload.variant_id)
        config = deepcopy(revision["configuration"])
        key = identity(object_id, signal_key)
        previous = config.get("real_adjustments", {}).get(key, {})
        points = deepcopy(previous.get("points", {}))
        at = instant(payload.at).isoformat()
        if payload.value is None:
            points.pop(at, None)
        else:
            points[at] = payload.value
        if points != previous.get("points", {}):
            config.setdefault("real_adjustments", {})[key] = {"points": points, "token": uuid.uuid4().hex,
                "created_at": datetime.now(timezone.utc).isoformat(), "created_by": actor,
                "reason": payload.reason.strip(), "changes": [{"at": at, "value": payload.value}]}
            _record(store, payload.variant_id, config, actor, revision)
        return read_states(store, scenario_id, payload.case_id, payload.variant_id, payload.at, include_candidates=True)


def apply_initial_states(store, scenario_id, variant_id, document, at):
    case_id = store.get_or_create_case_for_scenario(scenario_id)["id"]
    states = read_states(store, scenario_id, case_id, variant_id, at, document=document)["items"]
    errors = [state["error"] for state in states if state["error"]]
    if errors:
        raise ValueError(" ".join(errors))
    derived = any(state["provenance"] == "excel_elevation" for state in states)
    targets = state_targets(store, scenario_id, document, volume_from_elevation=derived)
    for (_, parameters, field), state in zip(targets, states, strict=True):
        parameters[field] = state["effective"]
    return states


def uses_initial_states(store, variant_id):
    """Legacy workflows adopt the real-state contract once configured or operational."""
    from app.variant_revisions import current
    from app.mesa_modes import operating_mode
    revision = current(store, variant_id)
    config = revision["configuration"] if revision else {}
    return (config.get("excel_inputs", {}).get("reservoir_input") == ELEVATION or "initial_state_sources" in config or any(
        key.endswith((":battery_energy_mwh", ":reservoir_volume_hm3")) for key in config.get("real_adjustments", {}))
        or operating_mode(store, store.get_case_input_variant(variant_id)["case_id"], variant_id) == "production")


def apply_configured_states(store, scenario_id, variant_id, document, at):
    if not uses_initial_states(store, variant_id):
        return []
    from app.input_variants import InputVariantRangeError
    try:
        return apply_initial_states(store, scenario_id, variant_id, document, at)
    except (KeyError, ValueError) as error:
        raise InputVariantRangeError(str(error)) from error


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

    @app.get("/api/scenarios/{scenario_id}/mesa/initial-states", response_model=InitialStates)
    def read(scenario_id: int, case_id: int, variant_id: int, at: str, timezone: str | None = None):
        def query():
            from app.mesa_execution import local_datetime
            timestamp = local_datetime(at, ZoneInfo(timezone)).isoformat() if timezone else at
            return read_states(store, scenario_id, case_id, variant_id, timestamp, include_candidates=True)
        with store._lock:
            return translated(query)

    @app.post("/api/scenarios/{scenario_id}/mesa/initial-states/{object_id}/{signal_key}/manual", response_model=InitialStates, status_code=201)
    def manual(scenario_id: int, object_id: int, signal_key: str, payload: InitialManualRequest, request: Request):
        actor = getattr(request.state, "current_user", None) or {"email": "internal_analyst"}
        return translated(lambda: save_manual(store, scenario_id, object_id, signal_key, payload, actor["email"]))

    @app.post("/api/scenarios/{scenario_id}/mesa/initial-states/{object_id}/{signal_key}/source", response_model=InitialStates, status_code=201)
    def source(scenario_id: int, object_id: int, signal_key: str, payload: InitialSourceRequest, request: Request):
        actor = getattr(request.state, "current_user", None) or {"email": "internal_analyst"}
        return translated(lambda: save_source(store, scenario_id, object_id, signal_key, payload, actor["email"]))
