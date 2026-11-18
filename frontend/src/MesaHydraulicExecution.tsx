import { useEffect, useRef, useState, type RefObject } from "react";
import { executionChartRange } from "./mesaExecutionRange";
import type { ChartRange } from "./mesaChartAggregation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ApiError,
  getCsrfToken,
  requestJson,
  type ScenarioRun,
} from "./api/client";
import type { components } from "./api/schema";
import { RunProgressPanel } from "./RunProgress";
import { CancelRunButton } from "./CancelRunButton";
import { RunTimeoutField } from "./RunTimeoutField";
import { MesaInitialStates } from "./MesaInitialStates";
import { useMesaRunResults } from "./useMesaRunResults";
import {
  saveVariant,
  waterValuesForNetwork,
  type VariantState,
  type VariantDraft,
  type VariantParameters,
} from "./mesaVariants";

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
    plant_price_usd_per_mwh?: Record<string, number>;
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
  cancelled: "Cancelada",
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

type Props = {
  data: Mesa;
  editing: boolean;
  onResults: (id: number) => void;
  onRangeChange: (range: ChartRange | null) => void;
  caseRevision?: number;
  draftRef?: RefObject<VariantDraft | null>;
};

export function MesaHydraulicExecution(props: Props) {
  const { scenario_id, case_id, variant_id } = props.data.context;
  const variant = useQuery({
    queryKey: [
      "mesa-variant",
      scenario_id,
      variant_id,
      props.data.context.variant_revision_id,
    ],
    queryFn: ({ signal }) =>
      requestJson<VariantState>(
        `/api/scenarios/${scenario_id}/mesa/variants/${variant_id}?case_id=${case_id}`,
        { signal },
      ),
    refetchOnWindowFocus: false,
    placeholderData: (previous) => previous,
  });
  const sources = useQuery({
    queryKey: [
      "mesa-hydraulic-sources",
      scenario_id,
      case_id,
      variant_id,
      props.data.context.variant_revision_id,
    ],
    queryFn: ({ signal }) =>
      requestJson<Sources>(
        `/api/scenarios/${scenario_id}/mesa/hydraulic-execution/sources?case_id=${case_id}&variant_id=${variant_id}`,
        { signal },
      ),
    refetchOnWindowFocus: false,
    placeholderData: (previous) => previous,
  });
  if (variant.isError || sources.isError)
    return (
      <p role="alert">
        No se pudo cargar la preparación.{" "}
        <button
          onClick={() => {
            void variant.refetch();
            void sources.refetch();
          }}
        >
          Recargar preparación
        </button>
      </p>
    );
  if (!variant.data || !sources.data)
    return <p role="status">Cargando variante de entrada…</p>;
  return (
    <HydraulicExecutionForm
      {...props}
      variantState={variant.data}
      initialSources={sources.data}
    />
  );
}

