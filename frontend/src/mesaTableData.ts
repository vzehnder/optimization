import type { components } from "./api/schema";
import type { ChartRange } from "./mesaChartAggregation";

type Point = components["schemas"]["MesaPoint"];
type Interval = Pick<Point, "start" | "end">;
type LayerRow = components["schemas"]["RealLayerRow"];
export type TableSeries = components["schemas"]["MesaSeries"];
export type TableRow = Interval & {
  key: string;
  points: (Point | undefined)[];
  layers: (LayerRow | undefined)[];
};

export function originalValue(row: TableRow, index: number) {
  const layer = row.layers[index];
  return layer ? layer.original : row.points[index]?.value;
}

export function detailKey(item: TableSeries) {
  if (item.run_id) return;
  if (item.role === "input") return item.adjustment_key ?? item.signal_key;
  if (item.role === "observation") return item.adjustment_key;
}

export function inTableRange(point: Interval, range: ChartRange | null) {
  return (
    !range ||
    (Date.parse(point.start) < range.end && Date.parse(point.end) > range.start)
  );
}

function intervalKey(point: Interval) {
  // Keep different resolutions separate. Never repeat or interpolate values.
  const instant = (value: string) =>
    /(Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : value;
  return `${instant(point.start)}:${instant(point.end)}`;
}

export function mesaTableRows(series: TableSeries[], range: ChartRange | null) {
  const rows = new Map<string, TableRow>();
  series.forEach((column, index) => {
    if (
      column.status !== "available" &&
      !column.real_layers &&
      !column.adjustment_key
    )
      return;
    const points: (Interval & { value: number | null; layer?: LayerRow })[] =
      detailKey(column) && (column.real_layers || column.adjustment_key)
        ? (column.real_layer_rows ?? []).map((row) => ({
            start: row.start,
            end: row.end,
            layer: row,
            value: row.effective,
          }))
        : [
            ...(column.points ?? []),
            ...(column.missing_intervals ?? []).map((interval) => ({
              ...interval,
              value: null,
            })),
          ];
    for (const point of points) {
      if (!inTableRange(point, range)) continue;
      const key = intervalKey(point);
      let row = rows.get(key);
      if (!row) {
        row = {
          key,
          start: point.start,
          end: point.end,
          points: [],
          layers: [],
        };
        rows.set(key, row);
      }
      row.points[index] =
        point.value === null
          ? undefined
          : { start: point.start, end: point.end, value: point.value };
      row.layers[index] = point.layer;
    }
  });
  return [...rows.values()].sort(
    (a, b) =>
      Date.parse(a.start) - Date.parse(b.start) ||
      Date.parse(a.end) - Date.parse(b.end),
  );
}
