import type { components } from "./api/schema";

export type MesaAxis = "primary" | "secondary";
type MesaComponent = components["schemas"]["MesaComponent"];

export function panelSeries(component: MesaComponent) {
  const series = [component.series, ...(component.additional_series ?? [])];
  if (component.entity_type !== "hydraulic_plant") return series;

  const price = series.find((item) => item.signal_key === "price_usd_per_mwh");
  if (price) {
    return price.source === "excel" || price.source === "postgresql"
      ? series.map((item) => (item === price ? { ...item, name: "CMg" } : item))
      : series;
  }

  series.push({
    signal_key: "price_usd_per_mwh",
    name: "CMg",
    unit: "USD/MWh",
    role: "input",
    editable: false,
    real_layers: false,
    input_sources: false,
    status: "unbound",
    message:
      "Esta planta no tiene una serie de CMg en la variante seleccionada.",
    points: [],
  });
  return series;
}

export const measuredStroke = {
  strokeDasharray: "0.5 5",
  strokeLinecap: "round",
} as const;

export function seriesAxis(
  key: string,
  axes?: Record<string, MesaAxis>,
): MesaAxis {
  return axes?.[key] ?? "primary";
}

type ComparisonSeries = components["schemas"]["MesaComparisonSeries"];
type ComparisonMode = "before" | "compare" | "after";

export function comparisonSides(
  comparison: ComparisonSeries,
  mode: ComparisonMode,
) {
  return [
    ...(mode !== "after" && comparison.before?.points?.length
      ? [{ label: "Antes", series: comparison.before }]
      : []),
    ...(mode !== "before" && comparison.after.points?.length
      ? [{ label: "Después", series: comparison.after }]
      : []),
  ];
}

export function comparisonUnaligned(
  comparison: ComparisonSeries,
  mode: ComparisonMode,
) {
  const sides = comparisonSides(comparison, mode);
  return (
    sides.length > 1 &&
    comparison.status === "incompatible" &&
    sides.some((side) =>
      side.series.points?.some(
        (point) => !/(Z|[+-]\d{2}:\d{2})$/.test(point.start),
      ),
    )
  );
}
