import type { components } from "./api/schema";
import type { ChartRange } from "./mesaChartAggregation";

type Point = components["schemas"]["MesaPoint"];
export type TableSeries = components["schemas"]["MesaSeries"];

export function inTableRange(point: Point, range: ChartRange | null) {
  return (
    !range ||
    (Date.parse(point.start) < range.end && Date.parse(point.end) > range.start)
  );
}

function intervalKey(point: Point) {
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
    if (column.status !== "available") return;
    for (const point of column.points ?? []) {
      if (!inTableRange(point, range)) continue;
      const key = intervalKey(point);
      let row = rows.get(key);
      if (!row) {
        row = { key, start: point.start, end: point.end, points: [] };
        rows.set(key, row);
      }
      row.points[index] = point;
    }
  });
  return [...rows.values()].sort(
    (a, b) =>
      Date.parse(a.start) - Date.parse(b.start) ||
      Date.parse(a.end) - Date.parse(b.end),
  );
}
