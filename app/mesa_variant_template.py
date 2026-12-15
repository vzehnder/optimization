"""Editable Excel templates for the saved input variant selected in Datos."""
from collections import defaultdict
from dataclasses import asdict, dataclass
from datetime import date, datetime, time, timedelta, timezone
from io import BytesIO
from itertools import chain
import hashlib
import json
import math
import uuid
from xml.etree.ElementTree import ParseError
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from zipfile import BadZipFile

from fastapi import File, Form, Header, HTTPException, Query, Request, Response, UploadFile
from openpyxl import Workbook, load_workbook
from openpyxl.cell import WriteOnlyCell
from openpyxl.utils import get_column_letter
from pydantic import BaseModel

from app.mesa_excel_inputs import (ACTUAL_GENERATION, ExcelInputs, SHEET_NAMES, configured_excel_columns,
                                  configured_hydraulic_flows)
from app.mesa_initial_states import state_source
from app.mesa_modes import production_for_case
from app.mesa_operational_comparison import measurement
from app.mesa_input_sources import resolve_input
from app.mesa_table_adjustments import annotate, input_key, interval_key, reference_key
from app.mesa_real_layers import identity, instant, interval, is_layered_reference
from app.optimization_mesa import _instant, diagram_flow_series
from app.required_signals import discover_required_signals
from app.reservoir_curves import ELEVATION, VOLUME, reservoir_curves
from app.rule_applications import snapshot_transaction
from app.time_series_catalog import TIME_SERIES_SIGNAL_CATALOG
from app.time_series_ingestion import XLSX_MEDIA_TYPE
from app.variant_preparation import inherited_value, plant_price_reference, source_for_reference
from app.variant_revisions import (_record, assert_revision, create_excel_variant, ensure_revision, fingerprint,
                                   lock_execution, model_for_revision, revision_by_id, VariantRevisionConflict)


REFERENCE_KEYS = ("scenario_id", "scenario_name", "variant_id", "variant_name", "revision_id", "timezone",
                  "start_date", "end_date", "resolution_minutes")
COLUMN_FIELDS = ("hoja", "columna", "tipo_objeto", "objeto", "serie", "unidad", "linkable_object_id")
RESERVOIR_STATES = (VOLUME, ELEVATION)
STATE_SIGNALS = ("battery_energy_mwh", *RESERVOIR_STATES)
LEGACY_DISPLAY_SHEETS = {"Volumen calculado", "Curvas de embalse"}
OPTIONAL_READINGS = {ELEVATION: "Cota al inicio (opcional)", ACTUAL_GENERATION: "Potencia media (opcional)"}


class TemplateSeries(BaseModel):
    key: str
    label: str
    name: str
    entity_id: str
    unit: str
    selected: bool


class VariantTemplateContext(BaseModel):
    scenario_id: int
    scenario_name: str
    variant_id: int
    variant_name: str
    revision_id: int
    timezone: str
    can_reimport: bool = False
    series: list[TemplateSeries]
    resolution_minutes: int | None = None


class VariantImportResult(BaseModel):
    variant_id: int
    revision_id: int


@dataclass(frozen=True)
class TemplateColumn:
    entity_type: str
    entity_id: str
    name: str
    unit: str
    object_id: int | None

    def key(self, signal):
        return input_key(self.entity_type, self.entity_id, signal)


def template_context(store, scenario_id, variant_id):
    try:
        revision = ensure_revision(store, scenario_id, variant_id, require_model=True)
        model = model_for_revision(store, revision)
        check_template_model(store, scenario_id, model)
        variant = store.get_case_input_variant(variant_id)
        production = production_for_case(store, variant["case_id"])
        zones = set()
        if production:
            zones.add(production["timezone"])
        elif "excel_inputs" in revision["configuration"]:
            zones.add(revision["configuration"]["excel_inputs"]["timezone"])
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
            "can_reimport": bool(revision["configuration"].get("excel_inputs")) and not (
                production and production["variant_id"] == variant_id),
        }
        return context, revision, model
    except KeyError as exc:
        raise HTTPException(404, "La variante no pertenece al escenario.") from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


def check_template_model(store, scenario_id, document):
    if ("hydraulic_network" not in document and any(n["type"] == "hydro" for n in document.get("nodes", []))
            and store.has_populated_hydraulic_diagram(scenario_id)):
        raise ValueError("Esta plantilla corresponde a un modelo hidro simple anterior. "
                         "Descarga una plantilla de la variante de la red hidráulica y copia cada serie "
                         "a la columna de su embalse o central.")


