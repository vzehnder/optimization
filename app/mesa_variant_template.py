"""Editable Excel templates for the saved input variant selected in Datos."""
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from io import BytesIO
from zoneinfo import ZoneInfo

from fastapi import HTTPException, Query, Response
from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.utils import get_column_letter
from pydantic import BaseModel

from app.mesa_modes import production_for_case
from app.required_signals import discover_required_signals
from app.time_series_catalog import TIME_SERIES_SIGNAL_CATALOG
from app.time_series_ingestion import XLSX_MEDIA_TYPE
from app.variant_revisions import ensure_revision, model_for_revision


SHEET_NAMES = {
    "price_usd_per_mwh": "Precio",
    "import_price_usd_per_mwh": "Precio de compra",
    "export_price_usd_per_mwh": "Precio de venta",
    "load_demand_mw": "Demanda",
    "renewable_available_power_mw": "Potencia disponible",
    "hydro_inflow_m3s": "Aporte hidro",
    "natural_inflow_m3s": "Aporte natural",
    "minimum_flow_m3s": "Caudal mínimo",
    "reservoir_volume_hm3": "Volumen de embalse",
    "hydro_reservoir_elevation_masl": "Cota de embalse",
    "battery_energy_mwh": "Energía almacenada",
}


class VariantTemplateContext(BaseModel):
    scenario_id: int
    scenario_name: str
    variant_id: int
    variant_name: str
    revision_id: int
    timezone: str


@dataclass(frozen=True)
class TemplateColumn:
    entity_type: str
    entity_id: str
    name: str
    unit: str
    object_id: int | None


def template_context(store, scenario_id, variant_id):
    try:
        revision = ensure_revision(store, scenario_id, variant_id, require_model=True)
        variant = store.get_case_input_variant(variant_id)
        production = production_for_case(store, variant["case_id"])
        zones = set()
        if production:
            zones.add(production["timezone"])
        else:
            for ref in revision["configuration"]["series_references"]:
                if ref["mode"] == "legacy":
                    zones.add(ref["snapshot"]["timezone"])
                elif ref["mode"] == "canonical":
                    zones.add(store.read_canonical_revision(ref["set_revision_id"], with_values=False)["timezone"])
        context = {
            "scenario_id": scenario_id, "scenario_name": store.get_scenario(scenario_id)["name"],
            "variant_id": variant_id, "variant_name": variant["display_name"], "revision_id": revision["id"],
            "timezone": zones.pop() if len(zones) == 1 else "UTC",
        }
        return context, revision
    except KeyError as exc:
        raise HTTPException(404, "La variante no pertenece al escenario.") from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


def template_columns(store, scenario_id, revision):
    document = model_for_revision(store, revision)
    refs = revision["configuration"]["series_references"]
    separate_prices = (any(r["mode"] == "canonical" for r in refs)
                       or (not refs and store.read_time_series_c6_state()["cutover_active"]))
    requirements = discover_required_signals(document, separate_grid_prices=separate_prices)
    objects = store.list_linkable_objects(project_id=store.get_scenario(scenario_id)["project_id"], include_archived=True)
    by_key = {(o["object_type_key"], o["object_key"]): o for o in objects}
    by_id = {o["id"]: o for o in objects}
    bound_ids = {(r.get("entity_type"), r.get("entity_id"), r["signal_key"]): r["linkable_object_id"]
                 for r in refs if r.get("linkable_object_id") is not None}
    columns = defaultdict(list)

    def add(signal, kind, entity, unit):
        scope = (None, None) if kind == "grid" else (kind, entity)
        object_key = ("global:system", "system") if kind == "grid" else (kind, entity)
        linked_id = bound_ids.get((*scope, signal))
        obj = by_id.get(linked_id, {}) if linked_id is not None else by_key.get(object_key, {})
        columns[signal].append(TemplateColumn(kind, entity, obj.get("display_name") or entity,
                                               unit, linked_id or obj.get("id")))

    inputs = {}
    for req in requirements:
        signals = [req.signal_key]
        if req.entity_type == "grid" and not separate_prices:
            signals = [r["signal_key"] for r in refs if r["signal_key"] in req.candidate_signal_keys
                       and r.get("entity_id") in (None, req.entity_id)] or signals
        for signal in signals:
            inputs[(signal, req.entity_type, req.entity_id)] = None
    network = document.get("hydraulic_network", {})
    flow_targets = {
        "natural_inflow_m3s": ("hydraulic_node", {n["id"] for n in network.get("nodes", [])}),
        "minimum_flow_m3s": ("hydraulic_reach", {r["id"] for r in network.get("reaches", [])}),
    }
    for ref in refs:
        signal = ref["signal_key"]
        if signal in flow_targets:
            kind, entities = flow_targets[signal]
            if ref["entity_id"] in entities:
                inputs[(signal, kind, ref["entity_id"])] = None
    for signal, kind, entity in inputs:
        add(signal, kind, entity, TIME_SERIES_SIGNAL_CATALOG[signal].unit)
    for node in document.get("nodes", []):
        if node["type"] == "battery":
            add("battery_energy_mwh", "component:battery", node["id"], "MWh")
    reservoirs = [("component:hydro", n["id"]) for n in document.get("nodes", []) if n["type"] == "hydro"]
    reservoirs.extend(("hydraulic_node", n["id"]) for n in document.get("hydraulic_network", {}).get("nodes", [])
                      if n["type"] == "reservoir")
    for kind, entity in reservoirs:
        add("reservoir_volume_hm3", kind, entity, "hm³")
        add("hydro_reservoir_elevation_masl", kind, entity, "m")
    if not columns:
        raise ValueError("El modelo guardado no contiene series de entrada para la plantilla.")
    return columns


