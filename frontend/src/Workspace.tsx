import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { downloadDiagramConstraintInfo } from "./hydraulicConstraintExport";
import { HydraulicReachBehavior } from "./HydraulicReachBehavior";
import { HydraulicTravelTime } from "./HydraulicTravelTime";
import { HydraulicConnectionHandle } from "./HydraulicConnectionHandle";
import { HydraulicSimulationForm } from "./hydro/HydraulicSimulationForm";
import { MesaVariantTemplate } from "./MesaVariantTemplate";
import { ProductionImports } from "./ProductionImports";
import { RunProgressPanel } from "./RunProgress";
import { CancelRunButton } from "./CancelRunButton";
import {
  DragEvent,
  FormEvent,
  KeyboardEvent,
  PointerEvent,
  ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Link,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
  useBlocker,
} from "react-router-dom";
import {
  localDate,
  formatResultValue,
  resultLabel,
  resultUnit,
} from "./resultPresentation";
import {
  Icon,
  SectionNav,
  Shortcuts,
  ScenarioMesaLink,
  type IconName,
} from "./WorkspaceShell";
import { preference, remember } from "./appearance";
import {
  workspaceSectionSearch,
  resolveSelectedInputVariantId,
  caseInputVariantsQueryKey,
} from "./workspaceNavigation";
import { objectJourneyPath } from "./journeyRoutes";

import { ProjectExternalAccessSection } from "./Admin";
import {
  CaseHierarchyProvenanceSummary,
  HierarchyStaleBadges,
} from "./CaseHierarchyProvenance";
import { hierarchyProvenanceHashLabel } from "./caseHierarchy";
import { OperatorConsolePanel } from "./OperatorConsole";
import {
  ApiError,
  applyTimeSeriesCombination,
  applyTimeSeriesTransformation,
  bindCaseTimeSeries,
  postJsonWithCsrf,
  cloneCaseInputVariant,
  compareRuns,
  createManualRun,
  createDashboardTemplate,
  createHydraulicDiagram,
  createProject,
  createRunPublicationDraft,
  createScenario,
  createScenarioVersionFromJson,
  deleteProject,
  deleteScenarioVersion,
  editTimeSeriesSetValues,
  getHydraulicDiagram,
  hydraulicDiagramQueryKey,
  getProjectHydraulicTimeSeriesSet,
  getProjectTimeSeriesSet,
  getPortalCatalogs,
  getPortalConfiguration,
  getPublicationPreview,
  getRun,
  getProject,
  ingestTimeSeriesConnector,
  getScenario,
  getScenarioDraft,
  getScenarioVersion,
  listCaseInputVariants,
  runCaseInputVariant,
  validateCaseInputVariant,
  listDashboardTemplates,
  listProjectHydraulicTimeSeriesSets,
  listProjectTimeSeriesSets,
  listProjects,
  listRunArtifacts,
  listRunPublications,
  listScenarioRuns,
  listScenarios,
  listScenarioVersions,
  listTimeSeriesSetRevisions,
  migrateAllHydraulicTimeSeriesSets,
  migrateHydraulicTimeSeriesSet,
  promoteHydraulicDiagram,
  selectHydraulicExecutionVersion,
  publishPublication,
  regenerateTimeSeriesSet,
  replaceTimeSeriesSetSource,
  saveHydraulicDiagram,
  unpublishPublication,
  uploadScenarioVersion,
  uploadTimeSeriesSetReplacementSource,
  savePortalConfiguration,
  uploadPortalLogo,
  removePortalLogo,
  updateDashboardTemplate,
  updatePublicationDraft,
  validateHydraulicDiagram,
  validateHydraulicV3Preview,
  type DashboardTemplate,
  type PortalCatalogChart,
  type PortalCatalogTable,
  type PortalCatalogs,
  type PortalConfigChartItem,
  type PortalConfigDocument,
  type PortalConfigKpiItem,
  type PortalConfigTableItem,
  type PortalConfiguration,
  type PortalConfigurationStatus,
  type PortalKpiEmphasis,
  type PortalKpiSign,
  type DashboardTemplatePayload,
  type HydraulicComponentType,
  type HydraulicCurvePoint,
  type HydraulicCurveSummary,
  type HydraulicDiagram,
  type HydraulicDiagramNodeWrite,
  type HydraulicDiagramReachWrite,
  type HydraulicDiagramValidation,
  type HydraulicDiagramViewport,
  type HydraulicCurveWrite,
  type HydraulicNaturalInflowSeriesPoint,
  type HydraulicNaturalInflowSeriesSummary,
  type HydraulicNaturalInflowSeriesWrite,
  type HydraulicPlantParameters,
  type HydraulicReachType,
  type HydraulicReservoirParameters,
  type HydraulicStorageElevationCurveWrite,
  type HydraulicTerminalCondition,
  type HydraulicTimeSeriesSet,
  type HydraulicTimeSeriesSetBulkMigrationReport,
  type HydraulicTimeSeriesSetMigration,
  type HydraulicTimeSeriesSetSummary,
  type HydraulicUnitWrite,
  type Publication,
  type PublicationPayload,
  type Project,
  type CaseInputVariantDetail,
  type CaseTimeSeriesBinding,
  type RequiredSignalStatus,
  type VariantStalenessReason,
  type ProjectCreatePayload,
  type CurrentUserResponse,
  type ProjectTimeSeriesSet,
  type ProjectTimeSeriesSetRevision,
  type ProjectTimeSeriesSetSignal,
  type ProjectTimeSeriesSetSummary,
  type RunArtifact,
  type RunComparison,
  type Scenario,
  type ScenarioCreatePayload,
  type ScenarioRun,
  type ScenarioVersion,
  type ScenarioVersionDetail,
  type TimeSeriesConnectorIngestionPayload,
  type TimeSeriesConnectorIngestionSummary,
  type TimeSeriesSetReplacePayload,
  type TimeSeriesSource,
  type TimeSeriesTransformationPayload,
} from "./api/client";
import {
  InflowImportError,
  parseInflowCsv,
  parseInflowWorkbook,
} from "./hydro/inflowImport";
import {
  PortalPublicationHeader,
  PortalPublicationReport,
} from "./PortalResults";
import { RunArtifactsSection, RunResultsSection } from "./RunResults";
import { RuleCompliance } from "./RuleCompliance";
import { RunRuleSummary } from "./RuleApplications";
import {
  findSuggestedCatalogColumn,
  isRecord,
  suggestedCatalogMappings,
  timeSeriesCatalogDataKindOptions,
  type CatalogSignalMappingDraft,
} from "./timeSeriesCatalogMapping";
import {
  signalCatalogOptions,
  signalCatalogUnit,
  useSignalCatalog,
  type SignalCatalogEntry,
} from "./signalCatalog";

const projectsQueryKey = ["projects"] as const;
const projectQueryKey = (projectId: number) => ["project", projectId] as const;
const scenariosQueryKey = (projectId: number) =>
  ["project-scenarios", projectId] as const;
const timeSeriesCatalogQueryKey = (projectId: number) =>
  ["project-time-series-sets", projectId] as const;
const timeSeriesSetQueryKey = (projectId: number, timeSeriesSetId: number) =>
  ["project-time-series-set", projectId, timeSeriesSetId] as const;
const timeSeriesSetRevisionsQueryKey = (
  projectId: number,
  timeSeriesSetId: number,
) => ["project-time-series-set-revisions", projectId, timeSeriesSetId] as const;
const hydraulicTimeSeriesCatalogQueryKey = (projectId: number) =>
  ["project-hydraulic-time-series-sets", projectId] as const;
const hydraulicTimeSeriesSetQueryKey = (
  projectId: number,
  hydraulicTimeSeriesSetId: number,
) =>
  [
    "project-hydraulic-time-series-set",
    projectId,
    hydraulicTimeSeriesSetId,
  ] as const;
const scenarioQueryKey = (scenarioId: number) =>
  ["scenario", scenarioId] as const;
const scenarioVersionsQueryKey = (scenarioId: number) =>
  ["scenario-versions", scenarioId] as const;
const scenarioRunsQueryKey = (scenarioId: number) =>
  ["scenario-runs", scenarioId] as const;
const runQueryKey = (runId: number) => ["run", runId] as const;
const dashboardTemplatesQueryKey = (projectId: number) =>
  ["dashboard-templates", projectId] as const;
const runPublicationsQueryKey = (runId: number) =>
  ["run-publications", runId] as const;
const runArtifactsQueryKey = (runId: number) =>
  ["publication-run-artifacts", runId] as const;
const runComparisonQueryKey = (
  baselineRunId: number,
  candidateRunId: number,
  series?: string,
) => ["run-comparison", baselineRunId, candidateRunId, series || null] as const;
const publicationPreviewQueryKey = (publicationId: number) =>
  ["publication-preview", publicationId] as const;
const terminalRunStatuses = new Set(["succeeded", "failed", "cancelled"]);

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "No se pudo completar la accion.";
}

function prettyJson(value: unknown): string {
  return JSON.stringify(value ?? {}, null, 2);
}

function visibleHydraulicValidation(
  validation?: HydraulicDiagramValidation | null,
): HydraulicDiagramValidation | null {
  if (!validation || validation.status === "not_validated") return null;
  return validation;
}

function displayValue(value: unknown, fallback = "Pendiente"): string {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

function displayDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return "Pendiente";
  return `${Number(seconds).toFixed(2)} s`;
}

function appendUnique<T extends { id: number }>(
  items: T[] | undefined,
  item: T,
): T[] {
  if (!items) return [item];
  if (items.some((existing) => existing.id === item.id)) return items;
  return [...items, item];
}

function replaceById<T extends { id: number }>(
  items: T[] | undefined,
  item: T,
): T[] {
  if (!items) return [item];
  if (!items.some((existing) => existing.id === item.id))
    return [...items, item];
  return items.map((existing) => (existing.id === item.id ? item : existing));
}

function defaultDashboardTemplatePayload(): DashboardTemplatePayload {
  return {
    name: "",
    show_summary: true,
    show_price_chart: true,
    show_grid_chart: true,
    show_renewable_chart: true,
    show_bess_chart: true,
    show_hydro_chart: true,
    show_profit_chart: true,
    show_system_dispatch_table: true,
    show_asset_dispatch_table: true,
    table_preview_limit: 10,
  };
}

function payloadFromTemplate(
  template: DashboardTemplate,
): DashboardTemplatePayload {
  return {
    name: template.name,
    show_summary: template.show_summary,
    show_price_chart: template.show_price_chart,
    show_grid_chart: template.show_grid_chart,
    show_renewable_chart: template.show_renewable_chart,
    show_bess_chart: template.show_bess_chart,
    show_hydro_chart: template.show_hydro_chart,
    show_profit_chart: template.show_profit_chart,
    show_system_dispatch_table: template.show_system_dispatch_table,
    show_asset_dispatch_table: template.show_asset_dispatch_table,
    table_preview_limit: template.table_preview_limit,
  };
}

function useNumericParam(name: string): number | null {
  const params = useParams();
  const rawValue = params[name];
  const value = Number(rawValue);
  if (!rawValue || !Number.isInteger(value) || value < 1) return null;
  return value;
}

function LoadingView({ label }: { label: string }) {
  return (
    <p role="status" className="loading-state">
      {label}
    </p>
  );
}

export function ForbiddenView() {
  return (
    <section className="content-panel">
      <h1>Forbidden</h1>
      <p>No tienes acceso a esta area.</p>
    </section>
  );
}

export function NotFoundView({ children }: { children?: ReactNode }) {
  return (
    <section className="content-panel">
      <h1>No encontrado</h1>
      <p>{children || "El recurso solicitado no existe."}</p>
      <Link className="button-link" to="/projects">
        Volver a proyectos
      </Link>
    </section>
  );
}

function RequestErrorView({
  error,
  retry,
}: {
  error: unknown;
  retry?: () => void;
}) {
  if (error instanceof ApiError && error.status === 404) {
    return <NotFoundView>El recurso solicitado no existe.</NotFoundView>;
  }
  if (error instanceof ApiError && error.status === 403) {
    return <ForbiddenView />;
  }
  return (
    <section className="content-panel">
      <h1>No se pudo cargar</h1>
      <p>{errorMessage(error)}</p>
      {retry ? (
        <button type="button" onClick={retry}>
          Reintentar
        </button>
      ) : null}
    </section>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return <p className="empty-state">{children}</p>;
}

function Breadcrumbs({ children }: { children: ReactNode }) {
  return (
    <nav className="breadcrumbs" aria-label="Ruta">
      {children}
    </nav>
  );
}

function RunStatus({ status }: { status: string }) {
  const labels: Record<string, string> = {
    succeeded: "Finalizada",
    failed: "Fallida",
    cancelled: "Cancelada",
    queued: "En cola",
    running: "En ejecución",
  };
  return (
    <span className="run-status" data-state={status}>
      {labels[status] || "Estado desconocido"}
    </span>
  );
}

function useActivityKey() {
  const session = useQueryClient().getQueryData<CurrentUserResponse>([
    "current-user",
  ]);
  return "project-visit." + session?.user?.id + ".";
}

function ProjectCard({
  project,
  visited,
}: {
  project: Project;
  visited: string | null;
}) {
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const mutation = useMutation({
    mutationFn: () => deleteProject(project.id),
    onSuccess: () => {
      setError("");
      setConfirming(false);
      queryClient.setQueryData<Project[]>(
        projectsQueryKey,
        (projects) =>
          projects?.filter((candidate) => candidate.id !== project.id) || [],
      );
      void queryClient.invalidateQueries({ queryKey: projectsQueryKey });
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  useEffect(() => {
    if (!menuOpen) return undefined;
    function closeOnOutsidePointer(event: Event) {
      const target = event.target as Node | null;
      if (menuRef.current && target && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () =>
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, [menuOpen]);

  return (
    <li className="resource-card">
      <div
        className="resource-card-menu"
        ref={menuRef}
        onKeyDown={(event) => {
          if (event.key === "Escape") setMenuOpen(false);
        }}
      >
        <button
          type="button"
          className="kebab-button"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label={`Acciones del proyecto ${project.name}`}
          onClick={() => setMenuOpen((open) => !open)}
        >
          ⋮
        </button>
        {menuOpen ? (
          <div className="resource-card-dropdown" role="menu">
            <button
              type="button"
              role="menuitem"
              className="dropdown-danger-item"
              onClick={() => {
                setMenuOpen(false);
                setError("");
                setConfirming(true);
              }}
            >
              Eliminar proyecto {project.name}
            </button>
          </div>
        ) : null}
      </div>
      <div className="project-info">
        <span className="project-symbol">
          <Icon name="projects" />
        </span>
        <div>
          <Link to={`/projects/${project.id}`}>{project.name}</Link>
          {project.description && <p>{project.description}</p>}
        </div>
      </div>
      <div className="project-activity">
        {visited ? "Última visita en este navegador" : "Creación"}
        <time dateTime={visited || project.created_at}>
          {localDate(visited || project.created_at)}
        </time>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {confirming ? (
        <div className="remove-confirmation">
          <p>
            Eliminar el proyecto {project.name} borra también sus escenarios,
            versiones, corridas, series de tiempo y publicaciones. Esta acción
            no se puede deshacer.
          </p>
          <button
            type="button"
            className="danger-button"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            Confirmar eliminar proyecto {project.name}
          </button>
          <button
            type="button"
            className="secondary-action"
            onClick={() => {
              setConfirming(false);
              setError("");
            }}
          >
            Mantener
          </button>
        </div>
      ) : null}
    </li>
  );
}

function ProjectList({ projects }: { projects: Project[] }) {
  const key = useActivityKey();
  const recent = projects
    .map((project) => ({ project, visited: preference(key + project.id) }))
    .sort(
      (a, b) =>
        (Date.parse(b.visited || b.project.created_at) || 0) -
        (Date.parse(a.visited || a.project.created_at) || 0),
    );
  if (projects.length === 0) {
    return (
      <EmptyState>
        Crea un proyecto para comenzar a modelar escenarios.
      </EmptyState>
    );
  }
  return (
    <ul className="resource-list project-list">
      {recent.map(({ project, visited }) => (
        <ProjectCard key={project.id} project={project} visited={visited} />
      ))}
    </ul>
  );
}

function CreateProjectForm() {
  const dialog = useRef<HTMLDialogElement>(null);
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: createProject,
    onSuccess: (project) => {
      setError("");
      queryClient.setQueryData<Project[]>(projectsQueryKey, (projects) =>
        appendUnique(projects, project),
      );
      void queryClient.invalidateQueries({ queryKey: projectsQueryKey });
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const payload: ProjectCreatePayload = {
      name: String(form.get("name") || ""),
      description: String(form.get("description") || ""),
    };
    mutation.mutate(payload, {
      onSuccess: () => {
        formElement.reset();
        dialog.current?.close();
      },
    });
  }

  return (
    <>
      <button
        type="button"
        className="primary-action"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        <Icon name="plus" /> Nuevo proyecto
      </button>
      <dialog
        className="project-dialog"
        ref={dialog}
        aria-labelledby="create-project-title"
        onCancel={(event) => {
          if (mutation.isPending) event.preventDefault();
        }}
      >
        <form className="workspace-form" onSubmit={submit}>
          <h2 id="create-project-title">Nuevo proyecto</h2>
          {error ? <p role="alert">{error}</p> : null}
          <label htmlFor="project-name">Nombre del proyecto</label>
          <input id="project-name" name="name" type="text" required />
          <label htmlFor="project-description">Descripción del proyecto</label>
          <textarea id="project-description" name="description" rows={3} />
          <footer className="inline-actions">
            <button
              type="button"
              className="secondary-action"
              disabled={mutation.isPending}
              onClick={() => dialog.current?.close()}
            >
              Cancelar
            </button>
            <button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? "Creando…" : "Crear proyecto"}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}

export function ProjectListView() {
  const projects = useQuery({
    queryKey: projectsQueryKey,
    queryFn: ({ signal }) => listProjects(signal),
    retry: false,
  });

  if (projects.isPending) {
    return <LoadingView label="Cargando proyectos" />;
  }
  if (projects.isError) {
    return (
      <RequestErrorView
        error={projects.error}
        retry={() => void projects.refetch()}
      />
    );
  }

  return (
    <section className="workspace-view">
      <header className="workspace-heading heading-actions">
        <h1>Proyectos</h1>
        <CreateProjectForm />
      </header>
      <section
        className="workspace-section projects-panel"
        aria-labelledby="project-list"
      >
        <h2 id="project-list">Proyectos activos</h2>
        <ProjectList projects={projects.data} />
      </section>
    </section>
  );
}

function ScenarioList({ scenarios }: { scenarios: Scenario[] }) {
  if (scenarios.length === 0) {
    return (
      <EmptyState>
        Crea un escenario para guardar variantes del proyecto.
      </EmptyState>
    );
  }
  return (
    <ul className="resource-list">
      {scenarios.map((scenario) => (
        <li key={scenario.id}>
          <Link to={`/scenarios/${scenario.id}`}>{scenario.name}</Link>
          {scenario.description && <p>{scenario.description}</p>}
          {scenario.created_at && (
            <time dateTime={scenario.created_at}>
              Creado el {localDate(scenario.created_at)}
            </time>
          )}
        </li>
      ))}
    </ul>
  );
}

function CreateScenarioForm({ projectId }: { projectId: number }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (payload: ScenarioCreatePayload) =>
      createScenario(projectId, payload),
    onSuccess: (scenario) => {
      setError("");
      queryClient.setQueryData<Scenario[]>(
        scenariosQueryKey(projectId),
        (scenarios) => appendUnique(scenarios, scenario),
      );
      void queryClient.invalidateQueries({
        queryKey: scenariosQueryKey(projectId),
      });
      navigate(`/scenarios/${scenario.id}`);
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = new FormData(event.currentTarget);
    mutation.mutate({
      name: String(form.get("name") || ""),
      description: String(form.get("description") || ""),
    });
  }

  return (
    <form className="workspace-form" onSubmit={submit}>
      <h2>Nuevo escenario</h2>
      {error ? <p role="alert">{error}</p> : null}
      <label htmlFor="scenario-name">Nombre del escenario</label>
      <input id="scenario-name" name="name" type="text" required />
      <label htmlFor="scenario-description">Descripción del escenario</label>
      <textarea id="scenario-description" name="description" rows={3} />
      <button type="submit" disabled={mutation.isPending}>
        Crear escenario
      </button>
    </form>
  );
}

const templateBooleanFields: Array<[keyof DashboardTemplatePayload, string]> = [
  ["show_summary", "Resumen"],
  ["show_price_chart", "Gráfico de precios"],
  ["show_grid_chart", "Gráfico de red"],
  ["show_renewable_chart", "Gráfico renovable"],
  ["show_bess_chart", "Gráfico de batería"],
  ["show_hydro_chart", "Gráfico hidráulico"],
  ["show_profit_chart", "Gráfico de beneficio"],
  ["show_system_dispatch_table", "Tabla de despacho del sistema"],
  ["show_asset_dispatch_table", "Tabla de despacho por componente"],
];

function DashboardTemplateFields({
  value,
  onChange,
  nameLabel,
}: {
  value: DashboardTemplatePayload;
  onChange: (value: DashboardTemplatePayload) => void;
  nameLabel: string;
}) {
  return (
    <>
      <label htmlFor={`${nameLabel}-name`}>{nameLabel}</label>
      <input
        id={`${nameLabel}-name`}
        type="text"
        value={value.name}
        required
        onChange={(event) => onChange({ ...value, name: event.target.value })}
      />
      <div className="template-toggle-grid">
        {templateBooleanFields.map(([field, label]) => (
          <label key={field} className="checkbox-row">
            <input
              type="checkbox"
              aria-label={label}
              checked={Boolean(value[field])}
              onChange={(event) =>
                onChange({ ...value, [field]: event.target.checked })
              }
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <label htmlFor={`${nameLabel}-row-limit`}>
        Límite de filas de las tablas
      </label>
      <input
        id={`${nameLabel}-row-limit`}
        type="number"
        min="1"
        value={value.table_preview_limit}
        onChange={(event) =>
          onChange({
            ...value,
            table_preview_limit: Math.max(1, Number(event.target.value) || 1),
          })
        }
      />
    </>
  );
}

function CreateDashboardTemplateForm({ projectId }: { projectId: number }) {
  const queryClient = useQueryClient();
  const [payload, setPayload] = useState(defaultDashboardTemplatePayload);
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: () =>
      createDashboardTemplate(projectId, {
        ...payload,
        name: payload.name.trim(),
      }),
    onSuccess: (template) => {
      setError("");
      setPayload(defaultDashboardTemplatePayload());
      queryClient.setQueryData<DashboardTemplate[]>(
        dashboardTemplatesQueryKey(projectId),
        (templates) => appendUnique(templates, template),
      );
      void queryClient.invalidateQueries({
        queryKey: dashboardTemplatesQueryKey(projectId),
      });
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  return (
    <form
      className="workspace-form template-form"
      onSubmit={(event) => {
        event.preventDefault();
        setError("");
        mutation.mutate();
      }}
    >
      <h3>Nueva plantilla</h3>
      {error ? <p role="alert">{error}</p> : null}
      <DashboardTemplateFields
        value={payload}
        onChange={setPayload}
        nameLabel="Nombre de la nueva plantilla"
      />
      <button type="submit" disabled={mutation.isPending}>
        Crear plantilla
      </button>
    </form>
  );
}

function EditDashboardTemplateForm({
  template,
  onDone,
}: {
  template: DashboardTemplate;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [payload, setPayload] = useState(() => payloadFromTemplate(template));
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: () =>
      updateDashboardTemplate(template.id, {
        ...payload,
        name: payload.name.trim(),
      }),
    onSuccess: (updated) => {
      setError("");
      queryClient.setQueryData<DashboardTemplate[]>(
        dashboardTemplatesQueryKey(updated.project_id),
        (templates) => replaceById(templates, updated),
      );
      void queryClient.invalidateQueries({
        queryKey: dashboardTemplatesQueryKey(updated.project_id),
      });
      onDone();
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  return (
    <form
      className="workspace-form template-form"
      onSubmit={(event) => {
        event.preventDefault();
        setError("");
        mutation.mutate();
      }}
    >
      {error ? <p role="alert">{error}</p> : null}
      <DashboardTemplateFields
        value={payload}
        onChange={setPayload}
        nameLabel="Nombre de la plantilla editada"
      />
      <div className="inline-actions">
        <button type="submit" disabled={mutation.isPending}>
          Actualizar plantilla
        </button>
        <button type="button" className="secondary-action" onClick={onDone}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

function DashboardTemplateList({
  templates,
}: {
  templates: DashboardTemplate[];
}) {
  const [editingId, setEditingId] = useState<number | null>(null);
  if (!templates.length) {
    return <EmptyState>Todavía no hay plantillas de informe.</EmptyState>;
  }
  return (
    <ul className="resource-list template-list">
      {templates.map((template) => (
        <li key={template.id}>
          <strong>{template.name}</strong>
          <p>
            Resumen {template.show_summary ? "activado" : "desactivado"}.
            Gráficos:{" "}
            {[
              template.show_price_chart ? "precios" : "",
              template.show_grid_chart ? "red" : "",
              template.show_renewable_chart ? "renovable" : "",
              template.show_bess_chart ? "batería" : "",
              template.show_hydro_chart ? "hidráulico" : "",
              template.show_profit_chart ? "beneficio" : "",
            ]
              .filter(Boolean)
              .join(", ") || "ninguno"}
            . Máximo {template.table_preview_limit} filas por tabla.
          </p>
          <button
            type="button"
            className="secondary-action"
            onClick={() => setEditingId(template.id)}
          >
            Editar {template.name}
          </button>
          {editingId === template.id ? (
            <EditDashboardTemplateForm
              template={template}
              onDone={() => setEditingId(null)}
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

const portalConfigurationQueryKey = (projectId: number) =>
  ["portal-configuration", projectId] as const;

const portalKpiSignOptions: Array<[PortalKpiSign, string]> = [
  ["auto", "Automatico"],
  ["always", "Siempre con signo"],
  ["never", "Sin signo"],
];

const portalKpiEmphasisOptions: Array<[PortalKpiEmphasis, string]> = [
  ["normal", "Normal"],
  ["strong", "Destacado"],
];

function newPortalKpiItem(): PortalConfigKpiItem {
  return {
    id: "",
    path: "",
    label: "",
    unit: null,
    decimals: 0,
    sign: "auto",
    emphasis: "normal",
  };
}

function PortalKpiItemFields({
  index,
  item,
  onChange,
  onRemove,
}: {
  index: number;
  item: PortalConfigKpiItem;
  onChange: (item: PortalConfigKpiItem) => void;
  onRemove: () => void;
}) {
  const fieldId = (field: string) => `portal-kpi-${index}-${field}`;
  return (
    <li className="portal-config-item">
      <label htmlFor={fieldId("id")}>Id publico</label>
      <input
        id={fieldId("id")}
        type="text"
        value={item.id}
        onChange={(event) => onChange({ ...item, id: event.target.value })}
      />
      <label htmlFor={fieldId("path")}>Ruta canonica</label>
      <input
        id={fieldId("path")}
        type="text"
        value={item.path}
        onChange={(event) => onChange({ ...item, path: event.target.value })}
      />
      <label htmlFor={fieldId("label")}>Etiqueta publica</label>
      <input
        id={fieldId("label")}
        type="text"
        value={item.label}
        onChange={(event) => onChange({ ...item, label: event.target.value })}
      />
      <label htmlFor={fieldId("unit")}>Unidad</label>
      <input
        id={fieldId("unit")}
        type="text"
        value={item.unit || ""}
        onChange={(event) =>
          onChange({ ...item, unit: event.target.value || null })
        }
      />
      <label htmlFor={fieldId("decimals")}>Decimales</label>
      <input
        id={fieldId("decimals")}
        type="number"
        min="0"
        max="6"
        value={item.decimals}
        onChange={(event) =>
          onChange({
            ...item,
            decimals: Math.min(6, Math.max(0, Number(event.target.value) || 0)),
          })
        }
      />
      <label htmlFor={fieldId("sign")}>Signo</label>
      <select
        id={fieldId("sign")}
        value={item.sign}
        onChange={(event) =>
          onChange({ ...item, sign: event.target.value as PortalKpiSign })
        }
      >
        {portalKpiSignOptions.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <label htmlFor={fieldId("emphasis")}>Enfasis</label>
      <select
        id={fieldId("emphasis")}
        value={item.emphasis}
        onChange={(event) =>
          onChange({
            ...item,
            emphasis: event.target.value as PortalKpiEmphasis,
          })
        }
      >
        {portalKpiEmphasisOptions.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <button type="button" onClick={onRemove}>
        Quitar KPI
      </button>
    </li>
  );
}

const portalCatalogsQueryKey = ["portal-catalogs"] as const;

function chartItemFromCatalog(
  chart: PortalCatalogChart,
): PortalConfigChartItem {
  return {
    id: chart.key,
    chart_key: chart.key,
    label: chart.label,
    series: chart.series.map((series) => ({
      key: series.key,
      label: series.label,
    })),
  };
}

function tableItemFromCatalog(
  table: PortalCatalogTable,
): PortalConfigTableItem {
  return {
    id: table.key,
    table_key: table.key,
    label: table.label,
    row_limit: 24,
    columns: [],
  };
}

function CatalogPicker({
  label,
  actionLabel,
  options,
  onAdd,
}: {
  label: string;
  actionLabel: string;
  options: Array<{ key: string; label: string }>;
  onAdd: (key: string) => void;
}) {
  const [selected, setSelected] = useState("");
  const value = selected || options[0]?.key || "";
  if (!options.length) return null;
  return (
    <div className="portal-config-picker">
      <label>
        <span>{label}</span>
        <select
          value={value}
          onChange={(event) => setSelected(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <button type="button" onClick={() => value && onAdd(value)}>
        {actionLabel}
      </button>
    </div>
  );
}

function PortalChartItemFields({
  item,
  onChange,
  onRemove,
}: {
  item: PortalConfigChartItem;
  onChange: (item: PortalConfigChartItem) => void;
  onRemove: () => void;
}) {
  return (
    <li
      className="portal-config-item"
      data-testid={`portal-chart-item-${item.id}`}
    >
      <label>
        <span>Etiqueta publica</span>
        <input
          type="text"
          value={item.label}
          onChange={(event) => onChange({ ...item, label: event.target.value })}
        />
      </label>
      <ul className="portal-config-series-list">
        {item.series.map((series, index) => (
          <li key={series.key} data-testid={`portal-series-${series.key}`}>
            <label>
              <span>Etiqueta de la serie</span>
              <input
                type="text"
                value={series.label}
                onChange={(event) =>
                  onChange({
                    ...item,
                    series: item.series.map((current, position) =>
                      position === index
                        ? { ...current, label: event.target.value }
                        : current,
                    ),
                  })
                }
              />
            </label>
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...item,
                  series: item.series.filter(
                    (_, position) => position !== index,
                  ),
                })
              }
            >
              Quitar serie
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onRemove}>
        Quitar grafico
      </button>
    </li>
  );
}

function PortalTableItemFields({
  item,
  catalog,
  onChange,
  onRemove,
}: {
  item: PortalConfigTableItem;
  catalog: PortalCatalogTable | undefined;
  onChange: (item: PortalConfigTableItem) => void;
  onRemove: () => void;
}) {
  // The field keeps its own text so the analyst can clear it before retyping;
  // the document only takes a valid positive row limit.
  const [rowLimitText, setRowLimitText] = useState(String(item.row_limit));
  const declared = new Set(item.columns.map((column) => column.key));
  const available = (catalog?.columns || []).filter(
    (column) => !declared.has(column.key),
  );
  return (
    <li
      className="portal-config-item"
      data-testid={`portal-table-item-${item.id}`}
    >
      <label>
        <span>Etiqueta publica</span>
        <input
          type="text"
          value={item.label}
          onChange={(event) => onChange({ ...item, label: event.target.value })}
        />
      </label>
      <label>
        <span>Filas visibles</span>
        <input
          type="number"
          min="1"
          value={rowLimitText}
          onChange={(event) => {
            setRowLimitText(event.target.value);
            const parsed = Number(event.target.value);
            if (Number.isInteger(parsed) && parsed >= 1) {
              onChange({ ...item, row_limit: parsed });
            }
          }}
        />
      </label>
      <ul className="portal-config-series-list">
        {item.columns.map((column, index) => (
          <li key={column.key} data-testid={`portal-column-${column.key}`}>
            <label>
              <span>Etiqueta de la columna</span>
              <input
                type="text"
                value={column.label}
                onChange={(event) =>
                  onChange({
                    ...item,
                    columns: item.columns.map((current, position) =>
                      position === index
                        ? { ...current, label: event.target.value }
                        : current,
                    ),
                  })
                }
              />
            </label>
            <button
              type="button"
              onClick={() =>
                onChange({
                  ...item,
                  columns: item.columns.filter(
                    (_, position) => position !== index,
                  ),
                })
              }
            >
              Quitar columna
            </button>
          </li>
        ))}
      </ul>
      <CatalogPicker
        label="Columna del catalogo"
        actionLabel="Agregar columna"
        options={available}
        onAdd={(key) => {
          const column = available.find((entry) => entry.key === key);
          if (!column) return;
          onChange({
            ...item,
            columns: [
              ...item.columns,
              {
                key: column.key,
                id: column.key,
                label: column.label,
                unit: column.unit,
              },
            ],
          });
        }}
      />
      <button type="button" onClick={onRemove}>
        Quitar tabla
      </button>
    </li>
  );
}

function ReportNavigationGuard({ dirty }: { dirty: boolean }) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  );
  const continueRef = useRef<HTMLButtonElement>(null);
  const leaving = blocker.state === "blocked";
  useEffect(() => {
    if (!leaving) return;
    const previous = window.document.activeElement as HTMLElement | null;
    continueRef.current?.focus();
    return () => previous?.focus();
  }, [leaving]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  if (!leaving) return null;
  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <section
        className="draft-leave-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-report-title"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            blocker.reset?.();
          }
          if (event.key === "Tab") {
            const buttons = event.currentTarget.querySelectorAll("button");
            const first = buttons[0],
              last = buttons[buttons.length - 1];
            if (event.shiftKey && window.document.activeElement === first) {
              event.preventDefault();
              last.focus();
            } else if (
              !event.shiftKey &&
              window.document.activeElement === last
            ) {
              event.preventDefault();
              first.focus();
            }
          }
        }}
      >
        <h2 id="leave-report-title">Configuración sin guardar</h2>
        <p>
          Guarda la configuración antes de volver al informe o descarta los
          cambios pendientes.
        </p>
        <button
          type="button"
          ref={continueRef}
          onClick={() => blocker.reset?.()}
        >
          Seguir editando
        </button>
        <button type="button" onClick={() => blocker.proceed?.()}>
          Descartar y salir
        </button>
      </section>
    </div>,
    window.document.body,
  );
}

function PortalConfigurationForm({
  projectId,
  configuration,
}: {
  projectId: number;
  configuration: PortalConfiguration;
}) {
  const queryClient = useQueryClient();
  const [section, setSection] = useState("branding");
  const location = useLocation();
  const statusRef = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (location.hash !== "#portal-status") return;
    const frame = requestAnimationFrame(() => statusRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [location.hash]);
  const [accepted, setAccepted] = useState(configuration);
  const [conflict, setConflict] = useState(false);
  const [document, setDocument] = useState<PortalConfigDocument>(
    configuration.document,
  );
  const [status, setStatus] = useState<PortalConfigurationStatus>(
    configuration.status,
  );
  const [error, setError] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const dirty =
    status !== accepted.status ||
    JSON.stringify(document) !== JSON.stringify(accepted.document);
  const mutation = useMutation({
    mutationFn: (payload: {
      document: PortalConfigDocument;
      status: PortalConfigurationStatus;
      expected_revision: number;
    }) => savePortalConfiguration(projectId, payload),
    onSuccess: (saved, submitted) => {
      setError("");
      setConflict(false);
      setAccepted(saved);
      setDocument((current) =>
        current === submitted.document ? saved.document : current,
      );
      setStatus((current) =>
        current === submitted.status ? saved.status : current,
      );
      void queryClient.invalidateQueries({ queryKey: ["publication-preview"] });
      queryClient.setQueryData(portalConfigurationQueryKey(projectId), saved);
    },
    onError: handleSaveError,
  });
  const logoMutation = useMutation({
    mutationFn: () => {
      if (!logoFile) throw new Error("Selecciona un logo PNG o JPEG.");
      return uploadPortalLogo(projectId, logoFile, accepted.revision);
    },
    onSuccess: (saved) => {
      setError("");
      setLogoFile(null);
      setAccepted(saved);
      void queryClient.invalidateQueries({ queryKey: ["publication-preview"] });
      queryClient.setQueryData(portalConfigurationQueryKey(projectId), saved);
    },
    onError: handleSaveError,
  });
  const removeLogoMutation = useMutation({
    mutationFn: () => removePortalLogo(projectId, accepted.revision),
    onSuccess: (saved) => {
      setError("");
      setLogoFile(null);
      setAccepted(saved);
      void queryClient.invalidateQueries({ queryKey: ["publication-preview"] });
      queryClient.setQueryData(portalConfigurationQueryKey(projectId), saved);
    },
    onError: handleSaveError,
  });

  function handleSaveError(mutationError: unknown) {
    const isConflict =
      mutationError instanceof ApiError && mutationError.status === 409;
    setConflict(isConflict);
    setError(
      isConflict
        ? "La configuración cambió en otra sesión. Tus cambios siguen aquí y no se han guardado."
        : errorMessage(mutationError),
    );
  }
  const reloadMutation = useMutation({
    mutationFn: () => getPortalConfiguration(projectId),
    onSuccess: (saved) => {
      setAccepted(saved);
      setDocument(saved.document);
      setStatus(saved.status);
      setLogoFile(null);
      setError("");
      setConflict(false);
      queryClient.setQueryData(portalConfigurationQueryKey(projectId), saved);
    },
    onError: handleSaveError,
  });

  const catalogs = useQuery<PortalCatalogs>({
    queryKey: portalCatalogsQueryKey,
    queryFn: ({ signal }) => getPortalCatalogs(signal),
    retry: false,
  });
  const chartCatalog = catalogs.data?.charts || [];
  const tableCatalog = catalogs.data?.tables || [];

  const kpis = document.sections.kpis;
  const charts = document.sections.charts;
  const tables = document.sections.tables;
  const downloads = document.sections.downloads;
  const updateKpis = (next: Partial<typeof kpis>) =>
    setDocument({
      ...document,
      sections: { ...document.sections, kpis: { ...kpis, ...next } },
    });
  const updateCharts = (next: Partial<typeof charts>) =>
    setDocument({
      ...document,
      sections: { ...document.sections, charts: { ...charts, ...next } },
    });
  const updateTables = (next: Partial<typeof tables>) =>
    setDocument({
      ...document,
      sections: { ...document.sections, tables: { ...tables, ...next } },
    });
  const updateDownloads = (next: Partial<typeof downloads>) =>
    setDocument({
      ...document,
      sections: { ...document.sections, downloads: { ...downloads, ...next } },
    });

  return (
    <form
      className="workspace-form portal-config-form"
      onInvalidCapture={(event) => {
        event.preventDefault();
        const field = event.target as HTMLInputElement;
        const panel = field.closest('[id^="portal-section-"]');
        if (panel) setSection(panel.id.replace("portal-section-", ""));
        setError(
          `Revisa ${field.labels?.[0]?.textContent || "el campo indicado"}: introduce un valor válido${field.min ? `, al menos ${field.min}` : ""}.`,
        );
        field.setAttribute("aria-describedby", "portal-configuration-error");
        requestAnimationFrame(() => field.focus());
      }}
      onInputCapture={(event) => {
        const field = event.target as HTMLInputElement;
        if (
          field.getAttribute("aria-describedby") ===
            "portal-configuration-error" &&
          field.validity.valid
        ) {
          field.removeAttribute("aria-describedby");
          setError("");
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        setError("");
        mutation.mutate({
          document,
          status,
          expected_revision: accepted.revision,
        });
      }}
    >
      <ReportNavigationGuard dirty={dirty || logoFile !== null} />
      {error ? (
        <p role="alert" id="portal-configuration-error">
          {error}
        </p>
      ) : null}
      {conflict ? (
        <button
          type="button"
          disabled={reloadMutation.isPending}
          onClick={() => reloadMutation.mutate()}
        >
          Descartar mis cambios y cargar la versión vigente
        </button>
      ) : null}
      <p>Revision {accepted.revision}</p>
      <p role="status">
        {mutation.isPending
          ? "Guardando configuración"
          : dirty
            ? "Cambios sin guardar"
            : accepted.revision === 0
              ? "Sin configuración guardada"
              : "Configuración guardada"}
      </p>
      <p>
        La configuración activa se aplica a todos los informes del proyecto,
        incluidos los ya publicados. Guardarla no publica borradores. El logo se
        guarda por separado.
      </p>
      <div
        className="inline-actions"
        role="group"
        aria-label="Secciones del informe"
      >
        {[
          ["branding", "Identidad y logo"],
          ["kpis", "Indicadores"],
          ["charts", "Gráficos"],
          ["tables", "Tablas"],
          ["downloads", "Descargas"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-expanded={section === id}
            aria-controls={`portal-section-${id}`}
            onClick={() => setSection(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div id="portal-section-branding" hidden={section !== "branding"}>
        <label htmlFor="portal-display-name">Nombre publico</label>
        <input
          id="portal-display-name"
          type="text"
          value={document.display_name}
          onChange={(event) =>
            setDocument({ ...document, display_name: event.target.value })
          }
        />
        <fieldset className="portal-logo-editor">
          <legend>Logo</legend>
          <p>{configuration.has_logo ? "Logo configurado" : "Sin logo"}</p>
          <label htmlFor="portal-logo">Logo del portal</label>
          <input
            id="portal-logo"
            type="file"
            accept="image/png,image/jpeg"
            onChange={(event) => setLogoFile(event.target.files?.[0] || null)}
          />
          <p className="field-hint">PNG o JPEG, hasta 256 KiB.</p>
          <div className="button-row">
            <button
              type="button"
              disabled={!logoFile || logoMutation.isPending}
              onClick={() => {
                setError("");
                logoMutation.mutate();
              }}
            >
              {configuration.has_logo ? "Reemplazar logo" : "Subir logo"}
            </button>
            {configuration.has_logo ? (
              <button
                type="button"
                className="secondary-button"
                disabled={removeLogoMutation.isPending}
                onClick={() => {
                  setError("");
                  removeLogoMutation.mutate();
                }}
              >
                Quitar logo
              </button>
            ) : null}
          </div>
        </fieldset>
      </div>
      <div id="portal-section-kpis" hidden={section !== "kpis"}>
        <label className="checkbox-row">
          <input
            type="checkbox"
            aria-label="Mostrar KPIs"
            checked={kpis.enabled}
            onChange={(event) => updateKpis({ enabled: event.target.checked })}
          />
          <span>Mostrar KPIs</span>
        </label>
        <label htmlFor="portal-kpi-label">Titulo de la seccion KPI</label>
        <input
          id="portal-kpi-label"
          type="text"
          value={kpis.label}
          onChange={(event) => updateKpis({ label: event.target.value })}
        />
        <ul className="portal-config-item-list">
          {kpis.items.map((item, index) => (
            <PortalKpiItemFields
              key={index}
              index={index}
              item={item}
              onChange={(next) =>
                updateKpis({
                  items: kpis.items.map((current, position) =>
                    position === index ? next : current,
                  ),
                })
              }
              onRemove={() =>
                updateKpis({
                  items: kpis.items.filter((_, position) => position !== index),
                })
              }
            />
          ))}
        </ul>
        <button
          type="button"
          onClick={() =>
            updateKpis({ items: [...kpis.items, newPortalKpiItem()] })
          }
        >
          Agregar KPI
        </button>
      </div>
      <div id="portal-section-charts" hidden={section !== "charts"}>
        <label className="checkbox-row">
          <input
            type="checkbox"
            aria-label="Mostrar graficos"
            checked={charts.enabled}
            onChange={(event) =>
              updateCharts({ enabled: event.target.checked })
            }
          />
          <span>Mostrar graficos</span>
        </label>
        <label htmlFor="portal-chart-label">
          Titulo de la seccion de graficos
        </label>
        <input
          id="portal-chart-label"
          type="text"
          value={charts.label}
          onChange={(event) => updateCharts({ label: event.target.value })}
        />
        <ul className="portal-config-item-list">
          {charts.items.map((item, index) => (
            <PortalChartItemFields
              key={item.id}
              item={item}
              onChange={(next) =>
                updateCharts({
                  items: charts.items.map((current, position) =>
                    position === index ? next : current,
                  ),
                })
              }
              onRemove={() =>
                updateCharts({
                  items: charts.items.filter(
                    (_, position) => position !== index,
                  ),
                })
              }
            />
          ))}
        </ul>
        <CatalogPicker
          label="Grafico del catalogo"
          actionLabel="Agregar grafico"
          options={chartCatalog.filter(
            (chart) =>
              !charts.items.some((item) => item.chart_key === chart.key),
          )}
          onAdd={(key) => {
            const chart = chartCatalog.find((entry) => entry.key === key);
            if (!chart) return;
            updateCharts({
              items: [...charts.items, chartItemFromCatalog(chart)],
            });
          }}
        />
      </div>
      <div id="portal-section-tables" hidden={section !== "tables"}>
        <label className="checkbox-row">
          <input
            type="checkbox"
            aria-label="Mostrar tablas"
            checked={tables.enabled}
            onChange={(event) =>
              updateTables({ enabled: event.target.checked })
            }
          />
          <span>Mostrar tablas</span>
        </label>
        <label htmlFor="portal-table-label">
          Titulo de la seccion de tablas
        </label>
        <input
          id="portal-table-label"
          type="text"
          value={tables.label}
          onChange={(event) => updateTables({ label: event.target.value })}
        />
        <ul className="portal-config-item-list">
          {tables.items.map((item, index) => (
            <PortalTableItemFields
              key={item.id}
              item={item}
              catalog={tableCatalog.find(
                (entry) => entry.key === item.table_key,
              )}
              onChange={(next) =>
                updateTables({
                  items: tables.items.map((current, position) =>
                    position === index ? next : current,
                  ),
                })
              }
              onRemove={() =>
                updateTables({
                  items: tables.items.filter(
                    (_, position) => position !== index,
                  ),
                })
              }
            />
          ))}
        </ul>
        <CatalogPicker
          label="Tabla del catalogo"
          actionLabel="Agregar tabla"
          options={tableCatalog.filter(
            (table) =>
              !tables.items.some((item) => item.table_key === table.key),
          )}
          onAdd={(key) => {
            const table = tableCatalog.find((entry) => entry.key === key);
            if (!table) return;
            updateTables({
              items: [...tables.items, tableItemFromCatalog(table)],
            });
          }}
        />
      </div>
      <div id="portal-section-downloads" hidden={section !== "downloads"}>
        <label className="checkbox-row">
          <input
            type="checkbox"
            aria-label="Mostrar descargas"
            checked={downloads.enabled}
            onChange={(event) =>
              updateDownloads({ enabled: event.target.checked })
            }
          />
          <span>Mostrar descargas</span>
        </label>
        <label htmlFor="portal-downloads-label">
          Titulo de la seccion de descargas
        </label>
        <input
          id="portal-downloads-label"
          type="text"
          value={downloads.label}
          onChange={(event) => updateDownloads({ label: event.target.value })}
        />
      </div>
      <label htmlFor="portal-status">Estado</label>
      <select
        id="portal-status"
        ref={statusRef}
        value={status}
        onChange={(event) =>
          setStatus(event.target.value as PortalConfigurationStatus)
        }
      >
        <option value="draft">Borrador</option>
        <option value="active">Activa</option>
      </select>
      <button type="submit" disabled={mutation.isPending}>
        Guardar portal
      </button>
    </form>
  );
}

function PortalConfigurationSection({ projectId }: { projectId: number }) {
  const configuration = useQuery({
    queryKey: portalConfigurationQueryKey(projectId),
    queryFn: ({ signal }) => getPortalConfiguration(projectId, signal),
    retry: false,
  });

  return (
    <section
      className="workspace-section"
      aria-labelledby="portal-configuration"
    >
      <h2 id="portal-configuration">Portal del cliente</h2>
      {configuration.isError && configuration.data ? (
        <div role="alert">
          <p>{errorMessage(configuration.error)}</p>
          <button type="button" onClick={() => void configuration.refetch()}>
            Reintentar configuración
          </button>
        </div>
      ) : null}
      {configuration.isPending ? (
        <LoadingView label="Cargando configuracion del portal" />
      ) : !configuration.data ? (
        <RequestErrorView
          error={configuration.error}
          retry={() => void configuration.refetch()}
        />
      ) : (
        <PortalConfigurationForm
          key={projectId}
          projectId={projectId}
          configuration={configuration.data}
        />
      )}
    </section>
  );
}

function DashboardTemplatesSection({ projectId }: { projectId: number }) {
  const templates = useQuery({
    queryKey: dashboardTemplatesQueryKey(projectId),
    queryFn: ({ signal }) => listDashboardTemplates(projectId, signal),
    retry: false,
  });

  return (
    <section
      className="workspace-section"
      aria-labelledby="dashboard-templates"
    >
      <h2 id="dashboard-templates">Plantillas de informe</h2>
      <p>
        La configuración del portal determina lo que verá el cliente, también en
        informes con una plantilla asociada.
      </p>
      {templates.isPending ? (
        <p role="status">Cargando plantillas</p>
      ) : templates.isError ? (
        <div role="alert">
          <p>{errorMessage(templates.error)}</p>
          <button type="button" onClick={() => void templates.refetch()}>
            Reintentar
          </button>
        </div>
      ) : (
        <DashboardTemplateList templates={templates.data} />
      )}
      <CreateDashboardTemplateForm projectId={projectId} />
    </section>
  );
}

function ReportConfigurationLink({
  projectId,
  runId,
}: {
  projectId: number;
  runId: number;
}) {
  const configuration = useQuery({
    queryKey: portalConfigurationQueryKey(projectId),
    queryFn: ({ signal }) => getPortalConfiguration(projectId, signal),
    retry: false,
  });
  const inactive = configuration.data?.status === "draft";
  return (
    <div className="report-configuration-context">
      {configuration.isPending ? (
        <p role="status">Consultando configuración del informe</p>
      ) : null}
      {configuration.isError ? (
        <p role="alert">
          No pudimos comprobar la configuración.{" "}
          <button type="button" onClick={() => void configuration.refetch()}>
            Reintentar configuración
          </button>
        </p>
      ) : null}
      {configuration.data ? (
        <p>
          {inactive
            ? "La configuración está en borrador: el portal no mostrará las secciones configuradas."
            : `Configuración vigente: ${configuration.data.document.display_name || "nombre del proyecto"}. Revisión ${configuration.data.revision}.`}
        </p>
      ) : null}
      <Link
        to={`/projects/${projectId}?section=reports&reportRun=${runId}${inactive ? "#portal-status" : "#portal-configuration"}`}
      >
        {inactive ? "Activar configuración del informe" : "Configurar informe"}
      </Link>
    </div>
  );
}

function ReportReturnLink() {
  const location = useLocation();
  const runId = Number(new URLSearchParams(location.search).get("reportRun"));
  if (!Number.isSafeInteger(runId) || runId < 1) return null;
  return (
    <p>
      <Link to={`/runs/${runId}#publications`}>
        Volver a preparar el informe de la ejecución {runId}
      </Link>
    </p>
  );
}

export function ProjectDetailView({
  canManageExternalAccess = false,
}: {
  canManageExternalAccess?: boolean;
}) {
  const location = useLocation();
  const requestedSection = new URLSearchParams(location.search).get("section");
  const allowedSections = [
    "data",
    "reports",
    "consoles",
    ...(canManageExternalAccess ? ["access"] : []),
  ];
  const section = allowedSections.includes(requestedSection || "")
    ? requestedSection
    : "scenarios";
  const projectId = useNumericParam("projectId");
  const project = useQuery({
    queryKey: projectQueryKey(projectId || 0),
    queryFn: ({ signal }) => getProject(projectId || 0, signal),
    enabled: projectId !== null,
    retry: false,
  });
  const scenarios = useQuery({
    queryKey: scenariosQueryKey(projectId || 0),
    queryFn: ({ signal }) => listScenarios(projectId || 0, signal),
    enabled: projectId !== null,
    retry: false,
  });

  const activityKey = useActivityKey();
  const openedProject = project.data?.id;
  useEffect(() => {
    if (openedProject)
      remember(activityKey + openedProject, new Date().toISOString());
  }, [activityKey, openedProject]);

  if (projectId === null) {
    return <NotFoundView>El proyecto solicitado no existe.</NotFoundView>;
  }
  if (project.isPending || scenarios.isPending) {
    return <LoadingView label="Cargando proyecto" />;
  }
  if (project.isError) {
    return (
      <RequestErrorView
        error={project.error}
        retry={() => void project.refetch()}
      />
    );
  }
  if (scenarios.isError) {
    return (
      <RequestErrorView
        error={scenarios.error}
        retry={() => void scenarios.refetch()}
      />
    );
  }

  return (
    <section className="workspace-view">
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        <span>{project.data.name}</span>
      </Breadcrumbs>
      <header className="workspace-heading">
        <h1>{project.data.name}</h1>
        {project.data.description && <p>{project.data.description}</p>}
      </header>
      <SectionNav label="Secciones del proyecto">
        {[
          ["scenarios", "Escenarios"],
          ["data", "Datos"],
          ["reports", "Informes"],
          ["consoles", "Consolas"],
          ...(canManageExternalAccess ? [["access", "Accesos"]] : []),
        ].map(([key, label]) => (
          <Link
            key={key}
            title={label}
            to={workspaceSectionSearch(location.search, key)}
            aria-current={section === key ? "page" : undefined}
          >
            <Icon name={key as IconName} />
            <span>{label}</span>
          </Link>
        ))}
      </SectionNav>
      <div className="workspace-stack">
        <div className="workspace-grid" hidden={section !== "scenarios"}>
          <section
            className="workspace-section"
            aria-labelledby="scenario-list"
          >
            <h2 id="scenario-list">Escenarios</h2>
            <ScenarioList scenarios={scenarios.data} />
          </section>
          <CreateScenarioForm projectId={projectId} />
        </div>
        <section
          hidden={section !== "data"}
          className="workspace-section"
          aria-labelledby="project-time-series-catalog"
        >
          <h2 id="project-time-series-catalog">Series de tiempo</h2>
          <Link to={`/projects/${projectId}/time-series-sets`}>
            Ver catálogo de series de tiempo
          </Link>
        </section>
        <section
          hidden={section !== "consoles"}
          className="workspace-section"
          aria-labelledby="project-consoles"
        >
          <h2 id="project-consoles">Consolas por escenario</h2>
          <p>Abre un escenario para crear, configurar o probar sus consolas.</p>
          {scenarios.data.length ? (
            <ul className="resource-list">
              {scenarios.data.map((scenario) => (
                <li key={scenario.id}>
                  <Link
                    to={`/scenarios/${scenario.id}?section=advanced#operator-console-list`}
                  >
                    Consolas de {scenario.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>Crea primero un escenario en la sección Escenarios.</p>
          )}
        </section>
        {canManageExternalAccess ? (
          <div hidden={section !== "access"}>
            <ProjectExternalAccessSection
              projectId={projectId}
              projectName={project.data.name}
            />
          </div>
        ) : null}
        <div className="workspace-stack" hidden={section !== "reports"}>
          <ReportReturnLink />
          <PortalConfigurationSection projectId={projectId} />
          <DashboardTemplatesSection projectId={projectId} />
        </div>
      </div>
    </section>
  );
}

function TimeSeriesCatalogList({
  projectId,
  sets,
}: {
  projectId: number;
  sets: ProjectTimeSeriesSetSummary[];
}) {
  if (sets.length === 0) {
    return <EmptyState>Aun no hay series de tiempo importadas.</EmptyState>;
  }
  return (
    <ul className="resource-list">
      {sets.map((set) => (
        <li key={set.id}>
          <Link to={`/projects/${projectId}/time-series-sets/${set.id}`}>
            {set.name} ({set.version_label})
          </Link>
          {set.stale ? (
            <span
              className="hierarchy-stale-badge hierarchy-stale-badge-derived"
              role="status"
            >
              Desactualizado
            </span>
          ) : null}
          <p>
            {set.data_kind} | {set.status} | {set.timezone} | revision{" "}
            {set.revision_number} | {set.signal_count} senales |{" "}
            {set.period_count} periodos
          </p>
          {set.program ? (
            <p>
              Programa oficial: {set.program.issuer} | emitido{" "}
              {set.program.issued_at} | vigencia {set.program.valid_from} a{" "}
              {set.program.valid_until}
            </p>
          ) : null}
          <p>
            <code>{set.content_hash}</code>
          </p>
        </li>
      ))}
    </ul>
  );
}

type CombinationInputState = {
  time_series_set_id: string;
  signal_keys: string[];
};

function defaultCombinationInputs(): CombinationInputState[] {
  return [
    { time_series_set_id: "", signal_keys: [] },
    { time_series_set_id: "", signal_keys: [] },
  ];
}

function CombinationInputRow({
  projectId,
  index,
  sets,
  input,
  onChange,
  onRemove,
  canRemove,
  disabled,
}: {
  projectId: number;
  index: number;
  sets: ProjectTimeSeriesSetSummary[];
  input: CombinationInputState;
  onChange: (next: CombinationInputState) => void;
  onRemove: () => void;
  canRemove: boolean;
  disabled: boolean;
}) {
  const selectedSetId = input.time_series_set_id
    ? Number(input.time_series_set_id)
    : null;
  const selectedSet = useQuery({
    queryKey: timeSeriesSetQueryKey(projectId, selectedSetId || 0),
    queryFn: ({ signal }) =>
      getProjectTimeSeriesSet(projectId, selectedSetId || 0, signal),
    enabled: selectedSetId !== null,
  });

  return (
    <div className="version-actions">
      <label htmlFor={`combination-input-set-${index}`}>Set de entrada</label>
      <select
        id={`combination-input-set-${index}`}
        value={input.time_series_set_id}
        onChange={(event) =>
          onChange({ time_series_set_id: event.target.value, signal_keys: [] })
        }
        disabled={disabled}
      >
        <option value="">Selecciona un set</option>
        {sets.map((set) => (
          <option key={set.id} value={set.id}>
            {set.name} ({set.version_label})
          </option>
        ))}
      </select>
      {selectedSetId !== null && selectedSet.data ? (
        <div>
          {selectedSet.data.signals.map((signal) => {
            const checked = input.signal_keys.includes(signal.signal_key);
            return (
              <label key={signal.signal_key}>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(event) => {
                    const nextKeys = event.target.checked
                      ? [...input.signal_keys, signal.signal_key]
                      : input.signal_keys.filter(
                          (key) => key !== signal.signal_key,
                        );
                    onChange({ ...input, signal_keys: nextKeys });
                  }}
                  disabled={disabled}
                />{" "}
                {signal.signal_key} ({signal.unit})
              </label>
            );
          })}
        </div>
      ) : null}
      {canRemove ? (
        <button type="button" onClick={onRemove} disabled={disabled}>
          Quitar input
        </button>
      ) : null}
    </div>
  );
}

function TimeSeriesCombinationPanel({
  projectId,
  sets,
}: {
  projectId: number;
  sets: ProjectTimeSeriesSetSummary[];
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [inputs, setInputs] = useState<CombinationInputState[]>(
    defaultCombinationInputs,
  );
  const [outputName, setOutputName] = useState("");
  const [outputVersionLabel, setOutputVersionLabel] = useState("");
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: () => {
      const payload: TimeSeriesTransformationPayload = {
        transformation_type: "combine_signals",
        parameters: {
          inputs: inputs.map((input) => ({
            time_series_set_id: Number(input.time_series_set_id),
            signal_keys: input.signal_keys,
          })),
        },
        output_name: outputName.trim() || undefined,
        output_version_label: outputVersionLabel.trim() || undefined,
      };
      return applyTimeSeriesCombination(projectId, payload);
    },
    onSuccess: (derivedSet) => {
      setError("");
      void queryClient.invalidateQueries({
        queryKey: timeSeriesCatalogQueryKey(projectId),
      });
      queryClient.setQueryData(
        timeSeriesSetQueryKey(projectId, derivedSet.id),
        derivedSet,
      );
      navigate(`/projects/${projectId}/time-series-sets/${derivedSet.id}`);
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  const canSubmit =
    inputs.length >= 2 &&
    inputs.every(
      (input) =>
        input.time_series_set_id !== "" && input.signal_keys.length > 0,
    );

  return (
    <section
      className="workspace-section"
      aria-labelledby="time-series-combination"
    >
      <h2 id="time-series-combination">Combinar series</h2>
      <p>
        Compone un set derivado tomando senales de dos o mas sets existentes
        (combine_signals). Los sets origen no se modifican.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {inputs.map((input, index) => (
        <CombinationInputRow
          key={index}
          projectId={projectId}
          index={index}
          sets={sets}
          input={input}
          onChange={(next) =>
            setInputs((current) =>
              current.map((item, itemIndex) =>
                itemIndex === index ? next : item,
              ),
            )
          }
          onRemove={() =>
            setInputs((current) =>
              current.filter((_, itemIndex) => itemIndex !== index),
            )
          }
          canRemove={inputs.length > 2}
          disabled={mutation.isPending}
        />
      ))}
      <button
        type="button"
        onClick={() =>
          setInputs((current) => [
            ...current,
            { time_series_set_id: "", signal_keys: [] },
          ])
        }
        disabled={mutation.isPending}
      >
        Agregar input
      </button>
      <div className="version-actions">
        <label htmlFor="combination-output-name">
          Nombre del set derivado (opcional)
        </label>
        <input
          id="combination-output-name"
          value={outputName}
          onChange={(event) => setOutputName(event.target.value)}
          disabled={mutation.isPending}
        />
        <label htmlFor="combination-output-version-label">
          Version del set derivado (opcional)
        </label>
        <input
          id="combination-output-version-label"
          value={outputVersionLabel}
          onChange={(event) => setOutputVersionLabel(event.target.value)}
          disabled={mutation.isPending}
        />
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !canSubmit}
        >
          {mutation.isPending ? "Combinando series" : "Aplicar combine_signals"}
        </button>
      </div>
    </section>
  );
}

type ConnectorMappingState = {
  source_column: string;
  signal_key: string;
};

function TimeSeriesConnectorIngestionPanel({
  projectId,
}: {
  projectId: number;
}) {
  const queryClient = useQueryClient();
  const signalCatalog = useSignalCatalog();
  const [baseUrl, setBaseUrl] = useState("");
  const [recordsPath, setRecordsPath] = useState("");
  const [authToken, setAuthToken] = useState("");
  const [setName, setSetName] = useState("");
  const [versionLabel, setVersionLabel] = useState("v1");
  const [timezone, setTimezone] = useState("America/Santiago");
  const [timestampColumn, setTimestampColumn] = useState("period_start");
  const [durationColumn, setDurationColumn] = useState("hours");
  const [mappings, setMappings] = useState<ConnectorMappingState[]>([
    { source_column: "", signal_key: "" },
  ]);
  const [isProgram, setIsProgram] = useState(false);
  const [programIssuer, setProgramIssuer] = useState("");
  const [programIssuedAt, setProgramIssuedAt] = useState("");
  const [programValidFrom, setProgramValidFrom] = useState("");
  const [programValidUntil, setProgramValidUntil] = useState("");
  const [error, setError] = useState("");
  const [summary, setSummary] =
    useState<TimeSeriesConnectorIngestionSummary | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const payload: TimeSeriesConnectorIngestionPayload = {
        connector: {
          connector_id: "http_json_forecast",
          base_url: baseUrl.trim(),
          records_path: recordsPath.trim() || null,
          auth_token: authToken.trim() || null,
        },
        set_name: setName.trim(),
        version_label: versionLabel.trim(),
        timezone: timezone.trim(),
        timestamp_column: timestampColumn.trim(),
        duration_hours_column: durationColumn.trim(),
        signal_mappings: mappings.map((mapping) => ({
          source_column: mapping.source_column.trim(),
          signal_key: mapping.signal_key,
        })),
      };
      if (isProgram) {
        payload.program = {
          issuer: programIssuer.trim(),
          issued_at: programIssuedAt.trim(),
          valid_from: programValidFrom.trim(),
          valid_until: programValidUntil.trim(),
        };
      }
      return ingestTimeSeriesConnector(projectId, payload);
    },
    onSuccess: (result) => {
      setError("");
      setSummary(result.ingestion);
      void queryClient.invalidateQueries({
        queryKey: timeSeriesCatalogQueryKey(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: timeSeriesSetQueryKey(projectId, result.time_series_set.id),
      });
    },
    onError: (mutationError) => {
      setSummary(null);
      setError(errorMessage(mutationError));
    },
  });

  const canSubmit =
    baseUrl.trim() !== "" &&
    setName.trim() !== "" &&
    versionLabel.trim() !== "" &&
    mappings.length > 0 &&
    mappings.every(
      (mapping) =>
        mapping.source_column.trim() !== "" && mapping.signal_key !== "",
    ) &&
    (!isProgram ||
      (programIssuer.trim() !== "" &&
        programIssuedAt.trim() !== "" &&
        programValidFrom.trim() !== "" &&
        programValidUntil.trim() !== ""));

  const outcomeLabel: Record<string, string> = {
    created: "Set creado desde el conector.",
    converged: "Datos sin cambios: se reutilizo la revision existente.",
    new_revision: "Datos cambiados: se creo una nueva revision.",
  };

  return (
    <section
      className="workspace-section"
      aria-labelledby="time-series-connector-ingestion"
    >
      <h2 id="time-series-connector-ingestion">
        Importar pronóstico de una fuente externa
      </h2>
      <p>
        Trae datos desde una API HTTP+JSON externa y los ingresa al catalogo
        como fuente + set validado, igual que un archivo CSV/XLSX. Un pronostico
        entra como data_kind forecast; un programa oficial entra como data_kind
        programmed con emisor y vigencia.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {summary ? (
        <p role="status">
          {outcomeLabel[summary.outcome] || summary.outcome} Conector{" "}
          {summary.connector_id} | {summary.record_count} registros | fetch{" "}
          {summary.fetched_at}
          {summary.program
            ? ` | Programa oficial de ${summary.program.issuer}, emitido ${summary.program.issued_at}, vigencia ${summary.program.valid_from} a ${summary.program.valid_until}`
            : ""}
        </p>
      ) : null}
      <div className="version-actions">
        <label htmlFor="connector-base-url">URL del conector</label>
        <input
          id="connector-base-url"
          value={baseUrl}
          onChange={(event) => setBaseUrl(event.target.value)}
          placeholder="https://api.ejemplo.com/forecast"
          disabled={mutation.isPending}
        />
        <label htmlFor="connector-records-path">
          Ruta de registros en el JSON (opcional, ej. data.records)
        </label>
        <input
          id="connector-records-path"
          value={recordsPath}
          onChange={(event) => setRecordsPath(event.target.value)}
          disabled={mutation.isPending}
        />
        <label htmlFor="connector-auth-token">Token Bearer (opcional)</label>
        <input
          id="connector-auth-token"
          type="password"
          value={authToken}
          onChange={(event) => setAuthToken(event.target.value)}
          disabled={mutation.isPending}
        />
        <label htmlFor="connector-set-name">Nombre del set</label>
        <input
          id="connector-set-name"
          value={setName}
          onChange={(event) => setSetName(event.target.value)}
          disabled={mutation.isPending}
        />
        <label htmlFor="connector-version-label">Versión</label>
        <input
          id="connector-version-label"
          value={versionLabel}
          onChange={(event) => setVersionLabel(event.target.value)}
          disabled={mutation.isPending}
        />
        <label htmlFor="connector-timezone">Zona horaria</label>
        <input
          id="connector-timezone"
          value={timezone}
          onChange={(event) => setTimezone(event.target.value)}
          disabled={mutation.isPending}
        />
        <label htmlFor="connector-timestamp-column">Columna de timestamp</label>
        <input
          id="connector-timestamp-column"
          value={timestampColumn}
          onChange={(event) => setTimestampColumn(event.target.value)}
          disabled={mutation.isPending}
        />
        <label htmlFor="connector-duration-column">
          Columna de duracion (horas)
        </label>
        <input
          id="connector-duration-column"
          value={durationColumn}
          onChange={(event) => setDurationColumn(event.target.value)}
          disabled={mutation.isPending}
        />
        <label htmlFor="connector-is-program">
          <input
            id="connector-is-program"
            type="checkbox"
            checked={isProgram}
            onChange={(event) => setIsProgram(event.target.checked)}
            disabled={mutation.isPending}
          />{" "}
          Programa oficial (data_kind programmed)
        </label>
      </div>
      {isProgram ? (
        <div className="version-actions">
          <label htmlFor="connector-program-issuer">Emisor del programa</label>
          <input
            id="connector-program-issuer"
            value={programIssuer}
            onChange={(event) => setProgramIssuer(event.target.value)}
            placeholder="Coordinador Electrico Nacional"
            disabled={mutation.isPending}
          />
          <label htmlFor="connector-program-issued-at">
            Fecha de emision (ISO-8601 con zona)
          </label>
          <input
            id="connector-program-issued-at"
            value={programIssuedAt}
            onChange={(event) => setProgramIssuedAt(event.target.value)}
            placeholder="2026-08-01T10:00:00+00:00"
            disabled={mutation.isPending}
          />
          <label htmlFor="connector-program-valid-from">
            Vigencia desde (ISO-8601 con zona)
          </label>
          <input
            id="connector-program-valid-from"
            value={programValidFrom}
            onChange={(event) => setProgramValidFrom(event.target.value)}
            placeholder="2026-08-02T00:00:00+00:00"
            disabled={mutation.isPending}
          />
          <label htmlFor="connector-program-valid-until">
            Vigencia hasta (ISO-8601 con zona)
          </label>
          <input
            id="connector-program-valid-until"
            value={programValidUntil}
            onChange={(event) => setProgramValidUntil(event.target.value)}
            placeholder="2026-08-03T00:00:00+00:00"
            disabled={mutation.isPending}
          />
        </div>
      ) : null}
      {mappings.map((mapping, index) => (
        <div className="version-actions" key={index}>
          <label htmlFor={`connector-mapping-column-${index}`}>
            Columna de origen
          </label>
          <input
            id={`connector-mapping-column-${index}`}
            value={mapping.source_column}
            onChange={(event) =>
              setMappings((current) =>
                current.map((item, itemIndex) =>
                  itemIndex === index
                    ? { ...item, source_column: event.target.value }
                    : item,
                ),
              )
            }
            disabled={mutation.isPending}
          />
          <label htmlFor={`connector-mapping-signal-${index}`}>
            Senal canonica
          </label>
          <select
            id={`connector-mapping-signal-${index}`}
            value={mapping.signal_key}
            onChange={(event) =>
              setMappings((current) =>
                current.map((item, itemIndex) =>
                  itemIndex === index
                    ? { ...item, signal_key: event.target.value }
                    : item,
                ),
              )
            }
            disabled={mutation.isPending}
          >
            <option value="">Selecciona una senal</option>
            {signalCatalogOptions(signalCatalog.data ?? []).map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {mappings.length > 1 ? (
            <button
              type="button"
              onClick={() =>
                setMappings((current) =>
                  current.filter((_, itemIndex) => itemIndex !== index),
                )
              }
              disabled={mutation.isPending}
            >
              Quitar senal
            </button>
          ) : null}
        </div>
      ))}
      <div className="version-actions">
        <button
          type="button"
          onClick={() =>
            setMappings((current) => [
              ...current,
              { source_column: "", signal_key: "" },
            ])
          }
          disabled={mutation.isPending}
        >
          Agregar senal
        </button>
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !canSubmit}
        >
          {mutation.isPending
            ? "Ingiriendo desde conector"
            : "Ingerir desde conector"}
        </button>
      </div>
    </section>
  );
}

export function TimeSeriesCatalogView({
  canBulkMigrateHydraulicSeries = false,
}: {
  canBulkMigrateHydraulicSeries?: boolean;
}) {
  const projectId = useNumericParam("projectId");
  const project = useQuery({
    queryKey: projectQueryKey(projectId || 0),
    queryFn: ({ signal }) => getProject(projectId || 0, signal),
    enabled: projectId !== null,
    retry: false,
  });
  const timeSeriesSets = useQuery({
    queryKey: timeSeriesCatalogQueryKey(projectId || 0),
    queryFn: ({ signal }) => listProjectTimeSeriesSets(projectId || 0, signal),
    enabled: projectId !== null,
    retry: false,
  });
  const hydraulicTimeSeriesSets = useQuery({
    queryKey: hydraulicTimeSeriesCatalogQueryKey(projectId || 0),
    queryFn: ({ signal }) =>
      listProjectHydraulicTimeSeriesSets(projectId || 0, signal),
    enabled: projectId !== null,
    retry: false,
  });

  if (projectId === null) {
    return <NotFoundView>El proyecto solicitado no existe.</NotFoundView>;
  }
  if (
    project.isPending ||
    timeSeriesSets.isPending ||
    hydraulicTimeSeriesSets.isPending
  ) {
    return <LoadingView label="Cargando catálogo de series" />;
  }
  if (project.isError) {
    return (
      <RequestErrorView
        error={project.error}
        retry={() => void project.refetch()}
      />
    );
  }
  if (timeSeriesSets.isError) {
    return (
      <RequestErrorView
        error={timeSeriesSets.error}
        retry={() => void timeSeriesSets.refetch()}
      />
    );
  }
  if (hydraulicTimeSeriesSets.isError) {
    return (
      <RequestErrorView
        error={hydraulicTimeSeriesSets.error}
        retry={() => void hydraulicTimeSeriesSets.refetch()}
      />
    );
  }

  return (
    <section className="workspace-view">
      <Shortcuts projectId={projectId} />
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/projects/${projectId}`}>{project.data.name}</Link>
        <span aria-hidden="true">/</span>
        <span>Catálogo de series</span>
      </Breadcrumbs>
      <header className="workspace-heading">
        <h1>Catálogo de series de tiempo</h1>
        <p>Conjuntos de series importados para {project.data.name}.</p>
      </header>
      <section
        className="workspace-section"
        aria-labelledby="time-series-catalog"
      >
        <h2 id="time-series-catalog">Conjuntos de series</h2>
        <TimeSeriesCatalogList
          projectId={projectId}
          sets={timeSeriesSets.data}
        />
      </section>
      {timeSeriesSets.data.length >= 2 ? (
        <TimeSeriesCombinationPanel
          projectId={projectId}
          sets={timeSeriesSets.data}
        />
      ) : null}
      <TimeSeriesConnectorIngestionPanel projectId={projectId} />
      <section
        className="workspace-section"
        aria-labelledby="hydraulic-time-series-catalog"
      >
        <h2 id="hydraulic-time-series-catalog">
          Series hidráulicas de versiones anteriores
        </h2>
        <p>
          Sets creados desde el editor de diagramas hidraulicos, expuestos con
          la misma semantica del catalogo general sin migrar filas.
        </p>
        <HydraulicTimeSeriesCatalogList
          projectId={projectId}
          sets={hydraulicTimeSeriesSets.data}
        />
        {canBulkMigrateHydraulicSeries &&
        hydraulicTimeSeriesSets.data.length > 0 ? (
          <HydraulicBulkMigrationSection projectId={projectId} />
        ) : null}
      </section>
    </section>
  );
}

function HydraulicBulkMigrationSection({ projectId }: { projectId: number }) {
  const queryClient = useQueryClient();
  const [report, setReport] =
    useState<HydraulicTimeSeriesSetBulkMigrationReport | null>(null);

  const mutation = useMutation({
    mutationFn: () => migrateAllHydraulicTimeSeriesSets(projectId),
    onSuccess: (result) => {
      setReport(result);
      void queryClient.invalidateQueries({
        queryKey: hydraulicTimeSeriesCatalogQueryKey(projectId),
      });
      void queryClient.invalidateQueries({
        queryKey: timeSeriesCatalogQueryKey(projectId),
      });
    },
  });

  return (
    <div className="workspace-stack">
      <button
        type="button"
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending}
      >
        {mutation.isPending
          ? "Migrando series hidraulicas legacy"
          : "Migrar todas las series hidraulicas legacy"}
      </button>
      {mutation.isError ? (
        <p role="alert">{errorMessage(mutation.error)}</p>
      ) : null}
      {report ? (
        <p>
          Migradas: {report.migrated.length} | Ya migradas:{" "}
          {report.skipped.length} | Fallidas: {report.failed.length}
          {report.failed.length > 0
            ? ` (${report.failed
                .map(
                  (failure) =>
                    `set ${failure.hydraulic_time_series_set_id}: ${failure.error}`,
                )
                .join("; ")})`
            : ""}
        </p>
      ) : null}
    </div>
  );
}

function HydraulicTimeSeriesCatalogList({
  projectId,
  sets,
}: {
  projectId: number;
  sets: HydraulicTimeSeriesSetSummary[];
}) {
  if (sets.length === 0) {
    return <EmptyState>Aun no hay series hidraulicas legacy.</EmptyState>;
  }
  return (
    <ul className="resource-list">
      {sets.map((set) => (
        <li key={set.id}>
          <Link
            to={`/projects/${projectId}/time-series-sets/hydraulic/${set.id}`}
          >
            {set.name}
          </Link>
          <p>
            Origen hidraulico | {set.status} | version {set.version_number} |{" "}
            {set.period_count} periodos
          </p>
          {set.migration ? (
            <p>
              Ya migrado a{" "}
              <Link
                to={`/projects/${projectId}/time-series-sets/${set.migration.time_series_set_id}`}
              >
                {set.migration.time_series_set_name} (
                {set.migration.version_label})
              </Link>
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function timeSeriesSignalEntityLabel(
  signal: ProjectTimeSeriesSetSignal,
): string {
  if (!signal.entity_type) return "Global";
  return signal.entity_key
    ? `${signal.entity_type}:${signal.entity_key}`
    : signal.entity_type;
}

function TimeSeriesSetSignalList({
  signals,
}: {
  signals: ProjectTimeSeriesSetSignal[];
}) {
  if (signals.length === 0) {
    return <EmptyState>Este set no tiene senales.</EmptyState>;
  }
  return (
    <ul className="resource-list">
      {signals.map((signal) => (
        <li key={signal.signal_key}>
          <strong>{signal.signal_key}</strong>
          <p>
            {signal.unit} | {timeSeriesSignalEntityLabel(signal)}
          </p>
        </li>
      ))}
    </ul>
  );
}

function TimeSeriesSetSourceSummary({
  source,
}: {
  source: ProjectTimeSeriesSet["source"];
}) {
  if (!source) {
    return <EmptyState>Sin fuente registrada.</EmptyState>;
  }
  const metadata = source.metadata || {};
  if (source.kind === "connector") {
    return (
      <div>
        <p>
          Conector externo {String(metadata.connector_id || "")} (
          {source.media_type})
        </p>
        <p>
          Destino: <code>{String(metadata.target || "")}</code>
        </p>
        <p>
          Fetch: {String(metadata.fetched_at || "")} |{" "}
          {String(metadata.record_count ?? "?")} registros
        </p>
      </div>
    );
  }
  return (
    <p>
      {source.original_filename} ({source.media_type})
      {source.selected_sheet ? ` | hoja ${source.selected_sheet}` : ""}
    </p>
  );
}

function timeSeriesValueCellKey(
  periodIndex: number,
  signalKey: string,
): string {
  return `${periodIndex}:${signalKey}`;
}

function parseTimeSeriesValueCellKey(key: string): {
  periodIndex: number;
  signalKey: string;
} {
  const separatorIndex = key.indexOf(":");
  return {
    periodIndex: Number(key.slice(0, separatorIndex)),
    signalKey: key.slice(separatorIndex + 1),
  };
}

function TimeSeriesSetValuesEditor({
  projectId,
  timeSeriesSet,
}: {
  projectId: number;
  timeSeriesSet: ProjectTimeSeriesSet;
}) {
  const queryClient = useQueryClient();
  const [valueEdits, setValueEdits] = useState<Record<string, string>>({});
  const [changeSummary, setChangeSummary] = useState("");
  const [error, setError] = useState("");

  const baseValueByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const value of timeSeriesSet.values) {
      map.set(
        timeSeriesValueCellKey(value.period_index, value.signal_key),
        value.value_numeric,
      );
    }
    return map;
  }, [timeSeriesSet.values]);

  const filledPeriodIndexes = useMemo(() => {
    const transformation = timeSeriesSet.revision_metadata?.transformation;
    const execution = isRecord(transformation)
      ? transformation.execution
      : undefined;
    const filled = isRecord(execution)
      ? execution.filled_period_indexes
      : undefined;
    return new Set(
      Array.isArray(filled) ? filled.map((index) => Number(index)) : [],
    );
  }, [timeSeriesSet.revision_metadata]);

  function cellValue(periodIndex: number, signalKey: string): string {
    const key = timeSeriesValueCellKey(periodIndex, signalKey);
    if (Object.prototype.hasOwnProperty.call(valueEdits, key)) {
      return valueEdits[key];
    }
    const original = baseValueByKey.get(key);
    return original === undefined ? "" : String(original);
  }

  function updateCell(periodIndex: number, signalKey: string, text: string) {
    setValueEdits((current) => ({
      ...current,
      [timeSeriesValueCellKey(periodIndex, signalKey)]: text,
    }));
    setError("");
  }

  const mutation = useMutation({
    mutationFn: () =>
      editTimeSeriesSetValues(projectId, timeSeriesSet.id, {
        edits: Object.entries(valueEdits).map(([key, value]) => {
          const { periodIndex, signalKey } = parseTimeSeriesValueCellKey(key);
          return { period_index: periodIndex, signal_key: signalKey, value };
        }),
        change_summary: changeSummary.trim() || undefined,
      }),
    onSuccess: (updatedSet) => {
      setError("");
      setValueEdits({});
      setChangeSummary("");
      queryClient.setQueryData(
        timeSeriesSetQueryKey(projectId, timeSeriesSet.id),
        updatedSet,
      );
      void queryClient.invalidateQueries({
        queryKey: timeSeriesSetRevisionsQueryKey(projectId, timeSeriesSet.id),
      });
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  const hasEdits = Object.keys(valueEdits).length > 0;

  return (
    <section className="workspace-section" aria-labelledby="set-values">
      <h2 id="set-values">Valores</h2>
      {error ? <p role="alert">{error}</p> : null}
      {timeSeriesSet.periods.length && timeSeriesSet.signals.length ? (
        <div className="time-series-table-scroll editable-table-scroll">
          <table aria-label="Valores editables del set">
            <thead>
              <tr>
                <th scope="col">Periodo</th>
                {timeSeriesSet.signals.map((signal) => (
                  <th key={signal.signal_key} scope="col">
                    {signal.signal_key} ({signal.unit})
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {timeSeriesSet.periods.map((period) => (
                <tr
                  key={period.period_index}
                  className={
                    filledPeriodIndexes.has(period.period_index)
                      ? "value-row-filled"
                      : undefined
                  }
                >
                  <th scope="row">
                    {period.timestamp_start}
                    {filledPeriodIndexes.has(period.period_index) ? (
                      <span className="value-row-filled-badge">
                        interpolado
                      </span>
                    ) : null}
                  </th>
                  {timeSeriesSet.signals.map((signal) => (
                    <td key={signal.signal_key}>
                      <input
                        aria-label={`Periodo ${period.timestamp_start} ${signal.signal_key}`}
                        value={cellValue(
                          period.period_index,
                          signal.signal_key,
                        )}
                        onChange={(event) =>
                          updateCell(
                            period.period_index,
                            signal.signal_key,
                            event.target.value,
                          )
                        }
                        disabled={mutation.isPending}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState>Este set no tiene valores.</EmptyState>
      )}
      <div className="version-actions">
        <label htmlFor="value-edit-change-summary">
          Resumen del cambio (opcional)
        </label>
        <input
          id="value-edit-change-summary"
          value={changeSummary}
          onChange={(event) => setChangeSummary(event.target.value)}
          disabled={mutation.isPending}
        />
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={!hasEdits || mutation.isPending}
        >
          {mutation.isPending
            ? "Guardando correcciones"
            : "Guardar correcciones"}
        </button>
        <button
          type="button"
          className="secondary-action"
          onClick={() => {
            setValueEdits({});
            setError("");
          }}
          disabled={!hasEdits || mutation.isPending}
        >
          Descartar cambios
        </button>
      </div>
    </section>
  );
}

type TimeSeriesSetReplaceFormState = {
  data_kind: string;
  timezone: string;
  timestamp_column: string;
  duration_hours_column: string;
  signal_mappings: CatalogSignalMappingDraft[];
  change_summary: string;
};

function defaultTimeSeriesSetReplaceFormState(
  source: TimeSeriesSource,
  timeSeriesSet: ProjectTimeSeriesSet,
  catalog: SignalCatalogEntry[],
): TimeSeriesSetReplaceFormState {
  const columns = Array.isArray(source.columns) ? source.columns : [];
  const signalMappings = suggestedCatalogMappings(source, catalog);
  return {
    data_kind: timeSeriesSet.data_kind,
    timezone: timeSeriesSet.timezone,
    timestamp_column: findSuggestedCatalogColumn(columns, [
      "timestamp",
      "period_start",
      "datetime",
      "time",
    ]),
    duration_hours_column: findSuggestedCatalogColumn(columns, [
      "duration_hours",
      "hours",
      "duration",
    ]),
    signal_mappings:
      signalMappings.length > 0
        ? signalMappings
        : [{ source_column: "", signal_key: "", source_unit: "" }],
    change_summary: "",
  };
}

function TimeSeriesSetReplacePanel({
  projectId,
  timeSeriesSet,
}: {
  projectId: number;
  timeSeriesSet: ProjectTimeSeriesSet;
}) {
  const queryClient = useQueryClient();
  const signalCatalog = useSignalCatalog();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadedSource, setUploadedSource] = useState<TimeSeriesSource | null>(
    null,
  );
  const [form, setForm] = useState<TimeSeriesSetReplaceFormState | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [replaceError, setReplaceError] = useState("");

  const uploadMutation = useMutation({
    mutationFn: ({ file, sheet }: { file: File; sheet: string }) =>
      uploadTimeSeriesSetReplacementSource(
        projectId,
        timeSeriesSet.id,
        file,
        sheet,
      ),
    onSuccess: (source) => {
      setUploadError("");
      setUploadedSource(source);
      setForm(
        defaultTimeSeriesSetReplaceFormState(
          source,
          timeSeriesSet,
          signalCatalog.data ?? [],
        ),
      );
      setReplaceError("");
    },
    onError: (mutationError) => setUploadError(errorMessage(mutationError)),
  });

  const replaceMutation = useMutation({
    mutationFn: () => {
      if (!uploadedSource || !form) {
        throw new Error("Upload a replacement file first.");
      }
      const payload: TimeSeriesSetReplacePayload = {
        source: {
          id: uploadedSource.id,
          kind: String(uploadedSource.kind || "csv"),
          original_filename: String(uploadedSource.original_filename || ""),
          media_type: String(uploadedSource.media_type || ""),
          checksum: String(uploadedSource.checksum || ""),
          stored_path: String(uploadedSource.stored_path || ""),
          selected_sheet: uploadedSource.selected_sheet || null,
        },
        data_kind: form.data_kind,
        timezone: form.timezone,
        timestamp_column: form.timestamp_column,
        duration_hours_column: form.duration_hours_column,
        signal_mappings: form.signal_mappings.map((mapping) => ({
          source_column: mapping.source_column,
          signal_key: mapping.signal_key,
          source_unit: mapping.source_unit || null,
        })),
        change_summary: form.change_summary.trim() || null,
      };
      return replaceTimeSeriesSetSource(projectId, timeSeriesSet.id, payload);
    },
    onSuccess: (updatedSet) => {
      setReplaceError("");
      setUploadedSource(null);
      setForm(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      queryClient.setQueryData(
        timeSeriesSetQueryKey(projectId, timeSeriesSet.id),
        updatedSet,
      );
      void queryClient.invalidateQueries({
        queryKey: timeSeriesSetRevisionsQueryKey(projectId, timeSeriesSet.id),
      });
    },
    onError: (mutationError) => setReplaceError(errorMessage(mutationError)),
  });

  function uploadFile(sheet = "") {
    const file = fileInputRef.current?.files?.[0];
    if (!file) {
      setUploadError("Selecciona un archivo CSV o XLSX.");
      return;
    }
    setUploadError("");
    uploadMutation.mutate({ file, sheet });
  }

  function updateForm(patch: Partial<TimeSeriesSetReplaceFormState>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }

  function updateSignalMapping(
    index: number,
    patch: Partial<CatalogSignalMappingDraft>,
  ) {
    setForm((current) => {
      if (!current) return current;
      const nextMappings = [...current.signal_mappings];
      const existing = nextMappings[index] || {
        source_column: "",
        signal_key: "",
        source_unit: "",
      };
      const nextMapping = { ...existing, ...patch };
      if (
        patch.signal_key !== undefined &&
        !patch.source_unit &&
        !String(existing.source_unit || "").trim()
      ) {
        nextMapping.source_unit = signalCatalogUnit(
          signalCatalog.data ?? [],
          patch.signal_key,
        );
      }
      nextMappings[index] = nextMapping;
      return { ...current, signal_mappings: nextMappings };
    });
  }

  function addSignalMapping() {
    setForm((current) =>
      current
        ? {
            ...current,
            signal_mappings: [
              ...current.signal_mappings,
              { source_column: "", signal_key: "", source_unit: "" },
            ],
          }
        : current,
    );
  }

  function removeSignalMapping(index: number) {
    setForm((current) =>
      current
        ? {
            ...current,
            signal_mappings: current.signal_mappings.filter(
              (_mapping, mappingIndex) => mappingIndex !== index,
            ),
          }
        : current,
    );
  }

  const controlsDisabled =
    uploadMutation.isPending || replaceMutation.isPending;
  const columnOptions = [
    { value: "", label: "Selecciona columna" },
    ...((uploadedSource?.columns || []).map((column) => ({
      value: String(column),
      label: String(column),
    })) as Array<{ value: string; label: string }>),
  ];
  const signalMappings = form?.signal_mappings || [];
  const completeSignalMappings = signalMappings.filter(
    (mapping) =>
      Boolean(mapping.source_column.trim()) &&
      Boolean(mapping.signal_key.trim()),
  );
  const canReplace =
    Boolean(form) &&
    Boolean(form?.timezone.trim()) &&
    Boolean(form?.timestamp_column) &&
    Boolean(form?.duration_hours_column) &&
    completeSignalMappings.length > 0 &&
    completeSignalMappings.length === signalMappings.length;

  return (
    <section className="workspace-section" aria-labelledby="set-replace">
      <h2 id="set-replace">Reemplazar con nuevo archivo</h2>
      <p>
        Sube un CSV o XLSX corregido para crear una nueva revision. El nombre y
        la etiqueta de version del set no cambian.
      </p>
      <div className="source-upload">
        <label className="field-row" htmlFor="time_series_replace_file">
          <span>Archivo de reemplazo</span>
          <input
            id="time_series_replace_file"
            ref={fileInputRef}
            type="file"
            accept="text/csv,.csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={controlsDisabled}
          />
        </label>
        <button
          type="button"
          onClick={() => uploadFile()}
          disabled={controlsDisabled}
        >
          {uploadMutation.isPending
            ? "Subiendo archivo"
            : "Subir archivo de reemplazo"}
        </button>
      </div>
      {uploadError ? <p role="alert">{uploadError}</p> : null}
      {uploadedSource?.kind === "xlsx" &&
      (uploadedSource.available_sheets?.length ?? 0) > 1 ? (
        <label className="field-row" htmlFor="time_series_replace_sheet">
          <span>Hoja</span>
          <select
            id="time_series_replace_sheet"
            value={uploadedSource.selected_sheet || ""}
            onChange={(event) => uploadFile(event.target.value)}
            disabled={controlsDisabled}
          >
            {uploadedSource.available_sheets?.map((sheet) => (
              <option key={sheet} value={sheet}>
                {sheet}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {uploadedSource ? <p>{uploadedSource.original_filename}</p> : null}
      {uploadedSource && form ? (
        <>
          <div className="draft-field-grid">
            <label
              className="field-row"
              htmlFor="time_series_replace_data_kind"
            >
              <span>Tipo de dato</span>
              <select
                id="time_series_replace_data_kind"
                value={form.data_kind}
                onChange={(event) =>
                  updateForm({ data_kind: event.target.value })
                }
                disabled={replaceMutation.isPending}
              >
                {timeSeriesCatalogDataKindOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-row" htmlFor="time_series_replace_timezone">
              <span>Zona horaria</span>
              <input
                id="time_series_replace_timezone"
                value={form.timezone}
                onChange={(event) =>
                  updateForm({ timezone: event.target.value })
                }
                disabled={replaceMutation.isPending}
              />
            </label>
            <label
              className="field-row"
              htmlFor="time_series_replace_timestamp_column"
            >
              <span>Columna de marca de tiempo</span>
              <select
                id="time_series_replace_timestamp_column"
                value={form.timestamp_column}
                onChange={(event) =>
                  updateForm({ timestamp_column: event.target.value })
                }
                disabled={replaceMutation.isPending}
              >
                {columnOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="field-row"
              htmlFor="time_series_replace_duration_column"
            >
              <span>Columna de duracion (horas)</span>
              <select
                id="time_series_replace_duration_column"
                value={form.duration_hours_column}
                onChange={(event) =>
                  updateForm({ duration_hours_column: event.target.value })
                }
                disabled={replaceMutation.isPending}
              >
                {columnOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="source-mapping">
            <h3>Mapeo de senales</h3>
            {signalMappings.map((mapping, mappingIndex) => (
              <div
                className="draft-field-grid"
                key={`replace-signal-${mappingIndex}`}
              >
                <label
                  className="field-row"
                  htmlFor={`time_series_replace_signal_source_${mappingIndex}`}
                >
                  <span>{`Columna de origen ${mappingIndex + 1}`}</span>
                  <select
                    id={`time_series_replace_signal_source_${mappingIndex}`}
                    value={mapping.source_column}
                    onChange={(event) =>
                      updateSignalMapping(mappingIndex, {
                        source_column: event.target.value,
                      })
                    }
                    disabled={replaceMutation.isPending}
                  >
                    {columnOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  className="field-row"
                  htmlFor={`time_series_replace_signal_key_${mappingIndex}`}
                >
                  <span>{`Senal canonica ${mappingIndex + 1}`}</span>
                  <select
                    id={`time_series_replace_signal_key_${mappingIndex}`}
                    value={mapping.signal_key}
                    onChange={(event) =>
                      updateSignalMapping(mappingIndex, {
                        signal_key: event.target.value,
                      })
                    }
                    disabled={replaceMutation.isPending}
                  >
                    <option value="">Selecciona senal</option>
                    {signalCatalogOptions(signalCatalog.data ?? []).map(
                      (option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label
                  className="field-row"
                  htmlFor={`time_series_replace_signal_unit_${mappingIndex}`}
                >
                  <span>{`Unidad de origen ${mappingIndex + 1}`}</span>
                  <input
                    id={`time_series_replace_signal_unit_${mappingIndex}`}
                    value={mapping.source_unit}
                    onChange={(event) =>
                      updateSignalMapping(mappingIndex, {
                        source_unit: event.target.value,
                      })
                    }
                    disabled={replaceMutation.isPending}
                  />
                </label>
                {signalMappings.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => removeSignalMapping(mappingIndex)}
                    disabled={replaceMutation.isPending}
                  >
                    {`Quitar mapeo ${mappingIndex + 1}`}
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={addSignalMapping}
            disabled={replaceMutation.isPending}
          >
            Agregar mapeo de senal
          </button>
          <div className="version-actions">
            <label htmlFor="time_series_replace_change_summary">
              Resumen del reemplazo (opcional)
            </label>
            <input
              id="time_series_replace_change_summary"
              value={form.change_summary}
              onChange={(event) =>
                updateForm({ change_summary: event.target.value })
              }
              disabled={replaceMutation.isPending}
            />
            <button
              type="button"
              onClick={() => replaceMutation.mutate()}
              disabled={!canReplace || replaceMutation.isPending}
            >
              {replaceMutation.isPending
                ? "Reemplazando set"
                : "Reemplazar set"}
            </button>
          </div>
          {replaceError ? <p role="alert">{replaceError}</p> : null}
        </>
      ) : null}
    </section>
  );
}

type TransformationKind = "scale_signal" | "resample" | "interpolate_gaps";

const RESAMPLE_METHOD_OPTIONS = ["mean", "sum"] as const;
const INTERPOLATION_METHOD_OPTIONS = ["linear"] as const;

type TimeSeriesTransformationFormState = {
  transformation_type: TransformationKind;
  signal_key: string;
  scale_factor: string;
  target_resolution_hours: string;
  signal_methods: Record<string, string>;
  interpolation_method: string;
  max_gap_hours: string;
  output_name: string;
  output_version_label: string;
};

function defaultTimeSeriesTransformationFormState(
  signals: ProjectTimeSeriesSetSignal[],
): TimeSeriesTransformationFormState {
  return {
    transformation_type: "scale_signal",
    signal_key: signals[0]?.signal_key ?? "",
    scale_factor: "1.0",
    target_resolution_hours: "",
    signal_methods: Object.fromEntries(
      signals.map((signal) => [signal.signal_key, "mean"]),
    ),
    interpolation_method: "linear",
    max_gap_hours: "",
    output_name: "",
    output_version_label: "",
  };
}

function TimeSeriesTransformationPanel({
  projectId,
  timeSeriesSet,
}: {
  projectId: number;
  timeSeriesSet: ProjectTimeSeriesSet;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [form, setForm] = useState<TimeSeriesTransformationFormState>(() =>
    defaultTimeSeriesTransformationFormState(timeSeriesSet.signals),
  );
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: () => {
      const outputName = form.output_name.trim() || undefined;
      const outputVersionLabel = form.output_version_label.trim() || undefined;
      let payload: TimeSeriesTransformationPayload;
      if (form.transformation_type === "resample") {
        payload = {
          transformation_type: "resample",
          parameters: {
            target_resolution_hours: Number(form.target_resolution_hours),
            signal_methods: form.signal_methods,
          },
          output_name: outputName,
          output_version_label: outputVersionLabel,
        };
      } else if (form.transformation_type === "interpolate_gaps") {
        payload = {
          transformation_type: "interpolate_gaps",
          parameters: {
            method: form.interpolation_method,
            max_gap_hours: Number(form.max_gap_hours),
          },
          output_name: outputName,
          output_version_label: outputVersionLabel,
        };
      } else {
        payload = {
          transformation_type: "scale_signal",
          parameters: {
            signal_key: form.signal_key,
            scale_factor: Number(form.scale_factor),
          },
          output_name: outputName,
          output_version_label: outputVersionLabel,
        };
      }
      return applyTimeSeriesTransformation(
        projectId,
        timeSeriesSet.id,
        payload,
      );
    },
    onSuccess: (derivedSet) => {
      setError("");
      void queryClient.invalidateQueries({
        queryKey: timeSeriesCatalogQueryKey(projectId),
      });
      queryClient.setQueryData(
        timeSeriesSetQueryKey(projectId, derivedSet.id),
        derivedSet,
      );
      navigate(`/projects/${projectId}/time-series-sets/${derivedSet.id}`);
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  if (timeSeriesSet.signals.length === 0) {
    return null;
  }

  const scaleFactorIsValid =
    form.scale_factor.trim() !== "" &&
    Number.isFinite(Number(form.scale_factor));
  const targetResolutionIsValid =
    form.target_resolution_hours.trim() !== "" &&
    Number.isFinite(Number(form.target_resolution_hours)) &&
    Number(form.target_resolution_hours) > 0;
  const maxGapHoursIsValid =
    form.max_gap_hours.trim() !== "" &&
    Number.isFinite(Number(form.max_gap_hours)) &&
    Number(form.max_gap_hours) > 0;
  const canSubmit =
    form.transformation_type === "resample"
      ? targetResolutionIsValid
      : form.transformation_type === "interpolate_gaps"
        ? maxGapHoursIsValid
        : Boolean(form.signal_key) && scaleFactorIsValid;

  return (
    <section
      className="workspace-section"
      aria-labelledby="set-transformations"
    >
      <h2 id="set-transformations">Transformaciones</h2>
      <p>
        Aplica una transformacion allowlisted sobre este set para crear un nuevo
        set derivado. El set origen no se modifica.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      <div className="version-actions">
        <label htmlFor="transformation-type">Tipo de transformacion</label>
        <select
          id="transformation-type"
          value={form.transformation_type}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              transformation_type: event.target.value as TransformationKind,
            }))
          }
          disabled={mutation.isPending}
        >
          <option value="scale_signal">scale_signal</option>
          <option value="resample">resample</option>
          <option value="interpolate_gaps">interpolate_gaps</option>
        </select>

        {form.transformation_type === "scale_signal" ? (
          <>
            <label htmlFor="transformation-signal-key">Senal a escalar</label>
            <select
              id="transformation-signal-key"
              value={form.signal_key}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  signal_key: event.target.value,
                }))
              }
              disabled={mutation.isPending}
            >
              {timeSeriesSet.signals.map((signal) => (
                <option key={signal.signal_key} value={signal.signal_key}>
                  {signal.signal_key} ({signal.unit})
                </option>
              ))}
            </select>
            <label htmlFor="transformation-scale-factor">
              Factor de escala
            </label>
            <input
              id="transformation-scale-factor"
              type="number"
              step="any"
              value={form.scale_factor}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  scale_factor: event.target.value,
                }))
              }
              disabled={mutation.isPending}
            />
          </>
        ) : form.transformation_type === "resample" ? (
          <>
            <label htmlFor="transformation-target-resolution-hours">
              Resolucion objetivo (horas)
            </label>
            <input
              id="transformation-target-resolution-hours"
              type="number"
              step="any"
              min="0"
              value={form.target_resolution_hours}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  target_resolution_hours: event.target.value,
                }))
              }
              disabled={mutation.isPending}
            />
            {timeSeriesSet.signals.map((signal) => (
              <div key={signal.signal_key}>
                <label htmlFor={`transformation-method-${signal.signal_key}`}>
                  Metodo para {signal.signal_key}
                </label>
                <select
                  id={`transformation-method-${signal.signal_key}`}
                  value={form.signal_methods[signal.signal_key] ?? "mean"}
                  onChange={(event) =>
                    setForm((current) => ({
                      ...current,
                      signal_methods: {
                        ...current.signal_methods,
                        [signal.signal_key]: event.target.value,
                      },
                    }))
                  }
                  disabled={mutation.isPending}
                >
                  {RESAMPLE_METHOD_OPTIONS.map((method) => (
                    <option key={method} value={method}>
                      {method}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </>
        ) : (
          <>
            <label htmlFor="transformation-interpolation-method">
              Metodo de interpolacion
            </label>
            <select
              id="transformation-interpolation-method"
              value={form.interpolation_method}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  interpolation_method: event.target.value,
                }))
              }
              disabled={mutation.isPending}
            >
              {INTERPOLATION_METHOD_OPTIONS.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
            <label htmlFor="transformation-max-gap-hours">
              Gap maximo a rellenar (horas)
            </label>
            <input
              id="transformation-max-gap-hours"
              type="number"
              step="any"
              min="0"
              value={form.max_gap_hours}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  max_gap_hours: event.target.value,
                }))
              }
              disabled={mutation.isPending}
            />
          </>
        )}

        <label htmlFor="transformation-output-name">
          Nombre del set derivado (opcional)
        </label>
        <input
          id="transformation-output-name"
          value={form.output_name}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              output_name: event.target.value,
            }))
          }
          disabled={mutation.isPending}
        />
        <label htmlFor="transformation-output-version-label">
          Version del set derivado (opcional)
        </label>
        <input
          id="transformation-output-version-label"
          value={form.output_version_label}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              output_version_label: event.target.value,
            }))
          }
          disabled={mutation.isPending}
        />
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !canSubmit}
        >
          {mutation.isPending
            ? "Aplicando transformacion"
            : `Aplicar ${form.transformation_type}`}
        </button>
      </div>
    </section>
  );
}

function TimeSeriesSetLineageSummary({
  projectId,
  revisionMetadata,
}: {
  projectId: number;
  revisionMetadata: Record<string, unknown> | undefined;
}) {
  const transformation = revisionMetadata?.transformation;
  if (!isRecord(transformation)) {
    return null;
  }
  const inputs = Array.isArray(transformation.inputs)
    ? transformation.inputs
    : [];
  const parameters = isRecord(transformation.parameters)
    ? transformation.parameters
    : {};
  return (
    <section className="workspace-section" aria-labelledby="set-lineage">
      <h2 id="set-lineage">Lineage de transformacion</h2>
      <p>
        Derivado con <strong>{String(transformation.type)}</strong> (impl v
        {String(transformation.implementation_version)}, esquema de parametros v
        {String(transformation.parameter_schema_version)}).
      </p>
      <p>
        Parametros:{" "}
        {Object.entries(parameters)
          .map(
            ([key, value]) =>
              `${key}=${
                typeof value === "object" && value !== null
                  ? JSON.stringify(value)
                  : String(value)
              }`,
          )
          .join(", ")}
      </p>
      <ul className="resource-list">
        {inputs.filter(isRecord).map((input, index) => (
          <li key={index}>
            <Link
              to={`/projects/${projectId}/time-series-sets/${String(
                input.time_series_set_id,
              )}`}
            >
              Set de entrada {String(input.time_series_set_id)}
            </Link>
            <p>
              revision {String(input.revision_number)} |{" "}
              <code>{String(input.content_hash)}</code>
            </p>
            {Array.isArray(input.signals) ? (
              <p>
                senales:{" "}
                {input.signals.map((signal) => String(signal)).join(", ")}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function TimeSeriesSetOriginSummary({
  revisionMetadata,
}: {
  revisionMetadata: Record<string, unknown> | undefined;
}) {
  const origin = revisionMetadata?.origin;
  if (!isRecord(origin)) {
    return null;
  }
  if (origin.kind === "legacy_draft_extraction") {
    return (
      <section className="workspace-section" aria-labelledby="set-origin">
        <h2 id="set-origin">Origen legacy</h2>
        <p>
          Extraido desde borrador legacy (scenario {String(origin.scenario_id)},
          fuente {String(origin.source_filename || origin.source_id)})
        </p>
        <p>
          Extraido por {String(origin.extracted_by)} el{" "}
          {String(origin.extracted_at)}
        </p>
      </section>
    );
  }
  if (origin.kind === "hydraulic_legacy_migration") {
    return (
      <section className="workspace-section" aria-labelledby="set-origin">
        <h2 id="set-origin">Origen legacy</h2>
        <p>
          Migrado desde el set hidraulico legacy{" "}
          {String(origin.hydraulic_time_series_set_id)} (version{" "}
          {String(origin.legacy_version_label)}, hash{" "}
          <code>{String(origin.legacy_content_hash)}</code>)
        </p>
        <p>
          Migrado por {String(origin.migrated_by)} el{" "}
          {String(origin.migrated_at)}
        </p>
      </section>
    );
  }
  return null;
}

function TimeSeriesSetProgramSummary({
  revisionMetadata,
}: {
  revisionMetadata: Record<string, unknown> | undefined;
}) {
  const program = revisionMetadata?.program;
  if (!isRecord(program)) {
    return null;
  }
  return (
    <section className="workspace-section" aria-labelledby="set-program">
      <h2 id="set-program">Programa oficial</h2>
      <p>
        Emisor: <strong>{String(program.issuer)}</strong>
      </p>
      <p>Emitido: {String(program.issued_at)}</p>
      <p>
        Vigencia: {String(program.valid_from)} a {String(program.valid_until)}
      </p>
    </section>
  );
}

function TimeSeriesSetRevisionHistory({
  revisions,
}: {
  revisions: ProjectTimeSeriesSetRevision[];
}) {
  if (revisions.length === 0) {
    return <EmptyState>Aun no hay revisiones registradas.</EmptyState>;
  }
  return (
    <ul className="resource-list">
      {revisions.map((revision) => (
        <li key={revision.revision_number}>
          <strong>Revision {revision.revision_number}</strong>
          <p>
            {revision.created_by} | {revision.created_at}
          </p>
          <p>{revision.change_summary}</p>
          {revision.program ? (
            <p>
              Programa oficial: {revision.program.issuer} | emitido{" "}
              {revision.program.issued_at} | vigencia{" "}
              {revision.program.valid_from} a {revision.program.valid_until}
            </p>
          ) : null}
          <p>
            <code>{revision.content_hash}</code>
          </p>
        </li>
      ))}
    </ul>
  );
}

function TimeSeriesSetStalenessPanel({
  projectId,
  timeSeriesSet,
}: {
  projectId: number;
  timeSeriesSet: ProjectTimeSeriesSet;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => regenerateTimeSeriesSet(projectId, timeSeriesSet.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: timeSeriesSetQueryKey(projectId, timeSeriesSet.id),
      });
      void queryClient.invalidateQueries({
        queryKey: timeSeriesSetRevisionsQueryKey(projectId, timeSeriesSet.id),
      });
      void queryClient.invalidateQueries({
        queryKey: timeSeriesCatalogQueryKey(projectId),
      });
    },
  });
  const staleness = timeSeriesSet.staleness;
  if (!staleness || !staleness.stale) {
    return null;
  }
  return (
    <div className="stale-banner" role="alert">
      <p>
        <strong>Set derivado desactualizado:</strong> sus inputs cambiaron desde
        la ultima generacion, por lo que este set ya no refleja sus fuentes.
      </p>
      <ul>
        {staleness.reasons.map((reason, index) => (
          <li key={index}>{reason.detail}</li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => mutation.mutate()}
        disabled={mutation.isPending}
      >
        {mutation.isPending
          ? "Regenerando set derivado"
          : "Regenerar set derivado"}
      </button>
      {mutation.isError ? (
        <p role="alert">{errorMessage(mutation.error)}</p>
      ) : null}
    </div>
  );
}

export function TimeSeriesSetDetailView() {
  const projectId = useNumericParam("projectId");
  const timeSeriesSetId = useNumericParam("timeSeriesSetId");
  const timeSeriesSet = useQuery({
    queryKey: timeSeriesSetQueryKey(projectId || 0, timeSeriesSetId || 0),
    queryFn: ({ signal }) =>
      getProjectTimeSeriesSet(projectId || 0, timeSeriesSetId || 0, signal),
    enabled: projectId !== null && timeSeriesSetId !== null,
    retry: false,
  });
  const timeSeriesSetRevisions = useQuery({
    queryKey: timeSeriesSetRevisionsQueryKey(
      projectId || 0,
      timeSeriesSetId || 0,
    ),
    queryFn: ({ signal }) =>
      listTimeSeriesSetRevisions(projectId || 0, timeSeriesSetId || 0, signal),
    enabled: projectId !== null && timeSeriesSetId !== null,
    retry: false,
  });

  if (projectId === null || timeSeriesSetId === null) {
    return <NotFoundView>El set de series solicitado no existe.</NotFoundView>;
  }
  if (timeSeriesSet.isPending) {
    return <LoadingView label="Cargando set de series" />;
  }
  if (timeSeriesSet.isError) {
    return (
      <RequestErrorView
        error={timeSeriesSet.error}
        retry={() => void timeSeriesSet.refetch()}
      />
    );
  }

  const set = timeSeriesSet.data;
  return (
    <section className="workspace-view">
      <Shortcuts projectId={projectId} />
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/projects/${projectId}/time-series-sets`}>
          Catálogo de series
        </Link>
        <span aria-hidden="true">/</span>
        <span>{set.name}</span>
      </Breadcrumbs>
      <header className="workspace-heading">
        <h1>
          {set.name} ({set.version_label})
        </h1>
        <p>
          {set.data_kind} | {set.status} | {set.timezone}
        </p>
      </header>
      <div className="workspace-stack">
        <TimeSeriesSetStalenessPanel
          projectId={projectId}
          timeSeriesSet={set}
        />
        <section className="workspace-section" aria-labelledby="set-revision">
          <h2 id="set-revision">Revision</h2>
          <p>Revision {set.revision_number}</p>
          <p>
            <code>{set.content_hash}</code>
          </p>
        </section>
        <TimeSeriesSetProgramSummary revisionMetadata={set.revision_metadata} />
        <TimeSeriesSetOriginSummary revisionMetadata={set.revision_metadata} />
        <TimeSeriesSetLineageSummary
          projectId={projectId}
          revisionMetadata={set.revision_metadata}
        />
        <section className="workspace-section" aria-labelledby="set-horizon">
          <h2 id="set-horizon">Horizonte</h2>
          <p>{set.horizon.period_count} periodos</p>
          <p>
            {set.horizon.start || "Sin datos"} -{" "}
            {set.horizon.end || "Sin datos"}
          </p>
        </section>
        <section className="workspace-section" aria-labelledby="set-signals">
          <h2 id="set-signals">Senales</h2>
          <TimeSeriesSetSignalList signals={set.signals} />
        </section>
        <section className="workspace-section" aria-labelledby="set-source">
          <h2 id="set-source">Origen</h2>
          <TimeSeriesSetSourceSummary source={set.source} />
        </section>
        <TimeSeriesSetValuesEditor projectId={projectId} timeSeriesSet={set} />
        <TimeSeriesSetReplacePanel projectId={projectId} timeSeriesSet={set} />
        <TimeSeriesTransformationPanel
          projectId={projectId}
          timeSeriesSet={set}
        />
        <section
          className="workspace-section"
          aria-labelledby="set-revision-history"
        >
          <h2 id="set-revision-history">Historial de revisiones</h2>
          {timeSeriesSetRevisions.isPending ? (
            <p>Cargando historial de revisiones.</p>
          ) : timeSeriesSetRevisions.isError ? (
            <RequestErrorView
              error={timeSeriesSetRevisions.error}
              retry={() => void timeSeriesSetRevisions.refetch()}
            />
          ) : (
            <TimeSeriesSetRevisionHistory
              revisions={timeSeriesSetRevisions.data}
            />
          )}
        </section>
      </div>
    </section>
  );
}

function HydraulicTimeSeriesSetSignalList({
  set,
}: {
  set: HydraulicTimeSeriesSet;
}) {
  return (
    <ul className="resource-list">
      {set.signals.map((signal) => (
        <li key={signal.signal_key}>
          <strong>{signal.signal_key}</strong>
          <p>
            {signal.unit} | {signal.entity_type}
            {signal.entity_key ? `:${signal.entity_key}` : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function HydraulicTimeSeriesSetDetailView() {
  const projectId = useNumericParam("projectId");
  const hydraulicTimeSeriesSetId = useNumericParam("hydraulicTimeSeriesSetId");
  const hydraulicTimeSeriesSet = useQuery({
    queryKey: hydraulicTimeSeriesSetQueryKey(
      projectId || 0,
      hydraulicTimeSeriesSetId || 0,
    ),
    queryFn: ({ signal }) =>
      getProjectHydraulicTimeSeriesSet(
        projectId || 0,
        hydraulicTimeSeriesSetId || 0,
        signal,
      ),
    enabled: projectId !== null && hydraulicTimeSeriesSetId !== null,
    retry: false,
  });

  if (projectId === null || hydraulicTimeSeriesSetId === null) {
    return <NotFoundView>El set de series solicitado no existe.</NotFoundView>;
  }
  if (hydraulicTimeSeriesSet.isPending) {
    return <LoadingView label="Cargando set de series hidraulico" />;
  }
  if (hydraulicTimeSeriesSet.isError) {
    return (
      <RequestErrorView
        error={hydraulicTimeSeriesSet.error}
        retry={() => void hydraulicTimeSeriesSet.refetch()}
      />
    );
  }

  const set = hydraulicTimeSeriesSet.data;
  return (
    <section className="workspace-view">
      <Shortcuts projectId={projectId} />
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/projects/${projectId}/time-series-sets`}>
          Catálogo de series
        </Link>
        <span aria-hidden="true">/</span>
        <span>{set.name}</span>
      </Breadcrumbs>
      <header className="workspace-heading">
        <h1>{set.name}</h1>
        <p>
          Origen hidraulico (legacy) | {set.status} | version{" "}
          {set.version_number} ({set.version_label})
        </p>
      </header>
      <div className="workspace-stack">
        <section
          className="workspace-section"
          aria-labelledby="hydraulic-set-origin"
        >
          <h2 id="hydraulic-set-origin">Origen</h2>
          <p>
            {set.hydraulic_system_name} / {set.entity_display_name} (
            {set.entity_type})
          </p>
        </section>
        <section
          className="workspace-section"
          aria-labelledby="hydraulic-set-horizon"
        >
          <h2 id="hydraulic-set-horizon">Horizonte</h2>
          <p>{set.horizon.period_count} periodos</p>
          <p>
            {set.horizon.start || "Sin datos"} -{" "}
            {set.horizon.end || "Sin datos"}
          </p>
        </section>
        <section
          className="workspace-section"
          aria-labelledby="hydraulic-set-signals"
        >
          <h2 id="hydraulic-set-signals">Senales</h2>
          <HydraulicTimeSeriesSetSignalList set={set} />
        </section>
        <HydraulicTimeSeriesSetMigrationSection
          projectId={projectId}
          hydraulicTimeSeriesSetId={hydraulicTimeSeriesSetId}
          migration={set.migration}
        />
      </div>
    </section>
  );
}

function HydraulicTimeSeriesSetMigrationSection({
  projectId,
  hydraulicTimeSeriesSetId,
  migration,
}: {
  projectId: number;
  hydraulicTimeSeriesSetId: number;
  migration: HydraulicTimeSeriesSetMigration | null;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () =>
      migrateHydraulicTimeSeriesSet(projectId, hydraulicTimeSeriesSetId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: timeSeriesCatalogQueryKey(projectId),
      });
    },
  });

  const migratedTo = mutation.data
    ? {
        id: mutation.data.time_series_set.id,
        name: mutation.data.time_series_set.name,
        versionLabel: mutation.data.time_series_set.version_label,
      }
    : migration
      ? {
          id: migration.time_series_set_id,
          name: migration.time_series_set_name,
          versionLabel: migration.version_label,
        }
      : null;

  return (
    <section
      className="workspace-section"
      aria-labelledby="hydraulic-set-migration"
    >
      <h2 id="hydraulic-set-migration">Migracion</h2>
      <p>
        Convierte este set legacy en un set del catalogo generico, preservando
        origen y trazabilidad de contenido. El set legacy y los runs historicos
        que lo referencian no se modifican.
      </p>
      {migratedTo ? null : (
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
        >
          {mutation.isPending
            ? "Migrando al catalogo generico"
            : "Migrar al catalogo generico"}
        </button>
      )}
      {mutation.isError ? (
        <p role="alert">{errorMessage(mutation.error)}</p>
      ) : null}
      {migratedTo ? (
        <p>
          Ya migrado a{" "}
          <Link to={`/projects/${projectId}/time-series-sets/${migratedTo.id}`}>
            {migratedTo.name} ({migratedTo.versionLabel})
          </Link>
        </p>
      ) : null}
    </section>
  );
}

function formatAssetCounts(counts: Record<string, number>): string {
  const entries = Object.entries(counts);
  if (entries.length === 0) return "sin activos";
  return entries
    .map(([assetType, count]) => `${assetType}: ${count}`)
    .join(", ");
}

function ScenarioVersionDeleteControl({
  scenarioId,
  version,
}: {
  scenarioId: number;
  version: ScenarioVersion;
}) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: () => deleteScenarioVersion(version.id),
    onSuccess: () => {
      setError("");
      setConfirming(false);
      queryClient.setQueryData<ScenarioVersion[]>(
        scenarioVersionsQueryKey(scenarioId),
        (versions) =>
          versions?.filter((candidate) => candidate.id !== version.id) || [],
      );
      void queryClient.invalidateQueries({
        queryKey: scenarioVersionsQueryKey(scenarioId),
      });
      void queryClient.invalidateQueries({
        queryKey: scenarioRunsQueryKey(scenarioId),
      });
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  return (
    <div className="version-actions">
      {error ? <p role="alert">{error}</p> : null}
      {confirming ? (
        <div className="remove-confirmation">
          <p>Confirma eliminar version {version.version_number}</p>
          <button
            type="button"
            className="danger-button"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            Confirmar eliminar version {version.version_number}
          </button>
          <button
            type="button"
            className="secondary-action"
            onClick={() => {
              setConfirming(false);
              setError("");
            }}
          >
            Mantener
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="danger-button"
          onClick={() => setConfirming(true)}
        >
          Eliminar version {version.version_number}
        </button>
      )}
    </div>
  );
}

function VersionList({
  scenarioId,
  versions,
}: {
  scenarioId: number;
  versions: ScenarioVersion[];
}) {
  const location = useLocation();
  if (versions.length === 0) {
    return <EmptyState>Aun no hay versiones inmutables.</EmptyState>;
  }
  return (
    <ul className="resource-list">
      {versions.map((version) => (
        <li key={version.id}>
          <Link to={`/scenario-versions/${version.id}${location.search}`}>
            Versión {version.version_number}
          </Link>
          <p>
            {version.case_name} | {version.schema_version} |{" "}
            {version.period_count} periodos |{" "}
            {formatAssetCounts(version.asset_counts)}
          </p>
          <ScenarioVersionDeleteControl
            scenarioId={scenarioId}
            version={version}
          />
        </li>
      ))}
    </ul>
  );
}

function ExpertVersionForm({ scenarioId }: { scenarioId: number }) {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [systemCaseJson, setSystemCaseJson] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  function acceptVersion(version: ScenarioVersion) {
    queryClient.setQueryData<ScenarioVersion[]>(
      scenarioVersionsQueryKey(scenarioId),
      (versions) => appendUnique(versions, version),
    );
    void queryClient.invalidateQueries({
      queryKey: scenarioVersionsQueryKey(scenarioId),
    });
    setError("");
    setStatus(`Version ${version.version_number} creada.`);
  }

  const pasteMutation = useMutation({
    mutationFn: () => createScenarioVersionFromJson(scenarioId, systemCaseJson),
    onSuccess: (version) => {
      acceptVersion(version);
      setSystemCaseJson("");
    },
    onError: (mutationError) => {
      setStatus("");
      setError(errorMessage(mutationError));
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => uploadScenarioVersion(scenarioId, file),
    onSuccess: (version) => {
      acceptVersion(version);
      if (fileInputRef.current) fileInputRef.current.value = "";
    },
    onError: (mutationError) => {
      setStatus("");
      setError(errorMessage(mutationError));
    },
  });

  function upload() {
    const file = fileInputRef.current?.files?.[0];
    if (!file) {
      setStatus("");
      setError("Selecciona un archivo JSON UTF-8.");
      return;
    }
    uploadMutation.mutate(file);
  }

  return (
    <section className="workspace-section" aria-labelledby="expert-version">
      <h2 id="expert-version">Versión experta</h2>
      {error ? <p role="alert">{error}</p> : null}
      {status ? <p className="source-ok">{status}</p> : null}
      <div className="expert-version-grid">
        <label className="field-row field-row-wide" htmlFor="system_case_json">
          <span>system_case JSON</span>
          <textarea
            id="system_case_json"
            rows={8}
            spellCheck={false}
            value={systemCaseJson}
            onChange={(event) => {
              setSystemCaseJson(event.target.value);
              setError("");
              setStatus("");
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => pasteMutation.mutate()}
          disabled={pasteMutation.isPending || !systemCaseJson.trim()}
        >
          {pasteMutation.isPending ? "Creando version" : "Crear version"}
        </button>
      </div>
      <div className="source-upload expert-upload">
        <label className="field-row" htmlFor="system_case_upload">
          <span>Subir system_case JSON</span>
          <input
            id="system_case_upload"
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={() => {
              setError("");
              setStatus("");
            }}
          />
        </label>
        <button
          type="button"
          onClick={upload}
          disabled={uploadMutation.isPending}
        >
          {uploadMutation.isPending ? "Subiendo version" : "Subir version"}
        </button>
      </div>
    </section>
  );
}

function RunList({
  runs,
  versions,
}: {
  runs: ScenarioRun[];
  versions: ScenarioVersion[];
}) {
  const location = useLocation();
  if (runs.length === 0) {
    return <EmptyState>Aún no hay corridas para este escenario.</EmptyState>;
  }
  const versionsById = new Map(
    versions.map((version) => [version.id, version]),
  );
  return (
    <ul className="resource-list">
      {runs.map((run) => {
        const version = versionsById.get(run.scenario_version_id);
        const variantDisplayName =
          version?.generation_metadata?.kind === "case_input_variant"
            ? version.generation_metadata.input_variant?.display_name
            : undefined;
        return (
          <li key={run.id}>
            <div className="inline-actions">
              <Link to={`/runs/${run.id}${location.search}`}>
                Ejecución {run.id}
              </Link>
              <RunStatus status={run.status} />
            </div>
            <p>
              Versión {version?.version_number || "desconocida"}
              {variantDisplayName
                ? ` · Variante: ${variantDisplayName}`
                : ""} ·{" "}
              <time dateTime={run.created_at}>{localDate(run.created_at)}</time>
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function RunComparisonView() {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const scenarioId = useNumericParam("scenarioId");
  const scenario = useQuery({
    queryKey: scenarioQueryKey(scenarioId || 0),
    queryFn: ({ signal }) => getScenario(scenarioId || 0, signal),
    enabled: scenarioId !== null,
    retry: false,
  });
  const versions = useQuery({
    queryKey: scenarioVersionsQueryKey(scenarioId || 0),
    queryFn: ({ signal }) => listScenarioVersions(scenarioId || 0, signal),
    enabled: scenarioId !== null,
    retry: false,
  });
  const runs = useQuery({
    queryKey: scenarioRunsQueryKey(scenarioId || 0),
    queryFn: ({ signal }) => listScenarioRuns(scenarioId || 0, signal),
    enabled: scenarioId !== null,
    retry: false,
  });

  const succeededRuns = useMemo(
    () => (runs.data || []).filter((run) => run.status === "succeeded"),
    [runs.data],
  );
  const versionsById = useMemo(
    () =>
      new Map((versions.data || []).map((version) => [version.id, version])),
    [versions.data],
  );

  const baselineRunId = Number(searchParams.get("baseline"));
  const candidateRunId = Number(searchParams.get("candidate"));
  const [series, setSeries] = useState<string | undefined>(undefined);

  const selectedBaseline = /^[1-9]\d*$/.test(searchParams.get("baseline") || "")
    ? succeededRuns.find((run) => run.id === baselineRunId)?.id
    : undefined;
  const selectedCandidate = /^[1-9]\d*$/.test(
    searchParams.get("candidate") || "",
  )
    ? succeededRuns.find((run) => run.id === candidateRunId)?.id
    : undefined;
  const effectiveBaselineId = searchParams.has("baseline")
    ? (selectedBaseline ?? null)
    : (succeededRuns[0]?.id ?? null);
  const effectiveCandidateId = searchParams.has("candidate")
    ? (selectedCandidate ?? null)
    : (succeededRuns.find((run) => run.id !== effectiveBaselineId)?.id ?? null);
  const canCompare =
    effectiveBaselineId !== null &&
    effectiveCandidateId !== null &&
    effectiveBaselineId !== effectiveCandidateId;

  const comparison = useQuery({
    queryKey: runComparisonQueryKey(
      effectiveBaselineId ?? 0,
      effectiveCandidateId ?? 0,
      series,
    ),
    queryFn: ({ signal }) =>
      compareRuns(
        {
          baselineRunId: effectiveBaselineId as number,
          candidateRunId: effectiveCandidateId as number,
          series,
        },
        signal,
      ),
    enabled: canCompare,
    retry: false,
  });

  if (scenarioId === null) {
    return <NotFoundView>El escenario solicitado no existe.</NotFoundView>;
  }
  if (scenario.isPending || versions.isPending || runs.isPending) {
    return <LoadingView label="Cargando escenario" />;
  }
  if (scenario.isError) {
    return (
      <RequestErrorView
        error={scenario.error}
        retry={() => void scenario.refetch()}
      />
    );
  }
  if (runs.isError) {
    return (
      <RequestErrorView error={runs.error} retry={() => void runs.refetch()} />
    );
  }

  function runOptionLabel(run: ScenarioRun): string {
    const version = versionsById.get(run.scenario_version_id);
    const variantDisplayName =
      version?.generation_metadata?.kind === "case_input_variant"
        ? version.generation_metadata.input_variant?.display_name
        : undefined;
    return `Ejecución ${run.id} · ${version?.case_name || "Caso no disponible"}${variantDisplayName ? ` · ${variantDisplayName}` : ""} (${run.created_at})`;
  }

  return (
    <section className="workspace-view">
      {scenario.data && (
        <Shortcuts
          projectId={scenario.data.project_id}
          scenarioId={scenario.data.id}
        />
      )}
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        <Link
          to={`/scenarios/${scenario.data.id}${workspaceSectionSearch(location.search, "runs")}`}
        >
          {scenario.data.name}
        </Link>
        <span aria-hidden="true">/</span>
        <span>Comparar corridas</span>
      </Breadcrumbs>
      <header className="workspace-heading">
        <h1>Comparar corridas</h1>
        <p>
          {scenario.data.name} · Compara dos corridas exitosas de este mismo
          caso.
        </p>
      </header>
      {succeededRuns.length < 2 ? (
        <EmptyState>
          Se necesitan al menos dos corridas exitosas de este escenario para
          comparar.
        </EmptyState>
      ) : (
        <div className="workspace-stack">
          <section
            className="workspace-section"
            aria-labelledby="run-comparison-picker"
          >
            <h2 id="run-comparison-picker">Seleccionar corridas</h2>
            {searchParams.has("baseline") && effectiveBaselineId === null ? (
              <p role="alert">
                La ejecución base del enlace no está disponible para comparar.
                Selecciona otra ejecución.
              </p>
            ) : null}
            {searchParams.has("candidate") && effectiveCandidateId === null ? (
              <p role="alert">
                La ejecución candidata del enlace no está disponible para
                comparar. Selecciona otra ejecución.
              </p>
            ) : null}
            <div className="inline-actions comparison-picker">
              <label>
                Corrida base{" "}
                <select
                  value={
                    effectiveBaselineId === null
                      ? ""
                      : String(effectiveBaselineId)
                  }
                  onChange={(event) =>
                    setSearchParams((previous) => {
                      previous.set("baseline", event.target.value);
                      if (effectiveCandidateId !== null)
                        previous.set("candidate", String(effectiveCandidateId));
                      return previous;
                    })
                  }
                >
                  <option value="" disabled>
                    Selecciona una ejecución
                  </option>
                  {succeededRuns.map((run) => (
                    <option key={run.id} value={run.id}>
                      {runOptionLabel(run)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Corrida candidata{" "}
                <select
                  value={
                    effectiveCandidateId === null
                      ? ""
                      : String(effectiveCandidateId)
                  }
                  onChange={(event) =>
                    setSearchParams((previous) => {
                      previous.set("candidate", event.target.value);
                      if (effectiveBaselineId !== null)
                        previous.set("baseline", String(effectiveBaselineId));
                      return previous;
                    })
                  }
                >
                  <option value="" disabled>
                    Selecciona una ejecución
                  </option>
                  {succeededRuns.map((run) => (
                    <option key={run.id} value={run.id}>
                      {runOptionLabel(run)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {effectiveBaselineId !== null &&
            effectiveCandidateId !== null &&
            effectiveBaselineId === effectiveCandidateId ? (
              <p className="result-alert" role="alert">
                Selecciona dos corridas distintas.
              </p>
            ) : null}
          </section>
          {comparison.isPending && canCompare ? (
            <LoadingView label="Cargando comparacion" />
          ) : null}
          {comparison.isError ? (
            <div className="result-alert" role="alert">
              <strong>No se pudo comparar</strong>
              <p>{errorMessage(comparison.error)}</p>
              <button
                type="button"
                disabled={comparison.isFetching}
                onClick={() => void comparison.refetch()}
              >
                {comparison.isFetching
                  ? "Consultando comparación"
                  : "Reintentar comparación"}
              </button>
            </div>
          ) : null}
          {comparison.data && canCompare && !comparison.isError ? (
            <RunComparisonResult
              comparison={comparison.data}
              onSelectSeries={setSeries}
              baselineCaseName={
                versionsById.get(comparison.data.baseline.scenario_version_id)
                  ?.case_name
              }
              candidateCaseName={
                versionsById.get(comparison.data.candidate.scenario_version_id)
                  ?.case_name
              }
            />
          ) : null}
        </div>
      )}
    </section>
  );
}

function RunComparisonSideSummary({
  title,
  side,
  caseName,
}: {
  title: string;
  side: RunComparison["baseline"];
  caseName?: string;
}) {
  const location = useLocation();
  return (
    <div>
      <h3>{title}</h3>
      <dl className="source-metadata version-metadata">
        <div>
          <dt>Ejecución</dt>
          <dd>
            <Link
              to={`/runs/${side.run_id}${location.search}`}
              aria-label={`Ver ejecución ${title === "Base" ? "base" : "candidata"}`}
            >
              Ejecución {side.run_id}
            </Link>
          </dd>
        </div>
        <div>
          <dt>Caso</dt>
          <dd>{caseName || "Nombre del caso no disponible"}</dd>
        </div>
        <div>
          <dt>Variante</dt>
          <dd>
            {side.input_variant?.display_name ||
              (side.input_variant
                ? `ID ${side.input_variant.id}`
                : "Sin variante")}
          </dd>
        </div>
        <div>
          <dt>Rango de fechas</dt>
          <dd>
            {side.date_range
              ? `[${side.date_range.start}, ${side.date_range.end})`
              : "Sin rango"}
          </dd>
        </div>
        <div>
          <dt>Finalizado</dt>
          <dd>{displayValue(side.finished_at)}</dd>
        </div>
      </dl>
    </div>
  );
}

function RunComparisonResult({
  comparison,
  onSelectSeries,
  baselineCaseName,
  candidateCaseName,
}: {
  comparison: RunComparison;
  onSelectSeries: (series: string) => void;
  baselineCaseName?: string;
  candidateCaseName?: string;
}) {
  return (
    <>
      <section
        className="workspace-section"
        aria-labelledby="run-comparison-context"
      >
        <h2 id="run-comparison-context">Contexto de las corridas</h2>
        {!comparison.baseline.date_range || !comparison.candidate.date_range ? (
          <p role="status">
            No se dispone del período de ambas ejecuciones. Revisa su detalle
            antes de interpretar los totales.
          </p>
        ) : comparison.baseline.date_range.start !==
            comparison.candidate.date_range.start ||
          comparison.baseline.date_range.end !==
            comparison.candidate.date_range.end ? (
          <p className="result-alert" role="status">
            Los períodos son distintos. Los totales cubren intervalos
            diferentes; las diferencias por período solo se calculan donde ambas
            ejecuciones tienen datos.
          </p>
        ) : null}
        <div className="inline-actions">
          <RunComparisonSideSummary
            title="Base"
            side={comparison.baseline}
            caseName={baselineCaseName}
          />
          <RunComparisonSideSummary
            title="Candidata"
            side={comparison.candidate}
            caseName={candidateCaseName}
          />
        </div>
      </section>
      <section
        className="workspace-section"
        aria-labelledby="run-comparison-kpis"
      >
        <h2 id="run-comparison-kpis">Diferencias en KPIs</h2>
        {comparison.kpis.length === 0 ? (
          <EmptyState>No hay KPIs escalares para comparar.</EmptyState>
        ) : (
          <div
            className="time-series-table-scroll result-table-scroll"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  <th>KPI</th>
                  <th>Unidad</th>
                  <th>Base</th>
                  <th>Candidata</th>
                  <th>Diferencia</th>
                </tr>
              </thead>
              <tbody>
                {comparison.kpis.map((kpi) => (
                  <tr key={kpi.key}>
                    <td>{resultLabel(kpi.key)}</td>
                    <td>{resultUnit(kpi.key) || "—"}</td>
                    <td>{formatResultValue(kpi.baseline)}</td>
                    <td>{formatResultValue(kpi.candidate)}</td>
                    <td>{formatResultValue(kpi.delta)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section
        className="workspace-section"
        aria-labelledby="run-comparison-series"
      >
        <h2 id="run-comparison-series">Diferencias por periodo</h2>
        <p>
          {resultUnit(comparison.selected_series || "") ||
            "Unidad no informada"}
        </p>
        {comparison.available_signal_keys.length === 0 ? (
          <EmptyState>
            Ninguna serie de resultado en comun para comparar.
          </EmptyState>
        ) : (
          <>
            <label>
              Serie{" "}
              <select
                value={comparison.selected_series || ""}
                onChange={(event) => onSelectSeries(event.target.value)}
              >
                {comparison.available_signal_keys.map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            </label>
            {comparison.series_periods &&
            comparison.series_periods.length > 0 ? (
              <div
                className="time-series-table-scroll result-table-scroll"
                tabIndex={0}
              >
                <table>
                  <thead>
                    <tr>
                      <th>Periodo</th>
                      <th>Base</th>
                      <th>Candidata</th>
                      <th>Diferencia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.series_periods.map((period) => (
                      <tr key={period.timestamp}>
                        <td>{period.timestamp}</td>
                        <td>{formatResultValue(period.baseline)}</td>
                        <td>{formatResultValue(period.candidate)}</td>
                        <td>{formatResultValue(period.delta)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState>Sin datos de periodo para esta serie.</EmptyState>
            )}
          </>
        )}
      </section>
    </>
  );
}

type HydraulicSaveStatus = "saved" | "dirty" | "saving" | "failed";

const hydraulicComponentLabels: Record<HydraulicComponentType, string> = {
  reservoir: "Embalse",
  junction: "Union",
  plant: "Central",
};

const hydraulicComponentButtonLabels: Record<HydraulicComponentType, string> = {
  reservoir: "Agregar embalse",
  junction: "Agregar union",
  plant: "Agregar central",
};

const hydraulicReachTypes: HydraulicReachType[] = [
  "river",
  "canal",
  "tunnel",
  "gate",
  "spillway",
  "bypass",
  "tailrace",
  "other",
];

// Colorblind-safe (Okabe-Ito based) tints so each reach type reads apart on
// the light canvas; plant links keep the dashed teal used since they exist.
const hydraulicReachTypeColors: Record<HydraulicReachType, string> = {
  river: "#0072b2",
  canal: "#56b4e9",
  tunnel: "#cc79a7",
  gate: "#e69f00",
  spillway: "#d55e00",
  bypass: "#009e73",
  tailrace: "#8c7a00",
  other: "#6b7280",
};

const hydraulicReachTypeLabels: Record<HydraulicReachType, string> = {
  river: "Rio",
  canal: "Canal",
  tunnel: "Tunel",
  gate: "Compuerta",
  spillway: "Vertedero",
  bypass: "Bypass",
  tailrace: "Restitucion",
  other: "Otro",
};

const hydraulicPlantLinkColor = "#0f766e";

const hydraulicCanvasNodeWidth = 150;
const hydraulicCanvasNodeHeight = 76;
const hydraulicCanvasMinWidth = 940;
const hydraulicCanvasMinHeight = 480;

function defaultReservoirParameters(): HydraulicReservoirParameters {
  return {
    storage_min_hm3: 0,
    storage_max_hm3: 0,
    initial_storage_hm3: 0,
    terminal_condition: "none",
    terminal_storage_min_hm3: null,
    terminal_water_value_usd_per_hm3: 0,
  };
}

function defaultPlantParameters(): HydraulicPlantParameters {
  return { non_modeled: false, min_power_mw: null, max_power_mw: null };
}

function emptyCurve(): HydraulicCurveWrite {
  return { curve_set_id: null, version_label: null, points: [] };
}

function defaultHydraulicUnit(technicalKey: string): HydraulicUnitWrite {
  return {
    technical_key: technicalKey,
    display_name: technicalKey,
    is_active: true,
    intake_node_key: null,
    discharge_node_key: null,
    min_power_mw: null,
    max_power_mw: null,
    min_flow_m3s: null,
    max_flow_m3s: null,
    flow_power_mode: "piecewise_linear",
    power_per_flow_mw_per_m3s: null,
    flow_power_curve: emptyCurve(),
  };
}

function editableHydraulicNodes(
  diagram: HydraulicDiagram,
): HydraulicDiagramNodeWrite[] {
  return diagram.nodes.map((node) => {
    const base: HydraulicDiagramNodeWrite = {
      component_type: node.component_type,
      technical_key: node.technical_key,
      display_name: node.display_name,
      x: node.x,
      y: node.y,
      natural_inflow_series:
        node.component_type === "plant"
          ? null
          : node.natural_inflow_series
            ? {
                time_series_set_id:
                  node.natural_inflow_series.time_series_set_id,
                origin: node.natural_inflow_series.origin,
                version_label: node.natural_inflow_series.version_label,
                points: node.natural_inflow_series.points.map((point) => ({
                  ...point,
                })),
              }
            : null,
    };
    if (node.component_type === "reservoir") {
      return {
        ...base,
        reservoir: node.reservoir ?? defaultReservoirParameters(),
        storage_elevation_curve: node.storage_elevation_curve
          ? {
              curve_set_id: node.storage_elevation_curve.curve_set_id,
              version_label: node.storage_elevation_curve.version_label,
              points: node.storage_elevation_curve.points.map((point) => ({
                ...point,
              })),
            }
          : { curve_set_id: null, version_label: null, points: [] },
      };
    }
    if (node.component_type === "plant") {
      return {
        ...base,
        plant: node.plant ?? defaultPlantParameters(),
        link_anchors: node.link_anchors ?? null,
        link_transit: node.link_transit ?? null,
        units: (node.units ?? []).map((unit) => ({
          technical_key: unit.technical_key,
          display_name: unit.display_name,
          is_active: unit.is_active,
          intake_node_key: unit.intake_node_key,
          discharge_node_key: unit.discharge_node_key,
          min_power_mw: unit.min_power_mw,
          max_power_mw: unit.max_power_mw,
          min_flow_m3s: unit.min_flow_m3s,
          max_flow_m3s: unit.max_flow_m3s,
          flow_power_mode: unit.flow_power_mode ?? "piecewise_linear",
          power_per_flow_mw_per_m3s: unit.power_per_flow_mw_per_m3s ?? null,
          flow_power_curve: unit.flow_power_curve
            ? {
                curve_set_id: unit.flow_power_curve.curve_set_id,
                version_label: unit.flow_power_curve.version_label,
                points: unit.flow_power_curve.points.map((point) => ({
                  ...point,
                })),
              }
            : emptyCurve(),
        })),
      };
    }
    return base;
  });
}

function curvesByNodeKey(
  diagram: HydraulicDiagram,
): Record<string, HydraulicCurveSummary[]> {
  const map: Record<string, HydraulicCurveSummary[]> = {};
  for (const node of diagram.nodes) {
    if (node.component_type === "reservoir") {
      map[node.technical_key] = node.available_curves ?? [];
    }
  }
  return map;
}

function inflowSeriesByNodeKey(
  diagram: HydraulicDiagram,
): Record<string, HydraulicNaturalInflowSeriesSummary[]> {
  const map: Record<string, HydraulicNaturalInflowSeriesSummary[]> = {};
  for (const node of diagram.nodes) {
    if (node.component_type !== "plant") {
      map[node.technical_key] = node.available_inflow_series ?? [];
    }
  }
  return map;
}

function emptyInflowSeries(): HydraulicNaturalInflowSeriesWrite {
  return { time_series_set_id: null, version_label: null, points: [] };
}

function unitCurvesByKey(
  diagram: HydraulicDiagram,
): Record<string, HydraulicCurveSummary[]> {
  const map: Record<string, HydraulicCurveSummary[]> = {};
  for (const node of diagram.nodes) {
    if (node.component_type === "plant") {
      for (const unit of node.units ?? []) {
        map[unit.technical_key] = unit.available_curves ?? [];
      }
    }
  }
  return map;
}

function nextHydraulicUnitKey(nodes: HydraulicDiagramNodeWrite[]): string {
  const existing = new Set<string>();
  for (const node of nodes) {
    for (const unit of node.units ?? []) existing.add(unit.technical_key);
  }
  let index = 1;
  while (existing.has(`unit_${index}`)) index += 1;
  return `unit_${index}`;
}

function editableHydraulicReaches(
  diagram: HydraulicDiagram,
): HydraulicDiagramReachWrite[] {
  return (diagram.reaches || []).map((reach) => ({
    technical_key: reach.technical_key,
    display_name: reach.display_name,
    from_node_key: reach.from_node_key,
    to_node_key: reach.to_node_key,
    reach_type: reach.reach_type,
    routing_method: reach.routing_method ?? "none",
    travel_time_hours: reach.travel_time_hours ?? 0,
    travel_time_unit: reach.travel_time_unit ?? "hours",
    initial_flow_m3s: reach.initial_flow_m3s ?? 0,
    initial_arrivals: reach.initial_arrivals ?? null,
    from_anchor: reach.from_anchor ?? null,
    to_anchor: reach.to_anchor ?? null,
    flow_min_m3s: reach.flow_min_m3s ?? null,
    spill_penalty_usd_per_hm3: reach.spill_penalty_usd_per_hm3 ?? null,
    flow_behavior: reach.flow_behavior
      ? {
          ...reach.flow_behavior,
          curve: {
            ...reach.flow_behavior.curve,
            points: reach.flow_behavior.curve.points.map((point) => ({
              ...point,
            })),
          },
        }
      : null,
    minimum_flow_series: reach.minimum_flow_series
      ? {
          time_series_set_id: reach.minimum_flow_series.time_series_set_id,
          origin: reach.minimum_flow_series.origin,
          version_label: reach.minimum_flow_series.version_label,
          points: reach.minimum_flow_series.points.map((point) => ({
            timestamp: point.timestamp,
            duration_hours: point.duration_hours,
            value_m3s: point.value_m3s,
          })),
        }
      : null,
  }));
}

function minimumFlowSeriesByReachKey(
  diagram: HydraulicDiagram,
): Record<string, HydraulicNaturalInflowSeriesSummary[]> {
  const map: Record<string, HydraulicNaturalInflowSeriesSummary[]> = {};
  for (const reach of diagram.reaches || []) {
    map[reach.technical_key] = reach.available_minimum_flow_series ?? [];
  }
  return map;
}

function defaultHydraulicViewport(
  diagram: HydraulicDiagram | undefined,
): HydraulicDiagramViewport {
  return diagram?.layout.viewport || { x: 0, y: 0, zoom: 1 };
}

function nextHydraulicNodeKey(
  nodes: HydraulicDiagramNodeWrite[],
  componentType: HydraulicComponentType,
): string {
  let index = 1;
  let candidate = `${componentType}_${index}`;
  while (nodes.some((node) => node.technical_key === candidate)) {
    index += 1;
    candidate = `${componentType}_${index}`;
  }
  return candidate;
}

function nextHydraulicReachKey(
  reaches: HydraulicDiagramReachWrite[],
  fromNodeKey: string,
  toNodeKey: string,
): string {
  const base = `reach_${fromNodeKey}_${toNodeKey}`;
  let candidate = base;
  let index = 2;
  while (reaches.some((reach) => reach.technical_key === candidate)) {
    candidate = `${base}_${index}`;
    index += 1;
  }
  return candidate;
}

const hydraulicPlantLinkPrefix = "plant-link:";

function hydraulicPlantLinkKey(fromKey: string, toKey: string): string {
  return `${hydraulicPlantLinkPrefix}${fromKey}->${toKey}`;
}

function parseHydraulicPlantLinkKey(
  key: string | null,
): { fromKey: string; toKey: string } | null {
  if (!key || !key.startsWith(hydraulicPlantLinkPrefix)) return null;
  const [fromKey, toKey] = key
    .slice(hydraulicPlantLinkPrefix.length)
    .split("->");
  if (!fromKey || !toKey) return null;
  return { fromKey, toKey };
}

function defaultHydraulicNodeLabel(
  componentType: HydraulicComponentType,
  technicalKey: string,
): string {
  const suffix = technicalKey.split("_").pop() || "1";
  if (componentType === "reservoir") return `Reservoir ${suffix}`;
  if (componentType === "junction") return `Junction ${suffix}`;
  return `Plant ${suffix}`;
}

function HydraulicDiagramCanvas({
  nodes,
  reaches,
  viewport,
  updateNode,
  updateReach,
  connectPorts,
  focusEntity,
  focusedEntityKey,
}: {
  nodes: HydraulicDiagramNodeWrite[];
  reaches: HydraulicDiagramReachWrite[];
  viewport: HydraulicDiagramViewport;
  updateNode: (
    technicalKey: string,
    patch: Partial<HydraulicDiagramNodeWrite>,
  ) => void;
  updateReach: (
    technicalKey: string,
    patch: Partial<HydraulicDiagramReachWrite>,
  ) => void;
  connectPorts: (
    fromNodeKey: string,
    toNodeKey: string,
    fromAnchor: number,
    toAnchor: number,
  ) => void;
  focusEntity: (technicalKey: string | null) => void;
  focusedEntityKey: string | null;
}) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const focusedNodeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    focusedNodeRef.current?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
    });
  }, [focusedEntityKey]);
  const [draggingNode, setDraggingNode] = useState<{
    technicalKey: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [pendingConnector, setPendingConnector] = useState<{
    nodeKey: string;
    anchor: number;
  } | null>(null);
  const nodeByKey = new Map(nodes.map((node) => [node.technical_key, node]));
  const canvasWidth = Math.max(
    hydraulicCanvasMinWidth,
    ...nodes.map((node) => node.x + hydraulicCanvasNodeWidth + 120),
  );
  const canvasHeight = Math.max(
    hydraulicCanvasMinHeight,
    ...nodes.map((node) => node.y + hydraulicCanvasNodeHeight + 120),
  );
  const zoom =
    Number.isFinite(viewport.zoom) && viewport.zoom > 0 ? viewport.zoom : 1;

  function pointFromEvent(event: { clientX: number; clientY: number }) {
    const surface = surfaceRef.current;
    if (!surface) return { x: 0, y: 0 };
    const rect = surface.getBoundingClientRect();
    return {
      x:
        (event.clientX - rect.left - surface.clientLeft + surface.scrollLeft) /
        zoom,
      y:
        (event.clientY - rect.top - surface.clientTop + surface.scrollTop) /
        zoom,
    };
  }

  function anchorFromEvent(
    event: { clientX: number; clientY: number },
    node: HydraulicDiagramNodeWrite,
  ) {
    // Synthetic events without coordinates fall back to the border center.
    if (!event.clientX && !event.clientY) return 0.5;
    const raw = (pointFromEvent(event).x - node.x) / hydraulicCanvasNodeWidth;
    return Math.min(0.95, Math.max(0.05, Math.round(raw * 1000) / 1000));
  }

  function startNodeDrag(
    event: PointerEvent<HTMLDivElement>,
    node: HydraulicDiagramNodeWrite,
  ) {
    if (event.button !== 0) return;
    if (
      event.target instanceof HTMLElement &&
      event.target.closest("[data-hydraulic-connector]")
    ) {
      return;
    }
    const point = pointFromEvent(event);
    setDraggingNode({
      technicalKey: node.technical_key,
      offsetX: point.x - node.x,
      offsetY: point.y - node.y,
    });
    focusEntity(node.technical_key);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function moveNode(event: PointerEvent<HTMLDivElement>) {
    if (!draggingNode) return;
    const point = pointFromEvent(event);
    updateNode(draggingNode.technicalKey, {
      x: Math.max(16, Math.round(point.x - draggingNode.offsetX)),
      y: Math.max(16, Math.round(point.y - draggingNode.offsetY)),
    });
  }

  function endNodeDrag(event: PointerEvent<HTMLDivElement>) {
    if (!draggingNode) return;
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    setDraggingNode(null);
  }

  function moveNodeWithKeyboard(
    event: KeyboardEvent<HTMLDivElement>,
    node: HydraulicDiagramNodeWrite,
  ) {
    const step = event.shiftKey ? 40 : 12;
    const deltas: Record<string, [number, number]> = {
      ArrowDown: [0, step],
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    focusEntity(node.technical_key);
    updateNode(node.technical_key, {
      x: Math.max(16, Math.round(node.x + delta[0])),
      y: Math.max(16, Math.round(node.y + delta[1])),
    });
  }

  function beginConnection(nodeKey: string, anchor: number) {
    setPendingConnector({ nodeKey, anchor });
    focusEntity(nodeKey);
  }

  function finishConnection(
    toNodeKey: string,
    toAnchor: number,
    fromNodeKey?: string,
  ) {
    const source = fromNodeKey || pendingConnector?.nodeKey;
    const fromAnchor =
      pendingConnector && pendingConnector.nodeKey === source
        ? pendingConnector.anchor
        : 0.5;
    setPendingConnector(null);
    if (!source || source === toNodeKey) return;
    connectPorts(source, toNodeKey, fromAnchor, toAnchor);
  }

  function edgePath(
    fromNode: HydraulicDiagramNodeWrite,
    toNode: HydraulicDiagramNodeWrite,
    fromAnchor = 0.5,
    toAnchor = 0.5,
  ) {
    // Connections leave the source's bottom border and arrive at the target's
    // top border, each at the fraction where the user anchored them.
    const start = {
      x: fromNode.x + hydraulicCanvasNodeWidth * fromAnchor,
      y: fromNode.y + hydraulicCanvasNodeHeight,
    };
    const end = {
      x: toNode.x + hydraulicCanvasNodeWidth * toAnchor,
      y: toNode.y,
    };
    const dy = end.y - start.y;
    const curve =
      (dy === 0 ? 1 : Math.sign(dy)) * Math.max(40, Math.abs(dy) * 0.4);
    return `M ${start.x} ${start.y} C ${start.x} ${start.y + curve}, ${
      end.x
    } ${end.y - curve}, ${end.x} ${end.y}`;
  }

  const plantEdges: {
    fromKey: string;
    toKey: string;
    plantKey: string;
    fromAnchor: number;
    toAnchor: number;
  }[] = [];
  for (const node of nodes) {
    if (node.component_type !== "plant") continue;
    const intakes = new Set<string>();
    const discharges = new Set<string>();
    for (const unit of node.units ?? []) {
      if (unit.intake_node_key) intakes.add(unit.intake_node_key);
      if (unit.discharge_node_key) discharges.add(unit.discharge_node_key);
    }
    for (const key of intakes) {
      const anchors = node.link_anchors?.[`in:${key}`];
      plantEdges.push({
        fromKey: key,
        toKey: node.technical_key,
        plantKey: node.technical_key,
        fromAnchor: anchors?.from ?? 0.5,
        toAnchor: anchors?.to ?? 0.5,
      });
    }
    for (const key of discharges) {
      const anchors = node.link_anchors?.[`out:${key}`];
      plantEdges.push({
        fromKey: node.technical_key,
        toKey: key,
        plantKey: node.technical_key,
        fromAnchor: anchors?.from ?? 0.5,
        toAnchor: anchors?.to ?? 0.5,
      });
    }
  }

  const selectedReach = reaches.find(
    (reach) => reach.technical_key === focusedEntityKey,
  );
  const selectedPlantEdge = plantEdges.find(
    (edge) =>
      hydraulicPlantLinkKey(edge.fromKey, edge.toKey) === focusedEntityKey,
  );
  const selectedConnection = selectedReach
    ? {
        fromKey: selectedReach.from_node_key,
        toKey: selectedReach.to_node_key,
        fromAnchor: selectedReach.from_anchor ?? 0.5,
        toAnchor: selectedReach.to_anchor ?? 0.5,
      }
    : selectedPlantEdge;

  function updateConnectionAnchor(endpoint: "from" | "to", anchor: number) {
    if (selectedReach) {
      updateReach(selectedReach.technical_key, {
        [endpoint === "from" ? "from_anchor" : "to_anchor"]: anchor,
      });
    } else if (selectedPlantEdge) {
      const plant = nodeByKey.get(selectedPlantEdge.plantKey);
      if (!plant) return;
      const anchorKey =
        selectedPlantEdge.toKey === plant.technical_key
          ? `in:${selectedPlantEdge.fromKey}`
          : `out:${selectedPlantEdge.toKey}`;
      updateNode(plant.technical_key, {
        link_anchors: {
          ...plant.link_anchors,
          [anchorKey]: {
            ...plant.link_anchors?.[anchorKey],
            [endpoint]: anchor,
          },
        },
      });
    }
  }

  function selectConnection(key: string) {
    setPendingConnector(null);
    focusEntity(key);
  }

  return (
    <>
      <div
        className="hydraulic-canvas"
        ref={surfaceRef}
        role="group"
        aria-label="Editor visual de diagrama hidráulico"
      >
        <div
          className="hydraulic-canvas-surface"
          style={{
            width: canvasWidth * zoom,
            height: canvasHeight * zoom,
          }}
        >
          <div
            className="hydraulic-canvas-content"
            style={{
              width: canvasWidth,
              height: canvasHeight,
              transform: `scale(${zoom})`,
            }}
          >
            <svg
              className="hydraulic-canvas-links"
              width={canvasWidth}
              height={canvasHeight}
              aria-hidden="true"
            >
              <defs>
                <marker
                  id="hydraulic-arrowhead"
                  markerUnits="userSpaceOnUse"
                  markerWidth="10"
                  markerHeight="10"
                  refX="8.5"
                  refY="5"
                  orient="auto"
                >
                  <path d="M 0 0 L 10 5 L 0 10 z" />
                </marker>
              </defs>
              {reaches.map((reach) => {
                const fromNode = nodeByKey.get(reach.from_node_key);
                const toNode = nodeByKey.get(reach.to_node_key);
                if (!fromNode || !toNode) return null;
                return (
                  <path
                    key={reach.technical_key}
                    className="hydraulic-canvas-link"
                    data-testid={`hydraulic-link-${reach.technical_key}`}
                    data-reach-type={reach.reach_type}
                    data-focused={
                      focusedEntityKey === reach.technical_key
                        ? "true"
                        : undefined
                    }
                    // Presentation attribute: the CSS focused rule wins over it.
                    stroke={hydraulicReachTypeColors[reach.reach_type]}
                    style={{ cursor: "pointer", pointerEvents: "stroke" }}
                    onClick={() => selectConnection(reach.technical_key)}
                    d={edgePath(
                      fromNode,
                      toNode,
                      reach.from_anchor ?? 0.5,
                      reach.to_anchor ?? 0.5,
                    )}
                    markerEnd="url(#hydraulic-arrowhead)"
                  />
                );
              })}
              {plantEdges.map((edge) => {
                const fromNode = nodeByKey.get(edge.fromKey);
                const toNode = nodeByKey.get(edge.toKey);
                if (!fromNode || !toNode) return null;
                const linkKey = hydraulicPlantLinkKey(edge.fromKey, edge.toKey);
                return (
                  <path
                    key={`plant-${edge.fromKey}-${edge.toKey}`}
                    className="hydraulic-canvas-link hydraulic-canvas-link-plant"
                    data-testid={`hydraulic-plant-link-${edge.fromKey}-${edge.toKey}`}
                    data-focused={
                      focusedEntityKey === linkKey ? "true" : undefined
                    }
                    style={{ cursor: "pointer", pointerEvents: "stroke" }}
                    onClick={() => selectConnection(linkKey)}
                    d={edgePath(
                      fromNode,
                      toNode,
                      edge.fromAnchor,
                      edge.toAnchor,
                    )}
                    markerEnd="url(#hydraulic-arrowhead)"
                  />
                );
              })}
            </svg>
            {nodes.map((node) => {
              return (
                <div
                  key={node.technical_key}
                  className={`hydraulic-canvas-node hydraulic-canvas-node-${node.component_type}`}
                  data-testid={`hydraulic-canvas-node-${node.technical_key}`}
                  ref={
                    focusedEntityKey === node.technical_key
                      ? focusedNodeRef
                      : undefined
                  }
                  data-focused={
                    focusedEntityKey === node.technical_key ? "true" : undefined
                  }
                  data-connecting={
                    pendingConnector?.nodeKey === node.technical_key
                      ? "true"
                      : undefined
                  }
                  role="group"
                  tabIndex={0}
                  aria-label={`${hydraulicComponentLabels[node.component_type]} ${node.technical_key}`}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: hydraulicCanvasNodeWidth,
                    height: hydraulicCanvasNodeHeight,
                  }}
                  onPointerDown={(event) => startNodeDrag(event, node)}
                  onPointerMove={moveNode}
                  onPointerUp={endNodeDrag}
                  onPointerCancel={endNodeDrag}
                  onKeyDown={(event) => moveNodeWithKeyboard(event, node)}
                >
                  <button
                    type="button"
                    className="hydraulic-canvas-port hydraulic-canvas-port-in"
                    data-hydraulic-connector="true"
                    data-testid={`hydraulic-node-in-${node.technical_key}`}
                    aria-label={`Entrada ${node.technical_key}`}
                    title={`Entrada ${node.technical_key}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      finishConnection(
                        node.technical_key,
                        anchorFromEvent(event, node),
                      );
                    }}
                    onDragOver={(event: DragEvent<HTMLButtonElement>) => {
                      event.preventDefault();
                      if (event.dataTransfer) {
                        event.dataTransfer.dropEffect = "link";
                      }
                    }}
                    onDrop={(event: DragEvent<HTMLButtonElement>) => {
                      event.preventDefault();
                      event.stopPropagation();
                      finishConnection(
                        node.technical_key,
                        anchorFromEvent(event, node),
                        event.dataTransfer.getData("text/plain") || undefined,
                      );
                    }}
                  />
                  <span className="hydraulic-canvas-node-type">
                    {hydraulicComponentLabels[node.component_type]}
                  </span>
                  <strong>{node.display_name}</strong>
                  <span className="hydraulic-canvas-node-key">
                    {node.technical_key}
                  </span>
                  <button
                    type="button"
                    className="hydraulic-canvas-port hydraulic-canvas-port-out"
                    data-hydraulic-connector="true"
                    data-testid={`hydraulic-node-out-${node.technical_key}`}
                    draggable
                    aria-label={`Salida ${node.technical_key}`}
                    title={`Salida ${node.technical_key}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      beginConnection(
                        node.technical_key,
                        anchorFromEvent(event, node),
                      );
                    }}
                    onDragStart={(event: DragEvent<HTMLButtonElement>) => {
                      event.stopPropagation();
                      event.dataTransfer.setData(
                        "text/plain",
                        node.technical_key,
                      );
                      event.dataTransfer.effectAllowed = "link";
                      setPendingConnector({
                        nodeKey: node.technical_key,
                        anchor: anchorFromEvent(event, node),
                      });
                    }}
                    onDragEnd={() => setPendingConnector(null)}
                  />
                </div>
              );
            })}
            {selectedConnection &&
              (["from", "to"] as const).map((endpoint) => {
                const node = nodeByKey.get(
                  selectedConnection[`${endpoint}Key`],
                );
                if (!node) return null;
                const anchor = selectedConnection[`${endpoint}Anchor`];
                return (
                  <HydraulicConnectionHandle
                    key={`${focusedEntityKey}-${endpoint}`}
                    label={`Mover ${endpoint === "from" ? "salida" : "entrada"} de conexion en ${node.display_name}`}
                    x={node.x + hydraulicCanvasNodeWidth * anchor}
                    y={
                      node.y +
                      (endpoint === "from" ? hydraulicCanvasNodeHeight : 0)
                    }
                    anchor={anchor}
                    anchorFromClientX={(clientX) =>
                      (pointFromEvent({ clientX, clientY: 0 }).x - node.x) /
                      hydraulicCanvasNodeWidth
                    }
                    onChange={(value) =>
                      updateConnectionAnchor(endpoint, value)
                    }
                  />
                );
              })}
            {!nodes.length ? (
              <div className="hydraulic-canvas-empty">
                <EmptyState>
                  Agrega componentes para construir la topologia hidraulica.
                </EmptyState>
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {selectedConnection && (
        <p className="hydraulic-connection-hint">
          Arrastra los circulos para ajustar donde se conecta cada extremo.
        </p>
      )}
      <ul
        className="hydraulic-reach-legend"
        data-testid="hydraulic-reach-legend"
        aria-label="Leyenda de tipos de tramo"
      >
        {hydraulicReachTypes.map((reachType) => (
          <li key={reachType}>
            <span
              className="hydraulic-reach-legend-swatch"
              style={{ background: hydraulicReachTypeColors[reachType] }}
              aria-hidden="true"
            />
            {hydraulicReachTypeLabels[reachType]}
          </li>
        ))}
        <li>
          <span
            className="hydraulic-reach-legend-swatch hydraulic-reach-legend-swatch-plant"
            style={{ background: hydraulicPlantLinkColor }}
            aria-hidden="true"
          />
          Central
        </li>
      </ul>
    </>
  );
}

function HydraulicReachList({
  nodes,
  reaches,
  updateReach,
  minimumFlowSeriesByReach,
  focusedEntityKey,
}: {
  nodes: HydraulicDiagramNodeWrite[];
  reaches: HydraulicDiagramReachWrite[];
  updateReach: (
    technicalKey: string,
    patch: Partial<HydraulicDiagramReachWrite>,
  ) => void;
  minimumFlowSeriesByReach: Record<
    string,
    HydraulicNaturalInflowSeriesSummary[]
  >;
  focusedEntityKey: string | null;
}) {
  const nodeKeys = nodes
    .filter((node) => node.component_type !== "plant")
    .map((node) => node.technical_key);
  function endpointOptions(currentKey: string) {
    return nodeKeys.includes(currentKey) ? nodeKeys : [...nodeKeys, currentKey];
  }
  if (!reaches.length) {
    return <EmptyState>No hay tramos hidraulicos.</EmptyState>;
  }
  return (
    <ul className="resource-list hydraulic-reach-list">
      {reaches.map((reach) => (
        <li
          key={reach.technical_key}
          data-testid={`hydraulic-reach-${reach.technical_key}`}
          data-focused={
            focusedEntityKey === reach.technical_key ? "true" : undefined
          }
          aria-current={
            focusedEntityKey === reach.technical_key ? "true" : undefined
          }
        >
          <strong>{reach.display_name}</strong>
          <p>
            {reach.technical_key} | {reach.from_node_key} -&gt;{" "}
            {reach.to_node_key} | {reach.reach_type}
          </p>
          <div className="draft-field-grid">
            <label
              className="field-row"
              htmlFor={`hydraulic-reach-label-${reach.technical_key}`}
            >
              <span>Etiqueta {reach.technical_key}</span>
              <input
                id={`hydraulic-reach-label-${reach.technical_key}`}
                type="text"
                value={reach.display_name}
                onChange={(event) =>
                  updateReach(reach.technical_key, {
                    display_name: event.target.value,
                  })
                }
              />
            </label>
            <label
              className="field-row"
              htmlFor={`hydraulic-reach-from-${reach.technical_key}`}
            >
              <span>Origen {reach.technical_key}</span>
              <select
                id={`hydraulic-reach-from-${reach.technical_key}`}
                value={reach.from_node_key}
                onChange={(event) =>
                  updateReach(reach.technical_key, {
                    from_node_key: event.target.value,
                  })
                }
              >
                {endpointOptions(reach.from_node_key).map((nodeKey) => (
                  <option key={nodeKey} value={nodeKey}>
                    {nodeKey}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="field-row"
              htmlFor={`hydraulic-reach-to-${reach.technical_key}`}
            >
              <span>Destino {reach.technical_key}</span>
              <select
                id={`hydraulic-reach-to-${reach.technical_key}`}
                value={reach.to_node_key}
                onChange={(event) =>
                  updateReach(reach.technical_key, {
                    to_node_key: event.target.value,
                  })
                }
              >
                {endpointOptions(reach.to_node_key).map((nodeKey) => (
                  <option key={nodeKey} value={nodeKey}>
                    {nodeKey}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="field-row"
              htmlFor={`hydraulic-reach-type-${reach.technical_key}`}
            >
              <span>Tipo {reach.technical_key}</span>
              <select
                id={`hydraulic-reach-type-${reach.technical_key}`}
                value={reach.reach_type}
                onChange={(event) =>
                  updateReach(reach.technical_key, {
                    reach_type: event.target.value as HydraulicReachType,
                  })
                }
              >
                {hydraulicReachTypes.map((reachType) => (
                  <option key={reachType} value={reachType}>
                    {reachType}
                  </option>
                ))}
              </select>
            </label>
            <label
              className="field-row"
              htmlFor={`hydraulic-reach-flow-min-${reach.technical_key}`}
            >
              <span>Caudal minimo m3/s {reach.technical_key}</span>
              <input
                id={`hydraulic-reach-flow-min-${reach.technical_key}`}
                type="number"
                value={reach.flow_min_m3s ?? ""}
                onChange={(event) =>
                  updateReach(reach.technical_key, {
                    flow_min_m3s:
                      event.target.value === ""
                        ? null
                        : Number(event.target.value),
                  })
                }
              />
            </label>
            {reach.reach_type === "spillway" ? (
              <label
                className="field-row"
                htmlFor={`hydraulic-reach-spill-penalty-${reach.technical_key}`}
              >
                <span>Penalidad vertedero USD/hm3 {reach.technical_key}</span>
                <input
                  id={`hydraulic-reach-spill-penalty-${reach.technical_key}`}
                  type="number"
                  value={reach.spill_penalty_usd_per_hm3 ?? ""}
                  onChange={(event) =>
                    updateReach(reach.technical_key, {
                      spill_penalty_usd_per_hm3:
                        event.target.value === ""
                          ? null
                          : Number(event.target.value),
                    })
                  }
                />
              </label>
            ) : null}
          </div>
          <HydraulicTravelTime
            value={reach}
            onChange={(patch) =>
              updateReach(reach.technical_key, {
                ...patch,
                routing_method:
                  (patch.travel_time_hours ?? reach.travel_time_hours ?? 0) > 0
                    ? "fixed_delay"
                    : "none",
              })
            }
          />
          <HydraulicReachBehavior
            reach={reach}
            source={nodes.find(
              (node) => node.technical_key === reach.from_node_key,
            )}
            onChange={(flow_behavior) =>
              updateReach(reach.technical_key, { flow_behavior })
            }
          />
          <HydraulicReachMinimumFlowSeries
            reach={reach}
            availableSeries={
              minimumFlowSeriesByReach[reach.technical_key] ?? []
            }
            updateReach={updateReach}
          />
        </li>
      ))}
    </ul>
  );
}

function HydraulicReachMinimumFlowSeries({
  reach,
  availableSeries,
  updateReach,
}: {
  reach: HydraulicDiagramReachWrite;
  availableSeries: HydraulicNaturalInflowSeriesSummary[];
  updateReach: (
    technicalKey: string,
    patch: Partial<HydraulicDiagramReachWrite>,
  ) => void;
}) {
  const key = reach.technical_key;
  const series = reach.minimum_flow_series ?? emptyInflowSeries();
  const points = series.points;

  function setPoints(nextPoints: HydraulicNaturalInflowSeriesPoint[]) {
    updateReach(key, {
      minimum_flow_series: {
        time_series_set_id: null,
        version_label: series.version_label ?? null,
        points: nextPoints,
      },
    });
  }

  return (
    <div
      className="hydraulic-reach-minimum-flow"
      data-testid={`reach-minimum-flow-${key}`}
    >
      <div className="draft-section-heading">
        <h4>Caudal minimo por serie {key}</h4>
        <div className="draft-actions">
          {availableSeries.length ? (
            <label htmlFor={`reach-min-flow-version-${key}`}>
              <span>Versión de serie {key}</span>
              <select
                id={`reach-min-flow-version-${key}`}
                value={series.time_series_set_id ?? ""}
                onChange={(event) => {
                  const selectedId = Number(event.target.value);
                  const selected = availableSeries.find(
                    (option) => option.time_series_set_id === selectedId,
                  );
                  if (!selected) return;
                  updateReach(key, {
                    minimum_flow_series: {
                      time_series_set_id: selected.time_series_set_id,
                      origin: selected.origin,
                      version_label: selected.version_label,
                      points: selected.points.map((point) => ({ ...point })),
                    },
                  });
                }}
              >
                <option value="">Serie editada</option>
                {availableSeries.map((option) => (
                  <option
                    key={option.time_series_set_id}
                    value={option.time_series_set_id}
                  >
                    {option.version_label} (v{option.version_number})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button
            type="button"
            data-testid={`reach-min-flow-add-point-${key}`}
            onClick={() =>
              setPoints([
                ...points,
                {
                  timestamp: "2026-01-01T00:00:00",
                  duration_hours: 1,
                  value_m3s: 0,
                },
              ])
            }
          >
            Agregar punto de caudal minimo {key}
          </button>
          {points.length ? (
            <button
              type="button"
              className="secondary-action"
              onClick={() => updateReach(key, { minimum_flow_series: null })}
            >
              Quitar serie de caudal minimo {key}
            </button>
          ) : null}
        </div>
      </div>
      {points.length ? (
        <ul className="resource-list hydraulic-reach-minimum-flow-points">
          {points.map((point, index) => (
            <li key={index}>
              <label htmlFor={`reach-min-flow-timestamp-${key}-${index}`}>
                <span>
                  Marca temporal {index + 1} {key}
                </span>
                <input
                  id={`reach-min-flow-timestamp-${key}-${index}`}
                  type="text"
                  value={point.timestamp}
                  onChange={(event) =>
                    setPoints(
                      points.map((current, currentIndex) =>
                        currentIndex === index
                          ? { ...current, timestamp: event.target.value }
                          : current,
                      ),
                    )
                  }
                />
              </label>
              <label htmlFor={`reach-min-flow-duration-${key}-${index}`}>
                <span>
                  Duracion horas {index + 1} {key}
                </span>
                <input
                  id={`reach-min-flow-duration-${key}-${index}`}
                  type="number"
                  value={point.duration_hours}
                  onChange={(event) =>
                    setPoints(
                      points.map((current, currentIndex) =>
                        currentIndex === index
                          ? {
                              ...current,
                              duration_hours: Number(event.target.value),
                            }
                          : current,
                      ),
                    )
                  }
                />
              </label>
              <label htmlFor={`reach-min-flow-value-${key}-${index}`}>
                <span>
                  Caudal minimo m3/s {index + 1} {key}
                </span>
                <input
                  id={`reach-min-flow-value-${key}-${index}`}
                  type="number"
                  value={point.value_m3s}
                  onChange={(event) =>
                    setPoints(
                      points.map((current, currentIndex) =>
                        currentIndex === index
                          ? {
                              ...current,
                              value_m3s: Number(event.target.value),
                            }
                          : current,
                      ),
                    )
                  }
                />
              </label>
              <button
                type="button"
                className="secondary-action"
                onClick={() =>
                  setPoints(
                    points.filter((_, currentIndex) => currentIndex !== index),
                  )
                }
              >
                Quitar punto {index + 1} {key}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const hydraulicTerminalConditions: HydraulicTerminalCondition[] = [
  "none",
  "equal_initial",
  "min_terminal",
];

const hydraulicTerminalConditionLabels: Record<
  HydraulicTerminalCondition,
  string
> = {
  none: "Sin condicion",
  equal_initial: "Igual al inicial",
  min_terminal: "Minimo terminal",
};

export function HydraulicInflowPanel({
  node,
  availableSeries,
  updateInflowSeries,
}: {
  node: HydraulicDiagramNodeWrite;
  availableSeries: HydraulicNaturalInflowSeriesSummary[];
  updateInflowSeries: (
    technicalKey: string,
    series: HydraulicNaturalInflowSeriesWrite,
  ) => void;
}) {
  const key = node.technical_key;
  const series = node.natural_inflow_series ?? emptyInflowSeries();
  const points = series.points;
  const [importError, setImportError] = useState<string | null>(null);

  function setPoints(nextPoints: HydraulicNaturalInflowSeriesPoint[]) {
    updateInflowSeries(key, {
      time_series_set_id: null,
      version_label: series.version_label ?? null,
      points: nextPoints,
    });
  }

  async function importFile(file: File) {
    try {
      const imported = /\.(xlsx|xls)$/i.test(file.name)
        ? parseInflowWorkbook(await file.arrayBuffer())
        : parseInflowCsv(await file.text());
      setImportError(null);
      setPoints(imported);
    } catch (error) {
      setImportError(
        error instanceof InflowImportError
          ? error.message
          : "No se pudo importar el archivo.",
      );
    }
  }

  return (
    <li
      className="hydraulic-inflow-panel"
      data-testid={`hydraulic-inflow-${key}`}
    >
      <div className="draft-section-heading">
        <h3>Afluente natural {node.display_name}</h3>
        <div className="draft-actions">
          <label
            className="inflow-import-control"
            htmlFor={`inflow-import-${key}`}
          >
            <span>Importar afluentes {key}</span>
            <input
              id={`inflow-import-${key}`}
              data-testid={`inflow-import-${key}`}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void importFile(file);
              }}
            />
          </label>
          {availableSeries.length ? (
            <label htmlFor={`inflow-version-${key}`}>
              <span>Versión de serie {key}</span>
              <select
                id={`inflow-version-${key}`}
                value={series.time_series_set_id ?? ""}
                onChange={(event) => {
                  const selectedId = Number(event.target.value);
                  const selected = availableSeries.find(
                    (option) => option.time_series_set_id === selectedId,
                  );
                  if (!selected) return;
                  updateInflowSeries(key, {
                    time_series_set_id: selected.time_series_set_id,
                    origin: selected.origin,
                    version_label: selected.version_label,
                    points: selected.points.map((point) => ({ ...point })),
                  });
                }}
              >
                <option value="">Serie editada</option>
                {availableSeries.map((option) => (
                  <option
                    key={option.time_series_set_id}
                    value={option.time_series_set_id}
                  >
                    {option.version_label} (v{option.version_number})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      </div>
      {importError ? (
        <p
          className="field-error"
          role="alert"
          data-testid={`inflow-import-error-${key}`}
        >
          {importError}
        </p>
      ) : null}
      {points.length ? (
        <ul className="resource-list hydraulic-inflow-points">
          <li className="hydraulic-inflow-row hydraulic-inflow-head">
            <span>Marca temporal</span>
            <span>Duracion (h)</span>
            <span>Caudal (m3/s)</span>
          </li>
          {points.map((point, index) => (
            <li key={index} className="hydraulic-inflow-row">
              <span>{point.timestamp}</span>
              <span>{point.duration_hours}</span>
              <span>{point.value_m3s}</span>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState>
          Puedes vincular el afluente más adelante en Datos de la variante. Si
          ya tienes la serie, importa aquí un CSV o Excel con las columnas
          timestamp, duration_hours y value_m3s.
        </EmptyState>
      )}
    </li>
  );
}

function HydraulicReservoirPanel({
  node,
  availableCurves,
  updateReservoir,
  updateCurve,
}: {
  node: HydraulicDiagramNodeWrite;
  availableCurves: HydraulicCurveSummary[];
  updateReservoir: (
    technicalKey: string,
    patch: Partial<HydraulicReservoirParameters>,
  ) => void;
  updateCurve: (
    technicalKey: string,
    curve: HydraulicStorageElevationCurveWrite,
  ) => void;
}) {
  const key = node.technical_key;
  const reservoir = node.reservoir ?? defaultReservoirParameters();
  const curve: HydraulicStorageElevationCurveWrite =
    node.storage_elevation_curve ?? {
      curve_set_id: null,
      version_label: null,
      points: [],
    };
  const points = curve.points;

  function setPoints(nextPoints: HydraulicCurvePoint[]) {
    updateCurve(key, {
      curve_set_id: null,
      version_label: curve.version_label ?? null,
      points: nextPoints,
    });
  }

  return (
    <li
      className="hydraulic-reservoir-panel"
      data-testid={`hydraulic-reservoir-${key}`}
    >
      <strong>{node.display_name}</strong>
      <div className="hydraulic-parameter-grid">
        <label htmlFor={`reservoir-storage-min-${key}`}>
          <span>Almacenamiento mínimo (hm³) {key}</span>
          <input
            id={`reservoir-storage-min-${key}`}
            type="number"
            value={reservoir.storage_min_hm3}
            onChange={(event) =>
              updateReservoir(key, {
                storage_min_hm3: Number(event.target.value),
              })
            }
          />
        </label>
        <label htmlFor={`reservoir-storage-max-${key}`}>
          <span>Almacenamiento máximo (hm³) {key}</span>
          <input
            id={`reservoir-storage-max-${key}`}
            type="number"
            value={reservoir.storage_max_hm3}
            onChange={(event) =>
              updateReservoir(key, {
                storage_max_hm3: Number(event.target.value),
              })
            }
          />
        </label>
        <label htmlFor={`reservoir-initial-${key}`}>
          <span>Almacenamiento inicial (hm³) {key}</span>
          <input
            id={`reservoir-initial-${key}`}
            type="number"
            value={reservoir.initial_storage_hm3}
            onChange={(event) =>
              updateReservoir(key, {
                initial_storage_hm3: Number(event.target.value),
              })
            }
          />
        </label>
        <label htmlFor={`reservoir-terminal-condition-${key}`}>
          <span>Condicion terminal {key}</span>
          <select
            id={`reservoir-terminal-condition-${key}`}
            value={reservoir.terminal_condition}
            onChange={(event) =>
              updateReservoir(key, {
                terminal_condition: event.target
                  .value as HydraulicTerminalCondition,
              })
            }
          >
            {hydraulicTerminalConditions.map((condition) => (
              <option key={condition} value={condition}>
                {hydraulicTerminalConditionLabels[condition]}
              </option>
            ))}
          </select>
        </label>
        {reservoir.terminal_condition === "min_terminal" ? (
          <label htmlFor={`reservoir-terminal-storage-${key}`}>
            <span>Almacenamiento terminal mínimo (hm³) {key}</span>
            <input
              id={`reservoir-terminal-storage-${key}`}
              type="number"
              value={reservoir.terminal_storage_min_hm3 ?? ""}
              onChange={(event) =>
                updateReservoir(key, {
                  terminal_storage_min_hm3:
                    event.target.value === ""
                      ? null
                      : Number(event.target.value),
                })
              }
            />
          </label>
        ) : null}
        <label htmlFor={`reservoir-terminal-value-${key}`}>
          <span>Valor terminal del agua (USD/hm³) {key}</span>
          <input
            id={`reservoir-terminal-value-${key}`}
            type="number"
            value={reservoir.terminal_water_value_usd_per_hm3}
            onChange={(event) =>
              updateReservoir(key, {
                terminal_water_value_usd_per_hm3: Number(event.target.value),
              })
            }
          />
        </label>
      </div>
      <div className="reservoir-curve">
        <div className="draft-section-heading">
          <h3>Curva cota-volumen {key}</h3>
          <div className="draft-actions">
            {availableCurves.length ? (
              <label htmlFor={`reservoir-curve-version-${key}`}>
                <span>Versión de curva {key}</span>
                <select
                  id={`reservoir-curve-version-${key}`}
                  value={curve.curve_set_id ?? ""}
                  onChange={(event) => {
                    const selectedId = Number(event.target.value);
                    const selected = availableCurves.find(
                      (option) => option.curve_set_id === selectedId,
                    );
                    if (!selected) return;
                    updateCurve(key, {
                      curve_set_id: selected.curve_set_id,
                      version_label: selected.version_label,
                      points: selected.points.map((point) => ({ ...point })),
                    });
                  }}
                >
                  <option value="">Curva editada</option>
                  {availableCurves.map((option) => (
                    <option
                      key={option.curve_set_id}
                      value={option.curve_set_id}
                    >
                      {option.version_label} (v{option.version_number})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <button
              type="button"
              onClick={() => setPoints([...points, { x_value: 0, y_value: 0 }])}
            >
              Agregar punto de curva {key}
            </button>
          </div>
        </div>
        {points.length ? (
          <ul className="resource-list reservoir-curve-points">
            {points.map((point, index) => (
              <li key={index}>
                <label htmlFor={`reservoir-curve-x-${key}-${index}`}>
                  <span>
                    Almacenamiento punto {index + 1} (hm³) {key}
                  </span>
                  <input
                    id={`reservoir-curve-x-${key}-${index}`}
                    type="number"
                    value={point.x_value}
                    onChange={(event) =>
                      setPoints(
                        points.map((current, currentIndex) =>
                          currentIndex === index
                            ? {
                                ...current,
                                x_value: Number(event.target.value),
                              }
                            : current,
                        ),
                      )
                    }
                  />
                </label>
                <label htmlFor={`reservoir-curve-y-${key}-${index}`}>
                  <span>
                    Cota punto {index + 1} (m s. n. m.) {key}
                  </span>
                  <input
                    id={`reservoir-curve-y-${key}-${index}`}
                    type="number"
                    value={point.y_value}
                    onChange={(event) =>
                      setPoints(
                        points.map((current, currentIndex) =>
                          currentIndex === index
                            ? {
                                ...current,
                                y_value: Number(event.target.value),
                              }
                            : current,
                        ),
                      )
                    }
                  />
                </label>
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() =>
                    setPoints(
                      points.filter(
                        (_, currentIndex) => currentIndex !== index,
                      ),
                    )
                  }
                >
                  Quitar punto {index + 1} {key}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState>
            Agrega puntos de almacenamiento y cota para esta curva.
          </EmptyState>
        )}
      </div>
    </li>
  );
}

function HydraulicUnitSubeditor({
  plantKey,
  unit,
  nodeKeys,
  availableCurves,
  updateUnit,
  removeUnit,
  updateUnitCurve,
}: {
  plantKey: string;
  unit: HydraulicUnitWrite;
  nodeKeys: string[];
  availableCurves: HydraulicCurveSummary[];
  updateUnit: (
    plantKey: string,
    unitKey: string,
    patch: Partial<HydraulicUnitWrite>,
  ) => void;
  removeUnit: (plantKey: string, unitKey: string) => void;
  updateUnitCurve: (
    plantKey: string,
    unitKey: string,
    curve: HydraulicCurveWrite,
  ) => void;
}) {
  const { scenarioId } = useParams();
  const key = unit.technical_key;
  const curve = unit.flow_power_curve ?? emptyCurve();
  const points = curve.points;
  const piecewise = unit.flow_power_mode !== "linear";

  function setPoints(nextPoints: HydraulicCurvePoint[]) {
    updateUnitCurve(plantKey, key, {
      curve_set_id: null,
      version_label: curve.version_label ?? null,
      points: nextPoints,
    });
  }

  function numberField(
    label: string,
    field: keyof HydraulicUnitWrite,
    value: number | null,
  ) {
    return (
      <label htmlFor={`unit-${field}-${key}`}>
        <span>
          {label} {key}
        </span>
        <input
          id={`unit-${field}-${key}`}
          type="number"
          step="any"
          value={value ?? ""}
          onChange={(event) =>
            updateUnit(plantKey, key, {
              [field]:
                event.target.value === "" ? null : Number(event.target.value),
            } as Partial<HydraulicUnitWrite>)
          }
        />
      </label>
    );
  }

  return (
    <li className="hydraulic-unit" data-testid={`hydraulic-unit-${key}`}>
      <div className="draft-section-heading">
        <strong>{unit.display_name || key}</strong>
        <Link
          to={`/scenarios/${scenarioId}/hydraulic-plants/${encodeURIComponent(plantKey)}/units/${encodeURIComponent(key)}/rules`}
        >
          Cálculos y restricciones · {key}
        </Link>
      </div>
      <div className="hydraulic-parameter-grid">
        <label htmlFor={`unit-label-${key}`}>
          <span>Etiqueta unidad {key}</span>
          <input
            id={`unit-label-${key}`}
            type="text"
            value={unit.display_name}
            onChange={(event) =>
              updateUnit(plantKey, key, { display_name: event.target.value })
            }
          />
        </label>
        <label className="checkbox-row" htmlFor={`unit-active-${key}`}>
          <input
            id={`unit-active-${key}`}
            type="checkbox"
            checked={unit.is_active}
            onChange={(event) =>
              updateUnit(plantKey, key, { is_active: event.target.checked })
            }
          />
          <span>Activa {key}</span>
        </label>
        <label htmlFor={`unit-intake-${key}`}>
          <span>Nodo de toma {key}</span>
          <select
            id={`unit-intake-${key}`}
            value={unit.intake_node_key ?? ""}
            onChange={(event) =>
              updateUnit(plantKey, key, {
                intake_node_key: event.target.value || null,
              })
            }
          >
            <option value="">Sin nodo</option>
            {nodeKeys.map((nodeKey) => (
              <option key={nodeKey} value={nodeKey}>
                {nodeKey}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`unit-discharge-${key}`}>
          <span>Nodo de descarga {key}</span>
          <select
            id={`unit-discharge-${key}`}
            value={unit.discharge_node_key ?? ""}
            onChange={(event) =>
              updateUnit(plantKey, key, {
                discharge_node_key: event.target.value || null,
              })
            }
          >
            <option value="">Sin nodo</option>
            {nodeKeys.map((nodeKey) => (
              <option key={nodeKey} value={nodeKey}>
                {nodeKey}
              </option>
            ))}
          </select>
        </label>
        {numberField("Potencia mínima (MW)", "min_power_mw", unit.min_power_mw)}
        {numberField("Potencia máxima (MW)", "max_power_mw", unit.max_power_mw)}
        {numberField("Caudal mínimo (m³/s)", "min_flow_m3s", unit.min_flow_m3s)}
        {numberField("Caudal máximo (m³/s)", "max_flow_m3s", unit.max_flow_m3s)}
      </div>
      <div className="unit-curve">
        <h4>Relación caudal–potencia {key}</h4>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={piecewise}
            onChange={(event) =>
              updateUnit(plantKey, key, {
                flow_power_mode: event.target.checked
                  ? "piecewise_linear"
                  : "linear",
              })
            }
          />
          Usar curva lineal por partes
        </label>
        {piecewise ? (
          <>
            <div className="draft-actions">
              {availableCurves.length ? (
                <label
                  className="field-row"
                  htmlFor={`unit-curve-version-${key}`}
                >
                  <span>Versión de curva {key}</span>
                  <select
                    id={`unit-curve-version-${key}`}
                    value={curve.curve_set_id ?? ""}
                    onChange={(event) => {
                      const selectedId = Number(event.target.value);
                      const selected = availableCurves.find(
                        (option) => option.curve_set_id === selectedId,
                      );
                      if (!selected) return;
                      updateUnitCurve(plantKey, key, {
                        curve_set_id: selected.curve_set_id,
                        version_label: selected.version_label,
                        points: selected.points.map((point) => ({
                          ...point,
                        })),
                      });
                    }}
                  >
                    <option value="">Curva editada</option>
                    {availableCurves.map((option) => (
                      <option
                        key={option.curve_set_id}
                        value={option.curve_set_id}
                      >
                        {option.version_label} (v{option.version_number})
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <button
                type="button"
                onClick={() =>
                  setPoints([...points, { x_value: 0, y_value: 0 }])
                }
              >
                Agregar punto de curva {key}
              </button>
            </div>
            {points.length ? (
              <ul className="resource-list unit-curve-points">
                {points.map((point, index) => (
                  <li key={index}>
                    <div className="hydraulic-parameter-grid">
                      <label htmlFor={`unit-curve-x-${key}-${index}`}>
                        <span>
                          Caudal punto {index + 1} (m³/s) {key}
                        </span>
                        <input
                          id={`unit-curve-x-${key}-${index}`}
                          type="number"
                          step="any"
                          value={point.x_value}
                          onChange={(event) =>
                            setPoints(
                              points.map((current, currentIndex) =>
                                currentIndex === index
                                  ? {
                                      ...current,
                                      x_value: Number(event.target.value),
                                    }
                                  : current,
                              ),
                            )
                          }
                        />
                      </label>
                      <label htmlFor={`unit-curve-y-${key}-${index}`}>
                        <span>
                          Potencia punto {index + 1} (MW) {key}
                        </span>
                        <input
                          id={`unit-curve-y-${key}-${index}`}
                          type="number"
                          step="any"
                          value={point.y_value}
                          onChange={(event) =>
                            setPoints(
                              points.map((current, currentIndex) =>
                                currentIndex === index
                                  ? {
                                      ...current,
                                      y_value: Number(event.target.value),
                                    }
                                  : current,
                              ),
                            )
                          }
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      className="secondary-action"
                      onClick={() =>
                        setPoints(
                          points.filter(
                            (_, currentIndex) => currentIndex !== index,
                          ),
                        )
                      }
                    >
                      Quitar punto {index + 1} {key}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState>Agrega puntos de caudal y potencia.</EmptyState>
            )}
          </>
        ) : (
          <div className="hydraulic-parameter-grid">
            {numberField(
              "Coeficiente lineal (MW por m³/s)",
              "power_per_flow_mw_per_m3s",
              unit.power_per_flow_mw_per_m3s ?? null,
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        className="secondary-action"
        onClick={() => removeUnit(plantKey, key)}
      >
        Quitar unidad {key}
      </button>
    </li>
  );
}

function HydraulicPlantPanel({
  node,
  nodeKeys,
  unitCurves,
  updatePlant,
  addUnit,
  updateUnit,
  removeUnit,
  updateUnitCurve,
}: {
  node: HydraulicDiagramNodeWrite;
  nodeKeys: string[];
  unitCurves: Record<string, HydraulicCurveSummary[]>;
  updatePlant: (
    plantKey: string,
    patch: Partial<HydraulicPlantParameters>,
  ) => void;
  addUnit: (plantKey: string) => void;
  updateUnit: (
    plantKey: string,
    unitKey: string,
    patch: Partial<HydraulicUnitWrite>,
  ) => void;
  removeUnit: (plantKey: string, unitKey: string) => void;
  updateUnitCurve: (
    plantKey: string,
    unitKey: string,
    curve: HydraulicCurveWrite,
  ) => void;
}) {
  const key = node.technical_key;
  const plant = node.plant ?? defaultPlantParameters();
  const units = node.units ?? [];
  return (
    <li
      className="hydraulic-plant-panel"
      data-testid={`hydraulic-plant-${key}`}
    >
      <strong>{node.display_name}</strong>
      <div className="hydraulic-parameter-grid">
        <label htmlFor={`plant-min-power-${key}`}>
          <span>Potencia mínima central (MW) {key}</span>
          <input
            id={`plant-min-power-${key}`}
            type="number"
            value={plant.min_power_mw ?? ""}
            onChange={(event) =>
              updatePlant(key, {
                min_power_mw:
                  event.target.value === "" ? null : Number(event.target.value),
              })
            }
          />
        </label>
        <label htmlFor={`plant-max-power-${key}`}>
          <span>Potencia máxima central (MW) {key}</span>
          <input
            id={`plant-max-power-${key}`}
            type="number"
            value={plant.max_power_mw ?? ""}
            onChange={(event) =>
              updatePlant(key, {
                max_power_mw:
                  event.target.value === "" ? null : Number(event.target.value),
              })
            }
          />
        </label>
        <label className="checkbox-row" htmlFor={`plant-non-modeled-${key}`}>
          <input
            id={`plant-non-modeled-${key}`}
            type="checkbox"
            checked={plant.non_modeled}
            onChange={(event) =>
              updatePlant(key, { non_modeled: event.target.checked })
            }
          />
          <span>No modelada {key}</span>
        </label>
      </div>
      <div className="plant-units">
        <div className="draft-section-heading">
          <h3>Unidades {key}</h3>
          <button type="button" onClick={() => addUnit(key)}>
            Agregar unidad {key}
          </button>
        </div>
        {units.length ? (
          <ul className="resource-list hydraulic-unit-list">
            {units.map((unit) => (
              <HydraulicUnitSubeditor
                key={unit.technical_key}
                plantKey={key}
                unit={unit}
                nodeKeys={nodeKeys}
                availableCurves={unitCurves[unit.technical_key] ?? []}
                updateUnit={updateUnit}
                removeUnit={removeUnit}
                updateUnitCurve={updateUnitCurve}
              />
            ))}
          </ul>
        ) : (
          <EmptyState>Agrega una unidad generadora a esta central.</EmptyState>
        )}
      </div>
    </li>
  );
}

function HydraulicNodeLabelField({
  node,
  updateNode,
}: {
  node: HydraulicDiagramNodeWrite;
  updateNode: (
    technicalKey: string,
    patch: Partial<HydraulicDiagramNodeWrite>,
  ) => void;
}) {
  return (
    <label
      className="field-row"
      htmlFor={`hydraulic-label-${node.technical_key}`}
    >
      <span>Etiqueta {node.technical_key}</span>
      <input
        id={`hydraulic-label-${node.technical_key}`}
        type="text"
        value={node.display_name}
        onChange={(event) =>
          updateNode(node.technical_key, { display_name: event.target.value })
        }
      />
    </label>
  );
}

function HydraulicPropertiesPanel({
  nodes,
  reaches,
  focusedEntityKey,
  deleteEntity,
  updateNode,
  updateReservoir,
  updateCurve,
  updateInflowSeries,
  updatePlant,
  addUnit,
  updateUnit,
  removeUnit,
  updateUnitCurve,
  updateReach,
  availableCurves,
  unitCurves,
  availableInflowSeries,
  availableMinimumFlowSeries,
}: {
  nodes: HydraulicDiagramNodeWrite[];
  reaches: HydraulicDiagramReachWrite[];
  focusedEntityKey: string | null;
  deleteEntity: (technicalKey: string) => void;
  updateNode: (
    technicalKey: string,
    patch: Partial<HydraulicDiagramNodeWrite>,
  ) => void;
  updateReservoir: (
    technicalKey: string,
    patch: Partial<HydraulicReservoirParameters>,
  ) => void;
  updateCurve: (
    technicalKey: string,
    curve: HydraulicStorageElevationCurveWrite,
  ) => void;
  updateInflowSeries: (
    technicalKey: string,
    series: HydraulicNaturalInflowSeriesWrite,
  ) => void;
  updatePlant: (
    plantKey: string,
    patch: Partial<HydraulicPlantParameters>,
  ) => void;
  addUnit: (plantKey: string) => void;
  updateUnit: (
    plantKey: string,
    unitKey: string,
    patch: Partial<HydraulicUnitWrite>,
  ) => void;
  removeUnit: (plantKey: string, unitKey: string) => void;
  updateUnitCurve: (
    plantKey: string,
    unitKey: string,
    curve: HydraulicCurveWrite,
  ) => void;
  updateReach: (
    technicalKey: string,
    patch: Partial<HydraulicDiagramReachWrite>,
  ) => void;
  availableCurves: Record<string, HydraulicCurveSummary[]>;
  unitCurves: Record<string, HydraulicCurveSummary[]>;
  availableInflowSeries: Record<string, HydraulicNaturalInflowSeriesSummary[]>;
  availableMinimumFlowSeries: Record<
    string,
    HydraulicNaturalInflowSeriesSummary[]
  >;
}) {
  const { scenarioId } = useParams();
  const plantLink = parseHydraulicPlantLinkKey(focusedEntityKey);
  if (plantLink && focusedEntityKey) {
    const plant = nodes.find(
      (candidate) =>
        candidate.component_type === "plant" &&
        (candidate.technical_key === plantLink.fromKey ||
          candidate.technical_key === plantLink.toKey),
    );
    const transitKey =
      plant?.technical_key === plantLink.toKey
        ? `in:${plantLink.fromKey}`
        : `out:${plantLink.toKey}`;
    return (
      <div
        className="hydraulic-properties-panel"
        data-testid={`hydraulic-properties-plant-link-${plantLink.fromKey}-${plantLink.toKey}`}
      >
        <div className="draft-section-heading">
          <p className="hydraulic-properties-heading">
            Conexion central | {plantLink.fromKey} -&gt; {plantLink.toKey}
          </p>
          <button
            type="button"
            className="secondary-action"
            onClick={() => deleteEntity(focusedEntityKey)}
          >
            Eliminar conexion
          </button>
        </div>
        {plant ? (
          <HydraulicTravelTime
            value={plant.link_transit?.[transitKey] ?? {}}
            onChange={(patch) =>
              updateNode(plant.technical_key, {
                link_transit: {
                  ...plant.link_transit,
                  [transitKey]: {
                    ...plant.link_transit?.[transitKey],
                    ...patch,
                  },
                },
              })
            }
          />
        ) : null}
        <p className="hydraulic-properties-hint">
          Eliminar la conexion desvincula la toma o descarga de todas las
          unidades de la central; los componentes se conservan.
        </p>
      </div>
    );
  }

  const node = focusedEntityKey
    ? (nodes.find(
        (candidate) => candidate.technical_key === focusedEntityKey,
      ) ?? null)
    : null;
  const reach = focusedEntityKey
    ? (reaches.find(
        (candidate) => candidate.technical_key === focusedEntityKey,
      ) ?? null)
    : null;

  if (!node && !reach) {
    return (
      <EmptyState>
        Selecciona un objeto del diagrama para editar sus propiedades.
      </EmptyState>
    );
  }

  if (reach) {
    return (
      <div
        className="hydraulic-properties-panel"
        data-testid={`hydraulic-properties-${reach.technical_key}`}
      >
        <div className="draft-section-heading">
          <p className="hydraulic-properties-heading">
            Tramo | {reach.technical_key}
          </p>
          <button
            type="button"
            className="secondary-action"
            onClick={() => deleteEntity(reach.technical_key)}
          >
            Eliminar componente
          </button>
        </div>
        <Link
          to={`/scenarios/${scenarioId}/hydraulic-reaches/${encodeURIComponent(reach.technical_key)}/rules`}
        >
          Cálculos y restricciones · {reach.technical_key}
        </Link>
        <HydraulicReachList
          nodes={nodes}
          reaches={[reach]}
          updateReach={updateReach}
          minimumFlowSeriesByReach={availableMinimumFlowSeries}
          focusedEntityKey={focusedEntityKey}
        />
      </div>
    );
  }

  const selected = node as HydraulicDiagramNodeWrite;
  return (
    <div
      className="hydraulic-properties-panel"
      data-testid={`hydraulic-properties-${selected.technical_key}`}
    >
      <div className="draft-section-heading">
        <p className="hydraulic-properties-heading">
          {hydraulicComponentLabels[selected.component_type]} |{" "}
          {selected.technical_key}
        </p>
        <button
          type="button"
          className="secondary-action"
          onClick={() => deleteEntity(selected.technical_key)}
        >
          Eliminar componente
        </button>
      </div>
      <div className="draft-field-grid">
        <HydraulicNodeLabelField node={selected} updateNode={updateNode} />
      </div>
      {selected.component_type === "reservoir" ? (
        <ul className="resource-list hydraulic-reservoir-list">
          <HydraulicReservoirPanel
            node={selected}
            availableCurves={availableCurves[selected.technical_key] ?? []}
            updateReservoir={updateReservoir}
            updateCurve={updateCurve}
          />
        </ul>
      ) : null}
      {selected.component_type !== "plant" ? (
        <ul className="resource-list hydraulic-inflow-list">
          <HydraulicInflowPanel
            node={selected}
            availableSeries={
              availableInflowSeries[selected.technical_key] ?? []
            }
            updateInflowSeries={updateInflowSeries}
          />
        </ul>
      ) : null}
      {selected.component_type === "plant" ? (
        <ul className="resource-list hydraulic-plant-list">
          <HydraulicPlantPanel
            node={selected}
            nodeKeys={nodes
              .filter((other) => other.component_type !== "plant")
              .map((other) => other.technical_key)}
            unitCurves={unitCurves}
            updatePlant={updatePlant}
            addUnit={addUnit}
            updateUnit={updateUnit}
            removeUnit={removeUnit}
            updateUnitCurve={updateUnitCurve}
          />
        </ul>
      ) : null}
    </div>
  );
}

export function HydraulicDiagramEditor({
  scenario,
  project,
  initialDiagram,
  embedded = false,
  onSaved,
  onDirtyChange,
  onSavingChange,
  onPrepare,
}: {
  scenario: Scenario;
  project?: Project;
  initialDiagram: HydraulicDiagram;
  embedded?: boolean;
  onSaved?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
  onPrepare?: () => void;
}) {
  const queryClient = useQueryClient();
  const { search } = useLocation();
  const [nodes, setNodes] = useState<HydraulicDiagramNodeWrite[]>(() =>
    editableHydraulicNodes(initialDiagram),
  );
  const [reaches, setReaches] = useState<HydraulicDiagramReachWrite[]>(() =>
    editableHydraulicReaches(initialDiagram),
  );
  const [revision, setRevision] = useState(initialDiagram.revision);
  const [viewport, setViewport] = useState<HydraulicDiagramViewport>(() =>
    defaultHydraulicViewport(initialDiagram),
  );
  const [saveStatus, setSaveStatus] = useState<HydraulicSaveStatus>("saved");
  useEffect(() => {
    onDirtyChange?.(saveStatus !== "saved");
    onSavingChange?.(saveStatus === "saving");
  }, [saveStatus, onDirtyChange, onSavingChange]);
  const [error, setError] = useState("");
  const [promotionMessage, setPromotionMessage] = useState("");
  const promotedVersions = useQuery({
    queryKey: scenarioVersionsQueryKey(scenario.id),
    queryFn: ({ signal }) => listScenarioVersions(scenario.id, signal),
  });
  const hydraulicVersions =
    promotedVersions.data?.filter(
      (version) =>
        version.schema_version === "bess_system_dispatch.v3" &&
        version.generation_metadata?.kind === "hydraulic_diagram_v3" &&
        !version.generation_metadata.input_variant,
    ) ?? [];
  const activeHydraulicVersion = hydraulicVersions.find(
    (version) => version.active_hydraulic_network,
  );
  const hasDeferredInflows = Boolean(
    activeHydraulicVersion?.generation_metadata?.deferred_natural_inflows
      ?.length,
  );
  const [validation, setValidation] =
    useState<HydraulicDiagramValidation | null>(() =>
      visibleHydraulicValidation(initialDiagram.validation),
    );
  const [showV3Preview, setShowV3Preview] = useState(false);
  const v3PreviewVisible = showV3Preview && Boolean(validation?.system_case);
  const v3PreviewAvailable = Boolean(
    validation?.system_case && !validation.stale,
  );
  const [focusedEntityKey, setFocusedEntityKey] = useState<string | null>(null);
  const [availableCurves, setAvailableCurves] = useState<
    Record<string, HydraulicCurveSummary[]>
  >(() => curvesByNodeKey(initialDiagram));
  const [unitCurves, setUnitCurves] = useState<
    Record<string, HydraulicCurveSummary[]>
  >(() => unitCurvesByKey(initialDiagram));
  const [availableInflowSeries, setAvailableInflowSeries] = useState<
    Record<string, HydraulicNaturalInflowSeriesSummary[]>
  >(() => inflowSeriesByNodeKey(initialDiagram));
  const [availableMinimumFlowSeries, setAvailableMinimumFlowSeries] = useState<
    Record<string, HydraulicNaturalInflowSeriesSummary[]>
  >(() => minimumFlowSeriesByReachKey(initialDiagram));

  const saveMutation = useMutation({
    mutationFn: () =>
      saveHydraulicDiagram(scenario.id, {
        revision,
        viewport,
        nodes,
        reaches,
      }),
    onMutate: () => {
      setSaveStatus("saving");
      setError("");
      setPromotionMessage("");
    },
    onSuccess: (savedDiagram) => {
      queryClient.setQueryData(
        hydraulicDiagramQueryKey(savedDiagram.scenario_id),
        savedDiagram,
      );
      setNodes(editableHydraulicNodes(savedDiagram));
      setReaches(editableHydraulicReaches(savedDiagram));
      setAvailableCurves(curvesByNodeKey(savedDiagram));
      setUnitCurves(unitCurvesByKey(savedDiagram));
      setAvailableInflowSeries(inflowSeriesByNodeKey(savedDiagram));
      setAvailableMinimumFlowSeries(minimumFlowSeriesByReachKey(savedDiagram));
      setRevision(savedDiagram.revision);
      setViewport(defaultHydraulicViewport(savedDiagram));
      setValidation(visibleHydraulicValidation(savedDiagram.validation));
      setShowV3Preview(false);
      setSaveStatus("saved");
      setError("");
      onSaved?.();
    },
    onError: (mutationError) => {
      setSaveStatus("failed");
      setError(errorMessage(mutationError));
    },
  });
  const reloadMutation = useMutation({
    mutationFn: () => getHydraulicDiagram(scenario.id),
    onSuccess: (serverDiagram) => {
      queryClient.setQueryData(
        hydraulicDiagramQueryKey(serverDiagram.scenario_id),
        serverDiagram,
      );
      setNodes(editableHydraulicNodes(serverDiagram));
      setReaches(editableHydraulicReaches(serverDiagram));
      setAvailableCurves(curvesByNodeKey(serverDiagram));
      setUnitCurves(unitCurvesByKey(serverDiagram));
      setAvailableInflowSeries(inflowSeriesByNodeKey(serverDiagram));
      setAvailableMinimumFlowSeries(minimumFlowSeriesByReachKey(serverDiagram));
      setRevision(serverDiagram.revision);
      setViewport(defaultHydraulicViewport(serverDiagram));
      setValidation(visibleHydraulicValidation(serverDiagram.validation));
      setShowV3Preview(false);
      setSaveStatus("saved");
      setError("");
      onSaved?.();
    },
    onError: (mutationError) => {
      setSaveStatus("failed");
      setError(errorMessage(mutationError));
    },
  });
  const v3PreviewMutation = useMutation({
    mutationFn: () => validateHydraulicV3Preview(scenario.id),
    onSuccess: (serverValidation) => {
      setValidation(serverValidation);
      setShowV3Preview(true);
      setError("");
      setPromotionMessage("");
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError));
    },
  });
  function updateActiveVersion(version: ScenarioVersion) {
    queryClient.setQueryData<ScenarioVersion[]>(
      scenarioVersionsQueryKey(scenario.id),
      (versions) =>
        appendUnique(versions ?? [], version).map((item) => ({
          ...item,
          active_hydraulic_network: item.id === version.id,
        })),
    );
    void queryClient.invalidateQueries({ queryKey: ["optimization-mesa"] });
    void queryClient.invalidateQueries({
      queryKey: ["mesa-variant", scenario.id],
    });
  }
  const selectVersionMutation = useMutation({
    mutationFn: (versionId: number) =>
      selectHydraulicExecutionVersion(scenario.id, versionId),
    onSuccess: (version) => {
      updateActiveVersion(version);
      setPromotionMessage(
        `Versión ${version.version_number} activa para la ejecución.`,
      );
      setError("");
    },
    onError: (failure) => setError(errorMessage(failure)),
  });
  const promoteV3Mutation = useMutation({
    mutationFn: () => promoteHydraulicDiagram(scenario.id),
    onSuccess: (version) => {
      updateActiveVersion(version);
      setPromotionMessage(`Version v3 promovida: ${version.version_number}`);
      setError("");
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError));
    },
  });
  const validateMutation = useMutation({
    mutationFn: () => validateHydraulicDiagram(scenario.id),
    onSuccess: (serverValidation) => {
      setValidation(serverValidation);
      setShowV3Preview(false);
      setError("");
    },
    onError: (mutationError) => {
      setError(errorMessage(mutationError));
    },
  });

  function markDirty() {
    setSaveStatus("dirty");
    setError("");
    setPromotionMessage("");
    setValidation(null);
  }

  function addNode(componentType: HydraulicComponentType) {
    const technicalKey = nextHydraulicNodeKey(nodes, componentType);
    setNodes((current) => {
      const nextNode: HydraulicDiagramNodeWrite = {
        component_type: componentType,
        technical_key: technicalKey,
        display_name: defaultHydraulicNodeLabel(componentType, technicalKey),
        x: 120 + current.length * 180,
        y: componentType === "plant" ? 180 : 80 + current.length * 30,
      };
      if (componentType === "reservoir") {
        nextNode.reservoir = defaultReservoirParameters();
        nextNode.storage_elevation_curve = {
          curve_set_id: null,
          version_label: null,
          points: [],
        };
      }
      if (componentType === "plant") {
        nextNode.plant = defaultPlantParameters();
        nextNode.units = [];
      }
      return [...current, nextNode];
    });
    setFocusedEntityKey(technicalKey);
    markDirty();
  }

  function updateReservoir(
    technicalKey: string,
    patch: Partial<HydraulicReservoirParameters>,
  ) {
    setNodes((current) =>
      current.map((node) =>
        node.technical_key === technicalKey
          ? {
              ...node,
              reservoir: {
                ...(node.reservoir ?? defaultReservoirParameters()),
                ...patch,
              },
            }
          : node,
      ),
    );
    markDirty();
  }

  function updateCurve(
    technicalKey: string,
    curve: HydraulicStorageElevationCurveWrite,
  ) {
    setNodes((current) =>
      current.map((node) =>
        node.technical_key === technicalKey
          ? { ...node, storage_elevation_curve: curve }
          : node,
      ),
    );
    markDirty();
  }

  function updateInflowSeries(
    technicalKey: string,
    series: HydraulicNaturalInflowSeriesWrite,
  ) {
    setNodes((current) =>
      current.map((node) =>
        node.technical_key === technicalKey
          ? { ...node, natural_inflow_series: series }
          : node,
      ),
    );
    markDirty();
  }

  function updatePlant(
    plantKey: string,
    patch: Partial<HydraulicPlantParameters>,
  ) {
    setNodes((current) =>
      current.map((node) =>
        node.technical_key === plantKey
          ? {
              ...node,
              plant: { ...(node.plant ?? defaultPlantParameters()), ...patch },
            }
          : node,
      ),
    );
    markDirty();
  }

  function mapUnits(
    plantKey: string,
    mapper: (units: HydraulicUnitWrite[]) => HydraulicUnitWrite[],
  ) {
    setNodes((current) =>
      current.map((node) =>
        node.technical_key === plantKey
          ? { ...node, units: mapper(node.units ?? []) }
          : node,
      ),
    );
    markDirty();
  }

  function addUnit(plantKey: string) {
    setNodes((current) => {
      const unitKey = nextHydraulicUnitKey(current);
      return current.map((node) =>
        node.technical_key === plantKey
          ? {
              ...node,
              units: [...(node.units ?? []), defaultHydraulicUnit(unitKey)],
            }
          : node,
      );
    });
    markDirty();
  }

  function updateUnit(
    plantKey: string,
    unitKey: string,
    patch: Partial<HydraulicUnitWrite>,
  ) {
    mapUnits(plantKey, (units) =>
      units.map((unit) =>
        unit.technical_key === unitKey ? { ...unit, ...patch } : unit,
      ),
    );
  }

  function removeUnit(plantKey: string, unitKey: string) {
    mapUnits(plantKey, (units) =>
      units.filter((unit) => unit.technical_key !== unitKey),
    );
  }

  function updateUnitCurve(
    plantKey: string,
    unitKey: string,
    curve: HydraulicCurveWrite,
  ) {
    mapUnits(plantKey, (units) =>
      units.map((unit) =>
        unit.technical_key === unitKey
          ? { ...unit, flow_power_curve: curve }
          : unit,
      ),
    );
  }

  function updateNode(
    technicalKey: string,
    patch: Partial<HydraulicDiagramNodeWrite>,
  ) {
    setNodes((current) =>
      current.map((node) =>
        node.technical_key === technicalKey ? { ...node, ...patch } : node,
      ),
    );
    markDirty();
  }

  function createReach(
    fromNodeKey: string,
    toNodeKey: string,
    fromAnchor = 0.5,
    toAnchor = 0.5,
  ) {
    if (fromNodeKey === toNodeKey) return;
    const validNodeKeys = new Set(
      nodes
        .filter((node) => node.component_type !== "plant")
        .map((node) => node.technical_key),
    );
    if (!validNodeKeys.has(fromNodeKey) || !validNodeKeys.has(toNodeKey)) {
      return;
    }
    setReaches((current) => {
      const technicalKey = nextHydraulicReachKey(
        current,
        fromNodeKey,
        toNodeKey,
      );
      return [
        ...current,
        {
          technical_key: technicalKey,
          display_name: technicalKey,
          from_node_key: fromNodeKey,
          to_node_key: toNodeKey,
          reach_type: "river",
          from_anchor: fromAnchor,
          to_anchor: toAnchor,
        },
      ];
    });
    markDirty();
  }

  function updateReach(
    technicalKey: string,
    patch: Partial<HydraulicDiagramReachWrite>,
  ) {
    setReaches((current) =>
      current.map((reach) =>
        reach.technical_key === technicalKey ? { ...reach, ...patch } : reach,
      ),
    );
    markDirty();
  }

  function setPlantConnection(
    plantKey: string,
    nodeKey: string,
    side: "intake" | "discharge",
    fromAnchor = 0.5,
    toAnchor = 0.5,
  ) {
    const field = side === "intake" ? "intake_node_key" : "discharge_node_key";
    const anchorKey = side === "intake" ? `in:${nodeKey}` : `out:${nodeKey}`;
    setNodes((current) =>
      current.map((node) => {
        if (node.technical_key !== plantKey) return node;
        const existing = node.units ?? [];
        const units = existing.length
          ? existing
          : [defaultHydraulicUnit(nextHydraulicUnitKey(current))];
        return {
          ...node,
          units: units.map((unit) => ({ ...unit, [field]: nodeKey })),
          link_anchors: {
            ...(node.link_anchors ?? {}),
            [anchorKey]: { from: fromAnchor, to: toAnchor },
          },
        };
      }),
    );
    markDirty();
  }

  function connectPorts(
    fromNodeKey: string,
    toNodeKey: string,
    fromAnchor = 0.5,
    toAnchor = 0.5,
  ) {
    if (fromNodeKey === toNodeKey) return;
    const fromNode = nodes.find((node) => node.technical_key === fromNodeKey);
    const toNode = nodes.find((node) => node.technical_key === toNodeKey);
    if (!fromNode || !toNode) return;
    const fromPlant = fromNode.component_type === "plant";
    const toPlant = toNode.component_type === "plant";
    if (fromPlant && toPlant) return;
    if (toPlant) {
      setPlantConnection(
        toNodeKey,
        fromNodeKey,
        "intake",
        fromAnchor,
        toAnchor,
      );
      setFocusedEntityKey(toNodeKey);
      return;
    }
    if (fromPlant) {
      setPlantConnection(
        fromNodeKey,
        toNodeKey,
        "discharge",
        fromAnchor,
        toAnchor,
      );
      setFocusedEntityKey(fromNodeKey);
      return;
    }
    const nextKey = nextHydraulicReachKey(reaches, fromNodeKey, toNodeKey);
    createReach(fromNodeKey, toNodeKey, fromAnchor, toAnchor);
    setFocusedEntityKey(nextKey);
  }

  function deleteEntity(technicalKey: string) {
    const plantLink = parseHydraulicPlantLinkKey(technicalKey);
    if (plantLink) {
      setNodes((current) =>
        current.map((node) => {
          if (node.component_type !== "plant" || !node.units?.length) {
            return node;
          }
          if (node.technical_key === plantLink.toKey) {
            const anchors = { ...(node.link_anchors ?? {}) };
            delete anchors[`in:${plantLink.fromKey}`];
            return {
              ...node,
              units: node.units.map((unit) =>
                unit.intake_node_key === plantLink.fromKey
                  ? { ...unit, intake_node_key: null }
                  : unit,
              ),
              link_anchors: anchors,
            };
          }
          if (node.technical_key === plantLink.fromKey) {
            const anchors = { ...(node.link_anchors ?? {}) };
            delete anchors[`out:${plantLink.toKey}`];
            return {
              ...node,
              units: node.units.map((unit) =>
                unit.discharge_node_key === plantLink.toKey
                  ? { ...unit, discharge_node_key: null }
                  : unit,
              ),
              link_anchors: anchors,
            };
          }
          return node;
        }),
      );
      setFocusedEntityKey(null);
      markDirty();
      return;
    }
    const isNode = nodes.some((node) => node.technical_key === technicalKey);
    if (isNode) {
      setNodes((current) =>
        current
          .filter((node) => node.technical_key !== technicalKey)
          .map((node) =>
            node.units?.length
              ? {
                  ...node,
                  units: node.units.map((unit) => ({
                    ...unit,
                    intake_node_key:
                      unit.intake_node_key === technicalKey
                        ? null
                        : unit.intake_node_key,
                    discharge_node_key:
                      unit.discharge_node_key === technicalKey
                        ? null
                        : unit.discharge_node_key,
                  })),
                }
              : node,
          ),
      );
      setReaches((current) =>
        current.filter(
          (reach) =>
            reach.from_node_key !== technicalKey &&
            reach.to_node_key !== technicalKey,
        ),
      );
    } else {
      setReaches((current) =>
        current.filter((reach) => reach.technical_key !== technicalKey),
      );
    }
    setFocusedEntityKey(null);
    markDirty();
  }

  return (
    <section className="workspace-view">
      {!embedded && (
        <>
          <Shortcuts projectId={scenario.project_id} scenarioId={scenario.id} />
          <Breadcrumbs>
            <Link to="/projects">Proyectos</Link>
            <span aria-hidden="true">/</span>
            <Link to={`/projects/${scenario.project_id}`}>
              {project?.name || "Proyecto"}
            </Link>
            <span aria-hidden="true">/</span>
            <Link to={`/scenarios/${scenario.id}${search}`}>
              {scenario.name}
            </Link>
            <span aria-hidden="true">/</span>
            <Link to={`/scenarios/${scenario.id}/draft${search}`}>Sistema</Link>
            <span aria-hidden="true">/</span>
            <span>Diagrama hidráulico</span>
          </Breadcrumbs>
          <header className="workspace-heading">
            <h1>Diagrama hidráulico</h1>
            <p>{scenario.name}</p>
          </header>
        </>
      )}
      <form
        className="hydraulic-editor"
        onSubmit={(event) => {
          event.preventDefault();
          saveMutation.mutate();
        }}
      >
        <div className="draft-toolbar">
          <span className="draft-status" aria-live="polite">
            Estado: {saveStatus}
          </span>
          <span>Revision {revision}</span>
          <button type="submit" disabled={saveMutation.isPending}>
            Guardar diagrama
          </button>
          <button
            type="button"
            className="secondary-action"
            onClick={() =>
              downloadDiagramConstraintInfo({
                scenarioId: scenario.id,
                scenarioName: scenario.name,
                revision,
                saved: saveStatus === "saved",
                nodes,
                reaches,
              })
            }
          >
            exportar diagram_info_constr.md
          </button>
          <button
            type="button"
            className="secondary-action"
            disabled={reloadMutation.isPending || saveMutation.isPending}
            onClick={() => reloadMutation.mutate()}
          >
            Recargar diagrama
          </button>
          <button
            type="button"
            className="secondary-action"
            disabled={validateMutation.isPending || saveMutation.isPending}
            onClick={() => validateMutation.mutate()}
          >
            Validar topologia
          </button>
          <button
            type="button"
            className="secondary-action"
            disabled={
              v3PreviewMutation.isPending ||
              saveMutation.isPending ||
              saveStatus !== "saved"
            }
            aria-expanded={v3PreviewVisible}
            aria-controls={
              v3PreviewVisible ? "hydraulic-v3-preview-panel" : undefined
            }
            onClick={() => {
              if (v3PreviewVisible) {
                setShowV3Preview(false);
              } else if (v3PreviewAvailable) {
                setShowV3Preview(true);
              } else {
                v3PreviewMutation.mutate();
              }
            }}
          >
            {v3PreviewVisible
              ? "Ocultar preview"
              : v3PreviewAvailable
                ? "Mostrar preview"
                : "Generar preview v3"}
          </button>
          <button
            type="button"
            className="secondary-action"
            disabled={
              promoteV3Mutation.isPending ||
              selectVersionMutation.isPending ||
              saveMutation.isPending ||
              saveStatus !== "saved" ||
              !validation?.ok ||
              validation.stale ||
              !validation.system_case
            }
            onClick={() => promoteV3Mutation.mutate()}
          >
            {promoteV3Mutation.isPending
              ? "Promoviendo v3"
              : "Promover version v3"}
          </button>
        </div>
        {error ? <p role="alert">{error}</p> : null}
        {promotionMessage ? <p role="status">{promotionMessage}</p> : null}
        {hydraulicVersions.length > 0 && (
          <label>
            Red activa para la ejecución
            <select
              value={activeHydraulicVersion?.id ?? ""}
              disabled={
                saveStatus !== "saved" ||
                promoteV3Mutation.isPending ||
                selectVersionMutation.isPending
              }
              onChange={(event) =>
                selectVersionMutation.mutate(Number(event.target.value))
              }
            >
              {hydraulicVersions.map((version) => (
                <option key={version.id} value={version.id}>
                  Versión {version.version_number} · #{version.id}
                </option>
              ))}
            </select>
          </label>
        )}
        {activeHydraulicVersion ? (
          <p>
            {embedded ? (
              <button
                type="button"
                className="secondary-action"
                disabled={saveStatus !== "saved"}
                onClick={onPrepare}
              >
                Preparar versión en la mesa
              </button>
            ) : (
              <Link
                className="secondary-action"
                to={
                  hasDeferredInflows
                    ? `/scenarios/${scenario.id}?section=data`
                    : `/scenario-versions/${activeHydraulicVersion.id}`
                }
              >
                {hasDeferredInflows
                  ? "Vincular series en Datos"
                  : "Preparar simulación"}
              </Link>
            )}
            {" · Versión "}
            {activeHydraulicVersion.version_number}
            {hasDeferredInflows
              ? " · Afluente pendiente"
              : " · CMg, período y resolución"}
          </p>
        ) : null}
        {validation ? (
          <section
            className="workspace-section validation-summary"
            aria-labelledby="hydraulic-validation-summary"
          >
            <h2 id="hydraulic-validation-summary">{validation.summary}</h2>
            {validation.errors.length ? (
              <ul className="resource-list">
                {validation.errors.map((issue) => (
                  <li key={`${issue.code}-${issue.entity_id}`}>
                    <button
                      type="button"
                      className="hydraulic-validation-focus"
                      onClick={() => setFocusedEntityKey(issue.technical_key)}
                      aria-label={`Enfocar ${issue.technical_key}`}
                    >
                      <strong>{issue.technical_key}</strong>
                      <p>{issue.message}</p>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {validation.warnings.length ? (
              <ul className="resource-list">
                {validation.warnings.map((issue) => (
                  <li key={`${issue.code}-${issue.entity_id}`}>
                    <strong>{issue.technical_key}</strong>
                    <p>{issue.message}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            {validation.stale ? (
              <HierarchyStaleBadges
                topologyStale={validation.topology_stale}
                parametersStale={validation.parameters_stale}
                fallbackMessage="Validacion hidraulica v3 stale"
              />
            ) : null}
            {v3PreviewVisible ? (
              <section
                id="hydraulic-v3-preview-panel"
                className="workspace-section"
                aria-labelledby="hydraulic-v3-preview"
              >
                <h2 id="hydraulic-v3-preview">Payload v3 generado</h2>
                <pre className="json-preview">
                  {prettyJson(validation.system_case)}
                </pre>
              </section>
            ) : null}
          </section>
        ) : null}
        <fieldset
          disabled={saveMutation.isPending}
          style={{
            border: 0,
            padding: 0,
            margin: 0,
            minWidth: 0,
            display: "grid",
            gap: "1rem",
          }}
        >
          <section
            className="workspace-section"
            aria-labelledby="diagram-tools"
          >
            {embedded && (
              <>
                <label>
                  Usar activo existente
                  <select
                    value={focusedEntityKey ?? ""}
                    onChange={(event) =>
                      setFocusedEntityKey(event.target.value || null)
                    }
                  >
                    <option value="">Selecciona un activo del caso</option>
                    {nodes.map((node) => (
                      <option
                        key={node.technical_key}
                        value={node.technical_key}
                      >
                        {node.display_name} · {node.technical_key}
                      </option>
                    ))}
                    {reaches.map((reach) => (
                      <option
                        key={reach.technical_key}
                        value={reach.technical_key}
                      >
                        {reach.display_name} · {reach.technical_key}
                      </option>
                    ))}
                  </select>
                </label>
                <p>
                  Seleccionar un activo conserva su identidad. Para mostrarlo en
                  un panel, usa Agregar vista; las vistas no crean activos.
                </p>
                <h3>Crear activo en el caso</h3>
              </>
            )}
            <div className="draft-section-heading">
              <h2 id="diagram-tools">Diagrama</h2>
              <div className="draft-actions">
                {(
                  ["reservoir", "junction", "plant"] as HydraulicComponentType[]
                ).map((componentType) => (
                  <button
                    key={componentType}
                    type="button"
                    onClick={() => addNode(componentType)}
                  >
                    {hydraulicComponentButtonLabels[componentType]}
                  </button>
                ))}
              </div>
            </div>
            <HydraulicDiagramCanvas
              nodes={nodes}
              reaches={reaches}
              viewport={viewport}
              updateNode={updateNode}
              updateReach={updateReach}
              connectPorts={connectPorts}
              focusEntity={setFocusedEntityKey}
              focusedEntityKey={focusedEntityKey}
            />
          </section>
          <section
            className="workspace-section"
            aria-labelledby="properties-tools"
          >
            <div className="draft-section-heading">
              <h2 id="properties-tools">Propiedades</h2>
            </div>
            <HydraulicPropertiesPanel
              nodes={nodes}
              reaches={reaches}
              focusedEntityKey={focusedEntityKey}
              deleteEntity={deleteEntity}
              updateNode={updateNode}
              updateReservoir={updateReservoir}
              updateCurve={updateCurve}
              updateInflowSeries={updateInflowSeries}
              updatePlant={updatePlant}
              addUnit={addUnit}
              updateUnit={updateUnit}
              removeUnit={removeUnit}
              updateUnitCurve={updateUnitCurve}
              updateReach={updateReach}
              availableCurves={availableCurves}
              unitCurves={unitCurves}
              availableInflowSeries={availableInflowSeries}
              availableMinimumFlowSeries={availableMinimumFlowSeries}
            />
          </section>
        </fieldset>
      </form>
    </section>
  );
}

export function HydraulicDiagramEditorView() {
  const scenarioId = useNumericParam("scenarioId");
  const scenario = useQuery({
    queryKey: scenarioQueryKey(scenarioId || 0),
    queryFn: ({ signal }) => getScenario(scenarioId || 0, signal),
    enabled: scenarioId !== null,
    retry: false,
  });
  const project = useQuery({
    queryKey: projectQueryKey(scenario.data?.project_id || 0),
    queryFn: ({ signal }) => getProject(scenario.data!.project_id, signal),
    enabled: scenario.data !== undefined,
    retry: false,
  });
  const diagram = useQuery({
    queryKey: hydraulicDiagramQueryKey(scenarioId || 0),
    queryFn: () => createHydraulicDiagram(scenarioId || 0),
    enabled: scenarioId !== null,
    retry: false,
  });

  if (scenarioId === null) {
    return <NotFoundView>El escenario solicitado no existe.</NotFoundView>;
  }
  if (scenario.isPending || diagram.isPending) {
    return <LoadingView label="Cargando diagrama hidráulico" />;
  }
  if (scenario.isError) {
    return (
      <RequestErrorView
        error={scenario.error}
        retry={() => void scenario.refetch()}
      />
    );
  }
  if (diagram.isError) {
    return (
      <RequestErrorView
        error={diagram.error}
        retry={() => void diagram.refetch()}
      />
    );
  }

  return (
    <HydraulicDiagramEditor
      key={diagram.data.revision}
      scenario={scenario.data}
      project={project.data}
      initialDiagram={diagram.data}
    />
  );
}

const INPUT_VARIANT_PRICE_SIGNAL_KEY = "price_usd_per_mwh";
const INPUT_VARIANT_PRICE_SIGNAL_KEYS = [
  "price_usd_per_mwh",
  "import_price_usd_per_mwh",
  "export_price_usd_per_mwh",
] as const;
type InputVariantRangeValidation = {
  kind: "idle" | "valid" | "incomplete_coverage" | "horizon_mismatch";
  message: string;
};

function inputVariantRequirementKey(signal: RequiredSignalStatus): string {
  return `${signal.entity_type}:${signal.entity_id}:${signal.signal_key}`;
}

function candidateSignalKeysForRequiredSignal(
  signal: RequiredSignalStatus,
): readonly string[] {
  return signal.signal_key === INPUT_VARIANT_PRICE_SIGNAL_KEY
    ? INPUT_VARIANT_PRICE_SIGNAL_KEYS
    : [signal.signal_key];
}

function bindingMatchesRequiredSignal(
  binding: CaseTimeSeriesBinding,
  signal: RequiredSignalStatus,
): boolean {
  if (binding.entity_type == null && binding.entity_id == null) {
    return (
      signal.signal_key === INPUT_VARIANT_PRICE_SIGNAL_KEY &&
      candidateSignalKeysForRequiredSignal(signal).includes(binding.signal_key)
    );
  }
  return (
    candidateSignalKeysForRequiredSignal(signal).includes(binding.signal_key) &&
    binding.entity_type === signal.entity_type &&
    binding.entity_id === signal.entity_id
  );
}

function requiredSignalSelectLabel(signal: RequiredSignalStatus): string {
  if (
    signal.entity_type === "grid" &&
    signal.signal_key === INPUT_VARIANT_PRICE_SIGNAL_KEY
  ) {
    return "Serie de precio (price_usd_per_mwh)";
  }
  return `Serie ${signal.signal_key} (${signal.entity_id})`;
}

function requiredSignalSelectId(signal: RequiredSignalStatus): string {
  return `input_variant_binding_${signal.entity_type.replaceAll(":", "_")}_${signal.entity_id}_${signal.signal_key}`;
}

function requiredSignalName(key: string): string {
  const labels: Record<string, string> = {
    price_usd_per_mwh: "Precio de compra a la red",
    import_price_usd_per_mwh: "Precio de compra a la red",
    export_price_usd_per_mwh: "Precio de venta a la red",
    load_demand_mw: "Demanda eléctrica",
    renewable_available_power_mw: "Potencia renovable disponible",
    natural_inflow_m3s: "Afluente de agua",
    minimum_flow_m3s: "Caudal mínimo",
  };
  return labels[key] ?? key;
}

function selectedPeriodsForInputVariantRange(
  set: ProjectTimeSeriesSet | undefined,
  rangeStart: string,
  rangeEnd: string,
): ProjectTimeSeriesSet["periods"] {
  if (!set) return [];
  return set.periods
    .filter(
      (period) =>
        period.timestamp_start < rangeEnd && period.timestamp_end > rangeStart,
    )
    .sort((left, right) => left.period_index - right.period_index);
}

function validateSingleInputVariantRange(
  set: ProjectTimeSeriesSet | undefined,
  rangeStart: string,
  rangeEnd: string,
): InputVariantRangeValidation {
  if (!set || rangeStart.trim() === "" || rangeEnd.trim() === "") {
    return { kind: "idle", message: "" };
  }

  const periods = selectedPeriodsForInputVariantRange(
    set,
    rangeStart,
    rangeEnd,
  );
  if (periods.length === 0) {
    return {
      kind: "incomplete_coverage",
      message: `Cobertura incompleta: set #${set.id} no tiene periodos en el rango seleccionado.`,
    };
  }

  const first = periods[0];
  if (first.timestamp_start !== rangeStart) {
    if (first.timestamp_start > rangeStart) {
      return {
        kind: "incomplete_coverage",
        message: `Cobertura incompleta: falta ${rangeStart} a ${first.timestamp_start}.`,
      };
    }
    return {
      kind: "horizon_mismatch",
      message: `Horizonte incompatible: el rango debe comenzar en limite de periodo (${first.timestamp_start}).`,
    };
  }

  const last = periods[periods.length - 1];
  if (last.timestamp_end !== rangeEnd) {
    if (last.timestamp_end < rangeEnd) {
      return {
        kind: "incomplete_coverage",
        message: `Cobertura incompleta: falta ${last.timestamp_end} a ${rangeEnd}.`,
      };
    }
    return {
      kind: "horizon_mismatch",
      message: `Horizonte incompatible: el rango debe terminar en limite de periodo (${last.timestamp_end}).`,
    };
  }

  for (let index = 1; index < periods.length; index += 1) {
    const previous = periods[index - 1];
    const current = periods[index];
    if (previous.timestamp_end !== current.timestamp_start) {
      if (previous.timestamp_end < current.timestamp_start) {
        return {
          kind: "incomplete_coverage",
          message: `Cobertura incompleta: falta ${previous.timestamp_end} a ${current.timestamp_start}.`,
        };
      }
      return {
        kind: "horizon_mismatch",
        message: `Horizonte incompatible: periodos solapados cerca de ${current.timestamp_start}.`,
      };
    }
  }

  return { kind: "valid", message: "Rango valido para correr." };
}

function validateInputVariantRange(
  sets: ProjectTimeSeriesSet[],
  rangeStart: string,
  rangeEnd: string,
): InputVariantRangeValidation {
  if (sets.length === 0 || rangeStart.trim() === "" || rangeEnd.trim() === "") {
    return { kind: "idle", message: "" };
  }

  const referenceSet = sets[0];
  const referenceValidation = validateSingleInputVariantRange(
    referenceSet,
    rangeStart,
    rangeEnd,
  );
  if (referenceValidation.kind !== "valid") {
    return referenceValidation;
  }
  const referencePeriods = selectedPeriodsForInputVariantRange(
    referenceSet,
    rangeStart,
    rangeEnd,
  );

  for (const set of sets.slice(1)) {
    const setValidation = validateSingleInputVariantRange(
      set,
      rangeStart,
      rangeEnd,
    );
    if (setValidation.kind !== "valid") {
      return {
        kind: setValidation.kind,
        message: `Set #${set.id}: ${setValidation.message}`,
      };
    }
    const periods = selectedPeriodsForInputVariantRange(
      set,
      rangeStart,
      rangeEnd,
    );
    if (periods.length !== referencePeriods.length) {
      return {
        kind: "horizon_mismatch",
        message: `Horizonte incompatible: set #${set.id} no coincide con set #${referenceSet.id}; no hay resampling implicito.`,
      };
    }
    for (let index = 0; index < referencePeriods.length; index += 1) {
      const referencePeriod = referencePeriods[index];
      const period = periods[index];
      if (period.timestamp_start !== referencePeriod.timestamp_start) {
        return {
          kind: "horizon_mismatch",
          message: `Horizonte incompatible: set #${set.id} no coincide con set #${referenceSet.id} en ${referencePeriod.timestamp_start}.`,
        };
      }
      if (period.duration_hours !== referencePeriod.duration_hours) {
        return {
          kind: "horizon_mismatch",
          message: `Horizonte incompatible: set #${set.id} tiene distinta duracion en ${referencePeriod.timestamp_start}.`,
        };
      }
    }
  }

  return { kind: "valid", message: "Rango valido para correr." };
}

function resolveRequiredSignalBindingKey(
  signal: RequiredSignalStatus,
  set: ProjectTimeSeriesSet | undefined,
): string {
  if (!set) {
    return signal.signal_key;
  }
  const candidateSignalKeys = candidateSignalKeysForRequiredSignal(signal);
  const matchingSignal = set.signals.find(
    (setSignal: ProjectTimeSeriesSetSignal) =>
      candidateSignalKeys.includes(setSignal.signal_key),
  );
  return matchingSignal?.signal_key ?? signal.signal_key;
}

function buildRequiredSignalBindingPayload(
  signal: RequiredSignalStatus,
  timeSeriesSetId: number,
  set: ProjectTimeSeriesSet | undefined,
): Parameters<typeof bindCaseTimeSeries>[2] {
  if (
    signal.entity_type === "grid" &&
    signal.signal_key === INPUT_VARIANT_PRICE_SIGNAL_KEY
  ) {
    return {
      signal_key: resolveRequiredSignalBindingKey(signal, set),
      time_series_set_id: timeSeriesSetId,
    };
  }
  return {
    signal_key: resolveRequiredSignalBindingKey(signal, set),
    entity_type: signal.entity_type,
    entity_id: signal.entity_id,
    time_series_set_id: timeSeriesSetId,
  };
}

function CaseInputVariantBindingEditor({
  scenarioId,
  projectId,
  variantDetail,
  timeSeriesSets,
  preparationCurrent,
  canonicalCatalogRead,
}: {
  scenarioId: number;
  projectId: number;
  variantDetail: CaseInputVariantDetail;
  timeSeriesSets: ProjectTimeSeriesSetSummary[];
  preparationCurrent: boolean;
  canonicalCatalogRead: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const preparation = variantDetail.preparation;
  const protectedSources = preparation?.binding_mode === "protected";
  const excel = preparation?.excel_inputs;
  const savedSources = protectedSources || !!excel;
  const requiredSignals =
    preparation?.required_signals ?? variantDetail.required_signals ?? [];
  const [selectedSetIds, setSelectedSetIds] = useState<
    Record<string, number | "">
  >(() =>
    Object.fromEntries(
      requiredSignals.map((signal: RequiredSignalStatus) => {
        const matchedBinding = variantDetail.bindings.find(
          (binding: CaseTimeSeriesBinding) =>
            bindingMatchesRequiredSignal(binding, signal),
        );
        return [
          inputVariantRequirementKey(signal),
          matchedBinding?.time_series_set_id ?? "",
        ];
      }),
    ),
  );
  const priceSignal = requiredSignals.find(
    (signal: RequiredSignalStatus) =>
      signal.entity_type === "grid" &&
      signal.signal_key === INPUT_VARIANT_PRICE_SIGNAL_KEY,
  );
  const selectedPriceSetId = priceSignal
    ? selectedSetIds[inputVariantRequirementKey(priceSignal)]
    : "";
  const [rangeStartDraft, setRangeStartDraft] = useState<string | null>(null);
  const [rangeEndDraft, setRangeEndDraft] = useState<string | null>(null);
  const [confirmedSetIds, setConfirmedSetIds] = useState(selectedSetIds);
  const publicBindingSnapshot = JSON.stringify(variantDetail.bindings);
  const [confirmedBindingSnapshot, setConfirmedBindingSnapshot] = useState(
    publicBindingSnapshot,
  );
  const effectiveConfirmedSetIds =
    publicBindingSnapshot === confirmedBindingSnapshot
      ? confirmedSetIds
      : Object.fromEntries(
          requiredSignals.map((signal) => [
            inputVariantRequirementKey(signal),
            variantDetail.bindings.find((binding) =>
              bindingMatchesRequiredSignal(binding, signal),
            )?.time_series_set_id ?? "",
          ]),
        );
  const [reviewedSelection, setReviewedSelection] = useState("");
  const [uncertainSubmission, setUncertainSubmission] = useState(false);
  const [historyOpened, setHistoryOpened] = useState(false);
  const submissionLock = useRef(false);
  const saveProgress = useRef({ accepted: 0, total: 0 });

  const selectedSetIdList = Array.from(
    new Set(
      Object.values(selectedSetIds).filter(
        (value): value is number => typeof value === "number",
      ),
    ),
  ).sort((left, right) => left - right);
  const selectedSetDetailsQuery = useQuery({
    queryKey: [
      "case-input-variant-set-details",
      projectId,
      ...selectedSetIdList,
    ] as const,
    queryFn: async ({ signal }) =>
      Promise.all(
        selectedSetIdList.map((timeSeriesSetId) =>
          getProjectTimeSeriesSet(projectId, timeSeriesSetId, signal),
        ),
      ),
    enabled: !savedSources && selectedSetIdList.length > 0,
    retry: false,
  });
  const selectedSetDetailsById = new Map(
    (selectedSetDetailsQuery.data || []).map((set) => [set.id, set]),
  );
  const orderedSelectedSets = requiredSignals
    .map((signal: RequiredSignalStatus) => {
      const selectedSetId = selectedSetIds[inputVariantRequirementKey(signal)];
      return typeof selectedSetId === "number"
        ? selectedSetDetailsById.get(selectedSetId)
        : undefined;
    })
    .filter((set): set is ProjectTimeSeriesSet => set !== undefined);

  const rangeStart =
    rangeStartDraft ??
    preparation?.available_coverage?.start ??
    orderedSelectedSets[0]?.horizon.start ??
    "";
  const rangeEnd =
    rangeEndDraft ??
    preparation?.available_coverage?.end ??
    orderedSelectedSets[0]?.horizon.end ??
    "";
  const periodParts = (value: string) =>
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)(Z|[+-]\d{2}:\d{2})?$/.exec(
      value,
    );
  const startParts = periodParts(rangeStart);
  const endParts = periodParts(rangeEnd);
  const durationHours =
    startParts && endParts
      ? (Date.parse(`${endParts[1]}${endParts[2] || "Z"}`) -
          Date.parse(`${startParts[1]}${startParts[2] || "Z"}`)) /
        3_600_000
      : NaN;
  const zones = [
    ...new Set(
      excel
        ? [excel.timezone]
        : protectedSources
          ? preparation.sources.map((source) => source.timezone)
          : orderedSelectedSets.map((source) => source.timezone),
    ),
  ];
  const validRangeInput =
    !!startParts &&
    !!endParts &&
    (!excel || (!!startParts[2] && !!endParts[2])) &&
    Number.isFinite(durationHours) &&
    durationHours > 0;
  const rangeValidation: InputVariantRangeValidation =
    rangeStart && rangeEnd && !validRangeInput
      ? {
          kind: "horizon_mismatch",
          message: "Revisa las fechas y los offsets del período.",
        }
      : savedSources
        ? validRangeInput
          ? {
              kind: "valid",
              message:
                "Revisa la preparación para comprobar la cobertura exacta.",
            }
          : { kind: "idle", message: "Indica el período que quieres ejecutar." }
        : validateInputVariantRange(orderedSelectedSets, rangeStart, rangeEnd);
  const allRequiredSignalsSelected = requiredSignals.every(
    (signal: RequiredSignalStatus) =>
      savedSources
        ? signal.bound
        : typeof selectedSetIds[inputVariantRequirementKey(signal)] ===
          "number",
  );
  const isStale = protectedSources
    ? preparation.sources.some(
        (source) => !["valid_current", "valid_pinned"].includes(source.state),
      )
    : variantDetail.staleness.stale;
  const selectionKey = JSON.stringify([
    selectedSetIds,
    rangeStart,
    rangeEnd,
    publicBindingSnapshot,
    selectedSetDetailsQuery.data?.map((source) => [
      source.id,
      source.content_hash,
    ]),
    preparation?.bindings_revision,
    preparation?.sources,
  ]);
  const sourcesConfirmed =
    savedSources ||
    JSON.stringify(selectedSetIds) === JSON.stringify(effectiveConfirmedSetIds);
  const hasConfirmedSources =
    preparation?.binding_mode === "legacy" &&
    requiredSignals.length > 0 &&
    allRequiredSignalsSelected &&
    sourcesConfirmed;
  const canRun =
    preparationCurrent &&
    (savedSources ||
      (!selectedSetDetailsQuery.isError &&
        !selectedSetDetailsQuery.isFetching)) &&
    !uncertainSubmission &&
    preparation?.model_status === "available" &&
    sourcesConfirmed &&
    reviewedSelection === selectionKey &&
    allRequiredSignalsSelected &&
    rangeStart.trim() !== "" &&
    rangeEnd.trim() !== "" &&
    rangeValidation.kind === "valid" &&
    !isStale;

  const revalidateMutation = useMutation({
    onMutate: () => setError(""),
    mutationFn: async () => {
      if (excel && preparation) {
        const hydraulic =
          preparation.model_contract === "bess_system_dispatch.v3";
        const path = `/api/scenarios/${scenarioId}/mesa/${hydraulic ? "hydraulic-execution" : "execution"}`;
        const request = {
          case_id: variantDetail.variant.case_id,
          variant_id: variantDetail.variant.id,
          variant_revision_id: preparation.bindings_revision,
          range_start: rangeStart,
          range_end: rangeEnd,
          resolution_hours: excel.resolution_minutes / 60,
          ...(hydraulic ? {} : { timezone: excel.timezone }),
        };
        const preview = await postJsonWithCsrf<{ preparation_hash: string }>(
          path + "/preview",
          request,
        );
        return {
          selectionKey,
          excelRun: {
            path: path + "/runs",
            request: {
              ...request,
              expected_preparation_hash: preview.preparation_hash,
              idempotency_key: crypto.randomUUID(),
            },
          },
        };
      }
      await validateCaseInputVariant(scenarioId, variantDetail.variant.id, {
        ...(protectedSources
          ? { expected_bindings_revision: preparation.bindings_revision }
          : {}),
        range_start: rangeStart,
        range_end: rangeEnd,
      });
      return { selectionKey, excelRun: null };
    },
    onSuccess: async (review) => {
      setError("");
      await queryClient.invalidateQueries(
        {
          queryKey: caseInputVariantsQueryKey(scenarioId),
        },
        { throwOnError: true },
      );
      setReviewedSelection(review.selectionKey);
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  const saveSourcesMutation = useMutation({
    retry: false,
    onMutate: () => setError(""),
    mutationFn: async () => {
      let expectedVariantRevision = variantDetail.variant.current_revision_id;
      saveProgress.current = {
        accepted: 0,
        total: requiredSignals.filter(
          (signal) =>
            selectedSetIds[inputVariantRequirementKey(signal)] !==
            effectiveConfirmedSetIds[inputVariantRequirementKey(signal)],
        ).length,
      };
      for (const signal of requiredSignals) {
        const selectedSetId =
          selectedSetIds[inputVariantRequirementKey(signal)];
        if (typeof selectedSetId !== "number") {
          throw new Error(`Falta vincular ${signal.signal_key}.`);
        }
        if (
          effectiveConfirmedSetIds[inputVariantRequirementKey(signal)] ===
          selectedSetId
        )
          continue;
        const receipt = await bindCaseTimeSeries(
          scenarioId,
          variantDetail.variant.id,
          {
            expected_variant_revision_id: expectedVariantRevision,
            ...buildRequiredSignalBindingPayload(
              signal,
              selectedSetId,
              selectedSetDetailsById.get(selectedSetId),
            ),
          },
        );
        expectedVariantRevision =
          receipt.variant_revision_id ?? expectedVariantRevision;
        saveProgress.current.accepted += 1;
        setConfirmedSetIds((current) => ({
          ...current,
          [inputVariantRequirementKey(signal)]: selectedSetId,
        }));
      }
    },
    onSuccess: async () => {
      setConfirmedSetIds(selectedSetIds);
      setReviewedSelection("");
      setError("");
      await queryClient.invalidateQueries({
        queryKey: caseInputVariantsQueryKey(scenarioId),
      });
      const refreshed = queryClient.getQueryData<
        Awaited<ReturnType<typeof listCaseInputVariants>>
      >(caseInputVariantsQueryKey(scenarioId));
      const bindings = refreshed?.variants.find(
        (entry) => entry.variant.id === variantDetail.variant.id,
      )?.bindings;
      if (bindings) setConfirmedBindingSnapshot(JSON.stringify(bindings));
    },
    onError: async (mutationError) => {
      setReviewedSelection("");
      setError(
        `Confirmación incompleta: ${saveProgress.current.accepted} de ${saveProgress.current.total} cambios aceptados. ${errorMessage(mutationError)}. Consulta el estado actualizado antes de reintentar; el último envío puede no haberse confirmado.`,
      );
      await queryClient.invalidateQueries({
        queryKey: caseInputVariantsQueryKey(scenarioId),
      });
    },
  });

  const runMutation = useMutation({
    retry: false,
    onMutate: () => setError(""),
    mutationFn: () => {
      if (excel) {
        const reviewed = revalidateMutation.data?.excelRun;
        if (!reviewed || revalidateMutation.data?.selectionKey !== selectionKey)
          throw new Error(
            "Revisa la preparación para el período seleccionado.",
          );
        return postJsonWithCsrf<ScenarioRun>(reviewed.path, reviewed.request);
      }
      return runCaseInputVariant(scenarioId, variantDetail.variant.id, {
        ...(protectedSources
          ? { expected_bindings_revision: preparation.bindings_revision }
          : {}),
        range_start: rangeStart,
        range_end: rangeEnd,
      });
    },
    onSuccess: (run) => {
      setError("");
      queryClient.setQueryData<ScenarioRun>(runQueryKey(run.id), run);
      void queryClient.invalidateQueries({
        queryKey: caseInputVariantsQueryKey(scenarioId),
      });
      void queryClient.invalidateQueries({
        queryKey: scenarioRunsQueryKey(scenarioId),
      });
      navigate(`/runs/${run.id}`);
    },
    onError: (mutationError) => {
      setReviewedSelection("");
      const uncertain =
        !(mutationError instanceof ApiError) ||
        mutationError.status >= 500 ||
        mutationError.status === 408;
      setUncertainSubmission(uncertain);
      submissionLock.current = uncertain;
      setError(
        uncertain
          ? "No pudimos confirmar el envío. La ejecución puede haber sido aceptada; consulta el historial antes de preparar otro intento."
          : errorMessage(mutationError),
      );
      void queryClient.invalidateQueries({
        queryKey: scenarioRunsQueryKey(scenarioId),
      });
      void queryClient.invalidateQueries({
        queryKey: caseInputVariantsQueryKey(scenarioId),
      });
    },
  });

  const pendingMessage = saveSourcesMutation.isPending
    ? "Guardando las fuentes seleccionadas…"
    : revalidateMutation.isPending
      ? "Comprobando los datos del período seleccionado…"
      : runMutation.isPending
        ? "Esperando la confirmación del envío…"
        : "";
  const preparing =
    !preparationCurrent ||
    saveSourcesMutation.isPending ||
    revalidateMutation.isPending ||
    runMutation.isPending;
  const resultMessage = canRun
    ? "Preparado para ejecutar este período"
    : hasConfirmedSources && saveSourcesMutation.isSuccess
      ? "Fuentes confirmadas. Revisa la preparación antes de ejecutar."
      : "";

  return (
    <>
      {!preparation ? (
        <p role="alert">
          No pudimos comprobar la preparación. Actualiza la consulta antes de
          continuar.
        </p>
      ) : preparation.model_status !== "available" ? (
        <div role="alert">
          <p>Falta definir o corregir el modelo.</p>
          <Link to={`/scenarios/${scenarioId}/draft?section=data`}>
            Corregir modelo
          </Link>{" "}
          ·{" "}
          <Link to={`/scenarios/${scenarioId}/hydraulic-diagram`}>
            Revisar modelo hidráulico
          </Link>
        </div>
      ) : null}
      {!allRequiredSignalsSelected ? (
        <p>Faltan datos para los componentes indicados abajo.</p>
      ) : !sourcesConfirmed ? (
        <p>Hay fuentes seleccionadas sin confirmar.</p>
      ) : !canRun && !isStale ? (
        <p>
          Revisa la preparación de la variante{" "}
          {variantDetail.variant.display_name} para este período.
        </p>
      ) : null}
      {!savedSources && selectedSetDetailsQuery.isError ? (
        <div role="alert">
          <p>No pudimos consultar las fuentes seleccionadas.</p>
          <button
            type="button"
            onClick={() => void selectedSetDetailsQuery.refetch()}
          >
            Reintentar consulta de fuentes
          </button>
        </div>
      ) : null}
      {protectedSources && !canonicalCatalogRead ? (
        <p role="alert">
          La edición de estas fuentes aún no está habilitada para tu cuenta.
        </p>
      ) : null}
      {preparation?.sources?.length ? (
        <ul aria-label="Fuentes confirmadas">
          {preparation.sources.map((source, index) => (
            <li key={source.binding_id ?? index}>
              {source.name} · revisión {source.revision_number} ·{" "}
              {source.timezone}
              {protectedSources &&
              canonicalCatalogRead &&
              source.linkable_object_id ? (
                <>
                  {" "}
                  ·{" "}
                  <Link
                    to={objectJourneyPath({
                      projectId,
                      linkableObjectId: source.linkable_object_id,
                      intent: "use_revision",
                      bindingRoleKey: source.binding_role_key,
                      scenarioId,
                      variantId: variantDetail.variant.id,
                      returnTo: `/scenarios/${scenarioId}?section=data&variant=${variantDetail.variant.id}`,
                    })}
                  >
                    Revisar fuente {source.name}
                  </Link>
                </>
              ) : !protectedSources ? (
                <>
                  {" "}
                  ·{" "}
                  <Link
                    to={`/projects/${projectId}/time-series-sets/${source.time_series_set_id}`}
                  >
                    Ver fuente {source.name}
                  </Link>
                </>
              ) : null}
              {!["confirmed", "valid_current", "valid_pinned"].includes(
                source.state,
              ) ? (
                <strong> · Requiere revisión</strong>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {isStale ? (
        <div className="stale-banner" role="alert">
          <p>Variante desactualizada: revalida antes de correr.</p>
          <ul aria-label="Motivos de desactualizacion">
            {variantDetail.staleness.reasons.map(
              (reason: VariantStalenessReason, index: number) => (
                <li
                  key={`${reason.dependency_type}:${reason.dependency_id ?? ""}:${index}`}
                >
                  {reason.detail}
                  {reason.dependency_type.startsWith("time_series_set") &&
                  /^\d+$/.test(reason.dependency_id ?? "") ? (
                    <>
                      {" "}
                      ·{" "}
                      <Link
                        to={`/projects/${projectId}/time-series-sets/${reason.dependency_id}`}
                      >
                        Revisar fuente
                      </Link>
                    </>
                  ) : (
                    <>
                      {" "}
                      ·{" "}
                      <Link to={`/scenarios/${scenarioId}/draft?section=data`}>
                        Revisar modelo
                      </Link>{" "}
                      ·{" "}
                      <Link to={`/scenarios/${scenarioId}/hydraulic-diagram`}>
                        Revisar hidráulica
                      </Link>
                    </>
                  )}
                </li>
              ),
            )}
          </ul>
        </div>
      ) : null}
      {priceSignal && !savedSources ? (
        <p className="source-note">
          {typeof selectedPriceSetId === "number"
            ? `${sourcesConfirmed ? "Precio vinculado" : "Precio seleccionado"}: set #${selectedPriceSetId}.`
            : "Aún no hay una serie de precio vinculada."}
        </p>
      ) : null}
      {!savedSources &&
      canonicalCatalogRead &&
      requiredSignals.some((signal) => signal.linkable_object_id) ? (
        <p>
          Puedes elegir una fuente del catálogo genérico para cada componente.
          Primero asóciala al objeto y después usa su revisión en esta variante.
        </p>
      ) : null}
      <ul aria-label="Señales requeridas">
        {requiredSignals.map((signal: RequiredSignalStatus) => {
          const source = preparation?.sources?.find(
            (entry) =>
              candidateSignalKeysForRequiredSignal(signal).includes(
                entry.signal_key ?? "",
              ) &&
              ((entry.entity_type == null && entry.entity_id == null) ||
                (entry.entity_type === signal.entity_type &&
                  entry.entity_id === signal.entity_id)),
          );
          return (
            <li
              key={`${signal.entity_type}:${signal.entity_id}:${signal.signal_key}`}
            >
              <span>
                <strong>{requiredSignalName(signal.signal_key)}</strong>
                {" · "}
                <span>
                  {excel
                    ? `${signal.signal_key} (${signal.entity_id}) · ${signal.bound ? "Columna importada desde Excel" : "Falta esta columna en el Excel"}`
                    : signal.bound
                      ? `${signal.signal_key} (${signal.entity_id}): vinculada (set #${signal.time_series_set_id})`
                      : `${signal.signal_key} (${signal.entity_id}): falta vincular`}
                </span>
              </span>
              {source && (
                <span className="object-summary-secondary">
                  {source.name} · revisión {source.revision_number} ·{" "}
                  {source.state === "stale"
                    ? "Obsoleta: revisar"
                    : source.state === "invalid"
                      ? "Inválida: corregir"
                      : ["valid_current", "valid_pinned", "confirmed"].includes(
                            source.state,
                          )
                        ? "Revisión fijada"
                        : source.state}
                </span>
              )}
              {!signal.bound && protectedSources && canonicalCatalogRead ? (
                signal.linkable_object_id ? (
                  <>
                    {" "}
                    ·{" "}
                    <Link
                      to={objectJourneyPath({
                        projectId,
                        linkableObjectId: signal.linkable_object_id,
                        intent: "use_revision",
                        bindingRoleKey: signal.binding_role_key,
                        scenarioId,
                        variantId: variantDetail.variant.id,
                        returnTo: `/scenarios/${scenarioId}?section=data&variant=${variantDetail.variant.id}`,
                      })}
                    >
                      Corregir {signal.signal_key} ({signal.entity_id})
                    </Link>
                  </>
                ) : (
                  <>
                    {" "}
                    ·{" "}
                    <Link to={`/scenarios/${scenarioId}/draft?section=data`}>
                      Revisar el componente en el modelo
                    </Link>
                  </>
                )
              ) : null}
              {!excel && canonicalCatalogRead && signal.linkable_object_id ? (
                <>
                  {" · "}
                  <Link
                    to={`/projects/${projectId}/linkable-objects/${signal.linkable_object_id}/time-series?${new URLSearchParams(
                      {
                        scenario_id: String(scenarioId),
                        variant_id: String(variantDetail.variant.id),
                        return_to: `/scenarios/${scenarioId}?section=data&variant=${variantDetail.variant.id}`,
                      },
                    )}`}
                  >
                    {protectedSources
                      ? `Ver fuentes del componente ${signal.entity_id}`
                      : `Elegir fuente del catálogo genérico para ${signal.entity_id}`}
                  </Link>
                </>
              ) : null}
              {!signal.bound &&
              !savedSources &&
              (timeSeriesSets.length > 0 ||
                !canonicalCatalogRead ||
                !signal.linkable_object_id) ? (
                <>
                  {" "}
                  ·{" "}
                  <a
                    href={`#${requiredSignalSelectId(signal)}`}
                    onClick={(event) => {
                      event.preventDefault();
                      document
                        .getElementById(requiredSignalSelectId(signal))
                        ?.focus();
                    }}
                  >
                    Corregir {signal.signal_key} ({signal.entity_id})
                  </a>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
      {!savedSources &&
        requiredSignals
          .filter(
            (signal: RequiredSignalStatus) =>
              timeSeriesSets.length > 0 ||
              !canonicalCatalogRead ||
              !signal.linkable_object_id,
          )
          .map((signal: RequiredSignalStatus) => (
            <div
              className="field-row"
              key={`binding-select:${inputVariantRequirementKey(signal)}`}
            >
              <label htmlFor={requiredSignalSelectId(signal)}>
                {requiredSignalSelectLabel(signal)}
              </label>
              <select
                id={requiredSignalSelectId(signal)}
                disabled={preparing || preparation?.binding_mode !== "legacy"}
                value={selectedSetIds[inputVariantRequirementKey(signal)] ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  setError("");
                  setRangeStartDraft(rangeStart || null);
                  setRangeEndDraft(rangeEnd || null);
                  setReviewedSelection("");
                  setSelectedSetIds((current) => ({
                    ...current,
                    [inputVariantRequirementKey(signal)]:
                      value === "" ? "" : Number(value),
                  }));
                }}
              >
                <option value="">Selecciona una serie</option>
                {timeSeriesSets.map((set: ProjectTimeSeriesSetSummary) => (
                  <option key={`${signal.entity_id}:${set.id}`} value={set.id}>
                    {set.name} - {set.version_label}
                  </option>
                ))}
              </select>
            </div>
          ))}
      <fieldset className="variant-period" disabled={preparing}>
        <legend>Período de ejecución</legend>
        <p>
          Zona de las fuentes: {zones.join(", ") || "selecciona una fuente"}.
          Inicio incluido, fin excluido.
        </p>
        <div className="variant-period-grid">
          {(
            [
              ["start", "Inicio", rangeStart, startParts, setRangeStartDraft],
              ["end", "Fin", rangeEnd, endParts, setRangeEndDraft],
            ] as const
          ).map(([key, label, value, parts, change]) => (
            <div key={key} className="variant-time-boundary">
              <div className="field-row">
                <label htmlFor={`period-${key}`}>{label} del período</label>
                <input
                  id={`period-${key}`}
                  type="datetime-local"
                  step="1"
                  value={parts?.[1] ?? ""}
                  onChange={(event) => {
                    const local = event.target.value;
                    change(
                      local
                        ? `${local.length === 16 ? `${local}:00` : local}${parts?.[2] ?? ""}`
                        : "",
                    );
                    setReviewedSelection("");
                  }}
                />
              </div>
              <div className="field-row">
                <label htmlFor={`offset-${key}`}>
                  Offset de {key === "start" ? "inicio" : "fin"}
                </label>
                <input
                  id={`offset-${key}`}
                  type="text"
                  value={parts?.[2] ?? ""}
                  placeholder="Zona de la fuente"
                  aria-describedby="period-offset-help"
                  onChange={(event) => {
                    change(`${parts?.[1] ?? value}${event.target.value}`);
                    setReviewedSelection("");
                  }}
                />
              </div>
            </div>
          ))}
        </div>
        <p id="period-offset-help">
          {excel
            ? `Conserva los offsets del período importado o indica los que correspondan a ${excel.timezone}.`
            : "Conserva el offset de los datos (por ejemplo, -03:00 o Z). Si el origen no incluye offset, se usa la zona indicada por la fuente. No se convierten horarios automáticamente."}
        </p>
        {rangeStart && rangeEnd ? (
          <p className="source-note">
            [{rangeStart}, {rangeEnd})
          </p>
        ) : null}
        {Number.isFinite(durationHours) && durationHours > 0 ? (
          <p>Duración: {durationHours} horas</p>
        ) : null}
        {preparation?.available_coverage && sourcesConfirmed ? (
          <div>
            <p>
              {excel
                ? "Período importado desde Excel"
                : "Cobertura común comprobada"}
              : [{preparation.available_coverage.start},{" "}
              {preparation.available_coverage.end})
            </p>
            <button
              type="button"
              onClick={() => {
                setRangeStartDraft(preparation.available_coverage!.start);
                setRangeEndDraft(preparation.available_coverage!.end);
                setReviewedSelection("");
              }}
            >
              Usar cobertura disponible
            </button>
          </div>
        ) : (
          <p>La revisión comprueba huecos y resolución de todas las fuentes.</p>
        )}
        <details>
          <summary>Entrada ISO avanzada</summary>
          <div className="field-row">
            <label htmlFor="input_variant_range_start">Inicio de rango</label>
            <input
              id="input_variant_range_start"
              type="text"
              value={rangeStart}
              onChange={(event) => {
                setRangeStartDraft(event.target.value);
                setReviewedSelection("");
              }}
              placeholder="2026-01-01T00:00:00-03:00"
            />
          </div>
          <div className="field-row">
            <label htmlFor="input_variant_range_end">Fin de rango</label>
            <input
              id="input_variant_range_end"
              type="text"
              value={rangeEnd}
              onChange={(event) => {
                setRangeEndDraft(event.target.value);
                setReviewedSelection("");
              }}
              placeholder="2026-01-02T00:00:00-03:00"
            />
          </div>
        </details>
      </fieldset>
      {rangeValidation.message ? (
        <p role={rangeValidation.kind === "valid" ? "status" : "alert"}>
          {rangeValidation.message}
        </p>
      ) : null}
      <div className="inline-actions variant-actions">
        {excel && (
          <span>Fuentes del Excel importadas · {excel.count} intervalos</span>
        )}
        {!savedSources && (
          <button
            type="button"
            aria-busy={saveSourcesMutation.isPending}
            disabled={
              !allRequiredSignalsSelected ||
              sourcesConfirmed ||
              preparing ||
              preparation?.binding_mode !== "legacy" ||
              selectedSetDetailsQuery.isFetching ||
              selectedSetDetailsQuery.isError
            }
            onClick={() => saveSourcesMutation.mutate()}
          >
            {saveSourcesMutation.isPending
              ? "Confirmando fuentes…"
              : hasConfirmedSources
                ? "Fuentes confirmadas"
                : "Confirmar fuentes"}
          </button>
        )}
        <button
          type="button"
          aria-busy={revalidateMutation.isPending}
          disabled={
            preparation?.model_status !== "available" ||
            !sourcesConfirmed ||
            !allRequiredSignalsSelected ||
            rangeValidation.kind !== "valid" ||
            preparing ||
            uncertainSubmission ||
            (!savedSources &&
              (selectedSetDetailsQuery.isError ||
                selectedSetDetailsQuery.isFetching))
          }
          onClick={() => {
            setReviewedSelection("");
            revalidateMutation.mutate();
          }}
        >
          {revalidateMutation.isPending
            ? "Revisando preparación…"
            : "Revisar preparación"}
        </button>
        <button
          type="button"
          aria-busy={runMutation.isPending}
          disabled={!canRun || preparing}
          onClick={() => {
            if (canRun && !runMutation.isPending && !submissionLock.current) {
              submissionLock.current = true;
              runMutation.mutate();
            }
          }}
        >
          {runMutation.isPending ? "Enviando ejecución…" : "Ejecutar variante"}
        </button>
      </div>
      <div
        role="status"
        aria-label="Estado de las acciones de la variante"
        className="variant-action-status"
      >
        {!error && (pendingMessage || resultMessage) && (
          <p>
            {!pendingMessage && <span aria-hidden="true">✓ </span>}
            <span>{pendingMessage || resultMessage}</span>
          </p>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {uncertainSubmission && (
        <div>
          <Link to="?section=runs" onClick={() => setHistoryOpened(true)}>
            Consultar historial de ejecuciones
          </Link>
          {historyOpened && (
            <button
              type="button"
              onClick={() => {
                setUncertainSubmission(false);
                submissionLock.current = false;
                setError("");
                setReviewedSelection("");
              }}
            >
              Ya consulté el historial: preparar otro intento
            </button>
          )}
        </div>
      )}
    </>
  );
}

function CaseInputVariantPanel({
  scenarioId,
  projectId,
  canonicalCatalogRead,
}: {
  scenarioId: number;
  projectId: number;
  canonicalCatalogRead: boolean;
}) {
  const queryClient = useQueryClient();
  const [variantParams, setVariantParams] = useSearchParams();
  const rawVariantId = variantParams.get("variant") ?? "";
  const returnVariantId =
    /^[1-9]\d*$/.test(rawVariantId) &&
    Number.isSafeInteger(Number(rawVariantId))
      ? Number(rawVariantId)
      : null;
  const [cloneError, setCloneError] = useState("");
  const [cloneName, setCloneName] = useState("");
  const [ruleRemap, setRuleRemap] = useState<{
    variantId: number;
    objects: {
      object_id: number;
      display_name: string;
      candidates: { id: number; display_name: string }[];
    }[];
    selection: Record<string, number>;
  }>();

  const variantQuery = useQuery({
    queryKey: caseInputVariantsQueryKey(scenarioId),
    queryFn: ({ signal }) => listCaseInputVariants(scenarioId, signal),
    retry: false,
  });
  const selectedVariantId = resolveSelectedInputVariantId(
    returnVariantId,
    variantQuery.data?.variants ?? [],
    variantQuery.data?.default_variant_id ?? null,
  );
  const activeVariantDetail =
    variantQuery.data?.variants.find(
      (entry: CaseInputVariantDetail) => entry.variant.id === selectedVariantId,
    ) ?? variantQuery.data?.variants[0];
  const activeVariant = activeVariantDetail?.variant;
  const currentRemap =
    ruleRemap?.variantId === activeVariant?.id ? ruleRemap : undefined;
  const needsLegacyCatalog =
    activeVariantDetail?.preparation?.binding_mode === "legacy" ||
    !activeVariantDetail?.preparation;
  const timeSeriesSetsQuery = useQuery({
    queryKey: timeSeriesCatalogQueryKey(projectId),
    queryFn: ({ signal }) => listProjectTimeSeriesSets(projectId, signal),
    enabled: variantQuery.isSuccess && needsLegacyCatalog,
    retry: false,
  });

  function selectCreatedVariant(variantId: number) {
    const nextParams = new URLSearchParams(variantParams);
    nextParams.set("variant", String(variantId));
    setVariantParams(nextParams);
    void queryClient.invalidateQueries({
      queryKey: caseInputVariantsQueryKey(scenarioId),
    });
    void queryClient.invalidateQueries({
      queryKey: ["mesa-variants", scenarioId],
    });
  }

  const cloneMutation = useMutation({
    mutationFn: async () => {
      if (!activeVariant) throw new Error("No hay una variante activa.");
      return cloneCaseInputVariant(scenarioId, activeVariant.id, {
        display_name: cloneName.trim(),
        ...(currentRemap ? { rule_object_map: currentRemap.selection } : {}),
      });
    },
    onSuccess: (variant) => {
      setCloneName("");
      setCloneError("");
      setRuleRemap(undefined);
      selectCreatedVariant(variant.id);
    },
    onError: (mutationError) => {
      const detail =
        mutationError instanceof ApiError
          ? (mutationError.details as {
              code?: string;
              message?: string;
              objects?: NonNullable<typeof ruleRemap>["objects"];
            })
          : undefined;
      if (
        activeVariant &&
        detail?.code === "RULE_REMAP_REQUIRED" &&
        detail.objects
      ) {
        setCloneError(detail.message ?? "Elige los destinos de las reglas.");
        const missing = detail.objects;
        setRuleRemap({
          variantId: activeVariant.id,
          objects: [
            ...(currentRemap?.objects ?? []).filter(
              (o) => !missing.some((m) => m.object_id === o.object_id),
            ),
            ...missing,
          ],
          selection: Object.fromEntries(
            Object.entries(currentRemap?.selection ?? {}).filter(
              ([key]) => !missing.some((m) => m.object_id === Number(key)),
            ),
          ),
        });
      } else setCloneError(errorMessage(mutationError));
    },
  });

  if (
    variantQuery.isPending ||
    (needsLegacyCatalog &&
      !variantQuery.isError &&
      timeSeriesSetsQuery.isPending)
  ) {
    return <LoadingView label="Cargando variantes de entrada" />;
  }
  if (variantQuery.isError && !variantQuery.data) {
    return (
      <RequestErrorView
        error={variantQuery.error}
        retry={() => void variantQuery.refetch()}
      />
    );
  }
  if (
    needsLegacyCatalog &&
    timeSeriesSetsQuery.isError &&
    !timeSeriesSetsQuery.data
  ) {
    return (
      <RequestErrorView
        error={timeSeriesSetsQuery.error}
        retry={() => void timeSeriesSetsQuery.refetch()}
      />
    );
  }
  if (!activeVariant || !activeVariantDetail) {
    return (
      <section
        className="workspace-section"
        aria-labelledby="input-variant-panel"
      >
        <h2 id="input-variant-panel">Variantes de entrada</h2>
        <p className="empty-state">Aun no hay variantes para este caso.</p>
      </section>
    );
  }

  const canClone =
    cloneName.trim() !== "" &&
    activeVariant !== undefined &&
    (!currentRemap ||
      currentRemap.objects.every((o) => currentRemap.selection[o.object_id])) &&
    !cloneMutation.isPending;

  return (
    <section
      className="workspace-section"
      aria-labelledby="input-variant-panel"
    >
      <h2 id="input-variant-panel">
        Variante de entrada: {activeVariant.display_name}
      </h2>
      {cloneError ? <p role="alert">{cloneError}</p> : null}
      {variantQuery.isError ? (
        <div role="alert">
          <p>No pudimos actualizar la preparación. Conservamos tus cambios.</p>
          <button type="button" onClick={() => void variantQuery.refetch()}>
            Reintentar consulta de preparación
          </button>
        </div>
      ) : variantQuery.isFetching ? (
        <p role="status">Consultando preparación</p>
      ) : null}
      <div className="field-row">
        <label htmlFor="input_variant_active">Variante activa</label>
        <select
          id="input_variant_active"
          value={selectedVariantId ?? ""}
          onChange={(event) => {
            const nextVariantId = Number(event.target.value);
            setRuleRemap(undefined);
            setCloneError("");
            const nextParams = new URLSearchParams(variantParams);
            nextParams.set("variant", String(nextVariantId));
            setVariantParams(nextParams);
          }}
        >
          {variantQuery.data.variants.map((entry: CaseInputVariantDetail) => (
            <option key={entry.variant.id} value={entry.variant.id}>
              {entry.variant.is_default
                ? `${entry.variant.display_name} (default)`
                : entry.variant.display_name}
              {entry.staleness.stale ? " (desactualizada)" : ""}
            </option>
          ))}
        </select>
      </div>
      <details>
        <summary>Gestionar variantes</summary>
        {currentRemap && (
          <fieldset>
            <legend>Destinos de las reglas</legend>
            <p>
              Los objetos originales ya no están disponibles. La copia conserva
              la revisión de cada regla y requiere volver a probarla.
            </p>
            {currentRemap.objects.map((object) => (
              <label key={object.object_id}>
                Destino para {object.display_name}
                <select
                  value={currentRemap.selection[object.object_id] ?? ""}
                  onChange={(event) =>
                    setRuleRemap({
                      ...currentRemap,
                      selection: {
                        ...currentRemap.selection,
                        [object.object_id]: Number(event.target.value),
                      },
                    })
                  }
                >
                  <option value="">Elige un objeto compatible</option>
                  {object.candidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.display_name}
                    </option>
                  ))}
                </select>
                {object.candidates.length === 0 && (
                  <span>
                    No hay destinos compatibles en este modelo. Actualiza el
                    modelo antes de clonar.
                  </span>
                )}
              </label>
            ))}
          </fieldset>
        )}
        <div className="field-row">
          <label htmlFor="input_variant_clone_name">
            Nombre nueva variante
          </label>
          <input
            id="input_variant_clone_name"
            type="text"
            value={cloneName}
            onChange={(event) => setCloneName(event.target.value)}
            placeholder="Stress prices"
          />
          <button
            type="button"
            disabled={!canClone}
            onClick={() => {
              if (canClone) cloneMutation.mutate();
            }}
          >
            {cloneMutation.isPending
              ? "Clonando variante"
              : "Clonar variante activa"}
          </button>
        </div>
      </details>
      {activeVariant.id === variantQuery.data.production_variant_id ? (
        <ProductionImports key={scenarioId} scenarioId={scenarioId} />
      ) : (
        <MesaVariantTemplate
          key={`excel-${activeVariant.id}`}
          scenarioId={scenarioId}
          variantId={activeVariant.id}
          variants={variantQuery.data.variants.map((entry) => entry.variant)}
          onImported={selectCreatedVariant}
          onRevision={(revisionId) => {
            if (activeVariant.current_revision_id !== revisionId)
              void variantQuery.refetch();
          }}
        />
      )}
      {activeVariant.id !== variantQuery.data.production_variant_id && (
        <CaseInputVariantBindingEditor
          key={activeVariant.id}
          scenarioId={scenarioId}
          projectId={projectId}
          variantDetail={activeVariantDetail}
          timeSeriesSets={timeSeriesSetsQuery.data || []}
          preparationCurrent={!variantQuery.isError && !variantQuery.isFetching}
          canonicalCatalogRead={canonicalCatalogRead}
        />
      )}
    </section>
  );
}

function ScenarioDraftSummary({ scenarioId }: { scenarioId: number }) {
  const location = useLocation();
  const draft = useQuery({
    queryKey: ["scenario-draft", scenarioId],
    queryFn: ({ signal }) => getScenarioDraft(scenarioId, signal),
    retry: false,
  });
  const missing = draft.error instanceof ApiError && draft.error.status === 404;

  if (draft.isPending) return <p role="status">Consultando modelo</p>;
  if (draft.isError && !missing)
    return (
      <div role="alert">
        <p>No pudimos comprobar el modelo.</p>
        <button type="button" onClick={() => void draft.refetch()}>
          Reintentar consulta del modelo
        </button>
      </div>
    );
  return (
    <div className="scenario-continuation">
      <p className={missing ? "model-pending" : "model-saved"}>
        {missing ? "Falta definir el modelo." : "Modelo guardado."}
      </p>
      {!missing && (
        <Link
          className="primary-action"
          to={workspaceSectionSearch(location.search, "data")}
        >
          Revisar datos y período
        </Link>
      )}
      <Link
        className={missing ? "primary-action" : "text-action"}
        to={`/scenarios/${scenarioId}/draft${location.search}`}
      >
        {missing ? "Crear modelo" : "Editar sistema"}
      </Link>
    </div>
  );
}

export function ScenarioDetailView({
  canonicalCatalogRead = false,
}: {
  canonicalCatalogRead?: boolean;
}) {
  const location = useLocation();
  const requestedSection = new URLSearchParams(location.search).get("section");
  const section = ["data", "runs", "advanced"].includes(requestedSection || "")
    ? requestedSection
    : "summary";
  const scenarioId = useNumericParam("scenarioId");
  const scenario = useQuery({
    queryKey: scenarioQueryKey(scenarioId || 0),
    queryFn: ({ signal }) => getScenario(scenarioId || 0, signal),
    enabled: scenarioId !== null,
    retry: false,
  });
  const versions = useQuery({
    queryKey: scenarioVersionsQueryKey(scenarioId || 0),
    queryFn: ({ signal }) => listScenarioVersions(scenarioId || 0, signal),
    enabled: scenarioId !== null,
    retry: false,
  });
  const promotedDiagram = versions.data
    ?.filter(
      ({ generation_metadata }) =>
        generation_metadata?.kind === "hydraulic_diagram_v3" &&
        !generation_metadata.input_variant,
    )
    .at(-1);
  const runs = useQuery({
    queryKey: scenarioRunsQueryKey(scenarioId || 0),
    queryFn: ({ signal }) => listScenarioRuns(scenarioId || 0, signal),
    enabled: scenarioId !== null,
    retry: false,
  });
  const project = useQuery({
    queryKey: projectQueryKey(scenario.data?.project_id || 0),
    queryFn: ({ signal }) => getProject(scenario.data!.project_id, signal),
    enabled: scenario.data !== undefined,
    retry: false,
  });

  if (scenarioId === null) {
    return <NotFoundView>El escenario solicitado no existe.</NotFoundView>;
  }
  if (scenario.isPending) {
    return <LoadingView label="Cargando escenario" />;
  }
  if (scenario.isError) {
    return (
      <RequestErrorView
        error={scenario.error}
        retry={() => void scenario.refetch()}
      />
    );
  }

  const latest = runs.data?.reduce<ScenarioRun | undefined>((last, run) => {
    if (!last) return run;
    const difference = Date.parse(run.created_at) - Date.parse(last.created_at);
    return (difference || run.id - last.id) > 0 ? run : last;
  }, undefined);
  return (
    <section className="workspace-view">
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/projects/${scenario.data.project_id}`}>
          {project.data?.name || "Proyecto"}
        </Link>
        <span aria-hidden="true">/</span>
        <span>{scenario.data.name}</span>
      </Breadcrumbs>
      <header className="workspace-heading">
        <h1>{scenario.data.name}</h1>
        {scenario.data.description && <p>{scenario.data.description}</p>}
      </header>
      <SectionNav label="Secciones del escenario">
        <Link
          title="Resumen"
          to={workspaceSectionSearch(location.search, "summary")}
          aria-current={section === "summary" ? "page" : undefined}
        >
          <Icon name="summary" />
          <span>Resumen</span>
        </Link>
        <ScenarioMesaLink scenarioId={scenario.data.id} />
        <Link
          title="Modelo"
          to={`/scenarios/${scenario.data.id}/draft${location.search}`}
        >
          <Icon name="model" />
          <span>Modelo</span>
        </Link>
        <Link
          title="Datos"
          to={workspaceSectionSearch(location.search, "data")}
          aria-current={section === "data" ? "page" : undefined}
        >
          <Icon name="data" />
          <span>Datos</span>
        </Link>
        <Link
          title="Ejecuciones"
          to={workspaceSectionSearch(location.search, "runs")}
          aria-current={section === "runs" ? "page" : undefined}
        >
          <Icon name="runs" />
          <span>Ejecuciones</span>
        </Link>
        <Link
          title="Avanzado"
          to={workspaceSectionSearch(location.search, "advanced")}
          aria-current={section === "advanced" ? "page" : undefined}
        >
          <Icon name="advanced" />
          <span>Avanzado</span>
        </Link>
        <Link
          title="Series de tiempo"
          to={`/projects/${scenario.data.project_id}/time-series-sets`}
        >
          <Icon name="data" />
          <span>Series de tiempo</span>
        </Link>
        <Link
          title="Informes"
          to={`/projects/${scenario.data.project_id}?section=reports`}
        >
          <Icon name="reports" />
          <span>Informes</span>
        </Link>
      </SectionNav>

      <div className="workspace-stack">
        <div className="scenario-overview" hidden={section !== "summary"}>
          <section className="workspace-section">
            <h2>
              <Icon name="model" /> Preparación del escenario
            </h2>
            {promotedDiagram ? (
              <div className="scenario-continuation">
                <p>
                  Versión {promotedDiagram.version_number} del diagrama
                  hidráulico promovida.
                </p>
                <div className="inline-actions">
                  <Link
                    className="button-link"
                    to={workspaceSectionSearch(location.search, "data")}
                  >
                    Vincular series de tiempo
                  </Link>
                  <Link
                    to={`/scenarios/${scenario.data.id}/draft${location.search}`}
                  >
                    Editar sistema
                  </Link>
                </div>
              </div>
            ) : versions.isPending ? (
              <p role="status">Consultando versiones</p>
            ) : versions.isError && !versions.data ? (
              <RequestErrorView
                error={versions.error}
                retry={() => void versions.refetch()}
              />
            ) : (
              <ScenarioDraftSummary scenarioId={scenario.data.id} />
            )}
          </section>
          <section className="workspace-section">
            <h2>
              <Icon name="runs" /> Última ejecución
            </h2>
            {runs.isPending ? (
              <p role="status">Consultando ejecuciones…</p>
            ) : runs.isError ? (
              <button
                className="secondary-action"
                type="button"
                onClick={() => void runs.refetch()}
              >
                Reintentar consulta del historial
              </button>
            ) : latest ? (
              <>
                <p>
                  <RunStatus status={latest.status} />{" "}
                  <time dateTime={latest.created_at}>
                    {localDate(latest.created_at)}
                  </time>
                </p>
                <Link
                  className="text-action"
                  to={`/runs/${latest.id}${location.search}`}
                >
                  Ver ejecución #{latest.id}
                </Link>
              </>
            ) : (
              <p>Aún no hay ejecuciones.</p>
            )}
          </section>
        </div>
        <div className="workspace-stack" hidden={section !== "data"}>
          <section
            className="workspace-section"
            aria-labelledby="scenario-data"
          >
            <h2 id="scenario-data">Datos y período</h2>
            <p>
              Selecciona la variante, sus fuentes y el período de ejecución.
            </p>
            <Link to={`/projects/${scenario.data.project_id}/time-series-sets`}>
              Ver catálogo del proyecto
            </Link>
          </section>
          <CaseInputVariantPanel
            scenarioId={scenario.data.id}
            projectId={scenario.data.project_id}
            canonicalCatalogRead={canonicalCatalogRead}
          />
        </div>
        <div className="workspace-stack" hidden={section !== "advanced"}>
          <section
            className="workspace-section"
            aria-labelledby="scenario-advanced"
          >
            <h2 id="scenario-advanced">Herramientas avanzadas</h2>
            <p>
              Importa JSON, consulta versiones inmutables o configura modelos
              hidráulicos y consolas.
            </p>
            <p>
              La ejecución manual de versiones es un camino independiente. Para
              ejecutar una variante, confirma sus fuentes y revisa su
              preparación en Datos; la versión inmutable se crea
              automáticamente.
            </p>
            <Link to={`/scenarios/${scenario.data.id}/hydraulic-diagram`}>
              Diagrama hidráulico
            </Link>
          </section>
          <OperatorConsolePanel scenarioId={scenario.data.id} />
          <section className="workspace-section" aria-labelledby="version-list">
            <h2 id="version-list">Versiones inmutables</h2>
            {versions.isPending ? (
              <p role="status">Cargando versiones</p>
            ) : versions.isError ? (
              <div role="alert">
                <p>{errorMessage(versions.error)}</p>
                <button type="button" onClick={() => void versions.refetch()}>
                  Reintentar versiones
                </button>
              </div>
            ) : (
              <VersionList
                scenarioId={scenario.data.id}
                versions={versions.data}
              />
            )}
          </section>
          <ExpertVersionForm scenarioId={scenario.data.id} />
        </div>
        <section
          hidden={section !== "runs"}
          className="workspace-section"
          aria-labelledby="run-list"
        >
          <h2 id="run-list">Corridas</h2>
          <div className="inline-actions">
            <Link
              className="button-link"
              to={`/scenarios/${scenario.data.id}/runs/compare${location.search}`}
            >
              Comparar corridas
            </Link>
          </div>
          {runs.isPending ? (
            <p role="status">Cargando ejecuciones</p>
          ) : runs.isError ? (
            <div role="alert">
              <p>{errorMessage(runs.error)}</p>
              <button type="button" onClick={() => void runs.refetch()}>
                Reintentar ejecuciones
              </button>
            </div>
          ) : (
            <RunList runs={runs.data} versions={versions.data || []} />
          )}
        </section>
      </div>
    </section>
  );
}

function ScenarioVersionRunControl({
  version,
}: {
  version: ScenarioVersionDetail;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: () => createManualRun(version.id),
    onSuccess: (run) => {
      setError("");
      queryClient.setQueryData<ScenarioRun>(runQueryKey(run.id), run);
      void queryClient.invalidateQueries({
        queryKey: scenarioRunsQueryKey(version.scenario_id),
      });
      navigate(`/runs/${run.id}`);
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  return (
    <section className="workspace-section" aria-labelledby="version-run-launch">
      <h2 id="version-run-launch">Ejecución manual</h2>
      {error ? <p role="alert">{error}</p> : null}
      <p className="source-note">
        Inicia una ejecución desde esta versión inmutable.
      </p>
      <button
        type="button"
        disabled={mutation.isPending}
        onClick={() => {
          if (!mutation.isPending) mutation.mutate();
        }}
      >
        {mutation.isPending ? "Iniciando ejecución" : "Iniciar ejecución"}
      </button>
    </section>
  );
}

function VersionExecutableSnapshot({
  version,
}: {
  version: ScenarioVersionDetail;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Ver instantánea técnica</summary>
      {open ? (
        <pre className="json-panel">{prettyJson(version.system_case_json)}</pre>
      ) : null}
    </details>
  );
}

function VersionMetadata({ version }: { version: ScenarioVersionDetail }) {
  return (
    <dl className="source-metadata version-metadata">
      <div>
        <dt>Nombre del caso</dt>
        <dd>{version.case_name}</dd>
      </div>
      <div>
        <dt>Schema</dt>
        <dd>{version.schema_version}</dd>
      </div>
      <div>
        <dt>Periodos</dt>
        <dd>{version.period_count}</dd>
      </div>
      <div>
        <dt>Assets</dt>
        <dd>{formatAssetCounts(version.asset_counts)}</dd>
      </div>
      <div>
        <dt>Creada</dt>
        <dd>{version.created_at}</dd>
      </div>
      <div>
        <dt>Scenario ID</dt>
        <dd>{version.scenario_id}</dd>
      </div>
    </dl>
  );
}

function VersionProvenance({ version }: { version: ScenarioVersionDetail }) {
  return (
    <CaseHierarchyProvenanceSummary provenance={version.generation_metadata} />
  );
}

export function ScenarioVersionDetailView() {
  const location = useLocation();
  const versionId = useNumericParam("versionId");
  const version = useQuery({
    queryKey: ["scenario-version", versionId || 0] as const,
    queryFn: ({ signal }) => getScenarioVersion(versionId || 0, signal),
    enabled: versionId !== null,
    retry: false,
  });
  const scenario = useQuery({
    queryKey: scenarioQueryKey(version.data?.scenario_id || 0),
    queryFn: ({ signal }) => getScenario(version.data!.scenario_id, signal),
    enabled: version.data !== undefined,
    retry: false,
  });

  if (versionId === null) {
    return <NotFoundView>La version solicitada no existe.</NotFoundView>;
  }
  if (version.isPending) {
    return <LoadingView label="Cargando version" />;
  }
  if (version.isError) {
    return (
      <RequestErrorView
        error={version.error}
        retry={() => void version.refetch()}
      />
    );
  }

  return (
    <section className="workspace-view">
      {scenario.data && (
        <Shortcuts
          projectId={scenario.data.project_id}
          scenarioId={scenario.data.id}
        />
      )}
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        <Link
          to={`/scenarios/${version.data.scenario_id}${workspaceSectionSearch(location.search, "advanced")}`}
        >
          {scenario.data?.name || "Escenario"}
        </Link>
        <span aria-hidden="true">/</span>
        <span>Versión {version.data.version_number}</span>
      </Breadcrumbs>
      <header className="workspace-heading">
        <h1>Versión {version.data.version_number}</h1>
        <p>{version.data.case_name}</p>
      </header>
      <div className="workspace-stack">
        {version.data.schema_version === "bess_system_dispatch.v3" ? (
          <HydraulicSimulationForm
            key={version.data.id}
            version={version.data}
            projectId={scenario.data?.project_id ?? 0}
          />
        ) : (
          <ScenarioVersionRunControl version={version.data} />
        )}
        <section className="workspace-section" aria-labelledby="version-meta">
          <h2 id="version-meta">Metadata</h2>
          <VersionMetadata version={version.data} />
        </section>
        <section
          className="workspace-section"
          aria-labelledby="version-provenance"
        >
          <h2 id="version-provenance">Procedencia</h2>
          <VersionProvenance version={version.data} />
        </section>
        <section
          className="workspace-section"
          aria-labelledby="version-validation"
        >
          <h2 id="version-validation">Validation payload</h2>
          <pre className="json-panel">
            {prettyJson(version.data.validation_payload)}
          </pre>
        </section>
        <section
          className="workspace-section"
          aria-labelledby="version-generation"
        >
          <h2 id="version-generation">Generation metadata</h2>
          <pre className="json-panel">
            {prettyJson(version.data.generation_metadata)}
          </pre>
        </section>
        <section className="workspace-section" aria-labelledby="version-input">
          <h2 id="version-input">Instantánea ejecutable</h2>
          <p className="source-note">
            Input tecnico congelado que usan las corridas de esta version, no el
            objeto de edicion principal del analista.
          </p>
          <VersionExecutableSnapshot version={version.data} />
        </section>
      </div>
    </section>
  );
}

function isTerminalRun(run: ScenarioRun | undefined): boolean {
  return terminalRunStatuses.has(run?.status || "");
}

function RunMetadata({ run }: { run: ScenarioRun }) {
  return (
    <dl className="source-metadata version-metadata">
      <div>
        <dt>Estado</dt>
        <dd>{run.status}</dd>
      </div>
      <div>
        <dt>Creado</dt>
        <dd>{run.created_at}</dd>
      </div>
      <div>
        <dt>Iniciado</dt>
        <dd>{displayValue(run.started_at)}</dd>
      </div>
      <div>
        <dt>Finalizado</dt>
        <dd>{displayValue(run.finished_at)}</dd>
      </div>
      <div>
        <dt>Duracion</dt>
        <dd>{displayDuration(run.duration_seconds)}</dd>
      </div>
      <div>
        <dt>Código de salida</dt>
        <dd>{displayValue(run.exit_code)}</dd>
      </div>
      <div>
        <dt>Tipo de inicio</dt>
        <dd>{displayValue(run.trigger_type, "manual")}</dd>
      </div>
      <div>
        <dt>Iniciada por</dt>
        <dd>{displayValue(run.triggered_by, "internal_analyst")}</dd>
      </div>
    </dl>
  );
}

function RunLineage({
  run,
  version,
  scenario,
  project,
}: {
  run: ScenarioRun;
  version?: ScenarioVersionDetail;
  scenario?: Scenario;
  project?: Project;
}) {
  return (
    <dl className="source-metadata version-metadata">
      <div>
        <dt>Proyecto</dt>
        <dd>
          {project ? (
            <Link to={`/projects/${project.id}`}>{project.name}</Link>
          ) : (
            "Cargando"
          )}
        </dd>
      </div>
      <div>
        <dt>Escenario</dt>
        <dd>
          {scenario ? (
            <Link to={`/scenarios/${scenario.id}`}>{scenario.name}</Link>
          ) : (
            "Cargando"
          )}
        </dd>
      </div>
      <div>
        <dt>Versión</dt>
        <dd>
          {version ? (
            <Link to={`/scenario-versions/${version.id}`}>
              Versión {version.version_number}
            </Link>
          ) : (
            `ID ${run.scenario_version_id}`
          )}
        </dd>
      </div>
      <div>
        <dt>ID de la versión inmutable</dt>
        <dd>{run.scenario_version_id}</dd>
      </div>
      {version?.generation_metadata.input_variant ? (
        <div>
          <dt>Variante</dt>
          <dd>
            {version.generation_metadata.input_variant.display_name ||
              `ID ${version.generation_metadata.input_variant.id}`}
          </dd>
        </div>
      ) : null}
      {version?.generation_metadata.date_range ? (
        <div>
          <dt>Rango de fechas</dt>
          <dd>
            {version.generation_metadata.date_range.start} -{" "}
            {version.generation_metadata.date_range.end}
          </dd>
        </div>
      ) : null}
      {version?.generation_metadata.automation ? (
        <div>
          <dt>Automatizacion</dt>
          <dd>
            {version.generation_metadata.automation.schedule_name || "Schedule"}{" "}
            | schedule {version.generation_metadata.automation.schedule_id} |
            tick {version.generation_metadata.automation.schedule_tick_id}
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

function RunProvenance({ version }: { version?: ScenarioVersionDetail }) {
  if (!version) {
    return <p className="source-note">Cargando procedencia de la version.</p>;
  }
  return (
    <CaseHierarchyProvenanceSummary provenance={version.generation_metadata} />
  );
}

function RunSeriesBindingsLineage({
  version,
}: {
  version?: ScenarioVersionDetail;
}) {
  if (!version) {
    return <p className="source-note">Cargando series de entrada.</p>;
  }
  const bindings = version.generation_metadata.series_bindings;
  if (!bindings || bindings.length === 0) {
    return (
      <p className="source-note">
        Esta corrida no proviene de una variante de entrada.
      </p>
    );
  }
  return (
    <ul aria-label="Series vinculadas" className="resource-list">
      {bindings.map((binding, index) => (
        <li key={`${binding.signal_key}:${binding.entity_id ?? ""}:${index}`}>
          {binding.signal_key}
          {binding.entity_id ? ` (${binding.entity_id})` : ""}: set #
          {binding.time_series_set_id} - {binding.version_label} (v
          {binding.version_number}, revision {binding.revision_number}) - hash{" "}
          {hierarchyProvenanceHashLabel(binding)}
        </li>
      ))}
    </ul>
  );
}

function RunTechnicalSnapshot({
  version,
}: {
  version?: ScenarioVersionDetail;
}) {
  const [open, setOpen] = useState(false);
  if (!version) {
    return <p className="source-note">Cargando instantánea técnica.</p>;
  }
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Ver instantánea técnica</summary>
      {open ? (
        <>
          <pre className="json-panel">
            {prettyJson(version.system_case_json)}
          </pre>
          <pre className="json-panel">
            {prettyJson(version.generation_metadata)}
          </pre>
        </>
      ) : null}
    </details>
  );
}

function RunFailureDetails({ run }: { run: ScenarioRun }) {
  if (run.status !== "failed") return null;
  return (
    <section className="workspace-section" aria-labelledby="run-failure">
      <h2 id="run-failure" tabIndex={-1}>
        Diagnóstico de la ejecución
      </h2>
      <h3>Error estructurado</h3>
      <pre className="json-panel">{prettyJson(run.error_payload)}</pre>
      <h3>Stdout</h3>
      <pre className="json-panel">{displayValue(run.stdout, "Sin stdout")}</pre>
      <h3>Stderr</h3>
      <pre className="json-panel">{displayValue(run.stderr, "Sin stderr")}</pre>
    </section>
  );
}

const defaultPublicationArtifactTypes = [
  "summary_json",
  "dispatch_csv",
  "asset_dispatch_csv",
];

function artifactTypeOptions(artifacts: RunArtifact[]): string[] {
  return [
    ...new Set(artifacts.map((artifact) => artifact.artifact_type)),
  ].sort();
}

function initialAllowedArtifactTypes(
  artifactTypes: string[],
  publication?: Publication,
): string[] {
  if (publication) return publication.allowed_artifact_types;
  const defaults = defaultPublicationArtifactTypes.filter((artifactType) =>
    artifactTypes.includes(artifactType),
  );
  return defaults.length ? defaults : artifactTypes;
}

function PublicationEditorForm({
  templates,
  artifacts,
  publication,
  titleLabel,
  notesLabel,
  templateLabel,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  templates: DashboardTemplate[];
  artifacts: RunArtifact[];
  publication?: Publication;
  titleLabel: string;
  notesLabel: string;
  templateLabel: string;
  submitLabel: string;
  pending: boolean;
  error: string;
  onSubmit: (payload: PublicationPayload) => void;
  onCancel?: () => void;
}) {
  const artifactTypes = artifactTypeOptions(artifacts);
  const [dashboardTemplateId, setDashboardTemplateId] = useState(
    publication?.dashboard_template_id || templates[0]?.id || 0,
  );
  const [publicTitle, setPublicTitle] = useState(
    publication?.public_title || "",
  );
  const [analystNotes, setAnalystNotes] = useState(
    publication?.analyst_notes || "",
  );
  const [allowedArtifactTypes, setAllowedArtifactTypes] = useState<string[]>(
    () => initialAllowedArtifactTypes(artifactTypes, publication),
  );

  function toggleArtifact(artifactType: string, checked: boolean) {
    setAllowedArtifactTypes((current) => {
      if (checked && !current.includes(artifactType)) {
        return [...current, artifactType];
      }
      if (!checked) {
        return current.filter((candidate) => candidate !== artifactType);
      }
      return current;
    });
  }

  return (
    <form
      className="workspace-form publication-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({
          dashboard_template_id: dashboardTemplateId,
          public_title: publicTitle.trim(),
          analyst_notes: analystNotes,
          allowed_artifact_types: allowedArtifactTypes,
        });
      }}
    >
      {error ? <p role="alert">{error}</p> : null}
      <label htmlFor={`${titleLabel}-template`}>{templateLabel}</label>
      <select
        id={`${titleLabel}-template`}
        value={dashboardTemplateId || ""}
        required
        onChange={(event) => setDashboardTemplateId(Number(event.target.value))}
      >
        <option value="" disabled>
          Selecciona una plantilla
        </option>
        {templates.map((template) => (
          <option key={template.id} value={template.id}>
            {template.name}
          </option>
        ))}
      </select>
      <label htmlFor={`${titleLabel}-title`}>{titleLabel}</label>
      <input
        id={`${titleLabel}-title`}
        type="text"
        value={publicTitle}
        required
        onChange={(event) => setPublicTitle(event.target.value)}
      />
      <label htmlFor={`${titleLabel}-notes`}>{notesLabel}</label>
      <textarea
        id={`${titleLabel}-notes`}
        rows={3}
        value={analystNotes}
        onChange={(event) => setAnalystNotes(event.target.value)}
      />
      <fieldset className="artifact-fieldset">
        <legend>Archivos disponibles para el cliente</legend>
        {artifactTypes.length ? (
          artifactTypes.map((artifactType) => (
            <label key={artifactType} className="checkbox-row">
              <input
                type="checkbox"
                aria-label={artifactType}
                checked={allowedArtifactTypes.includes(artifactType)}
                onChange={(event) =>
                  toggleArtifact(artifactType, event.target.checked)
                }
              />
              <span>{artifactType}</span>
            </label>
          ))
        ) : (
          <p className="empty-state">No hay archivos registrados.</p>
        )}
      </fieldset>
      <div className="inline-actions">
        <button type="submit" disabled={pending || !templates.length}>
          {submitLabel}
        </button>
        {onCancel ? (
          <button type="button" className="secondary-action" onClick={onCancel}>
            Cancelar
          </button>
        ) : null}
      </div>
    </form>
  );
}

function CreatePublicationForm({
  runId,
  templates,
  artifacts,
}: {
  runId: number;
  templates: DashboardTemplate[];
  artifacts: RunArtifact[];
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const mutation = useMutation({
    mutationFn: (payload: PublicationPayload) =>
      createRunPublicationDraft(runId, payload),
    onSuccess: (publication) => {
      setError("");
      queryClient.setQueryData<Publication[]>(
        runPublicationsQueryKey(runId),
        (publications) => appendUnique(publications, publication),
      );
      void queryClient.invalidateQueries({
        queryKey: runPublicationsQueryKey(runId),
      });
    },
    onError: (mutationError) => setError(errorMessage(mutationError)),
  });

  if (!templates.length) {
    return (
      <p className="empty-state">
        Crea una plantilla en Informes del proyecto para preparar el borrador.
      </p>
    );
  }

  return (
    <div className="publication-create">
      <h3>Contenido del informe</h3>
      <p>Guardar un borrador permite revisarlo antes de publicarlo.</p>
      {mutation.isSuccess ? (
        <p role="status">
          Borrador guardado. Todavía no es visible en el portal.
        </p>
      ) : null}
      <PublicationEditorForm
        templates={templates}
        artifacts={artifacts}
        titleLabel="Título del informe"
        notesLabel="Comentario para el cliente"
        templateLabel="Plantilla del informe"
        submitLabel="Guardar borrador"
        pending={mutation.isPending}
        error={error}
        onSubmit={(payload) => {
          setError("");
          mutation.mutate(payload);
        }}
      />
    </div>
  );
}

function PublicationAudit({ publication }: { publication: Publication }) {
  return (
    <dl className="source-metadata version-metadata publication-audit">
      <div>
        <dt>Estado técnico</dt>
        <dd>{publication.status}</dd>
      </div>
      <div>
        <dt>Actualizado por</dt>
        <dd>{displayValue(publication.updated_by)}</dd>
      </div>
      <div>
        <dt>Última actualización</dt>
        <dd>{displayValue(publication.updated_at)}</dd>
      </div>
      <div>
        <dt>Publicado por</dt>
        <dd>{displayValue(publication.published_by)}</dd>
      </div>
      <div>
        <dt>Fecha de publicación</dt>
        <dd>{displayValue(publication.published_at)}</dd>
      </div>
      <div>
        <dt>Fecha de despublicación</dt>
        <dd>{displayValue(publication.unpublished_at)}</dd>
      </div>
    </dl>
  );
}

function PublicationItem({
  publication,
  templates,
  artifacts,
}: {
  publication: Publication;
  templates: DashboardTemplate[];
  artifacts: RunArtifact[];
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState("");
  const [transitionError, setTransitionError] = useState("");

  function acceptPublication(updated: Publication) {
    queryClient.setQueryData<Publication[]>(
      runPublicationsQueryKey(updated.run_id),
      (publications) => replaceById(publications, updated),
    );
    void queryClient.invalidateQueries({
      queryKey: runPublicationsQueryKey(updated.run_id),
    });
    void queryClient.invalidateQueries({
      queryKey: publicationPreviewQueryKey(updated.id),
    });
  }

  const editMutation = useMutation({
    mutationFn: (payload: PublicationPayload) =>
      updatePublicationDraft(publication.id, payload),
    onSuccess: (updated) => {
      setEditError("");
      setEditing(false);
      acceptPublication(updated);
    },
    onError: (mutationError) => setEditError(errorMessage(mutationError)),
  });
  const publishMutation = useMutation({
    mutationFn: () => publishPublication(publication.id),
    onSuccess: (updated) => {
      setTransitionError("");
      acceptPublication(updated);
    },
    onError: (mutationError) => setTransitionError(errorMessage(mutationError)),
  });
  const unpublishMutation = useMutation({
    mutationFn: () => unpublishPublication(publication.id),
    onSuccess: (updated) => {
      setTransitionError("");
      acceptPublication(updated);
    },
    onError: (mutationError) => setTransitionError(errorMessage(mutationError)),
  });

  return (
    <li>
      <div className="publication-heading-row">
        <strong>{publication.public_title}</strong>
        <span className="role-badge">
          {publication.status === "published"
            ? "Publicado"
            : publication.status === "unpublished"
              ? "Despublicado"
              : "Borrador"}
        </span>
      </div>
      <p>{publication.analyst_notes || "Sin notas."}</p>
      <p>{publication.allowed_artifact_types.join(", ") || "Sin descargas"}</p>
      <details>
        <summary>Historial de publicación</summary>
        <PublicationAudit publication={publication} />
      </details>
      {publication.status !== "draft" ? (
        <p>
          Para cambiar el título, el comentario o los archivos, prepara un nuevo
          borrador desde esta ejecución. Puedes despublicar el informe anterior
          cuando corresponda.
        </p>
      ) : null}
      {transitionError ? <p role="alert">{transitionError}</p> : null}
      {editing ? (
        <p>
          Guarda o cancela la edición antes de abrir la vista previa o publicar.
        </p>
      ) : null}
      <div className="inline-actions">
        {!editing ? (
          <Link
            className="button-link"
            to={`/publications/${publication.id}/preview`}
          >
            Vista previa de {publication.public_title}
          </Link>
        ) : null}
        {publication.status === "draft" ? (
          <button
            type="button"
            className="secondary-action"
            onClick={() => setEditing(true)}
          >
            Editar borrador {publication.public_title}
          </button>
        ) : null}
        {publication.status !== "published" ? (
          <button
            type="button"
            disabled={publishMutation.isPending || editing}
            onClick={() => {
              setTransitionError("");
              publishMutation.mutate();
            }}
          >
            Publicar {publication.public_title}
          </button>
        ) : (
          <button
            type="button"
            disabled={unpublishMutation.isPending}
            onClick={() => {
              setTransitionError("");
              unpublishMutation.mutate();
            }}
          >
            Despublicar {publication.public_title}
          </button>
        )}
      </div>
      {editing ? (
        <PublicationEditorForm
          templates={templates}
          artifacts={artifacts}
          publication={publication}
          titleLabel="Título del informe editado"
          notesLabel="Comentario para el cliente editado"
          templateLabel="Plantilla del informe editada"
          submitLabel="Guardar cambios del borrador"
          pending={editMutation.isPending}
          error={editError}
          onCancel={() => {
            setEditing(false);
            setEditError("");
          }}
          onSubmit={(payload) => {
            setEditError("");
            editMutation.mutate(payload);
          }}
        />
      ) : null}
    </li>
  );
}

function PublicationList({
  publications,
  templates,
  artifacts,
}: {
  publications: Publication[];
  templates: DashboardTemplate[];
  artifacts: RunArtifact[];
}) {
  if (!publications.length) {
    return (
      <EmptyState>
        Todavía no hay informes preparados para esta ejecución.
      </EmptyState>
    );
  }
  return (
    <ul className="resource-list publication-list">
      {publications.map((publication) => (
        <PublicationItem
          key={publication.id}
          publication={publication}
          templates={templates}
          artifacts={artifacts}
        />
      ))}
    </ul>
  );
}

function PublicationSection({
  run,
  projectId,
}: {
  run: ScenarioRun;
  projectId?: number;
}) {
  const templates = useQuery({
    queryKey: dashboardTemplatesQueryKey(projectId || 0),
    queryFn: ({ signal }) => listDashboardTemplates(projectId || 0, signal),
    enabled: run.status === "succeeded" && projectId !== undefined,
    retry: false,
  });
  const publications = useQuery({
    queryKey: runPublicationsQueryKey(run.id),
    queryFn: ({ signal }) => listRunPublications(run.id, signal),
    enabled: run.status === "succeeded",
    retry: false,
  });
  const artifacts = useQuery({
    queryKey: runArtifactsQueryKey(run.id),
    queryFn: ({ signal }) => listRunArtifacts(run.id, signal),
    enabled: run.status === "succeeded",
    retry: false,
  });

  if (run.status !== "succeeded") return null;
  if (
    projectId === undefined ||
    templates.isPending ||
    publications.isPending ||
    artifacts.isPending
  ) {
    return (
      <section className="workspace-section" aria-labelledby="publications">
        <h2 id="publications">Informes de esta ejecución</h2>
        <p role="status">Cargando publicaciones</p>
      </section>
    );
  }
  if (templates.isError || publications.isError || artifacts.isError) {
    return (
      <section className="workspace-section" aria-labelledby="publications">
        <h2 id="publications">Informes de esta ejecución</h2>
        <p role="alert">
          {errorMessage(
            templates.error || publications.error || artifacts.error,
          )}
        </p>
      </section>
    );
  }

  return (
    <section className="workspace-section" aria-labelledby="publications">
      <h2 id="publications">Informes de esta ejecución</h2>
      <ReportSteps runId={run.id} />
      <p>
        Estás preparando informes con los resultados de la ejecución {run.id}.
      </p>
      <ReportConfigurationLink projectId={projectId} runId={run.id} />
      <PublicationList
        publications={publications.data}
        templates={templates.data}
        artifacts={artifacts.data}
      />
      <CreatePublicationForm
        runId={run.id}
        templates={templates.data}
        artifacts={artifacts.data}
      />
    </section>
  );
}

function ReportSteps({
  runId,
  previewId,
}: {
  runId: number;
  previewId?: number;
}) {
  return (
    <nav aria-label="Preparar informe" className="workspace-nav report-steps">
      <Link to={`/runs/${runId}`}>Resultado</Link>
      <Link
        to={`/runs/${runId}#publications`}
        aria-current={!previewId ? "step" : undefined}
      >
        Contenido
      </Link>
      {previewId ? (
        <Link to={`/publications/${previewId}/preview`} aria-current="step">
          Vista previa
        </Link>
      ) : (
        <span>Vista previa</span>
      )}
      {previewId ? (
        <a href="#report-publication">Publicación</a>
      ) : (
        <span>Publicación</span>
      )}
    </nav>
  );
}

export function PublicationPreviewView() {
  const queryClient = useQueryClient();
  const publicationId = useNumericParam("publicationId");
  const preview = useQuery({
    queryKey: publicationPreviewQueryKey(publicationId || 0),
    queryFn: ({ signal }) => getPublicationPreview(publicationId || 0, signal),
    enabled: publicationId !== null,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const transition = useMutation({
    mutationFn: (action: "publish" | "unpublish") =>
      action === "publish"
        ? publishPublication(publicationId!)
        : unpublishPublication(publicationId!),
    onSuccess: async (updated) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: publicationPreviewQueryKey(updated.id),
        }),
        queryClient.invalidateQueries({
          queryKey: runPublicationsQueryKey(updated.run_id),
        }),
      ]);
    },
  });

  if (publicationId === null) {
    return <NotFoundView>La publicacion solicitada no existe.</NotFoundView>;
  }
  if (preview.isPending) {
    return <LoadingView label="Cargando preview" />;
  }
  if (preview.isError) {
    return (
      <RequestErrorView
        error={preview.error}
        retry={() => void preview.refetch()}
      />
    );
  }

  const data = preview.data;
  const context = data.preview_context;
  return (
    <section className="workspace-view">
      <Shortcuts projectId={data.publication.project_id} />
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        <Link to={`/projects/${data.publication.project_id}`}>
          {data.branding.display_name}
        </Link>
        <span aria-hidden="true">/</span>
        <Link to={`/runs/${context.run_id}`}>Ejecución {context.run_id}</Link>
        <span aria-hidden="true">/</span>
        <span>Vista previa</span>
      </Breadcrumbs>
      <ReportSteps runId={context.run_id} previewId={publicationId} />
      <Link to={`/runs/${context.run_id}#publications`}>
        Volver al resultado
      </Link>
      <p className="eyebrow">Vista previa del cliente</p>
      <ReportConfigurationLink
        projectId={data.publication.project_id}
        runId={context.run_id}
      />
      <PortalPublicationHeader detail={data} />
      <PortalPublicationReport detail={data} />
      <details className="workspace-section">
        <summary>Contexto interno</summary>
        <section aria-labelledby="preview-context">
          <h2 id="preview-context">Contexto interno</h2>
          <dl className="source-metadata version-metadata">
            <div>
              <dt>Estado</dt>
              <dd>{data.publication.status}</dd>
            </div>
            <div>
              <dt>Versión de escenario</dt>
              <dd>{context.scenario_version_number}</dd>
            </div>
            {context.results_error ? (
              <div>
                <dt>Resultados</dt>
                <dd>{context.results_error}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      </details>
      <section
        className="workspace-section"
        aria-labelledby="report-publication"
      >
        <h2 id="report-publication">Publicación</h2>
        <p role="status">
          {data.publication.status === "published"
            ? "Publicado"
            : data.publication.status === "unpublished"
              ? "Despublicado"
              : "Borrador: todavía no es visible en el portal."}
        </p>
        <p>
          El informe será visible solo para quienes tengan acceso a los informes
          de este proyecto.
        </p>
        {transition.isError ? (
          <p role="alert">{errorMessage(transition.error)}</p>
        ) : null}
        <div className="inline-actions">
          {data.publication.status === "published" ? (
            <>
              <Link
                target="_blank"
                rel="noopener"
                to={`/client/projects/${data.publication.project_id}/publications/${publicationId}`}
              >
                Enlace para el cliente
              </Link>
              <p>
                El enlace requiere una cuenta externa con acceso al proyecto.
                Con tu cuenta puedes comprobar el informe en esta vista previa.
              </p>
              <button
                type="button"
                disabled={transition.isPending || preview.isFetching}
                onClick={() => transition.mutate("unpublish")}
              >
                Despublicar informe
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={transition.isPending || preview.isFetching}
              onClick={() => transition.mutate("publish")}
            >
              Publicar informe
            </button>
          )}
        </div>
      </section>
    </section>
  );
}

export function RunDetailView() {
  const location = useLocation();
  const auditRef = useRef<HTMLDetailsElement>(null);
  const runId = useNumericParam("runId");
  const run = useQuery({
    queryKey: runQueryKey(runId || 0),
    queryFn: ({ signal }) => getRun(runId || 0, signal),
    enabled: runId !== null,
    refetchInterval: (query) =>
      isTerminalRun(query.state.data as ScenarioRun | undefined) ? false : 1000,
    retry: (failureCount, error) =>
      failureCount < 2 && (!(error instanceof ApiError) || error.status >= 500),
    retryDelay: 750,
  });
  const version = useQuery({
    queryKey: ["scenario-version", run.data?.scenario_version_id || 0] as const,
    queryFn: ({ signal }) =>
      getScenarioVersion(run.data!.scenario_version_id, signal),
    enabled: run.data !== undefined,
    retry: false,
  });
  const scenario = useQuery({
    queryKey: scenarioQueryKey(version.data?.scenario_id || 0),
    queryFn: ({ signal }) => getScenario(version.data!.scenario_id, signal),
    enabled: version.data !== undefined,
    retry: false,
  });
  const project = useQuery({
    queryKey: projectQueryKey(scenario.data?.project_id || 0),
    queryFn: ({ signal }) => getProject(scenario.data!.project_id, signal),
    enabled: scenario.data !== undefined,
    retry: false,
  });

  if (runId === null) {
    return <NotFoundView>La corrida solicitada no existe.</NotFoundView>;
  }
  if (run.isPending) {
    return <LoadingView label="Cargando ejecución" />;
  }
  if (run.isError && !run.data) {
    return (
      <RequestErrorView error={run.error} retry={() => void run.refetch()} />
    );
  }

  const runData = run.data!;
  const terminal = isTerminalRun(runData);
  const comparisonSearch = new URLSearchParams(location.search);
  comparisonSearch.set("baseline", String(runData.id));
  if (comparisonSearch.get("candidate") === String(runData.id)) {
    comparisonSearch.delete("candidate");
  }

  return (
    <section className="workspace-view">
      {scenario.data && (
        <Shortcuts
          projectId={scenario.data.project_id}
          scenarioId={scenario.data.id}
        />
      )}
      <Breadcrumbs>
        <Link to="/projects">Proyectos</Link>
        <span aria-hidden="true">/</span>
        {project.data && (
          <>
            <Link to={`/projects/${project.data.id}`}>{project.data.name}</Link>
            <span aria-hidden="true">/</span>
          </>
        )}
        {scenario.data ? (
          <Link
            to={`/scenarios/${scenario.data.id}${workspaceSectionSearch(location.search, "runs")}`}
          >
            {scenario.data.name}
          </Link>
        ) : (
          <span>Escenario</span>
        )}
        <span aria-hidden="true">/</span>
        {version.data ? (
          <Link to={`/scenario-versions/${version.data.id}`}>
            Versión {version.data.version_number}
          </Link>
        ) : (
          <span>Versión</span>
        )}
        <span aria-hidden="true">/</span>
        <span>Ejecución {runData.id}</span>
      </Breadcrumbs>
      <header className="workspace-heading run-heading">
        <h1>Ejecución {runData.id}</h1>
        <div role="status">
          <RunStatus status={runData.status} />
        </div>
      </header>
      <div className="workspace-stack">
        <section className="run-context" aria-label="Contexto de la ejecución">
          {version.isError || scenario.isError || project.isError ? (
            <div role="alert">
              <p>No se pudo consultar el contexto de esta ejecución.</p>
              <button
                type="button"
                disabled={
                  version.isFetching ||
                  scenario.isFetching ||
                  project.isFetching
                }
                onClick={() => {
                  if (version.isError) void version.refetch();
                  if (scenario.isError) void scenario.refetch();
                  if (project.isError) void project.refetch();
                }}
              >
                Reintentar contexto
              </button>
            </div>
          ) : null}
          <p>
            {scenario.data?.name ||
              (scenario.isError
                ? "Escenario no disponible"
                : "Consultando escenario")}{" "}
            ·{" "}
            {version.data?.case_name ||
              (version.isError ? "Caso no disponible" : "Consultando caso")}
          </p>
          {version.data ? (
            <>
              <p>
                {version.data.generation_metadata.input_variant?.display_name ||
                  "Sin variante registrada en esta versión"}
              </p>
              {version.data.generation_metadata.date_range ? (
                <div>
                  <time
                    dateTime={version.data.generation_metadata.date_range.start}
                  >
                    {localDate(
                      version.data.generation_metadata.date_range.start,
                    )}
                  </time>
                  {" → "}
                  <time
                    dateTime={version.data.generation_metadata.date_range.end}
                  >
                    {localDate(version.data.generation_metadata.date_range.end)}
                  </time>{" "}
                  (fin exclusivo)
                  <details className="range-origin">
                    <summary>Intervalo original</summary>
                    <p>{`[${version.data.generation_metadata.date_range.start}, ${version.data.generation_metadata.date_range.end})`}</p>
                  </details>
                </div>
              ) : (
                <p>
                  Fechas no registradas en esta versión ·{" "}
                  {version.data.period_count} períodos
                </p>
              )}
            </>
          ) : (
            <p>Variante y período pendientes de consulta.</p>
          )}
        </section>
        {!terminal && run.isFetching ? (
          <p className="source-note" aria-live="polite">
            Actualizando estado de la ejecución.
          </p>
        ) : null}
        {!terminal && run.failureCount > 0 ? (
          <p className="polling-recovery" aria-live="polite">
            Reintentando consulta de la ejecución.
          </p>
        ) : null}
        <RunProgressPanel
          key={`progress-${runData.id}`}
          run={runData}
          updatedAt={run.dataUpdatedAt}
        />
        <CancelRunButton key={`cancel-${runData.id}`} run={runData} />
        <RunRuleSummary document={version.data?.system_case_json} />
        {version.data?.system_case_json &&
        typeof version.data.system_case_json === "object" &&
        "component_rules" in version.data.system_case_json ? (
          <RuleCompliance
            key={`rules-${runData.id}`}
            runId={runData.id}
            status={runData.status}
          />
        ) : null}
        {runData.status === "failed" ? (
          <section
            className="workspace-section"
            aria-label="La ejecución falló"
          >
            <h2>La ejecución no pudo completarse</h2>
            <p>
              {runData.error_message ||
                "El proceso terminó con un error sin descripción. Consulta el diagnóstico."}
            </p>
            <button
              type="button"
              onClick={() => {
                if (auditRef.current) auditRef.current.open = true;
                document.getElementById("run-failure")?.focus();
              }}
            >
              Ver diagnóstico
            </button>
          </section>
        ) : (
          <RunResultsSection run={runData}>
            {runData.status === "succeeded" && scenario.data ? (
              <nav
                className="inline-actions"
                aria-label="Acciones del resultado"
              >
                <Link
                  to={`/scenarios/${scenario.data.id}/runs/compare?${comparisonSearch}`}
                >
                  Comparar esta ejecución
                </Link>
                <a href="#publications">Preparar informe</a>
              </nav>
            ) : null}
          </RunResultsSection>
        )}
        <PublicationSection run={runData} projectId={project.data?.id} />
        <details ref={auditRef} className="workspace-section run-audit">
          <summary>Detalle técnico y auditoría</summary>
          <section className="workspace-section" aria-labelledby="run-state">
            <h2 id="run-state">Registro de ejecución</h2>
            <RunMetadata run={runData} />
          </section>
          <section className="workspace-section" aria-labelledby="run-lineage">
            <h2 id="run-lineage">Procedencia de esta ejecución</h2>
            <RunLineage
              run={runData}
              version={version.data}
              scenario={scenario.data}
              project={project.data}
            />
          </section>
          <section
            className="workspace-section"
            aria-labelledby="run-provenance"
          >
            <h2 id="run-provenance">Procedencia</h2>
            <RunProvenance version={version.data} />
          </section>
          <section
            className="workspace-section"
            aria-labelledby="run-series-lineage"
          >
            <h2 id="run-series-lineage">Series de entrada</h2>
            <RunSeriesBindingsLineage version={version.data} />
          </section>
          <section
            className="workspace-section"
            aria-labelledby="run-technical-snapshot"
          >
            <h2 id="run-technical-snapshot">Instantánea técnica</h2>
            <RunTechnicalSnapshot version={version.data} />
          </section>
          <RunFailureDetails run={runData} />
          <RunArtifactsSection run={runData} />
        </details>
      </div>
    </section>
  );
}