def template_columns(store, scenario_id, revision, document, *, legacy_volume=False, allow_empty=False):
    refs = revision["configuration"]["series_references"]
    separate_prices = (any(r["mode"] == "canonical" for r in refs)
                       or (not refs and store.read_time_series_c6_state()["cutover_active"]))
    imported = revision["configuration"].get("excel_inputs")
    if imported:
        refs = refs + [{"entity_type": c["entity_type"], "entity_id": c["entity_id"],
                        "linkable_object_id": c["object_id"], "signal_key": c["signal_key"]}
                       for c in chain(imported.get("configured_inputs", ()), imported["columns"])]
        grid_signals = {c["signal_key"] for c in configured_excel_columns(imported) if c["entity_type"] == "grid"}
        separate_prices = {"import_price_usd_per_mwh", "export_price_usd_per_mwh"} <= grid_signals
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
        linked_id = bound_ids.get((kind, entity, signal), bound_ids.get((*scope, signal)))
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
    for kind, entity, signal in configured_hydraulic_flows(document, refs):
        inputs[(signal, kind, entity)] = None
    for signal, kind, entity in inputs:
        add(signal, kind, entity, TIME_SERIES_SIGNAL_CATALOG[signal].unit)
    for node in document.get("nodes", []):
        if node["type"] == "battery":
            add("battery_energy_mwh", "component:battery", node["id"], "MWh")
    reservoirs = [("component:hydro", n["id"]) for n in document.get("nodes", []) if n["type"] == "hydro"]
    reservoirs.extend(("hydraulic_node", n["id"]) for n in document.get("hydraulic_network", {}).get("nodes", [])
                      if n["type"] == "reservoir")
    for kind, entity in reservoirs:
        if legacy_volume:
            add(VOLUME, kind, entity, "hm³")
        add(ELEVATION, kind, entity, "m")
    for node in document.get("nodes", []):
        if node["type"] == "hydro":
            add(ACTUAL_GENERATION, "component:hydro", node["id"], "MW")
    for plant in document.get("hydraulic_network", {}).get("plants", []):
        if plant.get("units") and not plant.get("non_modeled", False):
            if ("price_usd_per_mwh", "hydraulic_plant", plant["id"]) not in inputs:
                add("price_usd_per_mwh", "hydraulic_plant", plant["id"], "USD/MWh")
            add(ACTUAL_GENERATION, "hydraulic_plant", plant["id"], "MW")
    if not columns and not allow_empty:
        raise ValueError("El modelo guardado no contiene series de entrada para la plantilla.")
    return columns


def template_series(columns, revision, model):
    imported = revision["configuration"].get("excel_inputs", {}).get("columns", [])
    saved = {(c["entity_type"], c["entity_id"], c["signal_key"]) for c in imported}
    series = []
    for signal, entries in columns.items():
        for entry in entries:
            cmg = entry.entity_type == "hydraulic_plant" and signal == "price_usd_per_mwh"
            selected = (not cmg or model.get("hydraulic_objective") == "market_value"
                        or (entry.entity_type, entry.entity_id, signal) in saved)
            series.append(TemplateSeries(key=entry.key(signal), label="CMg" if cmg else SHEET_NAMES[signal],
                                         name=entry.name, entity_id=entry.entity_id, unit=entry.unit, selected=selected))
    return series


def select_columns(columns, keys):
    remaining = set(keys)
    selected = defaultdict(list)
    for signal, entries in columns.items():
        for entry in entries:
            key = entry.key(signal)
            if key in remaining:
                selected[signal].append(entry)
                remaining.remove(key)
    if remaining or not selected:
        raise ValueError("Selecciona al menos una serie disponible en esta variante.")
    return selected


def append_labels(sheet, values):
    cells = []
    for value in values:
        cell = WriteOnlyCell(sheet, value=value)
        if isinstance(value, str):
            cell.data_type = "s"
        cells.append(cell)
    sheet.append(cells)


def template_grid(start_date, end_date, resolution_minutes, timezone_name):
    if end_date < start_date:
        raise ValueError("La fecha de término debe ser igual o posterior a la fecha de inicio.")
    zone = ZoneInfo(timezone_name)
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
    return start, timedelta(minutes=resolution_minutes), count


def clipped_intervals(rows, start, stop, signal):
    for left, right, value in rows:
        if left.tzinfo is None or right.tzinfo is None:
            raise ValueError(f"La fuente de {SHEET_NAMES[signal]} requiere zona horaria para copiar sus intervalos.")
        if left < stop and right > start and value is not None:
            yield max(left, start), min(right, stop), value


def interval_cells(rows, grid, signal, *, ordered=False):
    """Integrate source intervals into fully covered spreadsheet cells."""
    start, step, count = grid
    intervals = clipped_intervals(rows, start, start + count * step, signal)
    if not ordered:
        intervals = sorted(intervals, key=lambda row: row[0])
    cells = {}
    maximum = signal == "minimum_flow_m3s"
    previous_end = start
    partial_index = -1
    for cursor, end, value in intervals:
        if cursor < previous_end:
            raise ValueError(f"La fuente de {SHEET_NAMES[signal]} contiene intervalos superpuestos en {cursor.isoformat()}.")
        previous_end = end
        index = (cursor - start) // step
        while cursor < end:
            boundary = min(end, start + (index + 1) * step)
            overlap = boundary - cursor
            if overlap == step:
                cells[index] = value
            else:
                if index != partial_index:
                    partial_index, covered = index, timedelta()
                    aggregate = value if maximum else 0.0
                covered += overlap
                aggregate = max(aggregate, value) if maximum else aggregate + value * (overlap / step)
                if covered == step:
                    cells[index] = aggregate
            cursor = boundary
            index += 1
    return cells


def bound_cells(store, scenario_id, revision, ref, grid):
    signal = ref["signal_key"]
    if is_layered_reference(store, ref, revision):
        start, step, count = grid
        selection = resolve_input(store, scenario_id=scenario_id, case_id=store.get_case_input_variant(revision["variant_id"])["case_id"],
            variant_id=revision["variant_id"], object_id=ref["linkable_object_id"], signal_key=signal,
            range_start=start.isoformat(), range_end=(start + count * step).isoformat(), include_empty_intervals=False)
        rows = ((_instant(p["start"], selection["timezone"]), _instant(p["end"], selection["timezone"]), p["effective"])
                for p in selection["rows"])
        return interval_cells(rows, grid, signal, ordered=True)
    source, _ = source_for_reference(store, scenario_id, revision["variant_id"], ref)
    values = {v["period_index"]: v["value_numeric"] for v in source["values"] if v["signal_key"] == signal}
    rows = ((_instant(p["timestamp_start"], source["timezone"]), _instant(p["timestamp_end"], source["timezone"]),
             values.get(p["period_index"])) for p in source["periods"])
    return interval_cells(rows, grid, signal)


