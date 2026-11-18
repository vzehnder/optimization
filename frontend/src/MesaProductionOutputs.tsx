import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { getCsrfToken, requestJson } from "./api/client";
import type { components } from "./api/schema";
import { MesaChart } from "./MesaChart";
import { MesaOperationalComparison } from "./MesaOperationalComparison";

type Context = components["schemas"]["MesaContext"];
type Outputs = components["schemas"]["ProductionOutputs"];
const seriesKey = (s: Outputs["series"][number]) =>
  `${s.object_id}:${s.signal_key}`;
const solverLabel: Record<string, string> = {
  queued: "En cola",
  running: "Ejecutando",
  succeeded: "Completado",
  failed: "Fallido",
  cancelled: "Cancelado",
};
const consolidationLabel = {
  pending: "Pendiente",
  failed: "Fallida",
  consolidated: "Consolidada",
};

export function MesaProductionOutputs({ context }: { context: Context }) {
  const [search, setSearch] = useSearchParams();
  const production = context.production!;
  const initialStart = search.get("output_start") ?? production.grid_anchor;
  const initialEnd =
    search.get("output_end") ??
    new Date(
      Date.parse(initialStart) + production.resolution_hours * 24 * 3600000,
    ).toISOString();
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState<number | null>(null);
  const mode = search.get("output_view");
  const comparing = search.get("output_comparison") === "real";
  const path = `/api/scenarios/${context.scenario_id}/mesa/production`;
  const rangeStart = search.get("output_start") ?? initialStart;
  const rangeEnd = search.get("output_end") ?? initialEnd;
  const query = useQuery({
    queryKey: [
      "mesa-production-outputs",
      context.case_id,
      rangeStart,
      rangeEnd,
    ],
    queryFn: ({ signal }) =>
      requestJson<Outputs>(
        `${path}/outputs?${new URLSearchParams({ case_id: String(context.case_id), range_start: rangeStart, range_end: rangeEnd })}`,
        { signal },
      ),
    refetchInterval: 2000,
    retry: false,
  });
  function update(changes: Record<string, string | null>) {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setSearch(next, { replace: true });
  }
  const data = query.data;
  const selected =
    data?.series.find((s) => seriesKey(s) === search.get("output_signal")) ??
    data?.series[0];
  const points = selected?.points ?? [];
  return (
    <details className="mesa-production-output" open={!!mode}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          update({ output_view: mode ? null : "chart" });
        }}
      >
        Salida operativa consolidada
      </summary>
      <section aria-label="Consulta de salida operativa">
        <p>
          Óptimo vigente por fechas · Grilla de {production.resolution_hours} h
          · {production.timezone}. Puede incluir recálculos posteriores a la
          operación.
        </p>
        <form
          className="mesa-production-range"
          onSubmit={(event) => {
            event.preventDefault();
            update({ output_start: start, output_end: end });
          }}
        >
          <label>
            Inicio con offset
            <input
              value={start}
              onChange={(e) => setStart(e.target.value)}
              required
            />
          </label>
          <label>
            Fin exclusivo con offset
            <input
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              required
            />
          </label>
          <button type="submit">Consultar salida</button>
        </form>
        {query.isError && <p role="alert">{query.error.message}</p>}
        {query.isPending && <p role="status">Cargando salida operativa…</p>}
        {data?.output_status === "empty" && (
          <p role="status">
            Sin salida operativa consolidada para este período. Las fechas sin
            optimizar permanecen vacías.
          </p>
        )}
        {!!data?.series.length && (
          <>
            <label className="mesa-production-selection">
              Activo y variable de salida
              <select
                value={selected ? seriesKey(selected) : ""}
                onChange={(e) => update({ output_signal: e.target.value })}
              >
                {data.series.map((s) => (
                  <option key={seriesKey(s)} value={seriesKey(s)}>
                    {s.asset_name} · {s.name} · {s.unit}
                  </option>
                ))}
              </select>
            </label>
            <p>
              Objeto #{selected?.object_id} · {selected?.entity_id} ·{" "}
              {selected?.signal_key} ·{" "}
              {selected?.temporal_convention === "period_end"
                ? "Estado al fin del período"
                : "Promedio del período"}
              . Intervalos [inicio, fin).
            </p>
            <div className="mesa-production-switch">
              <button
                type="button"
                aria-pressed={mode !== "table"}
                onClick={() => update({ output_view: "chart" })}
              >
                Gráfico
              </button>
              <button
                type="button"
                aria-pressed={mode === "table"}
                onClick={() => update({ output_view: "table" })}
              >
                Tabla
              </button>
            </div>
            <label className="mesa-operational-toggle">
              <input
                type="checkbox"
                checked={comparing}
                onChange={(e) =>
                  update({
                    output_comparison: e.target.checked ? "real" : null,
                  })
                }
              />
              Comparar con operación real
            </label>
            {comparing && selected && (
              <MesaOperationalComparison
                key={`${seriesKey(selected)}:${rangeStart}:${rangeEnd}`}
                context={context}
                target={selected}
                start={rangeStart}
                end={rangeEnd}
                table={mode === "table"}
              />
            )}
            {!comparing && mode !== "table" && selected && (
              <div className="mesa-production-chart">
                <MesaChart
                  range={{
                    start: Date.parse(rangeStart),
                    end: Date.parse(rangeEnd),
                  }}
                  entries={[
                    {
                      id: seriesKey(selected),
                      signalKey: selected.signal_key,
                      series: {
                        name: selected.name,
                        signal_key: selected.signal_key,
                        unit: selected.unit,
                        role: "output",
                        status: "available",
                        editable: false,
                        input_sources: false,
                        real_layers: false,
                        message: "",
                        points: points.flatMap((p) =>
                          p.value === null
                            ? []
                            : [{ start: p.start, end: p.end, value: p.value }],
                        ),
                      },
                    },
                  ]}
                />
              </div>
            )}
            <details
              hidden={comparing}
              open={mode === "table"}
              className="mesa-production-provenance"
            >
              <summary>Valores y procedencia por intervalo</summary>
              <div
                className="mesa-production-table"
                tabIndex={0}
                role="region"
                aria-label="Tabla y procedencia de salida"
              >
                <table aria-label="Salida operativa por intervalo">
                  <thead>
                    <tr>
                      <th>Intervalo UTC [inicio, fin)</th>
                      <th>Óptimo ({selected?.unit})</th>
                      <th>Procedencia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {points.map((p) => (
                      <tr key={p.start}>
                        <td>
                          {p.start}
                          <br />
                          {p.end}
                        </td>
                        <td>
                          {p.value ??
                            (p.absence_reason === "not_in_snapshot"
                              ? "Ausente en este snapshot"
                              : "Sin optimizar")}
                        </td>
                        <td>
                          {p.run_id ? (
                            <details>
                              <summary>
                                Run #{p.run_id} · Snapshot #
                                {p.scenario_version_id} · Orden{" "}
                                {p.request_order}
                              </summary>
                              <p>
                                Solicitud: {p.requested_at}
                                <br />
                                Hash: {p.snapshot_hash}
                              </p>
                            </details>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
        <details className="mesa-production-requests">
          <summary>
            Solicitudes y consolidación ({data?.requests.length ?? 0})
          </summary>
          {data?.requests.map((r) => (
            <div key={r.run_id}>
              <p>
                Run #{r.run_id} · Solicitud {r.request_order} · Solver:{" "}
                {solverLabel[r.solver_status] ?? r.solver_status} ·
                Consolidación: {consolidationLabel[r.status]}
              </p>
              {r.error && <p role="alert">{r.error}</p>}
              {r.retention_detail && (
                <p>
                  {["pending", "removing"].includes(r.retention_status ?? "")
                    ? "Retirada pendiente. "
                    : ""}
                  {r.retention_detail}
                </p>
              )}
              {r.solver_status === "succeeded" &&
                (r.status !== "consolidated" ||
                  ["pending", "removing"].includes(
                    r.retention_status ?? "",
                  )) && (
                  <button
                    disabled={retrying !== null}
                    type="button"
                    onClick={async () => {
                      setRetrying(r.run_id);
                      setError("");
                      try {
                        const csrf = await getCsrfToken();
                        await requestJson(
                          `${path}/runs/${r.run_id}/consolidate`,
                          {
                            method: "POST",
                            headers: {
                              "Content-Type": "application/json",
                              "X-CSRF-Token": csrf,
                            },
                            body: JSON.stringify({ case_id: context.case_id }),
                          },
                        );
                        await query.refetch();
                      } catch (failure) {
                        setError((failure as Error).message);
                      } finally {
                        setRetrying(null);
                      }
                    }}
                  >
                    Reintentar{" "}
                    {r.status === "consolidated" ? "retirada" : "consolidación"}{" "}
                    de run #{r.run_id}
                  </button>
                )}
            </div>
          ))}
        </details>
        {error && <p role="alert">{error}</p>}
      </section>
    </details>
  );
}
