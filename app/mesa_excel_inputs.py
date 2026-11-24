"""Read the immutable grid and values of an imported analysis variant."""
from datetime import datetime, timedelta
import json
from zoneinfo import ZoneInfo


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


class ExcelInputs:
    def __init__(self, store, dataset):
        row = store.connection.execute("SELECT values_json FROM mesa_excel_values WHERE variant_id = ?",
                                       (dataset["dataset_variant_id"],)).fetchone()
        self.start = datetime.fromisoformat(dataset["start"])
        self.step = timedelta(minutes=dataset["resolution_minutes"])
        self.zone = ZoneInfo(dataset["timezone"])
        self.variant_id = dataset["dataset_variant_id"]
        self.columns = {(c["entity_type"], c["entity_id"], c["signal_key"]): (c, values)
                        for c, values in zip(dataset["columns"], json.loads(row["values_json"]), strict=True)}

    def sample_at(self, kind, entity, signal, at):
        _, values = self.columns.get((kind, entity, signal), ({}, []))
        index, remainder = divmod(at - self.start, self.step)
        if not remainder and 0 <= index < len(values):
            return values[index]
        return None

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
        return {"mode": "excel", "dataset_variant_id": self.variant_id, "signal_key": signal,
                "entity_type": kind, "entity_id": entity, "linkable_object_id": column["object_id"],
                "timezone": self.zone.key}
