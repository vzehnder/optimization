import { useRef, useState } from "react";
import { executionChartRange } from "./mesaExecutionRange";
import type { ChartRange } from "./mesaChartAggregation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ApiError,
  getCsrfToken,
  listHydraulicPrices,
  requestJson,
  type ScenarioRun,
} from "./api/client";
import type { components } from "./api/schema";
import { RunProgressPanel } from "./RunProgress";

type Mesa = components["schemas"]["MesaResponse"];
type Preparation = components["schemas"]["MesaHydraulicRequest"];
type RunRequest = components["schemas"]["MesaHydraulicRunRequest"];
type Sources = components["schemas"]["MesaHydraulicSources"];
type Preview = {
  preparation_hash: string;
  period_count: number;
  preview_periods: Array<{
    timestamp: string;
    duration_hours: number;
    price_usd_per_mwh?: number;
    natural_inflow_m3s: Record<string, number>;
    minimum_flow_m3s?: Record<string, number>;
  }>;
  generation_metadata: {
    date_range: { start: string; end: string };
    source_scenario_version_id: number;
    hydraulic_simulation: { objective: string; resolution_hours: number };
  };
};
type MesaRun = ScenarioRun & {
  materialized_lineage?: { mesa_hydraulic_execution?: Preparation };
};
const statuses: Record<string, string> = {
  queued: "En cola",
  running: "En ejecución",
  succeeded: "Completada",
  failed: "Fallida",
};

async function post<T>(path: string, payload: unknown) {
  return requestJson<T>(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": await getCsrfToken(),
    },
    body: JSON.stringify(payload),
  });
}