def inherited_intervals(periods, ref, adjustments=None):
    field = "plant_price_usd_per_mwh" if ref.get("entity_type") == "hydraulic_plant" else ref["signal_key"]
    for period in periods:
        try:
            value = inherited_value(period, field, ref.get("entity_id"))
        except KeyError:
            continue
        start = _instant(period["timestamp"], "UTC")
        end = start + timedelta(hours=period["duration_hours"])
        if adjustments:
            value = adjustments.get(interval_key(start.isoformat(), end.isoformat()), value)
        yield start, end, value


def sample_cells(samples, grid):
    start, step, count = grid
    cells = {}
    for at, value in samples:
        index, remainder = divmod(at - start, step)
        if 0 <= index < count and not remainder and value is not None:
            cells[index] = value
    return cells


def reservoir_cells(samples, grid):
    """Read the state at each row start between consecutive, ordered samples."""
    start, step, count = grid
    samples = iter(samples)
    left = None
    right = next(samples, None)
    cells = {}
    for index in range(count):
        at = start + index * step
        while right is not None and right[0] < at:
            left, right = right, next(samples, None)
        if right is None:
            break
        if right[1] is None:
            continue
        if at == right[0]:
            cells[index] = right[1]
        elif left is not None and left[1] is not None:
            fraction = (at - left[0]) / (right[0] - left[0])
            cells[index] = (1 - fraction) * left[1] + fraction * right[1]
    return cells


def imported_interval_cells(excel, grid, columns):
    start, step, count = grid
    first, remainder = divmod(start - excel.start, excel.step)
    aligned = step == excel.step and not remainder
    stop = start + count * step
    last, remainder = divmod(stop - excel.start, excel.step)
    result = {}
    for signal, entries in columns.items():
        if signal in STATE_SIGNALS:
            continue
        for entry in entries:
            key = (entry.entity_type, entry.entity_id, signal)
            if key not in excel.columns:
                continue
            _, values = excel.columns[key]
            indices = range(max(0, first), min(len(values), last + bool(remainder)))
            if aligned:
                result[key] = {i - first: values[i] for i in indices if values[i] is not None}
            else:
                rows = ((excel.start + i * excel.step, excel.start + (i + 1) * excel.step, values[i]) for i in indices)
                result[key] = interval_cells(rows, grid, signal, ordered=True)
    return result


def imported_state_samples(excel, target, grid):
    start, step, count = grid
    _, values = excel.columns[target]
    first = (start - excel.start) // excel.step
    last, remainder = divmod(start + (count - 1) * step - excel.start, excel.step)
    for i in range(max(0, first), min(len(values), last + bool(remainder) + 1)):
        yield excel.start + i * excel.step, values[i]


def measured_state_samples(source, observed):
    at_start = source["timestamp_convention"] == "period_start"
    values = observed["values"][source["source_signal_key"]]
    # Canonical timestamps without an offset are stored in UTC.
    periods = ((_instant(p["timestamp_start"], "UTC"), _instant(p["timestamp_end"], "UTC"), value)
               for p, value in zip(observed["periods"], values, strict=True))
    previous_end = None
    for start, end, value in sorted(periods, key=lambda row: row[0]):
        if previous_end is not None and previous_end < start:
            # The omitted period has no reading at its start (or end).
            yield (previous_end if at_start else start), None
        yield (start if at_start else end), value
        previous_end = end


def reference_cells(store, scenario_id, revision, columns, grid):
    result = {}
    refs = revision["configuration"]["series_references"]
    document = model_for_revision(store, revision)
    adjustments = revision["configuration"].get("table_adjustments", {})
    bindings = {(r.get("entity_type"), r.get("entity_id"), r["signal_key"]): r for r in refs}
    destinations = defaultdict(list)
    for signal, entries in columns.items():
        for column in entries:
            key = (column.entity_type, column.entity_id, signal)
            ref = bindings.get(key)
            if column.entity_type == "hydraulic_plant" and signal == "price_usd_per_mwh":
                ref = plant_price_reference(refs, column.entity_id)
            elif column.entity_type == "grid" and not ref:
                ref = bindings.get((None, None, signal))
            if ref:
                destinations[(ref.get("entity_type"), ref.get("entity_id"), ref["signal_key"])].append(key)
    for ref_key, targets in destinations.items():
        ref = bindings[ref_key]
        if ref["mode"] == "inherit":
            cells = interval_cells(inherited_intervals(document["time_series"], ref, adjustments.get(reference_key(ref))), grid, ref["signal_key"])
        else:
            cells = bound_cells(store, scenario_id, revision, ref, grid)
        result.update(dict.fromkeys(targets, cells))
    if (document.get("hydraulic_network") and not revision["configuration"]["base_scenario_version_id"]
            and store.get_case_input_variant(revision["variant_id"])["is_default"]
            and not any(r["mode"] == "canonical" for r in refs) and not store.read_time_series_c6_state()["cutover_active"]):
        # Before promotion the default variant reads the flows attached to the diagram.
        inventory = {(item["entity_type"], item["technical_key"]): item for item in store.read_hydraulic_case_inventory(scenario_id)}
        project_id = store.get_scenario(scenario_id)["project_id"]
        for signal, field in (("natural_inflow_m3s", "natural_inflow_series"), ("minimum_flow_m3s", "minimum_flow_series")):
            for column in columns.get(signal, []):
                key = (column.entity_type, column.entity_id, signal)
                item = inventory.get(key[:2], {})
                if key not in result and item.get("is_active") and item.get(field):
                    series = diagram_flow_series(store, project_id, item[field])
                    manual = adjustments.get(input_key(*key), {})
                    rows = ((_instant(p["start"], series["timezone"]), _instant(p["end"], series["timezone"]),
                             manual.get(interval_key(p["start"], p["end"]), p["value"]) if manual else p["value"])
                            for p in series["points"])
                    result[key] = interval_cells(rows, grid, signal)
    return result


