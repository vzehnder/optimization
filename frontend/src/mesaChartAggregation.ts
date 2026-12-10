import type { components } from "./api/schema";

type Series = components["schemas"]["MesaSeries"];
export type ChartRange = { start: number; end: number };
export type ChartPoint = ChartRange & {
  value: number;
  count: number;
  segment: number;
  real: boolean;
};
export type ChartAggregation = "mean" | "sum" | "last";

export function chartAggregation(
  unit: string,
  signalKey: string,
): ChartAggregation {
  if (signalKey.endsWith("_cumulative_revenue_usd")) return "last";
  // Stored energy/volume are states, even though their units can also describe totals.
  if (
    signalKey === "battery_energy_mwh" ||
    /(?:^|_)(storage|stored|soc)(?:_|$)/i.test(signalKey)
  )
    return "mean";
  const normalized = unit.normalize("NFKC").replace(/[\s^]/g, "").toLowerCase();
  return /^(?:[kmgt]?wh|[kmgt]?j|[cdhk]?m3|ml|l|kg|t|usd|clp|eur)$/.test(
    normalized,
  )
    ? "sum"
    : "mean";
}

type ChartSource = Pick<Series, "points" | "status"> &
  Partial<
    Pick<Series, "role" | "source" | "data_class_key" | "input_selection_rows">
  >;

export function isRealSeries(series: ChartSource): boolean {
  return (
    series.role === "observation" ||
    (series.role !== "output" &&
      (series.source === "real_effective" || series.data_class_key === "real"))
  );
}

export function chartPoints(series: ChartSource): ChartPoint[] {
  if (series.status !== "available") return [];
  const selections =
    series.role === "input" ? series.input_selection_rows : null;
  const realRanges: ChartRange[] = [];
  // Selection rows are chronological. Merge adjacent readings so a snapshot
  // covering several measured intervals still gets a dotted line.
  for (const row of selections ?? []) {
    if (row.selected_class !== "real") continue;
    const start = Date.parse(row.start),
      end = Date.parse(row.end);
    const last = realRanges.at(-1);
    if (last && last.end === start) last.end = end;
    else realRanges.push({ start, end });
  }
  const seriesReal = isRealSeries(series);
  let rangeIndex = 0;
  let segment = 0;
  let previousEnd = -Infinity;
  let previousReal = false;
  return (series.points ?? [])
    .map((point) => ({
      start: Date.parse(point.start),
      end: Date.parse(point.end),
      value: point.value,
    }))
    .filter(
      (p) =>
        Number.isFinite(p.start) &&
        Number.isFinite(p.end) &&
        Number.isFinite(p.value) &&
        p.end > p.start,
    )
    .sort((a, b) => a.start - b.start)
    .map((p) => {
      while (
        rangeIndex < realRanges.length &&
        realRanges[rangeIndex].end <= p.start
      )
        rangeIndex++;
      const range = realRanges[rangeIndex];
      const real = selections?.length
        ? !!range && range.start <= p.start && range.end >= p.end
        : seriesReal;
      if (p.start > previousEnd || previousReal !== real) segment++;
      previousEnd = Math.max(previousEnd, p.end);
      previousReal = real;
      return { ...p, count: 1, segment, real };
    });
}

// About eight CSS pixels per value keeps narrow panels readable. Use familiar
// durations and one origin for all series, including before/after comparisons.
export function chartBucketSize(range: ChartRange, plotWidth: number): number {
  const target =
    (range.end - range.start) / Math.max(2, Math.floor(plotWidth / 8));
  const seconds = [
    1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600,
    43200, 86400, 172800, 604800, 1209600, 2592000, 7776000, 15552000, 31536000,
  ];
  return (
    seconds.map((s) => s * 1000).find((step) => step >= target) ??
    Math.ceil(target / 31536000000) * 31536000000
  );
}

export function aggregateChartPoints(
  source: ChartPoint[],
  range: ChartRange,
  plotWidth: number,
  aggregation: ChartAggregation,
  origin: number,
): { points: ChartPoint[]; bucketSize: number | null; sourceCount: number } {
  const selected = source.filter(
    (p) =>
      p.start < range.end &&
      p.end > range.start &&
      (aggregation !== "last" || p.end <= range.end),
  );
  const budget = Math.max(2, Math.floor(plotWidth / 8));
  const bucketSize =
    selected.length > budget ? chartBucketSize(range, plotWidth) : null;
  if (!bucketSize) {
    return {
      points: selected.map((p) => {
        const start = Math.max(p.start, range.start);
        const end = Math.min(p.end, range.end);
        return {
          ...p,
          start,
          end,
          value:
            aggregation === "sum"
              ? (p.value * (end - start)) / (p.end - p.start)
              : p.value,
        };
      }),
      bucketSize,
      sourceCount: selected.length,
    };
  }
  const buckets = new Map<string, ChartPoint & { weight: number }>();
  for (const point of selected) {
    const start = Math.max(point.start, range.start);
    const end = Math.min(point.end, range.end);
    if (aggregation === "last") {
      // A closing balance belongs to the bucket ending at that instant.
      const index = Math.ceil((end - origin) / bucketSize) - 1;
      const key = `${point.segment}:${index}`;
      const previous = buckets.get(key);
      buckets.set(key, {
        ...point,
        start: previous?.start ?? start,
        count: (previous?.count ?? 0) + 1,
        weight: 0,
      });
      continue;
    }
    let index = Math.floor((start - origin) / bucketSize);
    while (origin + index * bucketSize < end) {
      const partStart = Math.max(start, origin + index * bucketSize);
      const partEnd = Math.min(end, origin + (index + 1) * bucketSize);
      const duration = partEnd - partStart;
      const key = `${point.segment}:${index}`;
      const bucket = buckets.get(key) ?? {
        start: partStart,
        end: partEnd,
        value: 0,
        count: 0,
        segment: point.segment,
        real: point.real,
        weight: 0,
      };
      bucket.end = Math.max(bucket.end, partEnd);
      bucket.value +=
        point.value *
        (aggregation === "mean"
          ? duration
          : duration / (point.end - point.start));
      bucket.weight += duration;
      bucket.count++;
      buckets.set(key, bucket);
      index++;
    }
  }
  return {
    points: [...buckets.values()].map(({ weight, ...p }) => ({
      ...p,
      value: aggregation === "mean" ? p.value / weight : p.value,
    })),
    bucketSize,
    sourceCount: selected.length,
  };
}

export function chartSegments(points: ChartPoint[]): ChartPoint[][] {
  const segments: ChartPoint[][] = [];
  for (const point of points) {
    const last = segments[segments.length - 1];
    if (last?.[0].segment === point.segment) last.push(point);
    else segments.push([point]);
  }
  return segments;
}

export function chartPointAt(
  points: ChartPoint[],
  instant: number,
  closingBalance = false,
): ChartPoint | undefined {
  // Closing balances include the right boundary. Other interval values include the left.
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (
      closingBalance
        ? points[mid].start < instant
        : points[mid].start <= instant
    )
      lo = mid + 1;
    else hi = mid;
  }
  const point = points[lo - 1];
  return point && (closingBalance ? instant <= point.end : instant < point.end)
    ? point
    : undefined;
}