def append_labels(sheet, values):
    cells = []
    for value in values:
        cell = WriteOnlyCell(sheet, value=value)
        if isinstance(value, str):
            cell.data_type = "s"
        cells.append(cell)
    sheet.append(cells)


def clean_workbook(context, columns, start_date, end_date, resolution_minutes):
    if end_date < start_date:
        raise ValueError("La fecha de término debe ser igual o posterior a la fecha de inicio.")
    zone = ZoneInfo(context["timezone"])
    try:
        start = datetime.combine(start_date, time.min, zone).astimezone(timezone.utc)
        end = datetime.combine(end_date + timedelta(days=1), time.min, zone).astimezone(timezone.utc)
    except OverflowError as exc:
        raise ValueError("Elige fechas que permitan representar el fin del último día local.") from exc
    count, remainder = divmod(int((end - start).total_seconds()), resolution_minutes * 60)
    if count <= 0 or remainder:
        raise ValueError("El rango debe contener pasos completos de la resolución elegida.")
    if count > 1048575:
        raise ValueError("El período supera el límite de filas de Excel. Acorta el rango o aumenta la resolución.")
    if any(len(entries) > 16383 for entries in columns.values()):
        raise ValueError("Los componentes superan el límite de columnas por hoja de Excel.")
    step = timedelta(minutes=resolution_minutes)
    workbook = Workbook(write_only=True)
    manifest = workbook.create_sheet("Referencia")
    manifest.sheet_state = "hidden"
    for key, value in {**context, "start_date": start_date.isoformat(), "end_date": end_date.isoformat(),
                       "resolution_minutes": resolution_minutes}.items():
        append_labels(manifest, [key, value])
    manifest.append(["hoja", "columna", "tipo_objeto", "objeto", "serie", "unidad", "linkable_object_id"])
    for signal, entries in columns.items():
        sheet = workbook.create_sheet(SHEET_NAMES[signal])
        sheet.freeze_panes = "B2"
        sheet.column_dimensions["A"].width = 32
        headers = ["Inicio del intervalo"]
        for index, entry in enumerate(entries, start=2):
            column = get_column_letter(index)
            header = f"{entry.name} [{entry.entity_id}] ({entry.unit})"
            headers.append(header)
            sheet.column_dimensions[column].width = min(70, len(header) + 3)
            append_labels(manifest, [sheet.title, column, entry.entity_type, entry.entity_id,
                                     signal, entry.unit, entry.object_id])
        append_labels(sheet, headers)
        for i in range(count):
            sheet.append([(start + i * step).astimezone(zone).isoformat()])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def register_routes(app, store):
    path = "/api/scenarios/{scenario_id}/case/variants/{variant_id}/excel-template"

    @app.get(path, response_model=VariantTemplateContext)
    def context(scenario_id: int, variant_id: int):
        with store._lock:
            return template_context(store, scenario_id, variant_id)[0]

    @app.get(path + "/download", response_class=Response, responses={
        200: {"content": {XLSX_MEDIA_TYPE: {"schema": {"type": "string", "format": "binary"}}}}})
    def download(scenario_id: int, variant_id: int, revision_id: int, start_date: date, end_date: date,
                 resolution_minutes: int = Query(gt=0)):
        try:
            with store._lock:
                context, revision = template_context(store, scenario_id, variant_id)
                if revision["id"] != revision_id:
                    raise HTTPException(409, "La variante cambió. Vuelve a abrir la sección para actualizar la revisión.")
                columns = template_columns(store, scenario_id, revision)
            content = clean_workbook(context, columns, start_date, end_date, resolution_minutes)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        filename = f"plantilla-escenario-{scenario_id}-variante-{variant_id}.xlsx"
        return Response(content, media_type=XLSX_MEDIA_TYPE, headers={
            "Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"})