def prefilled_values(store, scenario_id, revision, columns, grid, curves):
    config = revision["configuration"]
    dataset = config.get("excel_inputs")
    excel = ExcelInputs(store, dataset, config.get("table_adjustments")) if dataset else None
    result = (imported_interval_cells(excel, grid, columns) if excel
              else reference_cells(store, scenario_id, revision, columns, grid))
    for column in columns.get(ACTUAL_GENERATION, []):
        key = identity(column.object_id, "hydro_generation_power_mw")
        selected = config.get("operational_measurements", {}).get(key)
        corrections = config.get("real_adjustments", {}).get(key, {}).get("points", {})
        if selected or corrections:
            production = production_for_case(store, store.get_case_input_variant(revision["variant_id"])["case_id"])
            target = (column.entity_type, column.entity_id, ACTUAL_GENERATION)
            rows = measured_generation_rows(store, scenario_id, column, selected, corrections, production, excel, grid)
            result[target] = interval_cells(rows, grid, ACTUAL_GENERATION)
    for signal in STATE_SIGNALS:
        for column in columns.get(ELEVATION if signal == VOLUME else signal, []):
            if signal == VOLUME and excel and excel.volume_from_elevation:
                continue
            key = identity(column.object_id, signal)
            target = (column.entity_type, column.entity_id, signal)
            elevation = signal == ELEVATION
            selected = config.get("operational_measurements" if elevation else "initial_state_sources", {}).get(key)
            samples = ()
            if selected:
                descriptor = {"object_id": column.object_id, "signal_key": signal}
                if elevation:
                    source, observed = measurement(store, scenario_id, descriptor, selected["signal_id"], selected=selected)
                else:
                    source, observed = state_source(store, scenario_id, descriptor,
                                                    selected["signal_id"], selected["timestamp_convention"])
                samples = measured_state_samples(source, observed)
            elif excel and target in excel.columns:
                samples = imported_state_samples(excel, target, grid)
            # Manual readings override the selected measurement or imported value at that instant.
            corrections = config.get("real_adjustments", {}).get(key, {}).get("points", {})
            adjustments = ((_instant(at, "UTC"), value) for at, value in corrections.items())
            if signal in RESERVOIR_STATES:
                if corrections:
                    samples = sorted(dict(chain(samples, adjustments)).items())
                result[target] = reservoir_cells(samples, grid)
            else:
                result[target] = sample_cells(chain(samples, adjustments), grid)
    # Older variants can have only volume readings. Prefer a supplied elevation at each instant.
    for column in columns.get(ELEVATION, []):
        entity = (column.entity_type, column.entity_id)
        curve = curves[entity]
        levels = result[(*entity, ELEVATION)]
        for index, volume in result.pop((*entity, VOLUME), {}).items():
            if index not in levels:
                try:
                    levels[index] = curve.elevation(volume)
                except ValueError as error:
                    raise ValueError(f"{entity[1]}: {error}") from error
    return result


def measured_generation_rows(store, scenario_id, column, selected, corrections, production, excel, grid):
    for position, value in corrections.items():
        start, end = position.split("/")
        yield instant(start), instant(end), value
    if selected:
        target = {"object_id": column.object_id, "signal_key": "hydro_generation_power_mw"}
        source, revision = measurement(store, scenario_id, target, selected["signal_id"], production, selected)
        for period, value in zip(revision["periods"], revision["values"][source["source_signal_key"]], strict=True):
            left = _instant(period["timestamp_start"], "UTC")
            right = _instant(period["timestamp_end"], "UTC")
            if interval(left.isoformat(), right.isoformat()) not in corrections:
                yield left, right, value
        return
    if not excel:
        return
    # Manual corrections use the production grid even when the workbook used a different resolution.
    start, step, count = grid
    _, samples = excel.columns.get((column.entity_type, column.entity_id, ACTUAL_GENERATION), ({}, []))
    end = min(start + step * count, excel.start + len(samples) * excel.step)
    left = max(start, excel.start)
    duration = timedelta(hours=production["resolution_hours"])
    anchor = instant(production["grid_anchor"])
    while left < end:
        i = (left - excel.start) // excel.step
        production_start = left - (left - anchor) % duration
        production_end = production_start + duration
        right = min(end, excel.start + (i + 1) * excel.step, production_end)
        if interval(production_start.isoformat(), production_end.isoformat()) not in corrections:
            yield left, right, samples[i]
        left = right


