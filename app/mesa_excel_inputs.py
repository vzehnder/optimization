"""Read the immutable grid and values of an imported analysis variant."""
from datetime import datetime, timedelta, timezone
import json
from zoneinfo import ZoneInfo

from app.reservoir_curves import ELEVATION
from app.mesa_table_adjustments import input_key, interval_key
from app.required_signals import discover_required_signals, evaluate_variant_completeness, required_signal_status_to_dict


ACTUAL_GENERATION = "hydro_actual_generation_mw"
SHEET_NAMES = {
    "price_usd_per_mwh": "Precio",
    "import_price_usd_per_mwh": "Precio de compra",
    "export_price_usd_per_mwh": "Precio de venta",
    "load_demand_mw": "Demanda",
    "renewable_available_power_mw": "Potencia disponible",
    "hydro_inflow_m3s": "Aporte hidro",
    ACTUAL_GENERATION: "Generación real",
    "natural_inflow_m3s": "Aporte natural",
    "minimum_flow_m3s": "Caudal mínimo",
    "reservoir_volume_hm3": "Volumen de embalse",
    "hydro_reservoir_elevation_masl": "Cota de embalse",
    "battery_energy_mwh": "Energía almacenada",
}


def configured_hydraulic_flows(document, references):
    network = document.get("hydraulic_network", {})
    flow_targets = {
        "natural_inflow_m3s": ("hydraulic_node", {n["id"] for n in network.get("nodes", [])}),
        "minimum_flow_m3s": ("hydraulic_reach", {r["id"] for r in network.get("reaches", [])}),
    }
    for ref in references:
        signal = ref["signal_key"]
        if signal in flow_targets:
            kind, entities = flow_targets[signal]
            if ref["entity_id"] in entities:
                yield kind, ref["entity_id"], signal


def configured_excel_columns(dataset):
    """Grid price contracts and hydraulic flows can exist before their first upload."""
    return dataset.get("configured_inputs", dataset["columns"])


def separate_excel_prices(dataset):
    return any(c["entity_type"] == "grid" and c["signal_key"] in
               {"import_price_usd_per_mwh", "export_price_usd_per_mwh"} for c in configured_excel_columns(dataset))


def excel_preparation(document, dataset, revision_id):
    columns = dataset["columns"]
    required = discover_required_signals(document, separate_grid_prices=separate_excel_prices(dataset))
    statuses = evaluate_variant_completeness(required, [{**c, "time_series_set_id": None} for c in columns])
    zone = ZoneInfo(dataset["timezone"])
    start = datetime.fromisoformat(dataset["start"]).astimezone(timezone.utc)
    end = start + timedelta(minutes=dataset["resolution_minutes"] * dataset["count"])
    return {
        "binding_mode": dataset.get("source", "excel"), "model_status": "available", "model_contract": document["schema_version"],
        "bindings_revision": revision_id, "sources": [],
        "required_signals": [required_signal_status_to_dict(status) for status in statuses],
        "available_coverage": {"start": start.astimezone(zone).isoformat(), "end": end.astimezone(zone).isoformat()},
        "excel_inputs": {"timezone": dataset["timezone"], "resolution_minutes": dataset["resolution_minutes"],
                         "count": dataset["count"]},
    }


class ExcelInputs:
    def __init__(self, store, dataset, adjustments=None):
        if dataset.get("import_id"):
            row = store.connection.execute("SELECT values_json FROM mesa_excel_reimports WHERE import_id = ?",
                                           (dataset["import_id"],)).fetchone()
        else:
            row = store.connection.execute("SELECT values_json FROM mesa_excel_values WHERE variant_id = ?",
                                           (dataset["dataset_variant_id"],)).fetchone()
        self.start = datetime.fromisoformat(dataset["start"])
        self.step = timedelta(minutes=dataset["resolution_minutes"])
        self.zone = ZoneInfo(dataset["timezone"])
        self.variant_id = dataset["dataset_variant_id"]
        self.import_id = dataset.get("import_id")
        self.source = dataset.get("source", "excel")
        self.volume_from_elevation = dataset.get("reservoir_input") == ELEVATION
        self.separate_grid_prices = separate_excel_prices(dataset)
        self.columns = {(c["entity_type"], c["entity_id"], c["signal_key"]): (c, values)
                        for c, values in zip(dataset["columns"], json.loads(row["values_json"]), strict=True)}
        self.originals = {key: values for key, (_, values) in self.columns.items()}
        self.adjustments = adjustments or {}
        for key, (column, original) in self.columns.items():
            points = self.adjustments.get(input_key(*key))
            if not points:
                continue
            values = original.copy()
            for period, value in points.items():
                left, right = map(datetime.fromisoformat, period.split("/"))
                index, remainder = divmod(left - self.start, self.step)
                if not remainder and right - left == self.step and 0 <= index < len(values):
                    values[index] = value
            self.columns[key] = column, values

    def sample_at(self, kind, entity, signal, at, *, original=False):
        key = (kind, entity, signal)
        values = self.originals.get(key, []) if original else self.columns.get(key, ({}, []))[1]
        index, remainder = divmod(at - self.start, self.step)
        if not remainder and 0 <= index < len(values):
            return values[index]
        return None

    def manual_at(self, kind, entity, signal, at):
        points = self.adjustments.get(input_key(kind, entity, signal), {})
        return points.get(interval_key(at.isoformat(), (at + self.step).isoformat()))

    def mean_generation(self, kind, entity, start, end):
        """Measured mean MW, only when the Excel readings cover the entire interval."""
        _, values = self.columns.get((kind, entity, ACTUAL_GENERATION), ({}, []))
        i = (start - self.start) // self.step
        cursor, mean = start, 0.0
        while cursor < end:
            if not 0 <= i < len(values) or values[i] is None:
                return None
            right = min(end, self.start + (i + 1) * self.step)
            mean += values[i] * ((right - cursor) / (end - start))
            cursor, i = right, i + 1
        return mean

    def rows(self, kind, entity, signal, start, end):
        """Return only source intervals needed by this run, reporting the first uncovered one."""
        column, values = self.columns.get((kind, entity, signal), ({}, []))
        index = (start - self.start) // self.step
        result = []
        while (left := self.start + self.step * index) < end:
            right = left + self.step
            if not (0 <= index < len(values)) or values[index] is None:
                lower = max(start, left).astimezone(self.zone).isoformat()
                upper = min(end, right).astimezone(self.zone).isoformat()
                raise ValueError(f"Falta {SHEET_NAMES[signal]} de {column.get('name', entity)} [{entity}] "
                                 f"en [{lower}, {upper}) ({self.zone.key}).")
            result.append({"timestamp": left.isoformat(), "duration_hours": self.step.total_seconds() / 3600,
                           "value": values[index]})
            index += 1
        return result

    def lineage(self, kind, entity, signal):
        column, _ = self.columns[(kind, entity, signal)]
        source = {"mode": self.source, "dataset_variant_id": self.variant_id, "signal_key": signal,
                "entity_type": kind, "entity_id": entity, "linkable_object_id": column["object_id"],
                "timezone": self.zone.key}
        if self.import_id:
            source["import_id"] = self.import_id
        if changes := self.adjustments.get(input_key(kind, entity, signal)):
            source["table_adjustments"] = changes
        return source
