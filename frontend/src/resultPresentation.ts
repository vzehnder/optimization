const localDateFormatter = new Intl.DateTimeFormat("es-CL", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "shortOffset",
  hourCycle: "h23",
});

export function localDate(value: string) {
  // Keep dates without an explicit offset in the source time frame.
  if (!value || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? localDateFormatter.format(timestamp)
    : value;
}

export function resultUnit(key: string): string {
  const units: Array<[string, string]> = [
    ["_usd_per_mwh", "USD/MWh"],
    ["_mwh", "MWh"],
    ["_mw", "MW"],
    ["_m3s", "m³/s"],
    ["_hm3", "hm³"],
    ["_masl", "m s. n. m."],
    ["_usd", "USD"],
    ["_hours", "h"],
  ];
  return units.find(([suffix]) => key.endsWith(suffix))?.[1] || "";
}

export function resultLabel(key: string): string {
  return (
    (
      {
        objective_value_usd: "Valor objetivo",
        total_revenue_usd: "Ingresos totales",
        total_cost_usd: "Costo total",
        total_profit_usd: "Beneficio total",
        total_charge_mwh: "Energía de carga",
        total_discharge_mwh: "Energía de descarga",
        total_import_mwh: "Energía importada",
        total_export_mwh: "Energía exportada",
        total_curtailment_mwh: "Vertimiento",
        total_demand_mwh: "Demanda de energía",
        total_market_value_usd: "Valor de mercado",
        case_name: "Nombre del caso",
        solver_status: "Estado del solver",
        termination_status: "Motivo de finalización",
        total_hydro_generation_mwh: "Generación hidráulica",
        total_generation_mwh: "Generación hidráulica",
        total_turbine_volume_hm3: "Volumen turbinado",
        total_spill_volume_hm3: "Volumen vertido",
        total_spill_penalty_usd: "Costo de vertimiento",
        terminal_water_value_usd: "Valor terminal del agua",
        final_storage_hm3: "Almacenamiento final",
      } as Record<string, string>
    )[key] || key
  );
}

export function formatResultValue(value: unknown): string {
  if (value === null || value === undefined || value === "")
    return "No disponible";
  if (typeof value === "number")
    return Number.isFinite(value)
      ? value.toLocaleString("es-CL", { maximumSignificantDigits: 12 })
      : "No disponible";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