def template_workbook(context, columns, start_date, end_date, resolution_minutes, grid, values):
    zone = ZoneInfo(context["timezone"])
    start, step, count = grid
    if any(len(entries) > 16383 for entries in columns.values()):
        raise ValueError("Los componentes superan el límite de columnas por hoja de Excel.")
    workbook = Workbook(write_only=True)
    manifest = workbook.create_sheet("Referencia")
    manifest.sheet_state = "hidden"
    metadata = {**context, "start_date": start_date.isoformat(), "end_date": end_date.isoformat(),
                "resolution_minutes": resolution_minutes}
    for key in REFERENCE_KEYS:
        append_labels(manifest, [key, metadata[key]])
    manifest.append(COLUMN_FIELDS)
    for signal, entries in columns.items():
        sheet = workbook.create_sheet(SHEET_NAMES[signal])
        sheet.freeze_panes = "B2"
        sheet.column_dimensions["A"].width = 32
        headers = ["Inicio del intervalo"]
        for index, entry in enumerate(entries, start=2):
            column = get_column_letter(index)
            header = f"{entry.name} [{entry.entity_id}] ({entry.unit})"
            if signal in OPTIONAL_READINGS:
                header = f"{OPTIONAL_READINGS[signal]} · {header}"
            headers.append(header)
            sheet.column_dimensions[column].width = min(70, len(header) + 3)
            append_labels(manifest, [sheet.title, column, entry.entity_type, entry.entity_id,
                                     signal, entry.unit, entry.object_id])
        append_labels(sheet, headers)
        samples = [values.get((e.entity_type, e.entity_id, signal), {}) for e in entries] if values else []
        for i in range(count):
            sheet.append([(start + i * step).astimezone(zone).isoformat(), *(column.get(i) for column in samples)])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()


def read_manifest(book, scenario_id):
    if "Referencia" not in book.sheetnames:
        raise ValueError("Falta la hoja Referencia. Usa una plantilla descargada del escenario.")
    sheet = book["Referencia"]
    sheet.reset_dimensions()
    rows = iter(sheet.values)
    meta = {}
    for i, key in enumerate(REFERENCE_KEYS, 1):
        row = next(rows, ())
        if len(row) < 2 or row[0] != key or row[1] is None:
            raise ValueError(f"Referencia!A{i}: restaura el campo {key} de la plantilla.")
        meta[key] = row[1]
    if type(meta["scenario_id"]) is not int or meta["scenario_id"] != scenario_id:
        raise ValueError("Referencia!B1: el libro pertenece a otro escenario. Descarga la plantilla de este escenario.")
    for cell, key in (("B3", "variant_id"), ("B5", "revision_id"), ("B9", "resolution_minutes")):
        if type(meta[key]) is not int or meta[key] <= 0:
            raise ValueError(f"Referencia!{cell}: restaura el valor de {key}.")
    if tuple(next(rows, ()))[:len(COLUMN_FIELDS)] != COLUMN_FIELDS:
        raise ValueError("Referencia!A10: restaura las cabeceras de la plantilla.")
    return meta, rows


def manifest_columns(manifest_rows, sheetnames, available):
    """Resolve the workbook's subset and column positions against the saved model."""
    included = defaultdict(list)
    seen = set()
    for i, row in enumerate(manifest_rows, 11):
        if not any(v is not None for v in row):
            continue
        title, letter, kind, entity, signal, unit, object_id = (row + (None,) * len(COLUMN_FIELDS))[:len(COLUMN_FIELDS)]
        target = (kind, entity, signal)
        entry = available.get(target)
        if not entry or title != SHEET_NAMES[signal] or (unit, object_id) != (entry.unit, entry.object_id) or target in seen:
            raise ValueError(f"Referencia!A{i}: restaura el destino de la serie en la plantilla.")
        seen.add(target)
        if title in sheetnames:
            if letter != get_column_letter(len(included[signal]) + 2):
                raise ValueError(f"Referencia!B{i}: restaura la columna de {title}.")
            included[signal].append(entry)
    if not included:
        raise ValueError("El archivo debe contener al menos una hoja con series de la plantilla.")
    return included