export function MesaHydraulicExecution({
  data,
  editing,
  onResults,
  onRangeChange,
  caseRevision = 0,
}: {
  data: Mesa;
  editing: boolean;
  onResults: (id: number) => void;
  onRangeChange: (range: ChartRange | null) => void;
  caseRevision?: number;
}) {
  const { scenario_id: scenarioId, case_id: caseId } = data.context;
  const path = `/api/scenarios/${scenarioId}/mesa/hydraulic-execution`;
  const queryClient = useQueryClient();
  const sources = useQuery({
    queryKey: ["mesa-hydraulic-sources", scenarioId, caseId],
    queryFn: ({ signal }) =>
      requestJson<Sources>(`${path}/sources?case_id=${caseId}`, { signal }),
    refetchOnWindowFocus: false,
    retry: false,
  });
  const prices = useQuery({
    queryKey: ["hydraulic-simulation-prices", scenarioId],
    queryFn: ({ signal }) => listHydraulicPrices(scenarioId, signal),
    retry: false,
  });
  const runKey = ["mesa-hydraulic-execution", scenarioId, caseId];
  const state = useQuery({
    queryKey: runKey,
    queryFn: ({ signal }) =>
      requestJson<{ run: MesaRun | null }>(`${path}?case_id=${caseId}`, {
        signal,
      }),
    refetchInterval: (q) =>
      !q.state.data?.run ||
      ["queued", "running"].includes(q.state.data.run.status)
        ? 1500
        : false,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const [form, setForm] = useState<Preparation>(() => ({
    case_id: caseId,
    source_scenario_version_id: 0,
    range_start: "",
    range_end: "",
    resolution_hours: 1,
    objective: "market_value",
    terminal_water_values_usd_per_hm3: {},
    mip_rel_gap: 0.0001,
    price_signal_key: "price_usd_per_mwh",
    price_time_series_set_id: null,
  }));
  const [prepared, setPrepared] = useState<{
    preview: Preview;
    request: RunRequest;
    source: string;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const run = state.data?.run;
  const active = !!run && ["queued", "running"].includes(run.status);
  const source = sources.data?.sources.find(
    (s) => s.id === form.source_scenario_version_id,
  );
  const signature = JSON.stringify([
    caseRevision,
    data.components
      .filter((c) => c.entity_type !== "manual_series")
      .map((c) => [
        c.entity_id,
        c.parameters,
        c.series.role === "output" ? null : c.series,
      ]),
  ]);
  const valid = !!prepared && prepared.source === signature && !editing;
  const executed = run?.materialized_lineage?.mesa_hydraulic_execution;

  function change(changes: Partial<Preparation>) {
    const next = { ...form, ...changes };
    setForm(next);
    if ("range_start" in changes || "range_end" in changes) {
      const range = executionChartRange({ ...next, timezone: "UTC" });
      if (range || !next.range_start || !next.range_end) onRangeChange(range);
    }
    setPrepared(null);
    setError("");
  }
  function selectSource(id: number) {
    const chosen = sources.data?.sources.find((s) => s.id === id);
    const next = chosen
      ? {
          case_id: caseId,
          source_scenario_version_id: id,
          range_start: form.range_start || chosen.range_start,
          range_end: form.range_end || chosen.range_end,
          resolution_hours: chosen.resolution_hours,
          objective: form.objective,
          terminal_water_values_usd_per_hm3:
            chosen.terminal_water_values_usd_per_hm3,
          mip_rel_gap: chosen.mip_rel_gap,
          price_signal_key: form.price_signal_key,
          price_time_series_set_id: form.price_time_series_set_id,
        }
      : { ...form, source_scenario_version_id: 0 };
    onRangeChange(executionChartRange({ ...next, timezone: "UTC" }));
    setPrepared(null);
    setError("");
    setForm(next);
  }
  async function validate() {
    if (busy.current || !source) return;
    busy.current = true;
    setPending(true);
    setError("");
    setPrepared(null);
    try {
      const preview = await post<Preview>(path + "/preview", form);
      setPrepared({
        preview,
        source: signature,
        request: {
          ...form,
          expected_preparation_hash: preview.preparation_hash,
          idempotency_key: crypto.randomUUID(),
        },
      });
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function execute() {
    if (busy.current || !prepared || !valid) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const accepted = await post<MesaRun>(path + "/runs", prepared.request);
      queryClient.setQueryData(runKey, { run: accepted });
      setPrepared(null);
      void state.refetch();
    } catch (failure) {
      setError((failure as Error).message);
      if (failure instanceof ApiError && failure.status === 409)
        setPrepared(null);
      void state.refetch();
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const priceOptions = (prices.data ?? []).flatMap((p) =>
    p.signals
      .filter((s) =>
        ["price_usd_per_mwh", "export_price_usd_per_mwh"].includes(
          s.signal_key,
        ),
      )
      .map((s) => ({
        value: `${p.id}:${s.signal_key}`,
        label: `${p.name} · v${p.version_number} · ${s.signal_key === "export_price_usd_per_mwh" ? "Venta" : "CMg"}`,
      })),
  );
  const incompatibleWater =
    form.objective === "energy" &&
    Object.values(form.terminal_water_values_usd_per_hm3 ?? {}).some(
      (v) => v > 0,
    );
  return (
    <section
      className="mesa-execution"
      aria-label="Ejecución de red hidráulica"
    >
      <div className="mesa-execution-summary">
        <details className="mesa-execution-form">
          <summary>Preparar ejecución</summary>
          <p>
            Elige el período y la versión de la red que quieres ejecutar. Puedes
            indicar las fechas antes de seleccionar la versión; si las dejas
            vacías, se completan con su cobertura.
          </p>
          <details>
            <summary>Qué son las versiones y qué hace cada botón</summary>
            <p>
              Una versión es una copia guardada e inmutable de la red, sus
              parámetros y sus series de entrada. La ejecución utiliza las
              entradas de la versión fuente que selecciones. Cambiar la variante
              de la mesa no sustituye esa versión. Para ejecutar cambios
              posteriores, incorpóralos en una nueva versión validada y
              promovida desde el diagrama hidráulico. «v3» identifica el formato
              del modelo, no el número de versión.
            </p>
            <ul>
              <li>
                <strong>Actualizar versiones:</strong> vuelve a consultar la
                lista disponible; no crea una versión ni incorpora cambios.
              </li>
              <li>
                <strong>Validar red hidráulica:</strong> comprueba las entradas
                y la cobertura del período, adapta las series a la resolución
                elegida y muestra una vista previa. No ejecuta el cálculo.
              </li>
              <li>
                <strong>Ejecutar red hidráulica:</strong> guarda una nueva
                versión con las entradas y opciones validadas e inicia el
                cálculo. Si cambias la preparación, debes volver a validar.
              </li>
              <li>
                <strong>Ver avance y log hidráulico:</strong> muestra el estado
                y los mensajes del cálculo. Al completarse, «Ver resultados
                hidráulicos en la mesa» carga sus resultados en los gráficos.
              </li>
            </ul>
          </details>
          {sources.isPending && (
            <p role="status">Cargando versiones de la red…</p>
          )}
          {sources.isError && (
            <p role="alert">
              No se pudieron cargar las versiones.{" "}
              <button onClick={() => void sources.refetch()}>
                Reintentar versiones
              </button>
            </p>
          )}
          {sources.data?.sources.length === 0 && (
            <p role="status">
              No hay versiones de la red disponibles. Puedes indicar las fechas,
              pero para validar y ejecutar debes crear una versión: valida y
              promueve la red desde el diagrama hidráulico del escenario.
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void validate();
            }}
          >
            <fieldset disabled={pending || editing || active}>
              <label>
                Versión fuente de la red
                <select
                  value={form.source_scenario_version_id || ""}
                  required
                  onChange={(e) => selectSource(Number(e.target.value))}
                >
                  <option value="">Selecciona una versión de la red</option>
                  {sources.data?.sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      Versión {s.version_number} · #{s.id}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={() => void sources.refetch()}>
                Actualizar versiones
              </button>
              <label>
                Inicio de ejecución (UTC)
                <input
                  type="datetime-local"
                  required
                  value={form.range_start.slice(0, 16)}
                  onChange={(e) =>
                    change({
                      range_start: e.target.value
                        ? `${e.target.value}:00Z`
                        : "",
                    })
                  }
                />
              </label>
              <label>
                Fin de ejecución (exclusivo, UTC)
                <input
                  type="datetime-local"
                  required
                  value={form.range_end.slice(0, 16)}
                  onChange={(e) =>
                    change({
                      range_end: e.target.value ? `${e.target.value}:00Z` : "",
                    })
                  }
                />
              </label>
              {source && (
                <>
                  <label>
                    Resolución hidráulica (horas)
                    <input
                      type="number"
                      required
                      min="0.000001"
                      step="any"
                      value={form.resolution_hours}
                      onChange={(e) =>
                        change({ resolution_hours: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label>
                    Objetivo hidráulico
                    <select
                      value={form.objective ?? "market_value"}
                      onChange={(e) =>
                        change({
                          objective: e.target.value as Preparation["objective"],
                          price_time_series_set_id: null,
                        })
                      }
                    >
                      <option value="market_value">
                        Ingresos con CMg (USD)
                      </option>
                      <option value="energy">Energía (MWh)</option>
                    </select>
                  </label>
                  {form.objective === "market_value" && (
                    <label>
                      CMg para la ejecución
                      <select
                        required
                        value={
                          form.price_time_series_set_id
                            ? `${form.price_time_series_set_id}:${form.price_signal_key}`
                            : ""
                        }
                        onChange={(e) => {
                          const [id, key] = e.target.value.split(":");
                          change({
                            price_time_series_set_id: Number(id),
                            price_signal_key:
                              key as Preparation["price_signal_key"],
                          });
                        }}
                      >
                        <option value="">Selecciona CMg</option>
                        {priceOptions.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Gap relativo hidráulico
                    <input
                      type="number"
                      required
                      min="0"
                      step="any"
                      value={form.mip_rel_gap ?? 0.0001}
                      onChange={(e) =>
                        change({ mip_rel_gap: Number(e.target.value) })
                      }
                    />
                  </label>
                  {Object.entries(
                    form.terminal_water_values_usd_per_hm3 ?? {},
                  ).map(([id, value]) => (
                    <label key={id}>
                      Valor terminal {id} (USD/hm³)
                      <input
                        type="number"
                        required
                        min="0"
                        step="any"
                        value={value}
                        onChange={(e) =>
                          change({
                            terminal_water_values_usd_per_hm3: {
                              ...form.terminal_water_values_usd_per_hm3,
                              [id]: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </label>
                  ))}
                </>
              )}
            </fieldset>
            {!source && sources.data && sources.data.sources.length > 0 && (
              <p role="status">
                Selecciona una versión de la red para habilitar la validación.
                Las fechas que indiques se conservarán.
              </p>
            )}
            <p>
              Fechas en UTC. El fin es exclusivo: para incluir un día completo,
              termina a las 00:00 del día siguiente. Los gráficos se ajustan al
              período elegido.
            </p>
            {source && (
              <>
                <p>
                  Se ejecutarán las entradas guardadas en la versión
                  seleccionada. Los cambios posteriores necesitan una nueva
                  versión.
                </p>
                <p>
                  Fuente #{source.id} · Cobertura: {source.range_start} →{" "}
                  {source.range_end} · [inicio, fin exclusivo), UTC. Resolución
                  original: {source.resolution_hours} h.
                </p>
                <details>
                  <summary>
                    Componentes incluidos ({source.components.length})
                  </summary>
                  <ul>
                    {source.components.map((c) => (
                      <li key={`${c.component_type}:${c.entity_id}`}>
                        {c.name} · {c.entity_id} · {c.component_type}
                      </li>
                    ))}
                  </ul>
                </details>
              </>
            )}
            <p>
              Remuestreo explícito: aportes y CMg por promedio ponderado por
              duración; caudales mínimos por máximo; pasos más finos conservan
              el valor de origen. Entre 1 y 100000 intervalos completos.
            </p>
            {prices.isError && (
              <p role="alert">
                No se pudo cargar el CMg.{" "}
                <button type="button" onClick={() => void prices.refetch()}>
                  Reintentar CMg
                </button>
              </p>
            )}
            {incompatibleWater && (
              <p role="alert">
                El objetivo energético requiere valores terminales del agua
                iguales a cero.
              </p>
            )}
            {editing && (
              <p role="status">
                Guarda o descarta los cambios pendientes antes de validar.
              </p>
            )}
            {prepared && !valid && (
              <p role="status">
                La entrada cambió. Preparación pendiente de revalidación.
              </p>
            )}
            {valid && (
              <div role="status">
                <p>
                  Preparación válida · {prepared.preview.period_count}{" "}
                  intervalos · Cobertura completa · UTC
                  <br />
                  {prepared.preview.generation_metadata.date_range.start} →{" "}
                  {prepared.preview.generation_metadata.date_range.end} (fin
                  exclusivo)
                </p>
                <div
                  className="mesa-table-scroll"
                  tabIndex={0}
                  role="region"
                  aria-label="Intervalos preparados de la red"
                >
                  <table aria-label="Vista previa hidráulica">
                    <thead>
                      <tr>
                        <th>Inicio UTC</th>
                        <th>Horas</th>
                        <th>Aportes (m³/s)</th>
                        <th>Mínimos (m³/s)</th>
                        <th>CMg (USD/MWh)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {prepared.preview.preview_periods.map((p) => (
                        <tr key={p.timestamp}>
                          <td>{p.timestamp}</td>
                          <td>{p.duration_hours}</td>
                          <td>
                            {Object.entries(p.natural_inflow_m3s)
                              .map(([id, v]) => `${id}: ${v}`)
                              .join("; ")}
                          </td>
                          <td>
                            {Object.entries(p.minimum_flow_m3s ?? {})
                              .map(([id, v]) => `${id}: ${v}`)
                              .join("; ") || "—"}
                          </td>
                          <td>{p.price_usd_per_mwh ?? "No aplica"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {prepared.preview.period_count > 12 && (
                  <p>
                    Vista previa: primeros 12 intervalos; la ejecución incluye
                    todos.
                  </p>
                )}
              </div>
            )}
            <div className="mesa-execution-actions">
              <button
                type="submit"
                disabled={
                  !source || pending || editing || active || incompatibleWater
                }
              >
                Validar red hidráulica
              </button>
              <button
                type="button"
                disabled={
                  !valid ||
                  pending ||
                  active ||
                  state.isPending ||
                  state.isError
                }
                onClick={() => void execute()}
              >
                Ejecutar red hidráulica
              </button>
              {pending && <span role="status">Validando y preparando…</span>}
            </div>
          </form>
        </details>
        <span aria-live="polite">
          {run ? (
            <>
              <strong>Ejecución hidráulica #{run.id}</strong> ·{" "}
              {statuses[run.status] ?? run.status}
            </>
          ) : (
            "Sin ejecución hidráulica desde la mesa"
          )}
        </span>
        {run?.status === "succeeded" && (
          <button type="button" onClick={() => onResults(run.id)}>
            Ver resultados hidráulicos en la mesa
          </button>
        )}
      </div>
      {error && (
        <p role="alert">
          {error} Revisa la preparación o reintenta la misma solicitud.
        </p>
      )}
      {state.isError && (
        <p role="alert">
          No se pudo actualizar el avance hidráulico. La ejecución se conserva.{" "}
          <button onClick={() => void state.refetch()}>
            Reintentar conexión hidráulica
          </button>
        </p>
      )}
      {run?.status === "failed" && (
        <p role="alert">
          La ejecución hidráulica falló:{" "}
          {run.error_message || "No se obtuvieron resultados."} Revisa las
          entradas y vuelve a validar.
        </p>
      )}
      {run && (
        <details className="mesa-execution-progress">
          <summary>Ver avance y log hidráulico</summary>
          {executed && (
            <p>
              Fuente #{executed.source_scenario_version_id} · Período del run:{" "}
              {executed.range_start} → {executed.range_end} (fin exclusivo) ·{" "}
              {executed.resolution_hours} h · Objetivo {executed.objective}
            </p>
          )}
          <RunProgressPanel run={run} updatedAt={state.dataUpdatedAt} />
        </details>
      )}
    </section>
  );
}
