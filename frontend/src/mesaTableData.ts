import type { components } from "./api/schema";
import type { ChartRange } from "./mesaChartAggregation";

type Point = components["schemas"]["MesaPoint"];
type Interval = Pick<Point, "start" | "end">;
export type TableSeries = components["schemas"]["MesaSeries"];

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
  const rows = new Map<
    string,
    { key: string; start: string; end: string; points: (Point | undefined)[] }
  >();
  series.forEach((column, index) => {
    if (column.status !== "available" && !column.real_layers) return;
    const points = column.real_layers
      ? (column.real_layer_rows ?? []).map((row) => ({
          start: row.start,
          end: row.end,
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
        row = { key, start: point.start, end: point.end, points: [] };
        rows.set(key, row);
      }
      row.points[index] =
        point.value === null ? undefined : { ...point, value: point.value };
    }
  });
  return [...rows.values()].sort(
    (a, b) =>
      Date.parse(a.start) - Date.parse(b.start) ||
      Date.parse(a.end) - Date.parse(b.end),
  );
}