def read_inputs(book, meta, manifest_rows, columns, curves):
    try:
        zone = ZoneInfo(meta["timezone"])
        start, step, count = template_grid(date.fromisoformat(meta["start_date"]), date.fromisoformat(meta["end_date"]),
                                          meta["resolution_minutes"], meta["timezone"])
    except (TypeError, ValueError, OverflowError, ZoneInfoNotFoundError) as exc:
        raise ValueError("Referencia!B6:B9: revisa la zona horaria, las fechas y la resolución de la plantilla.") from exc
    available = {(c.entity_type, c.entity_id, signal): c for signal, entries in columns.items() for c in entries}
    included = manifest_columns(manifest_rows, book.sheetnames, available)
    definitions, values = [], []
    for signal, entries in included.items():
        title = SHEET_NAMES[signal]
        definitions.extend({**asdict(entry), "signal_key": signal} for entry in entries)
        sheet = book[title]
        sheet.reset_dimensions()
        rows = iter(sheet.values)
        header = next(rows, ())
        if not header or header[0] != "Inicio del intervalo":
            raise ValueError(f"{title}!A1: restaura la columna de inicio del intervalo.")
        for j, entry in enumerate(entries, 1):
            letter = get_column_letter(j + 1)
            if j >= len(header) or not str(header[j]).endswith(f" [{entry.entity_id}] ({entry.unit})"):
                raise ValueError(f"{title}!{letter}1: restaura la columna de {entry.entity_id} ({entry.unit}).")
        width = len(entries) + 1
        if any(value is not None for value in header[width:]):
            raise ValueError(f"{title}!{get_column_letter(width+1)}1: elimina las columnas ajenas a la plantilla.")
        series = [[] for _ in entries]
        for i in range(count):
            row = next(rows, ())
            expected_time = (start + i * step).astimezone(zone).isoformat()
            if not row or row[0] != expected_time:
                raise ValueError(f"{title}!A{i+2}: restaura el inicio del intervalo {expected_time}.")
            if any(value is not None for value in row[width:]):
                raise ValueError(f"{title}!{get_column_letter(width+1)}{i+2}: hay datos fuera de la plantilla.")
            for j, samples in enumerate(series, 1):
                value = row[j] if j < len(row) else None
                if value is not None and (type(value) not in (int, float) or not math.isfinite(value)):
                    raise ValueError(f"{title}!{get_column_letter(j+1)}{i+2}: escribe un número o deja la celda vacía.")
                if signal == ACTUAL_GENERATION and value is not None and value < 0:
                    raise ValueError(f"{title}!{get_column_letter(j+1)}{i+2}: la generación medida debe ser mayor o igual a cero.")
                samples.append(value)
        for idx, extra in enumerate(rows, count + 2):
            if any(value is not None for value in extra):
                raise ValueError(f"{title}!A{idx}: elimina la fila fuera del período de la plantilla.")
        values.extend(series)
    extra_sheets = set(book.sheetnames) - {"Referencia", *(SHEET_NAMES[key] for key in included)}
    if curves and VOLUME not in columns:
        extra_sheets -= LEGACY_DISPLAY_SHEETS
    if extra_sheets:
        raise ValueError(f"Hoja inesperada {sorted(extra_sheets)[0]}. Usa las hojas de la plantilla descargada.")
    grid = {"start": start.isoformat(), "count": count, "resolution_minutes": meta["resolution_minutes"],
            "timezone": meta["timezone"]}
    configured = {key: col for key, col in available.items()
                  if key[0] == "grid" or key[2] in {"natural_inflow_m3s", "minimum_flow_m3s"}}
    supplied = {(c["entity_type"], c["entity_id"], c["signal_key"]) for c in definitions}
    if configured.keys() - supplied:
        grid["configured_inputs"] = [{**asdict(col), "signal_key": signal}
                                     for (_, _, signal), col in configured.items()]
    if curves:
        imported = {(d["entity_type"], d["entity_id"], d["signal_key"]): data for d, data in zip(definitions, values)}
        # Older templates also accepted reservoir volumes. Convert those even
        # when the analyst omitted the corresponding elevation sheet.
        for entry in included.get(VOLUME, []):
            key = (entry.entity_type, entry.entity_id, ELEVATION)
            if key not in imported:
                levels = [None] * count
                imported[key] = levels
                included[ELEVATION].append(available[key])
                definitions.append({**asdict(available[key]), "signal_key": ELEVATION})
                values.append(levels)
        for j, entry in enumerate(included.get(ELEVATION, []), 2):
            entity = (entry.entity_type, entry.entity_id)
            validate_elevations(curves[entity], imported[(*entity, ELEVATION)], imported.get((*entity, VOLUME)),
                                get_column_letter(j), entry.entity_id)
        values = [data for d, data in zip(definitions, values) if d["signal_key"] != VOLUME]
        definitions = [d for d in definitions if d["signal_key"] != VOLUME]
        grid["reservoir_input"] = ELEVATION
    return grid, definitions, values


def validate_elevations(curve, levels, legacy_volumes, column, entity):
    """Use the saved model, independently of formulas and cached values in the workbook."""
    for i, level in enumerate(levels):
        volume = legacy_volumes[i] if legacy_volumes is not None else None
        try:
            if level is None and volume is not None:
                levels[i] = level = curve.elevation(volume)
            if level is not None:
                calculated = curve.volume(level)
                if volume is not None and not math.isclose(volume, calculated, rel_tol=1e-9, abs_tol=1e-9):
                    raise ValueError(f"El volumen ingresado ({volume:g} hm³) difiere del calculado ({calculated:g} hm³).")
        except ValueError as error:
            raise ValueError(f"{SHEET_NAMES[ELEVATION]}!{column}{i+2} ({entity}): {error}") from error


