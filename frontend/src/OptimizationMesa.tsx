import { Icon, Shortcuts } from "./WorkspaceShell";
import { useRef, useState, type ReactNode } from "react";
import { MesaInputEditor } from "./MesaInputEditor";
import { MesaSourcePicker } from "./MesaSourcePicker";
import { MesaSeriesTable } from "./MesaSeriesTable";
import { MesaManualCreate } from "./MesaManualSeries";
import { MesaManualEditor } from "./MesaManualEditor";
import { MesaPreferences } from "./MesaPreferences";
import { MesaExecution } from "./MesaExecution";
import { MesaHydraulicExecution } from "./MesaHydraulicExecution";
import { MesaHydraulicAssets } from "./MesaHydraulicAssets";
import { MesaHistory } from "./MesaHistory";
import { MesaReplica } from "./MesaReplica";
import { MesaVariantSelector } from "./MesaVariantSelector";
import { MesaProductionOutputs } from "./MesaProductionOutputs";
import { MesaSchedules } from "./MesaSchedules";
import { MesaVariantParameters } from "./MesaVariantParameters";
import type { VariantDraft } from "./mesaVariants";
import { MesaExport } from "./MesaExport";
import { MesaHelp } from "./MesaHelp";
import { MesaComparisonRange } from "./MesaComparisonRange";
import {
  MesaComparisonSignal,
  type Comparison,
  type ComparisonMode,
} from "./MesaComparison";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { requestJson } from "./api/client";
import type { components } from "./api/schema";
import "./optimizationMesa.css";
import { MesaChart, type MesaChartSeries } from "./MesaChart";
import type { ChartRange } from "./mesaChartAggregation";
import {
  executionChartRange,
  initialExecutionWindow,
} from "./mesaExecutionRange";
import {
  comparisonSides,
  comparisonUnaligned,
  panelSeries,
  type MesaAxis,
} from "./mesaChartData";

type Mesa = components["schemas"]["MesaResponse"];
type Series = components["schemas"]["MesaSeries"];

function positiveId(value: string | null | undefined) {
  return value &&
    /^[1-9]\d*$/.test(value) &&
    Number.isSafeInteger(Number(value))
    ? Number(value)
    : null;
}

