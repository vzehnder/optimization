import type { components } from "./api/schema";

export function selectionLabel(
  series: components["schemas"]["MesaSeries"],
  start: number,
  end: number,
) {
  const rows = (series.input_selection_rows ?? []).filter(
    (r) => Date.parse(r.start) < end && Date.parse(r.end) > start,
  );
  return [
    ...new Set(
      rows.map((r) =>
        r.manual != null
          ? "Ajuste manual"
          : r.selected_class === null
            ? "Ausente"
            : `${r.selected_class === "real" ? "Real" : "Proyección"} · ${r.provenance === "manual" ? "Ajuste manual" : "Original"}`,
      ),
    ),
  ].join(" / ");
}