function HydraulicExecutionForm({
  data,
  editing,
  onResults,
  onRangeChange,
  caseRevision = 0,
  draftRef,
  variantState,
  initialSources,
}: Props & { variantState: VariantState; initialSources: Sources }) {
  const { scenario_id: scenarioId, case_id: caseId } = data.context;
  const production =
    data.context.operating_mode === "production"
      ? data.context.production
      : null;
  const path = `/api/scenarios/${scenarioId}/mesa/hydraulic-execution`;
  const queryClient = useQueryClient();
  const sources = useQuery({
    queryKey: [
      "mesa-hydraulic-sources",
      scenarioId,
      caseId,
      data.context.variant_id,
      data.context.variant_revision_id,
    ],
    queryFn: ({ signal }) =>
      requestJson<Sources>(
        `${path}/sources?case_id=${caseId}&variant_id=${data.context.variant_id}`,
        { signal },
      ),
    refetchOnWindowFocus: false,
    retry: false,
    placeholderData: (previous) => previous,
  });
  const [savedRevision, setSavedRevision] = useState(variantState.revision);
  const runKey = [
    "mesa-hydraulic-execution",
    scenarioId,
    caseId,
    data.context.variant_id,
  ];
  const state = useQuery({
    queryKey: runKey,
    queryFn: ({ signal }) =>
      requestJson<{ run: MesaRun | null }>(
        `${path}?case_id=${caseId}&variant_id=${data.context.variant_id}`,
        {
          signal,
        },
      ),
    refetchInterval: (q) =>
      !q.state.data?.run ||
      ["queued", "running"].includes(q.state.data.run.status)
        ? 1500
        : false,
    refetchOnWindowFocus: false,
    retry: false,
  });
  function fromSaved(): Preparation {
    const params = variantState.revision.configuration.parameters;
    const base = initialSources.sources.find(
      (s) =>
        s.id === variantState.revision.configuration.base_scenario_version_id,
    );
    return {
      case_id: caseId,
      source_scenario_version_id: base?.id ?? 0,
      range_start: base?.range_start ?? "",
      range_end: base?.range_end ?? "",
      resolution_hours: production?.resolution_hours ?? 1,
      timeout_seconds: 300,
      objective: params.objective ?? "market_value",
      terminal_water_values_usd_per_hm3:
        params.terminal_water_values_usd_per_hm3 ??
        base?.terminal_water_values_usd_per_hm3 ??
        {},
      mip_rel_gap: params.mip_rel_gap ?? base?.mip_rel_gap ?? 0.0001,
      price_signal_key: params.price_signal_key ?? "price_usd_per_mwh",
      price_time_series_set_id: params.price_time_series_set_id ?? null,
    };
  }
  const [form, setForm] = useState<Preparation>(fromSaved);
  const [savedForm, setSavedForm] = useState<Preparation>(fromSaved);
  const configuration = (value: Preparation) => ({
    base: value.source_scenario_version_id,
    parameters: {
      ...savedRevision.configuration.parameters,
      objective: value.objective,
      terminal_water_values_usd_per_hm3:
        value.terminal_water_values_usd_per_hm3,
      mip_rel_gap: value.mip_rel_gap,
      price_time_series_set_id: value.price_time_series_set_id,
      price_signal_key: value.price_signal_key,
    } as VariantParameters,
  });
  const dirty =
    JSON.stringify(configuration(form)) !==
    JSON.stringify(configuration(savedForm));
  const [prepared, setPrepared] = useState<{
    preview: Preview;
    request: RunRequest;
    source: string;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  const run = state.data?.run;
  const followRunResults = useMesaRunResults(run, onResults);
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
  const valid =
    !!prepared && prepared.source === signature && !editing && !dirty;
  const executed = run?.materialized_lineage?.mesa_hydraulic_execution;
  if (
    !dirty &&
    variantState.revision.revision_number > savedRevision.revision_number
  ) {
    const next = {
      ...fromSaved(),
      range_start: form.range_start,
      range_end: form.range_end,
      resolution_hours: form.resolution_hours,
      timeout_seconds: form.timeout_seconds,
    };
    setSavedRevision(variantState.revision);
    setForm(next);
    setSavedForm(next);
    setPrepared(null);
  }

  async function save() {
    if (busy.current || !form.source_scenario_version_id) return false;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const result = await saveVariant(
        scenarioId,
        data.context.variant_id,
        caseId,
        savedRevision.id,
        form.source_scenario_version_id,
        configuration(form).parameters,
      );
      setSavedRevision(result.revision);
      setSavedForm(form);
      setPrepared(null);
      void queryClient.invalidateQueries({ queryKey: ["optimization-mesa"] });
      void queryClient.invalidateQueries({ queryKey: ["mesa-history"] });
      return true;
    } catch (failure) {
      setError((failure as Error).message);
      return false;
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  function discard() {
    setForm({
      ...savedForm,
      range_start: form.range_start,
      range_end: form.range_end,
      resolution_hours: form.resolution_hours,
      timeout_seconds: form.timeout_seconds,
    });
    setPrepared(null);
    setError("");
  }
  useEffect(() => {
    if (draftRef) draftRef.current = { dirty, save, discard };
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      if (draftRef) draftRef.current = null;
      window.removeEventListener("beforeunload", warn);
    };
  });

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
          resolution_hours:
            production?.resolution_hours ?? chosen.resolution_hours,
          timeout_seconds: form.timeout_seconds,
          objective: form.objective,
          terminal_water_values_usd_per_hm3: waterValuesForNetwork(
            form.terminal_water_values_usd_per_hm3,
            chosen.terminal_water_values_usd_per_hm3,
          ),
          mip_rel_gap: form.mip_rel_gap ?? chosen.mip_rel_gap,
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
      const request: Preparation = {
        case_id: caseId,
        variant_id: data.context.variant_id,
        variant_revision_id: savedRevision.id,
        range_start: form.range_start,
        range_end: form.range_end,
        resolution_hours: form.resolution_hours,
        timeout_seconds: form.timeout_seconds,
        objective: form.objective,
        price_signal_key: form.price_signal_key,
      };
      const preview = await post<Preview>(path + "/preview", request);
      setPrepared({
        preview,
        source: signature,
        request: {
          ...request,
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
      followRunResults(accepted.id);
      queryClient.setQueryData(runKey, { run: accepted });
      setPrepared({
        ...prepared,
        request: { ...prepared.request, idempotency_key: crypto.randomUUID() },
      });
      void queryClient.invalidateQueries({ queryKey: ["mesa-history"] });
      void state.refetch();
      void queryClient.invalidateQueries({
        queryKey: [
          "mesa-hydraulic-sources",
          scenarioId,
          caseId,
          data.context.variant_id,
        ],
      });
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
        <details className="mesa-execution-form mesa-hydraulic-preparation">
          <summary>Preparar ejecución</summary>
          <p>
            Ejecuta la variante guardada para el período elegido. El CMg se toma
            de las series de cada central. Las fechas no crean revisiones de
            variante.
          </p>
          <details>
            <summary>Qué son las versiones y qué hace cada botón</summary>
            <p>
              La variante conserva su identidad al guardar. Cada cambio agrega
              una revisión con su base, parámetros y series. Una versión
              ejecutable congela esas entradas para un período; repetir la
              preparación reutiliza la versión y crea una corrida nueva. «v3»
              identifica el formato del modelo.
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
                <strong>Ejecutar red hidráulica:</strong> reutiliza o crea la
                versión de las entradas validadas e inicia una corrida nueva. Si
                cambias la preparación, debes volver a validar.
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
          <MesaInitialStates
            context={data.context}
            at={form.range_start}
            timezone="UTC"
            disabled={pending || editing || active || dirty}
            onChange={() => setPrepared(null)}
          />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void validate();
            }}
          >
            <fieldset
              className="mesa-preparation-fields"
              disabled={pending || editing || active}
            >
              <section className="mesa-preparation-section">
                <h2>Red de referencia</h2>
                <p className="mesa-preparation-note">
                  Variante «{data.context.variant_name}» · revisión{" "}
                  {savedRevision.revision_number}.
                  {savedRevision.configuration.base_scenario_version_id
                    ? ` Red de referencia #${savedRevision.configuration.base_scenario_version_id}.`
                    : " Elige una red promovida y guarda su asociación con esta variante."}
                </p>
                <div className="mesa-preparation-source">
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
                  <button
                    className="mesa-preparation-secondary"
                    type="button"
                    onClick={() => void sources.refetch()}
                  >
                    Actualizar versiones
                  </button>
                </div>
                {!source && sources.data && sources.data.sources.length > 0 && (
                  <p role="status">
                    Selecciona una versión de la red para habilitar la
                    validación. Las fechas que indiques se conservarán.
                  </p>
                )}
                {source && (
                  <div className="mesa-preparation-note">
                    <p>
                      Se aplicarán los parámetros y las series guardados en la
                      variante sobre esta base.
                    </p>
                    <p>
                      Fuente #{source.id} · Cobertura: {source.range_start} →{" "}
                      {source.range_end} · [inicio, fin exclusivo), UTC.
                      Resolución original: {source.resolution_hours} h.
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
                  </div>
                )}
              </section>
              <section className="mesa-preparation-section">
                <h2>Período de ejecución</h2>
                <div className="mesa-preparation-grid">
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
                          range_end: e.target.value
                            ? `${e.target.value}:00Z`
                            : "",
                        })
                      }
                    />
                  </label>
                  {source && (
                    <label>
                      Resolución hidráulica (horas)
                      <input
                        type="number"
                        disabled={!!production}
                        required
                        min="0.000001"
                        step="any"
                        value={form.resolution_hours}
                        onChange={(e) =>
                          change({ resolution_hours: Number(e.target.value) })
                        }
                      />
                    </label>
                  )}
                  <RunTimeoutField
                    value={form.timeout_seconds}
                    onChange={(value) => change({ timeout_seconds: value })}
                  />
                </div>
                <p className="mesa-preparation-note">
                  Fechas en UTC. El fin es exclusivo: para incluir un día
                  completo, termina a las 00:00 del día siguiente. Los gráficos
                  se ajustan al período elegido.
                </p>
                <details className="mesa-preparation-note">
                  <summary>Cómo se adaptan las series al período</summary>
                  <p>
                    Remuestreo explícito: aportes y CMg por promedio ponderado
                    por duración; caudales mínimos por máximo; pasos más finos
                    conservan el valor de origen. Entre 1 y 100000 intervalos
                    completos.
                  </p>
                </details>
              </section>
              {source && (
                <section className="mesa-preparation-section">
                  <h2>Parámetros hidráulicos</h2>
                  <div className="mesa-preparation-grid mesa-preparation-parameters">
                    <label>
                      Objetivo hidráulico
                      <select
                        value={form.objective ?? "market_value"}
                        onChange={(e) =>
                          change({
                            objective: e.target
                              .value as Preparation["objective"],
                          })
                        }
                      >
                        <option value="market_value">
                          Ingresos con CMg (USD)
                        </option>
                        <option value="energy">Energía (MWh)</option>
                      </select>
                    </label>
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
                  </div>
                  <div className="mesa-preparation-water-values">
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
                  </div>
                </section>
              )}
            </fieldset>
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
            <div className="mesa-preparation-save">
              <p role="status">
                {dirty
                  ? `Cambios pendientes en «${data.context.variant_name}». Guarda o descarta antes de ejecutar por variante.`
                  : "Sin cambios pendientes en la variante."}
              </p>
              <div className="mesa-execution-actions">
                <button
                  type="button"
                  disabled={pending || editing || !source}
                  onClick={() => void save()}
                >
                  Guardar cambios en «{data.context.variant_name}»
                </button>
                <button
                  className="mesa-preparation-secondary"
                  type="button"
                  disabled={!dirty || pending}
                  onClick={discard}
                >
                  Descartar cambios de parámetros
                </button>
              </div>
              <p className="mesa-preparation-note">
                Guardar conserva «{data.context.variant_name}» y agrega una
                revisión a su historial si hay cambios. Para mantener dos
                alternativas, usa «Crear otra variante» antes de editar la
                copia. Cambiar las fechas solo prepara otro período de
                ejecución.
              </p>
            </div>
            {prepared && !valid && (
              <p role="status">
                La entrada cambió. Preparación pendiente de revalidación.
              </p>
            )}
            {valid && (
              <div role="status">
                <p>
                  Preparación válida · {prepared.preview.period_count}{" "}
                  intervalos · Cobertura completa · UTC · Timeout:{" "}
                  {prepared.request.timeout_seconds} s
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
                          <td>
                            {p.plant_price_usd_per_mwh
                              ? Object.entries(p.plant_price_usd_per_mwh)
                                  .map(([id, value]) => `${id}: ${value}`)
                                  .join("; ")
                              : (p.price_usd_per_mwh ?? "No aplica")}
                          </td>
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
                  !source ||
                  pending ||
                  editing ||
                  active ||
                  incompatibleWater ||
                  dirty ||
                  !savedRevision.configuration.base_scenario_version_id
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
        {run && <CancelRunButton key={run.id} run={run} />}
        {run?.status === "succeeded" && (
          <button type="button" onClick={() => onResults(run.id)}>
            Ver resultados hidráulicos en la mesa
          </button>
        )}
      </div>
      {error && (
        <p role="alert">
          {error} Revisa la preparación o reintenta la misma solicitud.
          <button
            type="button"
            onClick={async () => {
              const latest = await requestJson<VariantState>(
                `/api/scenarios/${scenarioId}/mesa/variants/${data.context.variant_id}?case_id=${caseId}`,
              );
              const base = sources.data?.sources.find(
                (item) =>
                  item.id ===
                  latest.revision.configuration.base_scenario_version_id,
              );
              const next = {
                ...form,
                source_scenario_version_id: base?.id ?? 0,
                terminal_water_values_usd_per_hm3:
                  base?.terminal_water_values_usd_per_hm3 ?? {},
                mip_rel_gap: base?.mip_rel_gap ?? 0.0001,
                ...latest.revision.configuration.parameters,
              };
              setSavedRevision(latest.revision);
              setForm(next);
              setSavedForm(next);
              setPrepared(null);
              setError("");
            }}
          >
            Descartar y recargar revisión actual
          </button>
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
              {executed.timeout_seconds !== undefined &&
                ` · Timeout: ${executed.timeout_seconds} s`}
            </p>
          )}
          <RunProgressPanel run={run} updatedAt={state.dataUpdatedAt} />
        </details>
      )}
    </section>
  );
}