function SeriesPanel({
  context,
  component,
  title,
  mode,
  setMode,
  actions,
  seriesKeys,
  seriesAxes,
  chartRange,
  onEdit,
  comparison,
  comparisonMode,
  editingDisabled = false,
}: {
  context: Mesa["context"];
  component: Mesa["components"][number];
  title: string;
  mode: "chart" | "table";
  setMode: (mode: "chart" | "table") => void;
  actions: ReactNode;
  seriesKeys: string[];
  seriesAxes?: Record<string, MesaAxis>;
  chartRange: ChartRange | null;
  onEdit: (series: Series, start?: string) => void;
  editingDisabled?: boolean;
  comparison?: Comparison;
  comparisonMode?: ComparisonMode;
}) {
  const available = panelSeries(component);
  const tableSeries = seriesKeys.flatMap((key) =>
    available.filter((series) => series.signal_key === key),
  );
  const runPrice = tableSeries.find(
    (series) => series.signal_key === "price_usd_per_mwh" && series.run_id,
  );
  const showVariantPrice =
    mode === "table" &&
    !comparisonMode &&
    component.entity_type === "hydraulic_plant" &&
    !!runPrice;
  const [search] = useSearchParams();
  const variantPrice = useQuery({
    ...mesaQueryOptions(
      context.scenario_id,
      context.case_id,
      context.variant_id,
      null,
      search.get("range_start"),
      search.get("range_end"),
    ),
    enabled: showVariantPrice,
    select: (mesa) => {
      const plant = mesa.components.find(
        (c) =>
          c.entity_type === component.entity_type &&
          c.entity_id === component.entity_id &&
          c.linkable_object_id === component.linkable_object_id,
      );
      return (
        plant &&
        panelSeries(plant).find(
          (s) =>
            s.signal_key === "price_usd_per_mwh" &&
            (s.adjustment_key || s.editable),
        )
      );
    },
  });
  const family =
    {
      "component:load": "Demanda",
      "component:battery": "BESS",
      "component:renewable": "Renovable",
      "component:hydro": "Hidro simple",
      manual_series: "Serie manual",
      hydraulic_plant: "Central",
      hydraulic_unit: "Unidad",
      hydraulic_reach: "Tramo",
      hydraulic_node:
        component.component_type === "reservoir"
          ? "Embalse"
          : "Nodo hidráulico",
    }[component.entity_type] ?? "Componente";
  const historicalSeries = (key: string) =>
    comparison?.series.find(
      (s) =>
        s.entity_id === component.entity_id &&
        s.entity_type === component.entity_type &&
        s.signal_key === key &&
        (s.linkable_object_id == null ||
          s.linkable_object_id === component.linkable_object_id),
    );
  const chartEntries: MesaChartSeries[] = seriesKeys.flatMap((key) => {
    if (comparisonMode) {
      const historical = historicalSeries(key);
      if (!historical || comparisonUnaligned(historical, comparisonMode))
        return [];
      return comparisonSides(historical, comparisonMode).map(
        ({ label, series }) => ({
          id: `${key}:${label}`,
          signalKey: key,
          series,
          side: label,
        }),
      );
    }
    const series = available.find((s) => s.signal_key === key);
    return series ? [{ id: key, signalKey: key, series }] : [];
  });
  const seriesDetails = seriesKeys.map((key) => {
    if (comparisonMode) {
      const historical = historicalSeries(key);
      return historical ? (
        <MesaComparisonSignal
          key={key}
          comparison={historical}
          mode={comparisonMode}
          presentation={mode}
          detailsOnly
        />
      ) : (
        <p key={key} role="status">
          Serie no disponible en esta comparación · {key}.
        </p>
      );
    }
    const series = available.find((item) => item.signal_key === key);
    if (!series)
      return (
        <p key={key} role="status">
          Serie no disponible · {key}. Reconfigura la vista.
        </p>
      );
    return (
      <div className="mesa-signal" key={key}>
        <div
          className={
            series.role === "support" ? "mesa-manual-summary" : undefined
          }
        >
          {(mode === "table" ||
            seriesKeys.length > 1 ||
            series.status !== "available" ||
            !series.points?.length ||
            series.role === "support") && (
            <p className="mesa-series-label">
              {series.name} · {series.unit} ·{" "}
              {series.role === "output"
                ? "Salida"
                : series.role === "support"
                  ? "Apoyo manual"
                  : series.role === "observation"
                    ? "Medición"
                    : "Entrada"}{" "}
              ·{" "}
              {series.editable ||
              series.adjustment_key ||
              series.role === "support"
                ? "Editable"
                : "Solo lectura"}
            </p>
          )}
          {series.role === "support" && mode === "chart" && (
            <button
              data-mesa-manual-manage={series.signal_id}
              type="button"
              disabled={editingDisabled}
              onClick={() => onEdit(series)}
            >
              Gestionar serie manual
            </button>
          )}
        </div>
        {series.role === "support" && (
          <p className="mesa-manual-status" role="status">
            {series.message}
          </p>
        )}
        {series.status !== "available" || !series.points?.length
          ? (mode === "table" || seriesKeys.length > 1) && (
              <p role="status">{series.message || "Sin datos disponibles."}</p>
            )
          : series.source === "derived:run_plant_revenue" &&
            series.message && <p role="status">{series.message}</p>}
        <footer className="mesa-panel-footer">
          <span>
            Zona:{" "}
            {series.timezone ??
              (series.run_id
                ? "no registrada; horas del snapshot"
                : "sin fuente")}
          </span>
          <span>
            {series.run_id
              ? `Run #${series.run_id} · Snapshot #${series.scenario_version_id}`
              : series.revision_number
                ? `Revisión ${series.revision_number} · Fuente #${series.time_series_set_id}`
                : "Preparación actual"}
          </span>
        </footer>
      </div>
    );
  });
  return (
    <section className="mesa-panel" aria-label={`${family} · ${title}`}>
      <header className="mesa-panel-heading">
        <div>
          <h2>{title}</h2>
          <p className="mesa-entity">
            {family} · {component.entity_id} ·{" "}
            {comparisonMode
              ? `Entidad ejecutada: ${component.name}`
              : `Objeto ${component.linkable_object_id ?? "no disponible"}`}
            {!comparisonMode &&
              component.entity_type === "manual_series" &&
              ` · Propietario: ${component.parent_entity_id}`}
          </p>
          {!comparisonMode &&
            component.parent_entity_id &&
            component.entity_type !== "manual_series" && (
              <p>Central: {component.parent_entity_id}</p>
            )}
          {!comparisonMode &&
            (component.from_entity_id || component.to_entity_id) && (
              <p>
                Conexión: {component.from_entity_id ?? "sin toma"} →{" "}
                {component.to_entity_id ?? "sin descarga"}
              </p>
            )}
        </div>
        <div className="mesa-modes" aria-label="Presentación de series">
          <button
            type="button"
            aria-pressed={mode === "chart"}
            onClick={() => setMode("chart")}
          >
            <Icon name="data" /> Gráfico
          </button>
          <button
            type="button"
            aria-pressed={mode === "table"}
            onClick={() => setMode("table")}
          >
            <Icon name="table" /> Tabla
          </button>
          {actions}
        </div>
      </header>
      <div
        className="mesa-series-content"
        tabIndex={seriesKeys.length > 1 ? 0 : undefined}
        role={seriesKeys.length > 1 ? "region" : undefined}
        aria-label={
          seriesKeys.length > 1
            ? `Series del gráfico · ${title} · ${component.entity_id}`
            : undefined
        }
      >
        {!!component.parameters?.length &&
          (!comparisonMode ||
            component.parameters.some(
              (p) => p.source === "executed_snapshot",
            )) && (
            <details className="mesa-parameters">
              <summary>
                {comparisonMode
                  ? "Parámetros ejecutados"
                  : "Parámetros actuales"}
              </summary>
              <p>
                {comparisonMode
                  ? `Snapshot #${comparison?.selected_run.scenario_version_id} · valores escalares; no son trayectorias`
                  : "Preparación actual · valores escalares · solo lectura"}
              </p>
              {comparisonMode && component.parent_entity_id && (
                <p>Central: {component.parent_entity_id}</p>
              )}
              {comparisonMode &&
                (component.from_entity_id || component.to_entity_id) && (
                  <p>
                    Conexión: {component.from_entity_id ?? "sin toma"} →{" "}
                    {component.to_entity_id ?? "sin descarga"}
                  </p>
                )}
              <table aria-label={`Parámetros de ${title}`}>
                <thead>
                  <tr>
                    <th>Parámetro</th>
                    <th>Valor</th>
                    <th>Unidad</th>
                  </tr>
                </thead>
                <tbody>
                  {component.parameters.map((parameter) => (
                    <tr key={parameter.key}>
                      <th>{parameter.name}</th>
                      <td>
                        {typeof parameter.value === "boolean"
                          ? parameter.value
                            ? "Sí"
                            : "No"
                          : parameter.value}
                      </td>
                      <td>{parameter.unit}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        {mode === "chart" && chartEntries.length > 0 && (
          <MesaChart
            entries={chartEntries}
            axes={seriesAxes}
            range={chartRange}
          />
        )}
        {showVariantPrice && variantPrice.isLoading && (
          <p role="status">Cargando el CMg de la variante…</p>
        )}
        {showVariantPrice && variantPrice.isError && (
          <p role="alert">
            No se pudo cargar el CMg de la variante.{" "}
            <button type="button" onClick={() => void variantPrice.refetch()}>
              Reintentar
            </button>
          </p>
        )}
        {mode === "table" && !comparisonMode && (
          <MesaSeriesTable
            context={context}
            title={title}
            series={tableSeries.flatMap((series) =>
              showVariantPrice && series === runPrice && variantPrice.data
                ? [
                    { ...variantPrice.data, name: "CMg de la variante" },
                    { ...series, name: `CMg de la corrida #${series.run_id}` },
                  ]
                : [series],
            )}
            range={chartRange}
            onEdit={onEdit}
            editingDisabled={editingDisabled}
          />
        )}
        {(mode === "chart" && seriesKeys.length > 1) ||
        (mode === "table" && !comparisonMode) ? (
          <details
            className="mesa-series-details"
            open={component.entity_type === "manual_series" || undefined}
          >
            <summary>Detalle y procedencia de las series</summary>
            {seriesDetails}
          </details>
        ) : (
          <div
            className={
              mode === "chart" ? "mesa-series-details" : "mesa-series-tables"
            }
          >
            {seriesDetails}
          </div>
        )}
      </div>
    </section>
  );
}

function MesaContent({
  data,
  busy,
  canSchedule,
}: {
  data: Mesa;
  busy: boolean;
  canSchedule: boolean;
}) {
  const variantDraft = useRef<VariantDraft | null>(null);
  const [parameterDirty, setParameterDirty] = useState(false);
  const [chartRange, setChartRange] = useState<ChartRange | null>(() =>
    data.context.model_contract === "bess_system_dispatch.v3"
      ? null
      : executionChartRange(initialExecutionWindow(data)),
  );
  const [manualCreate, setManualCreate] = useState(false);
  const [showTools, setShowTools] = useState(false);
  const [sourcePicker, setSourcePicker] = useState(false);
  const [hydraulicEditor, setHydraulicEditor] = useState(false);
  const hydraulicTrigger = useRef<HTMLButtonElement>(null);
  const [hydraulicRevision, setHydraulicRevision] = useState(0);
  const context = data.context;
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<{
    objectId: number;
    series: Series;
    start?: string;
    range: ChartRange | null;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useSearchParams();
  const runId = positiveId(search.get("run"));
  const referenceId = positiveId(search.get("reference"));
  const rangeStart = search.get("range_start");
  const rangeEnd = search.get("range_end");
  const requestedMode = search.get("comparison");
  const comparisonMode =
    runId && ["before", "compare", "after"].includes(requestedMode ?? "")
      ? (requestedMode as ComparisonMode)
      : undefined;
  const comparison = useQuery({
    queryKey: [
      "optimization-mesa-comparison",
      context.scenario_id,
      context.case_id,
      context.variant_id,
      runId,
      referenceId,
      rangeStart,
      rangeEnd,
    ],
    queryFn: ({ signal }) => {
      const query = new URLSearchParams({
        case_id: String(context.case_id),
        variant_id: String(context.variant_id),
        run_id: String(runId),
      });
      if (referenceId) query.set("reference_run_id", String(referenceId));
      if (rangeStart !== null) query.set("range_start", rangeStart);
      if (rangeEnd !== null) query.set("range_end", rangeEnd);
      return requestJson<Comparison>(
        `/api/scenarios/${context.scenario_id}/mesa/comparison?${query}`,
        { signal },
      );
    },
    enabled: !!comparisonMode,
    retry: false,
    refetchOnWindowFocus: false,
  });
  return (
    <>
      <Shortcuts
        projectId={context.project_id}
        scenarioId={context.scenario_id}
        variantId={context.variant_id}
      />
      <nav className="mesa-context" aria-label="Contexto de la mesa">
        <Link to={`/projects/${context.project_id}`}>
          {context.project_name}
        </Link>
        <span aria-hidden="true">/</span>
        <Link
          to={`/scenarios/${context.scenario_id}?section=data&variant=${context.variant_id}`}
        >
          {context.scenario_name}
        </Link>
      </nav>
      <div className="mesa-case-execution" data-tools={showTools}>
        <button
          type="button"
          className="mesa-more-tools"
          aria-expanded={showTools}
          onClick={() => setShowTools(!showTools)}
        >
          <Icon name="advanced" />{" "}
          {showTools ? "Menos opciones" : "Más opciones"}
        </button>
        <MesaVariantSelector
          context={context}
          draft={variantDraft}
          editing={!!editor || hydraulicEditor || manualCreate}
        />
        <MesaHistory
          context={context}
          editing={
            !!editor || hydraulicEditor || manualCreate || parameterDirty
          }
        />
        <details className="mesa-case-info">
          <summary>Detalles del caso</summary>
          <p>
            Caso #{context.case_id} · Variante {context.variant_name} ·{" "}
            {context.model_contract ?? "Modelo no disponible"}
          </p>
          <p>
            Cada variante permite comparar una alternativa. Al guardar cambios
            se crea una revisión de esa variante.
          </p>
        </details>
        {context.operating_mode === "production" && context.production && (
          <>
            <MesaProductionOutputs key={context.case_id} context={context} />
            {canSchedule && <MesaSchedules context={context} />}
          </>
        )}
        {context.model_contract !== "bess_system_dispatch.v3" && (
          <MesaVariantParameters
            data={data}
            draftRef={variantDraft}
            onDirty={setParameterDirty}
            disabled={!!editor || manualCreate}
          />
        )}
        {context.model_contract === "bess_system_dispatch.v3" && (
          <button
            className="mesa-hydraulic-trigger"
            ref={hydraulicTrigger}
            type="button"
            disabled={!!editor || hydraulicEditor}
            onClick={() => setHydraulicEditor(true)}
          >
            Editar activos hidráulicos
          </button>
        )}
        {context.model_contract !== "bess_system_dispatch.v3" && (
          <MesaExecution
            data={data}
            onRangeChange={setChartRange}
            editing={
              !!editor || hydraulicEditor || manualCreate || parameterDirty
            }
            onResults={(runId) => {
              void queryClient.invalidateQueries({
                queryKey: ["optimization-mesa"],
              });
              const next = new URLSearchParams(search);
              next.set("run", String(runId));
              setSearch(next);
            }}
          />
        )}
        {context.model_contract === "bess_system_dispatch.v3" && (
          <MesaHydraulicExecution
            draftRef={variantDraft}
            data={data}
            onRangeChange={setChartRange}
            caseRevision={hydraulicRevision}
            editing={!!editor || hydraulicEditor || manualCreate}
            onResults={(runId) => {
              void queryClient.invalidateQueries({
                queryKey: ["optimization-mesa"],
              });
              const next = new URLSearchParams(search);
              next.set("run", String(runId));
              setSearch(next);
            }}
          />
        )}
      </div>
      {manualCreate && (
        <MesaManualCreate
          context={context}
          onClose={() => setManualCreate(false)}
          onSaved={() => {
            setManualCreate(false);
            setNotice(
              "Serie de apoyo publicada. Puedes agregarla a una vista; no participa en la simulación hasta vincularla.",
            );
            void queryClient.invalidateQueries({
              queryKey: ["optimization-mesa"],
            });
          }}
        />
      )}
      {sourcePicker && (
        <MesaSourcePicker
          context={context}
          onClose={() => setSourcePicker(false)}
          onSelect={(entry) => {
            setSourcePicker(false);
            setEditor({
              objectId: entry.object_id,
              range: chartRange,
              series: {
                signal_key: entry.signal_key,
                name: entry.name,
                unit: entry.unit,
                role: "input",
                editable: true,
                real_layers: true,
                input_sources: true,
                status: "available",
                message: "",
                points: [],
              },
            });
          }}
        />
      )}
      {hydraulicEditor && (
        <MesaHydraulicAssets
          scenarioId={context.scenario_id}
          onClose={() => {
            setHydraulicEditor(false);
            requestAnimationFrame(() => hydraulicTrigger.current?.focus());
          }}
          onSaved={() => {
            setHydraulicRevision((revision) => revision + 1);
            setNotice(
              "Activos guardados. Preparación pendiente de revalidación; promueve una versión para incluir los cambios. Ejecuciones históricas conservadas.",
            );
          }}
        />
      )}
      {!!data.runs?.length && (
        <div className="mesa-toolbar">
          <label className="mesa-run-picker">
            <span>Resultados de ejecución</span>
            <select
              value={search.get("run") ?? ""}
              onChange={(event) => {
                const next = new URLSearchParams(search);
                if (event.target.value) next.set("run", event.target.value);
                else next.delete("run");
                next.delete("reference");
                setSearch(next);
              }}
            >
              <option value="">Sin ejecución seleccionada</option>
              {data.runs.map((run) => (
                <option key={run.id} value={run.id}>
                  Ejecución #{run.id} · Versión #{run.scenario_version_id}
                  {run.variant_id ? ` · Variante #${run.variant_id}` : ""}
                  {run.variant_revision_id
                    ? ` · revisión #${run.variant_revision_id}`
                    : ""}
                </option>
              ))}
            </select>
          </label>
          <>
            <div
              className="mesa-modes mesa-comparison-modes"
              aria-label="Modo de comparación"
            >
              {(
                [
                  ["", "Preparación actual"],
                  ["before", "Antes"],
                  ["compare", "Comparar"],
                  ["after", "Después"],
                ] as const
              ).map(([value, label]) => (
                <button
                  className={"compare-" + (value || "current")}
                  key={value}
                  type="button"
                  disabled={!!value && !runId}
                  aria-pressed={(comparisonMode ?? "") === value}
                  onClick={() => {
                    const next = new URLSearchParams(search);
                    if (value) next.set("comparison", value);
                    else next.delete("comparison");
                    setSearch(next);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {comparisonMode && (
              <label>
                Ejecución de referencia
                <select
                  value={search.get("reference") ?? ""}
                  onChange={(event) => {
                    const next = new URLSearchParams(search);
                    if (event.target.value)
                      next.set("reference", event.target.value);
                    else next.delete("reference");
                    setSearch(next);
                  }}
                >
                  <option value="">Sin referencia previa</option>
                  {referenceId &&
                    !comparison.data?.references?.some(
                      (r) => r.id === referenceId,
                    ) && (
                      <option value={referenceId}>Run #{referenceId}</option>
                    )}
                  {comparison.data?.references?.map((r) => (
                    <option key={r.id} value={r.id}>
                      Ejecución #{r.id} · Versión #{r.scenario_version_id}
                      {r.variant_id ? ` · Variante #${r.variant_id}` : ""}
                      {r.variant_revision_id
                        ? ` · revisión #${r.variant_revision_id}`
                        : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        </div>
      )}
      <MesaPreferences
        data={data}
        creationAction={
          <>
            <button
              type="button"
              disabled={
                !!editor ||
                hydraulicEditor ||
                manualCreate ||
                sourcePicker ||
                parameterDirty
              }
              onClick={() => setSourcePicker(true)}
            >
              Fuentes por entrada
            </button>
            <button
              type="button"
              disabled={!!editor || hydraulicEditor || manualCreate}
              onClick={() => setManualCreate(true)}
            >
              Crear serie manual
            </button>
          </>
        }
        renderSelectionActions={(panels) => {
          if (!comparisonMode || !runId) return null;
          const selection = {
            case_id: context.case_id,
            variant_id: context.variant_id,
            run_id: runId,
            reference_run_id: referenceId,
            range_start: rangeStart,
            range_end: rangeEnd,
            mode: comparisonMode,
            panels: panels.map((panel) => ({
              title: panel.title,
              entity_id: panel.component.entity_id,
              entity_type: panel.component.entity_type,
              series_keys: panel.series_keys,
            })),
          };
          return (
            <>
              {comparison.data && (
                <MesaComparisonRange
                  key={`${runId}:${rangeStart}:${rangeEnd}`}
                  comparison={comparison.data}
                  disabled={busy || comparison.isFetching}
                />
              )}
              <MesaExport
                key={JSON.stringify(selection)}
                scenarioId={context.scenario_id}
                selection={selection}
                disabled={
                  busy ||
                  comparison.isFetching ||
                  comparison.isError ||
                  !comparison.data
                }
              />
            </>
          );
        }}
        renderPanel={(panel, onMode, actions) => {
          if (busy || (comparisonMode && comparison.isFetching))
            return (
              <section
                className="mesa-panel"
                aria-label={panel.title}
                aria-busy="true"
              >
                <h2>{panel.title}</h2>
                <p role="status">Cargando series del contexto seleccionado…</p>
              </section>
            );
          if (comparisonMode && comparison.isError)
            return (
              <section className="mesa-panel" aria-label={panel.title}>
                <h2>{panel.title}</h2>
                <p role="alert">
                  No se pudo comparar. {comparison.error.message}
                </p>
                <button type="button" onClick={() => void comparison.refetch()}>
                  Reintentar comparación
                </button>
              </section>
            );
          const historical = !!comparisonMode && !!comparison.data;
          if (historical && panel.component.entity_type === "manual_series") {
            return (
              <section
                className="mesa-panel"
                aria-label={`Serie manual · ${panel.title}`}
              >
                <header className="mesa-panel-heading">
                  <h2>{panel.title}</h2>
                  {actions}
                </header>
                <p role="status">
                  Esta vista de apoyo no tiene resultados ni diferencias.
                  Consulta la entrada del objeto ejecutado para ver la revisión
                  utilizada.
                </p>
                <p>
                  Los datos manuales actuales se consultan en Preparación
                  actual.
                </p>
              </section>
            );
          }
          const component = (
            historical ? (comparison.data!.components ?? []) : data.components
          ).find(
            (c) =>
              c.entity_id === panel.component.entity_id &&
              c.entity_type === panel.component.entity_type &&
              (historical ||
                c.linkable_object_id === panel.component.linkable_object_id),
          );
          return component ? (
            <SeriesPanel
              context={context}
              component={component}
              title={panel.title}
              mode={panel.mode}
              setMode={onMode}
              actions={actions}
              seriesKeys={panel.series_keys}
              seriesAxes={panel.series_axes}
              chartRange={chartRange}
              comparison={comparison.data}
              comparisonMode={comparisonMode}
              editingDisabled={hydraulicEditor}
              onEdit={(series, start) => {
                if (component.linkable_object_id)
                  setEditor({
                    objectId: component.linkable_object_id,
                    series,
                    start,
                    range: chartRange,
                  });
              }}
            />
          ) : (
            <section className="mesa-panel" aria-label={panel.title}>
              <header className="mesa-panel-heading">
                <h2>{panel.title}</h2>
                {actions}
              </header>
              <p role="status">
                No disponible · {panel.component.entity_id} · Objeto{" "}
                {panel.component.linkable_object_id ?? "sin registro"}
              </p>
            </section>
          );
        }}
      />
      {notice && <p role="status">{notice}</p>}
      {editor?.series.role === "support" && (
        <MesaManualEditor
          context={context}
          series={editor.series}
          onClose={() => setEditor(null)}
          onChanged={() => {
            setNotice(
              "Serie manual guardada. Revisa su vínculo y valida la preparación antes de ejecutar. Ejecuciones históricas conservadas.",
            );
            void queryClient.invalidateQueries({
              queryKey: ["optimization-mesa"],
            });
          }}
        />
      )}
      {editor && editor.series.role !== "support" && (
        <MesaInputEditor
          context={context}
          {...editor}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            setNotice(
              `Entrada guardada en la variante ${context.variant_name} (#${context.variant_id}). Preparación pendiente de revalidación; ejecuciones históricas conservadas.`,
            );
            void queryClient.invalidateQueries({
              queryKey: ["optimization-mesa"],
            });
          }}
        />
      )}
      <p className="mesa-note">
        {comparisonMode
          ? "Comparación histórica de solo lectura. Entradas del snapshot ejecutado; la preparación actual se valida por separado. Δ no disponible se muestra como —."
          : "Entradas y parámetros de la preparación actual. Las salidas pertenecen a la ejecución seleccionada."}
      </p>
    </>
  );
}

function mesaQueryOptions(
  scenarioId: number | null,
  caseId: number | null,
  variantId: number | null,
  runId: number | null,
  rangeStart: string | null,
  rangeEnd: string | null,
) {
  return queryOptions({
    queryKey: [
      "optimization-mesa",
      scenarioId,
      caseId,
      variantId,
      runId,
      rangeStart,
      rangeEnd,
    ],
    queryFn: ({ signal }) => {
      const queryParams = new URLSearchParams({
        case_id: String(caseId),
        variant_id: String(variantId),
      });
      if (rangeStart !== null) queryParams.set("range_start", rangeStart);
      if (rangeEnd !== null) queryParams.set("range_end", rangeEnd);
      if (runId !== null) queryParams.set("run_id", String(runId));
      return requestJson<Mesa>(
        `/api/scenarios/${scenarioId}/mesa?${queryParams}`,
        { signal },
      );
    },
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });
}

export function OptimizationMesaView({
  canSchedule = false,
}: { canSchedule?: boolean } = {}) {
  const params = useParams();
  const [search] = useSearchParams();
  const scenarioId = positiveId(params.scenarioId);
  const useDefault =
    !!scenarioId &&
    !search.has("case") &&
    !search.has("variant") &&
    !search.has("run") &&
    !search.has("reproduce");
  const defaultVariant = useQuery({
    queryKey: ["mesa-default-variant", scenarioId],
    queryFn: ({ signal }) =>
      requestJson<{ case: { id: number }; variant: { id: number } }>(
        `/api/scenarios/${scenarioId}/case/default-variant?production=true`,
        { signal },
      ),
    enabled: useDefault,
  });
  const caseId = positiveId(search.get("case"));
  const variantId = positiveId(search.get("variant"));
  const runId = positiveId(search.get("run"));
  const invalidRun = search.has("run") && !runId;
  const original = positiveId(search.get("reproduce"));
  const rangeStart = search.get("range_start");
  const rangeEnd = search.get("range_end");
  const query = useQuery({
    ...mesaQueryOptions(
      scenarioId,
      caseId,
      variantId,
      runId,
      rangeStart,
      rangeEnd,
    ),
    enabled: !!(scenarioId && caseId && variantId && !invalidRun && !original),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === scenarioId &&
      previousQuery?.queryKey[2] === caseId &&
      previousQuery?.queryKey[3] === variantId
        ? previous
        : undefined,
  });
  if (useDefault && defaultVariant.data) {
    const next = new URLSearchParams(search);
    next.set("case", String(defaultVariant.data.case.id));
    next.set("variant", String(defaultVariant.data.variant.id));
    return <Navigate replace to={{ search: next.toString() }} />;
  }
  return (
    <section className="workspace-view mesa-view">
      <header className="workspace-heading">
        <h1>Mesa de optimización</h1>
        <MesaHelp />
      </header>
      {!original && rangeStart && rangeEnd && (
        <p>
          Período solicitado: {rangeStart} → {rangeEnd} (fin exclusivo)
        </p>
      )}
      {useDefault && defaultVariant.isPending ? (
        <p role="status">Cargando Producción…</p>
      ) : !scenarioId || !caseId || !variantId || invalidRun ? (
        <p role="alert">
          Selecciona un caso y una variante válidos desde el escenario.
        </p>
      ) : original ? (
        <MesaReplica
          key={`${scenarioId}:${caseId}:${original}`}
          scenarioId={scenarioId}
          caseId={caseId}
          original={original}
        />
      ) : query.isError ? (
        <div role="alert">
          <p>No se pudo consultar la mesa. {query.error.message}</p>
          <button type="button" onClick={() => void query.refetch()}>
            Reintentar
          </button>
        </div>
      ) : query.isPending ? (
        <p role="status">Cargando componentes del caso…</p>
      ) : (
        <MesaContent
          key={`${scenarioId}:${caseId}:${variantId}`}
          data={query.data}
          canSchedule={canSchedule}
          busy={query.isPlaceholderData}
        />
      )}
    </section>
  );
}