def project_excel_inputs(excel, components, dataset, range_start, range_end, document, *, with_run=False):
    alongside_run = {"natural_inflow_m3s", "minimum_flow_m3s", ACTUAL_GENERATION}
    if with_run and not any(column["signal_key"] in alongside_run for column in dataset["columns"]):
        return
    zone, start, step = excel.zone, excel.start, excel.step
    lower = datetime.fromisoformat(range_start) if range_start else start
    upper = datetime.fromisoformat(range_end) if range_end else start + dataset["count"] * step
    intervals = []
    for i in range(max(0, (lower - start) // step), dataset["count"]):
        instant = start + i * step
        if instant >= upper:
            break
        intervals.append((i, {"start": instant.astimezone(zone).isoformat(),
                              "end": (instant + step).astimezone(zone).isoformat()}))
    by_entity = {(c["entity_type"], c["entity_id"]): c for c in components}
    inputs = defaultdict(list)
    curves = reservoir_curves(document) if excel.volume_from_elevation and not with_run else {}
    for column, samples in excel.columns.values():
        entity = (column["entity_type"], column["entity_id"])
        signal = column["signal_key"]
        if with_run and (signal not in alongside_run or entity not in by_entity or not by_entity[entity].get("is_active", True)):
            continue
        if entity not in by_entity:
            component = {"entity_type": entity[0], "entity_id": entity[1],
                         "linkable_object_id": column["object_id"], "name": column["name"]}
            by_entity[entity] = component
            components.append(component)
        inputs[entity].append({"signal_key": signal, "name": SHEET_NAMES[signal], "unit": column["unit"],
            "role": "observation" if signal == ACTUAL_GENERATION else "input",
            "source": dataset.get("source", "excel"), "timezone": dataset["timezone"], "status": "available",
            "missing_intervals": [interval for i, interval in intervals if samples[i] is None]})
        key = input_key(*entity, signal)
        originals = excel.originals[(*entity, signal)]
        annotate(inputs[entity][-1], key, excel.adjustments.get(key, {}),
                 dataset.get("import_id") or dataset["dataset_variant_id"],
                 [{**period, "original": originals[i]} for i, period in intervals])
        if signal == ELEVATION and entity in curves:
            level_series = inputs[entity][-1]
            volumes = []
            message = ""
            for point in level_series["points"]:
                try:
                    volumes.append({**point, "value": curves[entity].volume(point["value"])})
                except ValueError as error:
                    message = f"{entity[1]} · {point['start']}: {error}"
                    break
            inputs[entity].append({**level_series, "signal_key": VOLUME, "name": "Volumen calculado", "unit": "hm³",
                "adjustment_key": None, "adjustment_version": None, "real_layer_rows": None,
                "role": "support", "source": "derived:reservoir_elevation", "points": [] if message else volumes,
                "status": "unavailable" if message else "available", "message": message})
    for entity, component in by_entity.items():
        imported = inputs[entity]
        if with_run:
            if imported:
                # Keep the component's primary series and replace input placeholders in place.
                series = {s["signal_key"]: s for s in [component["series"], *component.get("additional_series", [])]}
                series.update((s["signal_key"], s) for s in imported)
                primary, *additional = series.values()
                component["series"], component["additional_series"] = primary, additional
            continue
        keys = {s["signal_key"] for s in imported}
        previous = [component.get("series", {}), *component.get("additional_series", [])]
        series = imported + [s for s in previous if s.get("role") in ("output", "support") and s["signal_key"] not in keys]
        if series:
            component["series"], component["additional_series"] = series[0], series[1:]
        else:
            components.remove(component)


def import_receipt(store, scope, digest):
    row = store.connection.execute("""SELECT r.variant_id, t.revision_id, t.request_hash
        FROM mesa_excel_import_receipts t JOIN case_input_variant_revisions r ON r.id = t.revision_id
        WHERE t.scenario_id = ? AND t.actor_key = ? AND t.request_key = ?""", scope).fetchone()
    if row:
        if row["request_hash"] != digest:
            raise HTTPException(409, "La clave de carga ya se usó con otro nombre o archivo.")
        return {"variant_id": row["variant_id"], "revision_id": row["revision_id"]}


def replace_excel_inputs(store, revision, actor, grid, definitions, values, curves):
    variant_id = revision["variant_id"]
    config = dict(revision["configuration"])
    previous = config["excel_inputs"]
    existing = ExcelInputs(store, previous)
    incoming = {(c["entity_type"], c["entity_id"], c["signal_key"]): (c, samples)
                for c, samples in zip(definitions, values, strict=True)}
    legacy_volumes = [target for target in existing.columns if target[2] == VOLUME and not existing.volume_from_elevation]
    if legacy_volumes:
        # These revisions execute from stored volumes. Keep untouched periods
        # and update the corresponding volume when a level is supplied.
        grid.pop("reservoir_input", None)
        for kind, entity, _ in legacy_volumes:
            levels = incoming.get((kind, entity, ELEVATION))
            if levels:
                target = (kind, entity, VOLUME)
                col, _ = existing.columns[target]
                curve = curves[(kind, entity)]
                samples = [curve.volume(v) if v is not None else None for v in levels[1]]
                incoming[target] = (col, samples)
                definitions.append(col)
                values.append(samples)
    start = datetime.fromisoformat(grid["start"])
    step = timedelta(minutes=grid["resolution_minutes"])
    end = start + grid["count"] * step
    old_end = existing.start + previous["count"] * existing.step
    covers_all = start <= existing.start and end >= old_end and existing.columns.keys() <= incoming.keys()
    same_intervals = step == existing.step and (start - existing.start) % step == timedelta(0)
    if not covers_all:
        if not same_intervals:
            raise ValueError(f"Para actualizar parte de la variante, usa intervalos de {previous['resolution_minutes']} "
                             f"minutos alineados con el inicio {existing.start.isoformat()}.")
        # Before the first database load, the empty display window exists only for manual entry.
        empty_window = previous.get("initial_empty") and not config.get("table_adjustments")
        first = start if empty_window else min(start, existing.start)
        count = grid["count"] if empty_window else (max(end, old_end) - first) // step
        if count > 1048575:
            raise ValueError("El rango combinado de la variante supera el límite de filas de Excel.")
        old_index = (existing.start - first) // step
        new_index = (start - first) // step
        merged = {}
        for target, (col, samples) in existing.columns.items():
            column = [None] * count
            if not empty_window:
                column[old_index:old_index + len(samples)] = samples
            merged[target] = (col, column)
        for target, (col, samples) in incoming.items():
            column = merged[target][1] if target in merged else [None] * count
            column[new_index:new_index + len(samples)] = samples
            merged[target] = (col, column)
        definitions = [col for col, _ in merged.values()]
        values = [samples for _, samples in merged.values()]
        grid = {**grid, "start": first.isoformat(), "count": count, "timezone": previous["timezone"]}
        if not existing.volume_from_elevation and not any(key[2] == ELEVATION for key in incoming):
            grid.pop("reservoir_input", None)
    elif not same_intervals:
        # Only a full replacement can change the grid. No previous manual
        # interval matches when its duration or alignment changes.
        config.pop("table_adjustments", None)
    import_id = uuid.uuid4().hex
    store.connection.execute("INSERT INTO mesa_excel_reimports (import_id, variant_id, values_json) VALUES (?, ?, ?)",
                             (import_id, variant_id, json.dumps(values, allow_nan=False, separators=(",", ":"))))
    config["excel_inputs"] = {**grid, "columns": definitions, "dataset_variant_id": variant_id, "import_id": import_id}
    return _record(store, variant_id, config, actor, revision)


def register_routes(app, store):
    path = "/api/scenarios/{scenario_id}/case/variants/{variant_id}/excel-template"

    @app.post("/api/scenarios/{scenario_id}/case/variants/import-excel", status_code=201, response_model=VariantImportResult)
    def import_excel(scenario_id: int, request: Request, file: UploadFile = File(), display_name: str = Form("", max_length=160),
                     target_variant_id: int | None = Form(None), expected_revision_id: int | None = Form(None),
                     request_key: str = Header(alias="Idempotency-Key", min_length=1, max_length=160)):
        user = getattr(request.state, "current_user", None) or {}
        actor = user.get("email", "internal_analyst")
        scope = (scenario_id, str(user.get("id") or actor), request_key)
        name = display_name.strip()
        if not name and target_variant_id is None:
            raise HTTPException(400, "Indica un nombre para la nueva variante.")
        identity = [name, hashlib.file_digest(file.file, "sha256").hexdigest()]
        if target_variant_id is not None:
            identity.append(target_variant_id)
        digest = fingerprint(identity)
        file.file.seek(0)
        try:
            with store._lock:
                receipt = import_receipt(store, scope, digest)
                if receipt:
                    return receipt
            book = load_workbook(file.file, read_only=True, keep_links=False)
            try:
                meta, manifest_rows = read_manifest(book, scenario_id)
                with store._lock:
                    case = store._get_case_for_schedule(scenario_id=scenario_id, case_input_variant_id=meta["variant_id"])
                    source = revision_by_id(store, meta["variant_id"], meta["revision_id"])
                    if target_variant_id is not None:
                        store.get_case_input_variant_for_case(case["id"], target_variant_id)
                        production = production_for_case(store, case["id"])
                        if production and production["variant_id"] == target_variant_id:
                            raise ValueError("Las series de Producción se importan desde PostgreSQL.")
                        source = assert_revision(store, target_variant_id, expected_revision_id)
                        if not source["configuration"].get("excel_inputs"):
                            raise ValueError("La variante seleccionada debe tener una importación Excel.")
                    model = model_for_revision(store, source)
                    check_template_model(store, scenario_id, model)
                    curves = reservoir_curves(model)
                    columns = template_columns(store, scenario_id, source, model, legacy_volume=SHEET_NAMES[VOLUME] in book.sheetnames)
                grid, definitions, values = read_inputs(book, meta, manifest_rows, columns, curves)
                with store._lock, store._run_materialization_transaction():
                    lock_execution(store, scenario_id)
                    receipt = import_receipt(store, scope, digest)
                    if receipt:
                        return receipt
                    # The diagram may have been saved while reading the Excel rows.
                    check_template_model(store, scenario_id, model)
                    if target_variant_id is None:
                        result = create_excel_variant(store, case["id"], name, source, actor, grid, definitions, values)
                    else:
                        store._lock_canonical_run_inputs(variant_id=target_variant_id)
                        current = assert_revision(store, target_variant_id, expected_revision_id)
                        result = replace_excel_inputs(store, current, actor, grid, definitions, values, curves)
                    store.connection.execute("""INSERT INTO mesa_excel_import_receipts
                        (scenario_id, actor_key, request_key, request_hash, revision_id) VALUES (?, ?, ?, ?, ?)""",
                        (*scope, digest, result["id"]))
                return {"variant_id": result["variant_id"], "revision_id": result["id"]}
            finally:
                book.close()
        except (KeyError, BadZipFile, OSError, ParseError) as exc:
            raise HTTPException(400, "Usa una plantilla Excel válida descargada de este escenario.") from exc
        except VariantRevisionConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @app.get(path, response_model=VariantTemplateContext)
    def context(scenario_id: int, variant_id: int):
        with store._lock:
            context, revision, model = template_context(store, scenario_id, variant_id)
            try:
                columns = template_columns(store, scenario_id, revision, model)
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from exc
            dataset = revision["configuration"].get("excel_inputs", {})
            return {**context, "series": template_series(columns, revision, model),
                    "resolution_minutes": dataset.get("resolution_minutes")}

    @app.get(path + "/download", response_class=Response, responses={
        200: {"content": {XLSX_MEDIA_TYPE: {"schema": {"type": "string", "format": "binary"}}}}})
    def download(scenario_id: int, variant_id: int, revision_id: int, start_date: date, end_date: date,
                 resolution_minutes: int = Query(gt=0), prefill: bool = False,
                 column: list[str] | None = Query(None)):
        try:
            with store._lock, snapshot_transaction(store):
                context, revision, model = template_context(store, scenario_id, variant_id)
                if revision["id"] != revision_id:
                    raise HTTPException(409, "La variante cambió. Vuelve a abrir la sección para actualizar la revisión.")
                columns = template_columns(store, scenario_id, revision, model)
                keys = column if column is not None else [s.key for s in template_series(columns, revision, model) if s.selected]
                columns = select_columns(columns, keys)
                curves = reservoir_curves(model)
                grid = template_grid(start_date, end_date, resolution_minutes, context["timezone"])
                values = prefilled_values(store, scenario_id, revision, columns, grid, curves) if prefill else {}
            content = template_workbook(context, columns, start_date, end_date, resolution_minutes, grid, values)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        filename = f"plantilla-escenario-{scenario_id}-variante-{variant_id}.xlsx"
        return Response(content, media_type=XLSX_MEDIA_TYPE, headers={
            "Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"})
