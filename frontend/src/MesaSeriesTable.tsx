import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getCsrfToken, requestJson } from "./api/client";
import { adjustmentValue, pastedColumn } from "./mesaColumnPaste";
import type { ChartRange } from "./mesaChartAggregation";
import {
  detailKey,
  mesaTableRows,
  originalValue,
  type TableRow,
  type TableSeries,
} from "./mesaTableData";
import { selectionLabel } from "./mesaInputSelection";

type Change = { start: string; end: string; text: string };
type ColumnDraft = { version: string; changes: Record<string, Change> };

export function MesaSeriesTable({
  title,
  series,
  range,
  onEdit,
  editingDisabled,
  context,
}: {
  title: string;
  series: TableSeries[];
  range: ChartRange | null;
  onEdit: (series: TableSeries, start?: string) => void;
  editingDisabled: boolean;
  context: { scenario_id: number; case_id: number; variant_id: number };
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [scroll, setScroll] = useState({ position: 0, maximum: 0 });
  const rows = useMemo(() => mesaTableRows(series, range), [series, range]);
  const client = useQueryClient();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, ColumnDraft>>({});
  const [messages, setMessages] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [exportError, setExportError] = useState("");
  const message = (key: string, value: string) =>
    setMessages((m) => ({ ...m, [key]: value }));

  function manualValue(key: string, row: TableRow, index: number) {
    return (
      drafts[key]?.changes[row.key]?.text ?? row.layers[index]?.manual ?? ""
    );
  }

  async function downloadExcel() {
    setExportError("");
    try {
      const { downloadMesaTable } = await import("./mesaTableExcel");
      downloadMesaTable({
        title,
        variantId: context.variant_id,
        series,
        rows,
        expanded,
        manualValue,
      });
    } catch {
      setExportError("No se pudo descargar el Excel. Inténtalo de nuevo.");
    }
  }

  function update(
    item: TableSeries,
    index: number,
    start: number,
    values: string[],
  ) {
    const key = item.adjustment_key!;
    const changes: Record<string, Change> = {};
    values.forEach((text, offset) => {
      const row = rows[start + offset];
      const layer = row.layers[index];
      if (!layer) {
        if (!text.trim()) return;
        throw new Error(
          `La fila ${offset + 1} (${row.start}) no pertenece a esta entrada. Deja esa celda de Excel vacía.`,
        );
      }
      changes[row.key] = { start: layer.start, end: layer.end, text };
    });
    message(key, "");
    if (!Object.keys(changes).length) return;
    setDrafts((all) => ({
      ...all,
      [key]: {
        version: all[key]?.version ?? item.adjustment_version!,
        changes: { ...all[key]?.changes, ...changes },
      },
    }));
  }

  function discard(key: string) {
    setDrafts((all) => {
      const next = { ...all };
      delete next[key];
      return next;
    });
    message(key, "");
  }

  async function save(item: TableSeries) {
    const key = item.adjustment_key!;
    const draft = drafts[key];
    if (!draft || saving[key]) return;
    setSaving((all) => ({ ...all, [key]: true }));
    try {
      const changes = Object.values(draft.changes).map(
        ({ start, end, text }) => ({
          start,
          end,
          value: adjustmentValue(text),
        }),
      );
      await requestJson<number>(
        `/api/scenarios/${context.scenario_id}/mesa/table-adjustments`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": await getCsrfToken(),
          },
          body: JSON.stringify({
            case_id: context.case_id,
            variant_id: context.variant_id,
            input_key: key,
            expected: draft.version,
            changes,
          }),
        },
      );
      await client.invalidateQueries({
        queryKey: [
          "optimization-mesa",
          context.scenario_id,
          context.case_id,
          context.variant_id,
        ],
      });
      discard(key);
      message(key, "Cambios guardados.");
    } catch (error) {
      message(
        key,
        error instanceof Error
          ? error.message
          : "No se pudieron guardar los ajustes.",
      );
    } finally {
      setSaving((all) => ({ ...all, [key]: false }));
    }
  }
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
        <button
          type="button"
          disabled={!rows.length}
          onClick={() => void downloadExcel()}
        >
          Descargar Excel
        </button>
      </div>
      {exportError && <span role="alert">{exportError}</span>}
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
              {series.map((item) => {
                const key = detailKey(item);
                const editPrice =
                  item.signal_key === "price_usd_per_mwh" &&
                  !!item.adjustment_key;
                return (
                  <Fragment
                    key={`${item.signal_key}:${item.run_id ?? "variant"}`}
                  >
                    <th scope="col">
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
                        ·{" "}
                        {item.editable || item.adjustment_key
                          ? "Editable"
                          : "Solo lectura"}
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
                      {key && (
                        <button
                          type="button"
                          aria-expanded={!!expanded[key]}
                          aria-label={
                            !expanded[key] && item.role === "observation"
                              ? `Editar medición de ${item.name}`
                              : !expanded[key] && editPrice
                                ? "Editar CMg"
                                : `${expanded[key] ? "Ocultar" : "Mostrar"} original y ajuste manual de ${item.name}`
                          }
                          onClick={() =>
                            setExpanded((all) => ({ ...all, [key]: !all[key] }))
                          }
                        >
                          {expanded[key]
                            ? "Ocultar detalle"
                            : item.role === "observation"
                              ? "Editar medición"
                              : editPrice
                                ? "Editar CMg"
                                : "Original y ajuste manual"}
                        </button>
                      )}
                      {key && expanded[key] && <small>Valor usado</small>}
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
                    {key && expanded[key] && (
                      <>
                        <th scope="col">
                          Original importado
                          <small>
                            {item.name} ({item.unit})
                          </small>
                        </th>
                        <th scope="col" className="mesa-adjustment-heading">
                          Ajuste manual
                          <small>
                            {item.name} ({item.unit})
                          </small>
                          {item.adjustment_key ? (
                            <div>
                              <small>
                                Pega los valores de Excel sin el encabezado,
                                desde la fecha inicial del ajuste.
                              </small>
                              <button
                                type="button"
                                disabled={
                                  !drafts[key] || saving[key] || editingDisabled
                                }
                                onClick={() => void save(item)}
                              >
                                {saving[key] ? "Guardando…" : "Guardar cambios"}
                              </button>
                              {drafts[key] && (
                                <button
                                  type="button"
                                  disabled={saving[key]}
                                  onClick={() => discard(key)}
                                >
                                  Descartar
                                </button>
                              )}
                            </div>
                          ) : (
                            <small>
                              Sin intervalos editables en la preparación.
                            </small>
                          )}
                          {messages[key] && (
                            <span role="status">{messages[key]}</span>
                          )}
                        </th>
                      </>
                    )}
                  </Fragment>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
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
                  const key = detailKey(item);
                  const layer = row.layers[index];
                  const canAdjust =
                    key &&
                    item.adjustment_key &&
                    !editingDisabled &&
                    !saving[key];
                  return (
                    <Fragment
                      key={`${item.signal_key}:${item.run_id ?? "variant"}`}
                    >
                      <td>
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
                        {item.role === "input" && item.input_selection_rows && (
                          <small>
                            {selectionLabel(
                              item,
                              Date.parse(row.start),
                              Date.parse(row.end),
                            )}
                          </small>
                        )}
                      </td>
                      {key && expanded[key] && (
                        <>
                          <td>{originalValue(row, index) ?? "—"}</td>
                          <td
                            tabIndex={!layer && canAdjust ? 0 : undefined}
                            onPaste={(event) => {
                              if (!canAdjust) return;
                              event.preventDefault();
                              try {
                                update(
                                  item,
                                  index,
                                  rowIndex,
                                  pastedColumn(
                                    event.clipboardData,
                                    rows.length - rowIndex,
                                  ),
                                );
                              } catch (error) {
                                message(
                                  key,
                                  error instanceof Error
                                    ? error.message
                                    : "No se pudo pegar la columna.",
                                );
                              }
                            }}
                          >
                            {layer && item.adjustment_key ? (
                              <input
                                className="mesa-adjustment-value"
                                type="text"
                                inputMode="decimal"
                                aria-label={`Ajuste manual · ${item.name} · ${layer.start}`}
                                value={manualValue(key, row, index)}
                                disabled={!canAdjust}
                                onChange={(event) =>
                                  update(item, index, rowIndex, [
                                    event.target.value,
                                  ])
                                }
                              />
                            ) : (
                              "—"
                            )}
                          </td>
                        </>
                      )}
                    </Fragment>
                  );
                })}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td
                  colSpan={series.reduce(
                    (n, item) => n + (expanded[detailKey(item) ?? ""] ? 3 : 1),
                    1,
                  )}
                >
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
