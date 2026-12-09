import { useEffect, useMemo, useRef, useState } from "react";
import type { ChartRange } from "./mesaChartAggregation";
import { mesaTableRows, type TableSeries } from "./mesaTableData";
import { selectionLabel } from "./mesaInputSelection";

export function MesaSeriesTable({
  title,
  series,
  range,
  onEdit,
  editingDisabled,
}: {
  title: string;
  series: TableSeries[];
  range: ChartRange | null;
  onEdit: (series: TableSeries, start?: string) => void;
  editingDisabled: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [scroll, setScroll] = useState({ position: 0, maximum: 0 });
  const rows = useMemo(() => mesaTableRows(series, range), [series, range]);
  useEffect(() => {
    const element = viewport.current!;
    const sync = () =>
      setScroll({
        position: element.scrollLeft,
        maximum: Math.max(0, element.scrollWidth - element.clientWidth),
      });
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    observer.observe(table.current!);
    element.addEventListener("scroll", sync, { passive: true });
    sync();
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", sync);
    };
  }, []);
  return (
    <div className="mesa-series-table">
      <div className="mesa-table-toolbar">
        <span>
          {rows.length} fechas ·{" "}
          {range ? "Período seleccionado" : "Todas las fechas"}
        </span>
        <label className="mesa-table-slider">
          Desplazar series
          <input
            aria-label={`Desplazar series · ${title}`}
            type="range"
            min={0}
            max={scroll.maximum}
            value={scroll.position}
            disabled={scroll.maximum === 0}
            onChange={(event) => {
              if (viewport.current)
                viewport.current.scrollLeft = Number(event.target.value);
            }}
          />
        </label>
      </div>
      <div
        ref={viewport}
        className="mesa-table-scroll mesa-wide-table-scroll"
        tabIndex={0}
        role="region"
        aria-label={`Series por fecha · ${title}`}
      >
        <table
          ref={table}
          aria-label={series
            .map((item) => `${item.name} · ${item.unit}`)
            .join(" / ")}
        >
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              {series.map((item) => (
                <th scope="col" key={item.signal_key}>
                  <span>
                    {item.name} ({item.unit})
                  </span>
                  <small>
                    {item.role === "output"
                      ? "Salida"
                      : item.role === "support"
                        ? "Apoyo manual"
                        : item.role === "observation"
                          ? "Medición"
                          : "Entrada"}{" "}
                    · {item.editable ? "Editable" : "Solo lectura"}
                  </small>
                  {item.editable && (
                    <button
                      type="button"
                      disabled={editingDisabled}
                      onClick={() => onEdit(item)}
                    >
                      Editar entrada
                    </button>
                  )}
                  {item.role === "support" && (
                    <button
                      type="button"
                      disabled={editingDisabled}
                      onClick={() => onEdit(item)}
                      data-mesa-manual-manage={item.signal_id}
                    >
                      Gestionar serie manual
                    </button>
                  )}
                  {item.status !== "available" && (
                    <small role="status">
                      {item.message || "Sin datos disponibles"}
                    </small>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>
                  <time
                    dateTime={row.start}
                    title={`${row.start} → ${row.end} (fin exclusivo)`}
                  >
                    {row.start}
                  </time>
                </td>
                {series.map((item, index) => {
                  const point = row.points[index];
                  return (
                    <td key={item.signal_key}>
                      {point && item.editable ? (
                        <button
                          type="button"
                          className="mesa-edit-cell"
                          disabled={editingDisabled}
                          title={`Editar ${item.name} · ${point.start}`}
                          onClick={() => onEdit(item, point.start)}
                        >
                          {point.value}
                        </button>
                      ) : (
                        (point?.value ?? "—")
                      )}
                      {item.input_selection_rows && (
                        <small>
                          {selectionLabel(
                            item,
                            Date.parse(row.start),
                            Date.parse(row.end),
                          )}
                        </small>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={series.length + 1}>
                  Sin datos disponibles en este período.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
