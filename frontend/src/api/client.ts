import type { components } from "./schema";
import type { CaseHierarchyProvenance } from "../caseHierarchy";

export type CurrentUser = components["schemas"]["CurrentUser"];
export type CurrentUserResponse = components["schemas"]["CurrentUserResponse"];
export type ProjectCreatePayload =
  components["schemas"]["ProjectCreateRequest"];
export type ScenarioCreatePayload =
  components["schemas"]["ScenarioCreateRequest"];
export type UserCreatePayload = components["schemas"]["UserCreateRequest"];

export type AuthSessionResponse = components["schemas"]["AuthSessionResponse"];

export interface BootstrapAdminPayload {
  email: string;
  display_name: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
  next: string;
}

export interface AdminUser extends CurrentUser {
  created_at: string;
  updated_at: string;
  created_by?: string;
  deactivated_at?: string | null;
}

export interface ExternalProjectAccess {
  project_id: number;
  user_id: number;
  email: string;
  display_name: string;
  role: string;
  is_active: boolean;
  assigned_at: string;
  assigned_by: string;
  portal_view: boolean;
  operate: boolean;
  updated_at: string;
  updated_by: string;
}

export interface ExternalProjectCapabilities {
  portal_view: boolean;
  operate: boolean;
}

export interface PreparedRuleSummary {
  ready: boolean;
  runtime_available: boolean;
  items: Array<{
    application_id: string;
    publication_id: string;
    name: string;
    rule_url: string;
    validation_status: string;
    validation_causes: Array<{ message: string }>;
  }>;
}

export interface RunSchedule {
  rules?: PreparedRuleSummary;
  id: number;
  scenario_id: number;
  case_id: number;
  case_input_variant_id: number;
  display_name: string;
  range_start: string;
  range_end: string;
  range_mode: string;
  rolling_start_offset_hours?: number | null;
  rolling_duration_hours?: number | null;
  cadence: string;
  next_run_at: string;
  topology_hash: string;
  parameter_hash: string;
  is_active: boolean;
  last_fired_at?: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
  updated_by: string;
}

export interface RunScheduleTick {
  id: number;
  schedule_id: number;
  due_at: string;
  fired_at: string;
  range_start: string;
  range_end: string;
  status: string;
  scenario_version_id?: number | null;
  run_id?: number | null;
  error_message: string;
  error_payload?: unknown;
  created_at: string;
  updated_at: string;
}

export interface RunScheduleCreatePayload {
  scenario_id: number;
  case_input_variant_id: number;
  display_name: string;
  range_start: string;
  range_end: string;
  range_mode: string;
  rolling_start_offset_hours?: number | null;
  rolling_duration_hours?: number | null;
  cadence: string;
  next_run_at: string;
}

export interface RunDueSchedulesPayload {
  now?: string | null;
}

export interface Project {
  id: number;
  name: string;
  description: string;
  created_at: string;
  created_by?: string;
}

export interface ProjectDeletionResult extends Project {
  deleted_scenario_count: number;
  deleted_run_count: number;
}

export interface Scenario {
  id: number;
  project_id: number;
  name: string;
  description: string;
  created_at: string;
  created_by?: string;
}

export interface ScenarioVersion {
  active_hydraulic_network?: boolean;
  id: number;
  scenario_id: number;
  version_number: number;
  case_name: string;
  schema_version: string;
  period_count: number;
  asset_counts: Record<string, number>;
  generation_metadata: CaseHierarchyProvenance;
  created_at: string;
  created_by?: string;
}

export interface ScenarioVersionDetail extends ScenarioVersion {
  system_case_json: unknown;
  validation_payload: unknown;
}

export interface HydraulicSimulationRequest {
  range_start: string;
  range_end: string;
  resolution_hours: number;
  objective: "market_value" | "energy";
  price_time_series_set_id?: number;
  price_signal_key?: "price_usd_per_mwh" | "export_price_usd_per_mwh";
  terminal_water_values_usd_per_hm3?: Record<string, number>;
  mip_rel_gap?: number;
  expected_preparation_hash?: string;
}

export interface HydraulicSimulationPreview {
  preparation_hash: string;
  period_count: number;
  preview_periods: Array<{
    timestamp: string;
    duration_hours: number;
    price_usd_per_mwh?: number;
    natural_inflow_m3s: Record<string, number>;
  }>;
  generation_metadata: CaseHierarchyProvenance;
}

export function previewHydraulicSimulation(
  versionId: number,
  payload: HydraulicSimulationRequest,
) {
  return postJsonWithCsrf<HydraulicSimulationPreview>(
    `/api/scenario-versions/${versionId}/hydraulic-simulation/preview`,
    payload,
  );
}

export function runHydraulicSimulation(
  versionId: number,
  payload: HydraulicSimulationRequest,
) {
  return postJsonWithCsrf<ScenarioRun>(
    `/api/scenario-versions/${versionId}/hydraulic-simulation/run`,
    payload,
  );
}

export async function importHydraulicPrices(
  scenarioId: number,
  file: File,
  name: string,
  timezone: string,
  dataKind: string,
) {
  const body = new FormData();
  body.append("source_file", file);
  body.append("set_name", name);
  body.append("timezone_name", timezone);
  body.append("data_kind", dataKind);
  const response = await requestJson<{ time_series_set: ProjectTimeSeriesSet }>(
    `/api/scenarios/${scenarioId}/hydraulic-simulation/prices`,
    {
      method: "POST",
      headers: { "X-CSRF-Token": await getCsrfToken() },
      body,
    },
  );
  return response.time_series_set;
}

export async function listHydraulicPrices(
  scenarioId: number,
  signal?: AbortSignal,
) {
  const response = await requestJson<{
    time_series_sets: Array<
      ProjectTimeSeriesSetSummary &
        Pick<ProjectTimeSeriesSet, "signals" | "horizon">
    >;
  }>(`/api/scenarios/${scenarioId}/hydraulic-simulation/prices`, { signal });
  return response.time_series_sets;
}

export interface RunProgress {
  stage: string;
  elapsed_seconds: number | null;
  gap_percent: number | null;
  best_objective: number | null;
  best_bound: number | null;
  solver_seconds: number | null;
  events: Array<{ timestamp: string; stage: string; message: string }>;
  solver_log: string;
  log_truncated: boolean;
}

export interface ScenarioRun {
  id: number;
  scenario_version_id: number;
  status: string;
  created_at: string;
  started_at?: string | null;
  finished_at?: string | null;
  duration_seconds?: number | null;
  exit_code?: number | null;
  error_message?: string | null;
  success_payload?: unknown;
  error_payload?: unknown;
  stdout?: string;
  stderr?: string;
  triggered_by?: string;
  trigger_type?: string;
  progress?: RunProgress;
}

export type ResultCell = string | number | boolean | null;

export interface ResultTable {
  columns: string[];
  rows: Array<Record<string, ResultCell>>;
}

export interface ResultChartSeries {
  key: string;
  label: string;
  unit?: string;
  source?: string;
  values: Array<number | null>;
}

export interface ResultChart {
  id: string;
  title: string;
  available: boolean;
  labels: string[];
  series: ResultChartSeries[];
  missing_columns?: string[];
  message?: string;
}

export interface RunResults {
  summary: Record<string, unknown>;
  dispatch_table: ResultTable;
  asset_dispatch_table: ResultTable;
  charts: Record<string, ResultChart | unknown>;
  plot_series?: unknown[];
}

export interface DashboardResults {
  summary: Record<string, unknown> | null;
  dispatch_table: ResultTable | null;
  asset_dispatch_table: ResultTable | null;
  charts: Record<string, ResultChart | unknown>;
  plot_series?: unknown[];
}

export interface RunComparisonKpi {
  key: string;
  baseline: ResultCell;
  candidate: ResultCell;
  delta: number | null;
}

export interface RunComparisonSeriesPeriod {
  timestamp: string;
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
}

export interface RunComparisonSide {
  run_id: number;
  status: string;
  created_at?: string | null;
  finished_at?: string | null;
  scenario_version_id: number;
  input_variant?: { id: number; display_name?: string } | null;
  date_range?: { start: string; end: string } | null;
}

export interface RunComparison {
  baseline: RunComparisonSide;
  candidate: RunComparisonSide;
  kpis: RunComparisonKpi[];
  available_signal_keys: string[];
  selected_series: string | null;
  series_periods: RunComparisonSeriesPeriod[] | null;
}

export interface RunArtifact {
  id: number;
  run_id: number;
  artifact_type: string;
  path: string;
  display_name: string;
  media_type: string;
  byte_size: number;
  created_at: string;
  download_url: string;
}

export type DashboardTemplatePayload =
  components["schemas"]["DashboardTemplateWriteRequest"];

export interface DashboardTemplate extends DashboardTemplatePayload {
  id: number;
  project_id: number;
  created_at: string;
  updated_at: string;
  created_by?: string | null;
  updated_by?: string | null;
}

export type PublicationPayload =
  components["schemas"]["PublicationDraftWriteRequest"];

export interface Publication {
  id: number;
  project_id: number;
  scenario_id: number;
  scenario_version_id: number;
  run_id: number;
  dashboard_template_id: number;
  public_title: string;
  analyst_notes: string;
  allowed_artifact_types: string[];
  status: "draft" | "published" | "unpublished" | string;
  created_at: string;
  updated_at: string;
  published_at?: string | null;
  unpublished_at?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  published_by?: string | null;
  unpublished_by?: string | null;
}

export interface PublicationDownload {
  label: string;
  media_type: string;
  byte_size: number;
  download_url: string;
}

export type PortalKpiSign = "auto" | "always" | "never";

export type PortalKpiEmphasis = "normal" | "strong";

export interface PortalKpi {
  id: string;
  label: string;
  value: number | string;
  unit: string | null;
  decimals: number;
  sign: PortalKpiSign;
  emphasis: PortalKpiEmphasis;
}

export interface PortalConfigKpiItem {
  id: string;
  path: string;
  label: string;
  unit: string | null;
  decimals: number;
  sign: PortalKpiSign;
  emphasis: PortalKpiEmphasis;
}

export interface PortalConfigChartSeries {
  key: string;
  label: string;
}

export interface PortalConfigChartItem {
  id: string;
  chart_key: string;
  label: string;
  series: PortalConfigChartSeries[];
}

export interface PortalConfigTableColumn {
  key: string;
  id: string;
  label: string;
  unit: string | null;
}

export interface PortalConfigTableItem {
  id: string;
  table_key: string;
  label: string;
  row_limit: number;
  columns: PortalConfigTableColumn[];
}

export interface PortalConfigSection<TItem> {
  enabled: boolean;
  label: string;
  items: TItem[];
}

export interface PortalConfigDocument {
  schema_version: string;
  display_name: string;
  sections: {
    kpis: PortalConfigSection<PortalConfigKpiItem>;
    charts: PortalConfigSection<PortalConfigChartItem>;
    tables: PortalConfigSection<PortalConfigTableItem>;
    downloads: { enabled: boolean; label: string };
  };
}

export interface PortalCatalogSeries {
  key: string;
  label: string;
  unit: string;
}

export interface PortalCatalogChart {
  key: string;
  label: string;
  series: PortalCatalogSeries[];
}

export interface PortalCatalogColumn {
  key: string;
  label: string;
  unit: string | null;
}

export interface PortalCatalogTable {
  key: string;
  label: string;
  columns: PortalCatalogColumn[];
}

export interface PortalCatalogs {
  charts: PortalCatalogChart[];
  tables: PortalCatalogTable[];
}

export interface SignalCatalogEntry {
  signal_key: string;
  unit: string;
  entity_type: string | null;
  nonnegative: boolean;
}

export type OperatorConsoleStatus = "draft" | "active";

export interface OperatorConsoleSignal {
  entity_type: string;
  entity_id: string;
  signal_key: string;
}

export interface OperatorConsoleSourceOption {
  id: string;
  label: string;
  time_series_set_id: number;
}

export interface OperatorConsoleColumn {
  id: string;
  signal: OperatorConsoleSignal;
  label: string;
  editable: boolean;
  source_options: OperatorConsoleSourceOption[];
  default_source_option_id: string;
}

export interface OperatorConsoleGroup {
  id: string;
  label: string;
  granularities: string[];
  columns: OperatorConsoleColumn[];
}

export interface OperatorConsoleParameter {
  id: string;
  pointer: { asset_id: string; field: string };
  label: string;
  unit: string | null;
  min: number;
  max: number;
  default: number;
}

export interface OperatorConsoleDocument {
  schema_version: "operator_console_config.v1";
  public_identity: { name: string; description: string };
  parameters: OperatorConsoleParameter[];
  groups: OperatorConsoleGroup[];
  results: { kpis: unknown[]; charts: unknown[]; tables: unknown[] };
}

export interface OperatorConsoleBlocking {
  reason: string | null;
  reasons: Array<{
    dependency_type: string;
    dependency_id: string | null;
    detail: string;
  }>;
  action?:
    | {
        kind: "revalidate_variant";
        variant_id: number;
        range_start: string;
        range_end: string;
      }
    | {
        kind: "edit_configuration";
        target: {
          section: "parameters" | "groups";
          group_id?: string;
          id: string;
          label: string;
        };
      };
}

export interface OperatorConsole {
  rules?: PreparedRuleSummary;
  id: number;
  scenario_id: number;
  case_id: number;
  status: OperatorConsoleStatus;
  revision: number;
  document: OperatorConsoleDocument;
  owned_variant: { id: number; display_name: string };
  prepared_by: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  updated_by: string | null;
  waiting_since: string | null;
  blocking: OperatorConsoleBlocking;
  technical_failure?: { reference: string; run_id: number } | null;
  can_force_release?: boolean;
  group_leases?: Array<{
    group_id: string;
    group_label: string;
    holder_name: string;
    expires_at: string;
  }>;
  series_copies?: Array<{
    id: number;
    archived: boolean;
    current_revision: number;
    origin?: {
      name: string;
      copied_revision: number;
      current_revision: number;
      old: boolean;
    };
    revisions: Array<{
      revision_number: number;
      date: string;
      actor: string;
      group_id: string | null;
      range: { start: string; end: string } | null;
      cell_count: number;
      note: string;
      action: string;
      can_restore: boolean;
    }>;
  }>;
}

export interface OperatorConsoleCreatePayload {
  source_variant_id: number;
  document: OperatorConsoleDocument;
}

export interface OperatorConsoleSavePayload {
  document: OperatorConsoleDocument;
  status: OperatorConsoleStatus;
  expected_revision: number;
}

export interface ConsoleListEntry {
  console: { id: number; name: string; description: string };
  project: { name: string };
  state: string;
}

export interface ConsoleShell {
  console: {
    id: number;
    name: string;
    description: string;
    prepared_by: string | null;
    updated_at: string;
  };
  period?: {
    available_start: string | null;
    available_end: string | null;
    selected_start: string | null;
    selected_end: string | null;
  };
  parameters?: ConsoleParameter[];
  groups?: ConsoleGroup[];
  run_gate?: ConsoleRunGate;
  internal_test?: { return_path: string; tester: string };
}

export interface ConsoleParameter {
  id: string;
  label: string;
  unit: string | null;
  min: number;
  max: number;
  default: number;
  value: number | null;
}

export interface ConsoleRunGate {
  can_run: boolean;
  reason: string | null;
  message: string;
  contact: string | null;
  editing_locked_by: string | null;
  review_requested_at?: string | null;
}

export interface ConsoleGroupColumn {
  id: string;
  label: string;
  unit: string | null;
  nonnegative: boolean;
  editable: boolean;
}

export interface ConsoleGroup {
  id: string;
  label: string;
  granularities: string[];
  columns: ConsoleGroupColumn[];
}

export interface ConsoleSeriesOption {
  id: string;
  label: string;
}

export interface ConsoleSeriesSelection {
  group_id: string;
  column_id: string;
  selected_source_option_id: string | null;
  options: ConsoleSeriesOption[];
}

export interface ConsoleSeriesOptions {
  selections: ConsoleSeriesSelection[];
}

export interface ConsoleGroupRow {
  index: number;
  timestamp: string;
  values: Record<string, number | null>;
}

export interface ConsoleGroupValues {
  group_id: string;
  granularity: string;
  range: { start: string; end: string };
  columns: ConsoleGroupColumn[];
  rows: ConsoleGroupRow[];
}

/** The grid plus the opaque version the next save must hand back. */
export interface ConsoleGroupValuesSnapshot {
  values: ConsoleGroupValues;
  etag: string;
}

export interface ConsoleLease {
  token: string;
  expires_at: string;
  holder_name: string;
}

export interface ConsoleGroupHistoryEntry {
  id: string;
  actor: string;
  date: string;
  range: { start: string; end: string };
  cell_count: number;
  note: string;
  comparison: Array<{
    column_id: string;
    row_index: number;
    before: number | null;
    after: number | null;
  }>;
  can_undo: boolean;
}

export interface ConsoleSaveErrorCell {
  group_id: string;
  column_id: string;
  row_index: number | null;
  message: string;
}

/** A refused save, stated in the coordinates the operator can see. */
export class ConsoleSaveError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly cells: ConsoleSaveErrorCell[],
    readonly totalCells: number,
    readonly shownCells: number,
  ) {
    super(message);
    this.name = "ConsoleSaveError";
  }
}

export interface ConsoleRunEntry {
  id: number;
  started_at: string | null;
  state: "en_espera" | "ejecutando" | "lista" | "fallida";
  duration_seconds: number | null;
  triggered_by: string;
}

export interface ConsoleRunDetail {
  run: ConsoleRunEntry;
  failure: {
    cause: string;
    message: string;
    reference: string | null;
  } | null;
  results_block: PortalResultsBlockPayload | null;
}

export interface ConsoleComparisonSide {
  run: ConsoleRunEntry;
  results_state: "available" | "unavailable";
  results_block: PortalResultsBlockPayload | null;
}

export interface ConsoleKpiDifference {
  id: string;
  label: string;
  unit: string | null;
  decimals: number;
  left: number;
  right: number;
  difference: number;
}

export interface ConsoleRunComparison {
  left: ConsoleComparisonSide;
  right: ConsoleComparisonSide;
  kpi_differences: ConsoleKpiDifference[];
}

export type PortalConfigurationStatus = "draft" | "active";

export interface PortalConfiguration {
  project_id: number;
  status: PortalConfigurationStatus;
  document: PortalConfigDocument;
  revision: number;
  has_logo: boolean;
  updated_at: string | null;
  updated_by: string | null;
}

export interface PortalConfigurationSavePayload {
  document: PortalConfigDocument;
  status: PortalConfigurationStatus;
  expected_revision: number;
}

export interface PortalChartSeries {
  label: string;
  unit: string;
  values: Array<number | null>;
}

export interface PortalChart {
  id: string;
  label: string;
  x_labels: string[];
  series: PortalChartSeries[];
}

export interface PortalTableColumn {
  id: string;
  label: string;
  unit: string | null;
}

export interface PortalTable {
  id: string;
  label: string;
  row_limit: number;
  columns: PortalTableColumn[];
  rows: Array<Record<string, number | string | null>>;
}

export interface PortalResultsBlockPayload {
  labels: {
    kpis: string;
    charts: string;
    tables: string;
    downloads: string;
  };
  kpis: PortalKpi[];
  charts: PortalChart[];
  tables: PortalTable[];
}

export interface PortalBranding {
  display_name: string;
  logo_url: string | null;
}

export interface ClientPortalProject {
  id: number;
  branding: PortalBranding;
}

export interface PortalPublicationIdentity {
  id: number;
  project_id: number;
  public_title: string;
  analyst_notes: string;
  published_at: string | null;
  status: string;
}

export interface PortalPeriod {
  start: string | null;
  end: string | null;
}

export interface PortalPublicationPayload {
  branding: PortalBranding;
  publication: PortalPublicationIdentity;
  period: PortalPeriod;
  results_state: "available" | "unavailable";
  results_block: PortalResultsBlockPayload | null;
  downloads: PublicationDownload[];
}

export interface PublicationPreviewContext {
  run_id: number;
  scenario_version_number: number;
  results_error: string;
}

export interface PublicationPreview extends PortalPublicationPayload {
  preview_context: PublicationPreviewContext;
}

export interface ClientProjectPublications {
  branding: PortalBranding;
  publications: Publication[];
}

export type ClientPublicationDetail = PortalPublicationPayload &
  Partial<Pick<PublicationPreview, "preview_context">>;

export type DraftAssetType = "battery" | "load" | "renewable" | "hydro";

export interface DraftAsset {
  id?: string;
  type?: DraftAssetType | string;
  [key: string]: unknown;
}

export type TimeSeriesCell = string | number | boolean | null;

export type TimeSeriesRow = Record<string, TimeSeriesCell>;

export interface TimeSeriesValidation {
  ok?: boolean;
  error_category?: string;
  errors?: string[];
  [key: string]: unknown;
}

export interface TimeSeriesMapping {
  timestamp?: string | null;
  duration_hours?: string | null;
  price_usd_per_mwh?: string | null;
  import_price_usd_per_mwh?: string | null;
  export_price_usd_per_mwh?: string | null;
  renewable_available_power_mw?: Record<string, string | null>;
  load_demand_mw?: Record<string, string | null>;
  hydro_inflow_m3s?: Record<string, string | null>;
  [key: string]: unknown;
}

export interface TimeSeriesSource {
  id: string;
  kind?: string;
  original_filename?: string;
  media_type?: string;
  checksum?: string;
  stored_path?: string;
  selected_sheet?: string;
  available_sheets?: string[];
  columns?: string[];
  preview_rows?: TimeSeriesRow[];
  edited_rows?: TimeSeriesRow[];
  mapping_suggestions?: TimeSeriesMapping;
  mapping?: TimeSeriesMapping;
  validation?: TimeSeriesValidation;
  validated_rows?: unknown[];
  [key: string]: unknown;
}

export interface TimeSeriesCatalogImportPayload {
  expected_preview_hash?: string;
  set_name: string;
  version_label: string;
  data_kind: string;
  timezone: string;
  timestamp_column: string;
  duration_hours_column: string;
  signal_mappings: TimeSeriesCatalogSignalMappingPayload[];
  value_column?: string | null;
  signal_key?: string | null;
  source_unit?: string | null;
}

export interface TimeSeriesCatalogSignalMappingPayload {
  source_column: string;
  signal_key: string;
  source_unit?: string | null;
}

export interface DraftSeriesExtractionPayload {
  set_name: string;
  version_label: string;
  data_kind: string;
  timezone: string;
}

export interface ProjectTimeSeriesSetSignal {
  signal_key: string;
  unit: string;
  source_column?: string | null;
  source_unit?: string | null;
  entity_type: string | null;
  entity_key: string | null;
}

export interface ProjectTimeSeriesSetPeriod {
  period_index: number;
  timestamp_start: string;
  timestamp_end: string;
  duration_hours: number;
}

export interface ProjectTimeSeriesSetValue {
  period_index: number;
  signal_key: string;
  value_numeric: number;
}

export interface ProjectTimeSeriesSetSource {
  original_filename: string;
  media_type: string;
  checksum: string;
  selected_sheet?: string | null;
  kind?: string;
  metadata?: Record<string, unknown>;
}

export interface ProjectTimeSeriesSetHorizon {
  period_count: number;
  start: string | null;
  end: string | null;
}

export interface ProjectTimeSeriesSet {
  id: number;
  project_id: number;
  name: string;
  version_number: number;
  version_label: string;
  revision_number: number;
  data_kind: string;
  timezone: string;
  status: string;
  content_hash: string;
  source_checksum: string | null;
  signal_count: number;
  period_count: number;
  created_at?: string;
  updated_at?: string;
  revision_metadata?: Record<string, unknown>;
  staleness?: VariantStaleness;
  source: ProjectTimeSeriesSetSource | null;
  horizon: ProjectTimeSeriesSetHorizon;
  signals: ProjectTimeSeriesSetSignal[];
  periods: ProjectTimeSeriesSetPeriod[];
  values: ProjectTimeSeriesSetValue[];
}

export interface TimeSeriesProgramMetadata {
  issuer: string;
  issued_at: string;
  valid_from: string;
  valid_until: string;
}

export interface ProjectTimeSeriesSetRevision {
  revision_number: number;
  content_hash: string;
  change_summary: string;
  created_at: string;
  created_by: string;
  program?: TimeSeriesProgramMetadata | null;
}

export interface TimeSeriesSetValueEdit {
  period_index: number;
  signal_key: string;
  value: string;
}

export interface TimeSeriesSetValuesEditPayload {
  edits: TimeSeriesSetValueEdit[];
  change_summary?: string;
}

export interface TimeSeriesTransformationPayload {
  transformation_type: string;
  parameters: Record<string, unknown>;
  output_name?: string;
  output_version_label?: string;
}

export interface TimeSeriesConnectorConfigPayload {
  connector_id?: string;
  base_url: string;
  records_path?: string | null;
  auth_token?: string | null;
}

export interface TimeSeriesConnectorIngestionPayload {
  connector: TimeSeriesConnectorConfigPayload;
  set_name: string;
  version_label: string;
  timezone: string;
  timestamp_column: string;
  duration_hours_column: string;
  signal_mappings: TimeSeriesCatalogSignalMappingPayload[];
  program?: TimeSeriesProgramMetadata | null;
}

export interface TimeSeriesConnectorIngestionSummary {
  outcome: string;
  connector_id: string;
  target: string;
  fetched_at: string;
  record_count: number;
  program?: TimeSeriesProgramMetadata;
}

export interface TimeSeriesConnectorIngestionResult {
  time_series_set: ProjectTimeSeriesSet;
  ingestion: TimeSeriesConnectorIngestionSummary;
}

export interface TimeSeriesSetReplacementSource {
  id: string;
  kind: string;
  original_filename: string;
  media_type: string;
  checksum: string;
  stored_path: string;
  selected_sheet?: string | null;
}

export interface TimeSeriesSetReplacePayload {
  source: TimeSeriesSetReplacementSource;
  data_kind: string;
  timezone: string;
  timestamp_column: string;
  duration_hours_column: string;
  signal_mappings: TimeSeriesCatalogSignalMappingPayload[];
  value_column?: string | null;
  signal_key?: string | null;
  source_unit?: string | null;
  change_summary?: string | null;
}

export interface ProjectTimeSeriesSetSummary {
  id: number;
  project_id: number;
  name: string;
  version_number: number;
  version_label: string;
  revision_number: number;
  data_kind: string;
  timezone: string;
  status: string;
  content_hash: string;
  signal_count: number;
  period_count: number;
  stale?: boolean;
  program?: TimeSeriesProgramMetadata | null;
  created_at?: string;
  updated_at?: string;
}

export interface HydraulicTimeSeriesSetOrigin {
  kind: string;
  entity_type: string;
  entity_id: number;
  signal_key: string;
}

export interface HydraulicTimeSeriesSetMigration {
  time_series_set_id: number;
  time_series_set_name: string;
  version_label: string;
  migrated_by: string;
  migrated_at: string;
}

export interface HydraulicTimeSeriesSetSummary {
  id: number;
  project_id: number;
  name: string;
  entity_type: string;
  entity_id: number;
  entity_key: string | null;
  entity_display_name: string;
  hydraulic_system_name: string;
  signal_key: string;
  unit: string;
  version_number: number;
  version_label: string;
  status: string;
  content_hash: string | null;
  period_count: number;
  created_at?: string;
  updated_at?: string;
  origin: HydraulicTimeSeriesSetOrigin;
  migration: HydraulicTimeSeriesSetMigration | null;
}

export interface HydraulicTimeSeriesSetSignal {
  signal_key: string;
  unit: string;
  entity_type: string;
  entity_key: string | null;
}

export interface HydraulicTimeSeriesSetPeriod {
  period_index: number;
  timestamp_start: string;
  timestamp_end: string;
  duration_hours: number;
}

export interface HydraulicTimeSeriesSetValue {
  period_index: number;
  signal_key: string;
  value_numeric: number;
}

export interface HydraulicTimeSeriesSetHorizon {
  period_count: number;
  start: string | null;
  end: string | null;
}

export interface HydraulicTimeSeriesSet extends HydraulicTimeSeriesSetSummary {
  signals: HydraulicTimeSeriesSetSignal[];
  periods: HydraulicTimeSeriesSetPeriod[];
  values: HydraulicTimeSeriesSetValue[];
  horizon: HydraulicTimeSeriesSetHorizon;
}

export interface GeneratedCaseValidation {
  ok?: boolean;
  phase?: string;
  message?: string;
  payload?: unknown;
  error_category?: string;
  [key: string]: unknown;
}

export interface GeneratedSystemCaseSnapshot extends CaseHierarchyProvenance {
  system_case: unknown;
  validation: GeneratedCaseValidation;
}

export interface ScenarioDraftDocument {
  schema_version?: string;
  case?: {
    name?: string;
    description?: string;
    [key: string]: unknown;
  };
  source?: unknown;
  pcc?: {
    id?: string;
    type?: string;
    [key: string]: unknown;
  };
  grid?: {
    id?: string;
    import_power_max_mw?: number | null;
    export_power_max_mw?: number | null;
    prevent_simultaneous_grid_import_export?: boolean;
    [key: string]: unknown;
  };
  assets?: DraftAsset[];
  time_series?: {
    active_source_id?: string | null;
    sources?: unknown[];
    periods?: unknown[];
    [key: string]: unknown;
  };
  solver?: {
    name?: string;
    options?: Record<string, unknown>;
    [key: string]: unknown;
  };
  generated_system_case?: GeneratedSystemCaseSnapshot;
  system_case_seed?: unknown;
  [key: string]: unknown;
}

export interface BlockedConsoleWarning {
  id: number;
  name: string;
  reason: string;
}

export interface ScenarioDraft {
  id: number;
  scenario_id: number;
  source_version_id: number | null;
  document: ScenarioDraftDocument;
  created_at: string;
  updated_at: string;
  created_by?: string;
  updated_by?: string;
  // Present on a save: the active consoles the change left unable to run.
  // Informative only — the save already succeeded.
  affected_consoles?: BlockedConsoleWarning[];
}

export interface ScenarioDraftWritePayload {
  document?: ScenarioDraftDocument;
  source_version_id?: number | null;
}

export type HydraulicComponentType = "reservoir" | "junction" | "plant";
export type HydraulicReachType =
  | "river"
  | "canal"
  | "tunnel"
  | "gate"
  | "spillway"
  | "bypass"
  | "tailrace"
  | "other";

export type HydraulicTerminalCondition =
  | "none"
  | "equal_initial"
  | "min_terminal";

export interface HydraulicReservoirParameters {
  storage_min_hm3: number;
  storage_max_hm3: number;
  initial_storage_hm3: number;
  terminal_condition: HydraulicTerminalCondition;
  terminal_storage_min_hm3: number | null;
  terminal_water_value_usd_per_hm3: number;
}

export interface HydraulicCurvePoint {
  x_value: number;
  y_value: number;
}

export interface HydraulicCurveSummary {
  curve_set_id: number;
  version_number: number;
  version_label: string;
  points: HydraulicCurvePoint[];
}

export interface HydraulicStorageElevationCurveWrite {
  curve_set_id?: number | null;
  version_label?: string | null;
  points: HydraulicCurvePoint[];
}

export type HydraulicCurveWrite = HydraulicStorageElevationCurveWrite;

export interface HydraulicNaturalInflowSeriesPoint {
  timestamp: string;
  duration_hours: number;
  value_m3s: number;
}

export interface HydraulicSeriesOrigin {
  kind: string;
}

export interface HydraulicNaturalInflowSeriesSummary {
  time_series_set_id: number;
  version_number: number;
  version_label: string;
  origin: HydraulicSeriesOrigin;
  points: HydraulicNaturalInflowSeriesPoint[];
}

export interface HydraulicNaturalInflowSeriesWrite {
  time_series_set_id?: number | null;
  // Which store time_series_set_id refers to when re-sending an existing
  // reference unchanged ("generic" for the TS-5 catalog, absent/omitted for
  // a legacy hydraulic_time_series_sets id). Only meaningful together with
  // time_series_set_id; ignored when submitting brand-new points.
  origin?: HydraulicSeriesOrigin | null;
  version_label?: string | null;
  points: HydraulicNaturalInflowSeriesPoint[];
}

export interface HydraulicPlantParameters {
  non_modeled: boolean;
  min_power_mw: number | null;
  max_power_mw: number | null;
}

export interface HydraulicUnitWrite {
  technical_key: string;
  display_name: string;
  is_active: boolean;
  intake_node_key: string | null;
  discharge_node_key: string | null;
  min_power_mw: number | null;
  max_power_mw: number | null;
  min_flow_m3s: number | null;
  max_flow_m3s: number | null;
  flow_power_mode?: "linear" | "piecewise_linear";
  power_per_flow_mw_per_m3s?: number | null;
  flow_power_curve?: HydraulicCurveWrite | null;
}

export interface HydraulicUnit extends HydraulicUnitWrite {
  flow_power_curve: HydraulicCurveSummary | null;
  available_curves: HydraulicCurveSummary[];
}

export interface HydraulicPlantLinkAnchor {
  from?: number | null;
  to?: number | null;
}

export interface HydraulicTravelTimeParameters {
  travel_time_hours?: number;
  travel_time_unit?: "seconds" | "minutes" | "hours" | "days";
  initial_flow_m3s?: number;
  initial_arrivals?:
    | { timestamp: string; duration_hours: number; value_m3s: number }[]
    | null;
}

export interface HydraulicDiagramNodeWrite {
  component_type: HydraulicComponentType;
  technical_key: string;
  display_name: string;
  x: number;
  y: number;
  reservoir?: HydraulicReservoirParameters | null;
  storage_elevation_curve?: HydraulicStorageElevationCurveWrite | null;
  natural_inflow_series?: HydraulicNaturalInflowSeriesWrite | null;
  plant?: HydraulicPlantParameters | null;
  units?: HydraulicUnitWrite[];
  // Plant only: border anchors for derived plant links, keyed by
  // "in:<nodeKey>" (intake) / "out:<nodeKey>" (discharge).
  link_anchors?: Record<string, HydraulicPlantLinkAnchor> | null;
  link_transit?: Record<string, HydraulicTravelTimeParameters> | null;
}

export interface HydraulicDiagramNode extends HydraulicDiagramNodeWrite {
  layout_item_id: number;
  entity_type: string;
  entity_id: number;
  z_index: number;
  reservoir: HydraulicReservoirParameters | null;
  storage_elevation_curve: HydraulicCurveSummary | null;
  available_curves: HydraulicCurveSummary[];
  natural_inflow_series: HydraulicNaturalInflowSeriesSummary | null;
  available_inflow_series: HydraulicNaturalInflowSeriesSummary[];
  plant: HydraulicPlantParameters | null;
  units: HydraulicUnit[];
}

export interface HydraulicFlowBehavior {
  kind: "seepage";
  level_timing: "start" | "end";
  curve: HydraulicCurveWrite;
}

export interface HydraulicDiagramReachWrite extends HydraulicTravelTimeParameters {
  technical_key: string;
  display_name: string;
  from_node_key: string;
  to_node_key: string;
  reach_type: HydraulicReachType;
  routing_method?: string;
  // Fraction (0..1) along the source bottom / target top border where the
  // edge attaches; null/absent means center (0.5).
  from_anchor?: number | null;
  to_anchor?: number | null;
  flow_min_m3s?: number | null;
  spill_penalty_usd_per_hm3?: number | null;
  minimum_flow_series?: HydraulicNaturalInflowSeriesWrite | null;
  flow_behavior?: HydraulicFlowBehavior | null;
}

export interface HydraulicDiagramReach extends HydraulicDiagramReachWrite {
  layout_item_id: number | null;
  entity_type: string;
  entity_id: number;
  z_index: number;
  flow_min_m3s: number | null;
  spill_penalty_usd_per_hm3: number | null;
  minimum_flow_series: HydraulicNaturalInflowSeriesSummary | null;
  available_minimum_flow_series: HydraulicNaturalInflowSeriesSummary[];
  available_elevation_flow_curves?: HydraulicCurveSummary[];
}

export interface HydraulicDiagramViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface HydraulicDiagram {
  scenario_id: number;
  optimization_case: {
    id: number;
    scenario_id: number;
    case_key: string;
    display_name: string;
    updated_at: string;
  };
  hydraulic_system: {
    id: number;
    project_id: number;
    system_key: string;
    display_name: string;
  };
  layout: {
    id: number;
    case_id: number;
    layout_key: string;
    layout_engine?: string | null;
    layout_version: number;
    revision: string;
    viewport: HydraulicDiagramViewport;
    updated_at: string;
    updated_by: string;
  };
  revision: string;
  validation?: HydraulicDiagramValidation;
  nodes: HydraulicDiagramNode[];
  reaches: HydraulicDiagramReach[];
}

export interface HydraulicDiagramSavePayload {
  revision: string;
  viewport: HydraulicDiagramViewport;
  nodes: HydraulicDiagramNodeWrite[];
  reaches: HydraulicDiagramReachWrite[];
}

export interface HydraulicDiagramLayoutSnapshotNode {
  entity_type: string;
  entity_id: number;
  component_type: HydraulicComponentType;
  technical_key: string;
  display_name: string;
  x: number;
  y: number;
  z_index: number;
}

export interface HydraulicDiagramLayoutSnapshotReach {
  entity_type: string;
  entity_id: number;
  technical_key: string;
  display_name: string;
  from_node_key: string;
  to_node_key: string;
  reach_type: HydraulicReachType;
  z_index: number;
}

export interface HydraulicDiagramLayoutSnapshot {
  id: number;
  scenario_version_id: number;
  source_case_id: number | null;
  layout_key: string;
  layout_content_hash: string | null;
  created_at: string;
  created_by: string;
  layout_snapshot: {
    layout_key: string;
    layout_engine?: string | null;
    viewport: HydraulicDiagramViewport;
    nodes: HydraulicDiagramLayoutSnapshotNode[];
    reaches: HydraulicDiagramLayoutSnapshotReach[];
  };
}

export interface HydraulicDiagramValidationIssue {
  severity?: "error" | "warning";
  code: string;
  message: string;
  entity_type: string;
  entity_id: number;
  technical_key: string;
}

export interface HydraulicDiagramValidation extends CaseHierarchyProvenance {
  kind?: string;
  ok: boolean;
  stale?: boolean;
  status?: string;
  summary: string;
  errors: HydraulicDiagramValidationIssue[];
  warnings: HydraulicDiagramValidationIssue[];
  system_case?: unknown;
  julia_validation?: unknown;
  topology_stale?: boolean;
  parameters_stale?: boolean;
}

interface StructuredErrorBody {
  context?: Record<string, unknown>;
  location?: ImportErrorLocation;
  error?: {
    category?: string;
    code?: string;
    message?: string;
    details?: unknown;
  };
  category?: string;
  error_category?: string;
  phase?: string;
  message?: string;
  detail?: unknown;
  request_id?: string;
}

export interface GeneratedSystemCaseValidationResponse {
  status: string;
  phase?: string;
  message?: string;
  error_category?: string;
  detail?: string;
  validation?: unknown;
  system_case?: unknown;
  generated_system_case?: GeneratedSystemCaseSnapshot;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly category: string,
    readonly details?: unknown,
    // The TS-7 catalog refuses with a stable code and a correlation id; a
    // surface that only had the prose could not name either of them.
    readonly code?: string,
    readonly requestId?: string,
    readonly location?: ImportErrorLocation,
    readonly context?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function requestHeaders(init?: RequestInit): Headers {
  const headers = new Headers(init?.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  return headers;
}

async function errorFromResponse(response: Response): Promise<ApiError> {
  const contentType = response.headers.get("content-type") ?? "";
  const isJson =
    contentType.includes("application/json") || contentType.includes("+json");
  let body: StructuredErrorBody = {};
  if (isJson) {
    try {
      body = (await response.json()) as StructuredErrorBody;
    } catch {
      body = {};
    }
  }
  const structured = body.error;
  const detailMessage =
    typeof body.detail === "string" ? body.detail : undefined;
  return new ApiError(
    structured?.message ||
      body.message ||
      detailMessage ||
      `Request failed (${response.status})`,
    response.status,
    structured?.category ||
      body.error_category ||
      body.category ||
      `http_${response.status}`,
    structured?.details ?? body.detail ?? body,
    structured?.code,
    body.request_id,
    body.location,
    body.context,
  );
}

export async function requestJson<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: init?.credentials ?? "same-origin",
    headers: requestHeaders(init),
  });
  if (!response.ok) throw await errorFromResponse(response);
  if (response.status === 204) return undefined as T;
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new ApiError(
      "Expected a JSON response",
      response.status,
      "unexpected_content_type",
    );
  }
  return response.json() as Promise<T>;
}

// Some canonical resources hand back a strong ETag that the next mutation has
// to send as `If-Match`, so the caller needs the headers, not only the body.
export async function requestJsonWithHeaders<T>(
  path: string,
  init?: RequestInit,
): Promise<{ body: T; headers: Headers }> {
  const response = await fetch(path, {
    ...init,
    credentials: init?.credentials ?? "same-origin",
    headers: requestHeaders(init),
  });
  if (!response.ok) throw await errorFromResponse(response);
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new ApiError(
      "Expected a JSON response",
      response.status,
      "unexpected_content_type",
    );
  }
  return { body: (await response.json()) as T, headers: response.headers };
}

export interface ApiDownload {
  blob: Blob;
  filename: string | null;
  contentType: string;
}

function downloadFilename(response: Response): string | null {
  const disposition = response.headers.get("content-disposition");
  const match = disposition?.match(/filename\s*=\s*"?([^";]+)"?/i);
  return match?.[1] ?? null;
}

export async function requestDownload(
  path: string,
  init?: RequestInit,
): Promise<ApiDownload> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Accept")) headers.set("Accept", "*/*");
  const response = await fetch(path, {
    ...init,
    credentials: init?.credentials ?? "same-origin",
    headers,
  });
  if (!response.ok) throw await errorFromResponse(response);
  return {
    blob: await response.blob(),
    filename: downloadFilename(response),
    contentType:
      response.headers.get("content-type") || "application/octet-stream",
  };
}

export async function getCurrentUser(
  signal?: AbortSignal,
): Promise<CurrentUserResponse> {
  try {
    return await requestJson<CurrentUserResponse>("/api/auth/me", { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401)
      return {
        user: null,
        bootstrap_required: false,
        ts_next_canonical_read: false,
      };
    throw error;
  }
}

export async function getCsrfToken(): Promise<string> {
  const response = await requestJson<{ csrf_token: string }>("/api/auth/csrf");
  return response.csrf_token;
}

export async function postJsonWithCsrf<T>(path: string, body?: unknown): Promise<T> {
  const csrfToken = await getCsrfToken();
  return requestJson<T>(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function putJsonWithCsrf<T>(path: string, body?: unknown): Promise<T> {
  const csrfToken = await getCsrfToken();
  return requestJson<T>(path, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function patchJsonWithCsrf<T>(path: string, body?: unknown): Promise<T> {
  const csrfToken = await getCsrfToken();
  return requestJson<T>(path, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function bootstrapAdmin(
  payload: BootstrapAdminPayload,
): Promise<AuthSessionResponse> {
  return postJsonWithCsrf<AuthSessionResponse>("/api/auth/bootstrap", payload);
}

export async function login(
  payload: LoginPayload,
): Promise<AuthSessionResponse> {
  return postJsonWithCsrf<AuthSessionResponse>("/api/auth/login", payload);
}

export async function logout(): Promise<void> {
  await postJsonWithCsrf<void>("/api/auth/logout");
}

export async function listAdminUsers(
  signal?: AbortSignal,
): Promise<AdminUser[]> {
  const response = await requestJson<{ users: AdminUser[] }>(
    "/api/admin/users",
    { signal },
  );
  return response.users;
}

export async function createAdminUser(
  payload: UserCreatePayload,
): Promise<AdminUser> {
  const response = await postJsonWithCsrf<{ user: AdminUser }>(
    "/api/admin/users",
    payload,
  );
  return response.user;
}

export async function deactivateAdminUser(userId: number): Promise<AdminUser> {
  const response = await postJsonWithCsrf<{ user: AdminUser }>(
    `/api/admin/users/${userId}/deactivate`,
  );
  return response.user;
}

export async function listProjects(signal?: AbortSignal): Promise<Project[]> {
  const response = await requestJson<{ projects: Project[] }>("/api/projects", {
    signal,
  });
  return response.projects;
}

export async function createProject(
  payload: ProjectCreatePayload,
): Promise<Project> {
  return postJsonWithCsrf<Project>("/api/projects", payload);
}

export async function getProject(
  projectId: number,
  signal?: AbortSignal,
): Promise<Project> {
  const response = await requestJson<{ project: Project }>(
    `/api/projects/${projectId}`,
    { signal },
  );
  return response.project;
}

export async function deleteProject(
  projectId: number,
): Promise<ProjectDeletionResult> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{
    deleted_project: ProjectDeletionResult;
  }>(`/api/projects/${projectId}`, {
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
  return response.deleted_project;
}

export async function listProjectExternalAccess(
  projectId: number,
  signal?: AbortSignal,
): Promise<ExternalProjectAccess[]> {
  const response = await requestJson<{
    external_access: ExternalProjectAccess[];
  }>(`/api/admin/projects/${projectId}/external-access`, { signal });
  return response.external_access;
}

export async function setProjectExternalAccess(
  projectId: number,
  userId: number,
  capabilities: ExternalProjectCapabilities,
): Promise<ExternalProjectAccess> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{
    external_access: ExternalProjectAccess;
  }>(`/api/admin/projects/${projectId}/external-access/${userId}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(capabilities),
  });
  return response.external_access;
}

export async function revokeProjectExternalAccess(
  projectId: number,
  userId: number,
): Promise<ExternalProjectAccess> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{
    external_access: ExternalProjectAccess;
  }>(`/api/admin/projects/${projectId}/external-access/${userId}`, {
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
  return response.external_access;
}

export async function listRunSchedules(signal?: AbortSignal): Promise<{
  schedules: RunSchedule[];
  ticks: RunScheduleTick[];
}> {
  return requestJson<{ schedules: RunSchedule[]; ticks: RunScheduleTick[] }>(
    "/api/admin/schedules",
    { signal },
  );
}

export async function createRunSchedule(
  payload: RunScheduleCreatePayload,
): Promise<RunSchedule> {
  const response = await postJsonWithCsrf<{ schedule: RunSchedule }>(
    "/api/admin/schedules",
    payload,
  );
  return response.schedule;
}

export async function runDueSchedules(
  payload: RunDueSchedulesPayload = {},
): Promise<{
  now: string;
  due_count: number;
  ticks: RunScheduleTick[];
}> {
  return postJsonWithCsrf<{
    now: string;
    due_count: number;
    ticks: RunScheduleTick[];
  }>("/api/admin/schedules/run-due", payload);
}

export async function listScenarios(
  projectId: number,
  signal?: AbortSignal,
): Promise<Scenario[]> {
  const response = await requestJson<{ scenarios: Scenario[] }>(
    `/api/projects/${projectId}/scenarios`,
    { signal },
  );
  return response.scenarios;
}

export async function createScenario(
  projectId: number,
  payload: ScenarioCreatePayload,
): Promise<Scenario> {
  return postJsonWithCsrf<Scenario>(
    `/api/projects/${projectId}/scenarios`,
    payload,
  );
}

export async function getScenario(
  scenarioId: number,
  signal?: AbortSignal,
): Promise<Scenario> {
  const response = await requestJson<{ scenario: Scenario }>(
    `/api/scenarios/${scenarioId}`,
    { signal },
  );
  return response.scenario;
}

export async function listScenarioVersions(
  scenarioId: number,
  signal?: AbortSignal,
): Promise<ScenarioVersion[]> {
  const response = await requestJson<{ versions: ScenarioVersion[] }>(
    `/api/scenarios/${scenarioId}/versions`,
    { signal },
  );
  return response.versions;
}

export async function getScenarioVersion(
  scenarioVersionId: number,
  signal?: AbortSignal,
): Promise<ScenarioVersionDetail> {
  const response = await requestJson<{
    scenario_version: ScenarioVersionDetail;
  }>(`/api/scenario-versions/${scenarioVersionId}`, { signal });
  return response.scenario_version;
}

export async function getScenarioVersionHydraulicDiagramSnapshot(
  scenarioVersionId: number,
  signal?: AbortSignal,
): Promise<HydraulicDiagramLayoutSnapshot> {
  const response = await requestJson<{
    snapshot: HydraulicDiagramLayoutSnapshot;
  }>(`/api/scenario-versions/${scenarioVersionId}/hydraulic-diagram-snapshot`, {
    signal,
  });
  return response.snapshot;
}

export async function deleteScenarioVersion(
  scenarioVersionId: number,
): Promise<ScenarioVersionDetail> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{
    deleted_version: ScenarioVersionDetail;
  }>(`/api/scenario-versions/${scenarioVersionId}`, {
    method: "DELETE",
    headers: { "X-CSRF-Token": csrfToken },
  });
  return response.deleted_version;
}

export async function createScenarioVersionFromJson(
  scenarioId: number,
  systemCaseJson: string,
): Promise<ScenarioVersion> {
  return postJsonWithCsrf<ScenarioVersion>(
    `/api/scenarios/${scenarioId}/versions`,
    { system_case_json: systemCaseJson },
  );
}

export async function uploadScenarioVersion(
  scenarioId: number,
  file: File,
): Promise<ScenarioVersion> {
  const csrfToken = await getCsrfToken();
  const body = new FormData();
  body.append("system_case_file", file);
  return requestJson<ScenarioVersion>(
    `/api/scenarios/${scenarioId}/versions/upload`,
    {
      method: "POST",
      headers: { "X-CSRF-Token": csrfToken },
      body,
    },
  );
}

export async function listScenarioRuns(
  scenarioId: number,
  signal?: AbortSignal,
): Promise<ScenarioRun[]> {
  const response = await requestJson<{ runs: ScenarioRun[] }>(
    `/api/scenarios/${scenarioId}/runs`,
    { signal },
  );
  return response.runs;
}

export async function createManualRun(
  scenarioVersionId: number,
): Promise<ScenarioRun> {
  return postJsonWithCsrf<ScenarioRun>(
    `/api/scenario-versions/${scenarioVersionId}/runs`,
  );
}

export interface CaseInputVariant {
  id: number;
  case_id: number;
  variant_key: string;
  display_name: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  current_revision_id?: number | null;
}

export interface CaseTimeSeriesBinding {
  variant_revision_id?: number;
  id: number;
  case_input_variant_id: number;
  signal_key: string;
  entity_type: string | null;
  entity_id: string | null;
  time_series_set_id: number;
  required: boolean;
  created_at: string;
  updated_at: string;
}

export interface RequiredSignalStatus {
  linkable_object_id?: number | null;
  binding_role_key?: string | null;
  entity_type: string;
  entity_id: string;
  signal_key: string;
  bound: boolean;
  bound_signal_key: string | null;
  time_series_set_id: number | null;
}

export interface VariantStalenessReason {
  dependency_type: string;
  dependency_id: string | null;
  detail: string;
}

export interface VariantStaleness {
  validated: boolean;
  stale: boolean;
  reasons: VariantStalenessReason[];
}

export interface DefaultInputVariantResponse {
  case: {
    id: number;
    scenario_id: number;
    case_key: string;
    display_name: string;
    updated_at: string;
  };
  variant: CaseInputVariant;
  bindings: CaseTimeSeriesBinding[];
  required_signals: RequiredSignalStatus[];
  staleness: VariantStaleness;
}

export interface CaseInputVariantDetail {
  preparation?: {
    binding_mode: "legacy" | "protected" | "excel" | "postgresql";
    model_contract?: string;
    excel_inputs?: {
      timezone: string;
      resolution_minutes: number;
      count: number;
    };
    model_status: "available" | "unavailable";
    bindings_revision: number;
    required_signals: RequiredSignalStatus[];
    sources: {
      signal_key?: string;
      binding_role_key?: string;
      entity_type?: string | null;
      entity_id?: string | null;
      name: string;
      revision_number: number;
      content_hash: string;
      state: string;
      timezone: string;
      time_series_set_id: number;
      linkable_object_id?: number;
      binding_id?: number;
    }[];
    available_coverage: { start: string; end: string } | null;
  };
  variant: CaseInputVariant;
  bindings: CaseTimeSeriesBinding[];
  required_signals: RequiredSignalStatus[];
  staleness: VariantStaleness;
}

export interface CaseInputVariantListResponse {
  case: {
    id: number;
    scenario_id: number;
    case_key: string;
    display_name: string;
    updated_at: string;
  };
  default_variant_id: number;
  production_variant_id?: number;
  variants: CaseInputVariantDetail[];
}

export interface CaseTimeSeriesBindingPayload {
  expected_variant_revision_id?: number | null;
  signal_key: string;
  entity_type?: string | null;
  entity_id?: string | null;
  time_series_set_id: number;
}

export interface CaseInputVariantWritePayload {
  display_name: string;
}

export interface CaseInputVariantRunPayload {
  expected_bindings_revision?: number;
  range_start: string;
  range_end: string;
}

export async function getDefaultInputVariant(
  scenarioId: number,
  signal?: AbortSignal,
): Promise<DefaultInputVariantResponse> {
  return requestJson<DefaultInputVariantResponse>(
    `/api/scenarios/${scenarioId}/case/default-variant?production=true`,
    { signal },
  );
}

export async function listCaseInputVariants(
  scenarioId: number,
  signal?: AbortSignal,
): Promise<CaseInputVariantListResponse> {
  return requestJson<CaseInputVariantListResponse>(
    `/api/scenarios/${scenarioId}/case/variants`,
    { signal },
  );
}

export async function createCaseInputVariant(
  scenarioId: number,
  payload: CaseInputVariantWritePayload,
): Promise<CaseInputVariant> {
  return postJsonWithCsrf<CaseInputVariant>(
    `/api/scenarios/${scenarioId}/case/variants`,
    payload,
  );
}

export async function cloneCaseInputVariant(
  scenarioId: number,
  variantId: number,
  payload: CaseInputVariantWritePayload & {
    rule_object_map?: Record<string, number>;
    expected_revision_id?: number;
  },
): Promise<CaseInputVariant> {
  return postJsonWithCsrf<CaseInputVariant>(
    `/api/scenarios/${scenarioId}/case/variants/${variantId}/clone`,
    payload,
  );
}

export async function updateCaseInputVariant(
  scenarioId: number,
  variantId: number,
  payload: CaseInputVariantWritePayload,
): Promise<CaseInputVariant> {
  return patchJsonWithCsrf<CaseInputVariant>(
    `/api/scenarios/${scenarioId}/case/variants/${variantId}`,
    payload,
  );
}

export async function bindCaseTimeSeries(
  scenarioId: number,
  variantId: number,
  payload: CaseTimeSeriesBindingPayload,
): Promise<CaseTimeSeriesBinding> {
  return postJsonWithCsrf<CaseTimeSeriesBinding>(
    `/api/scenarios/${scenarioId}/case/variants/${variantId}/bindings`,
    payload,
  );
}

export async function runCaseInputVariant(
  scenarioId: number,
  variantId: number,
  payload: CaseInputVariantRunPayload,
): Promise<ScenarioRun> {
  return postJsonWithCsrf<ScenarioRun>(
    `/api/scenarios/${scenarioId}/case/variants/${variantId}/run`,
    payload,
  );
}

export interface CaseInputVariantValidationResult {
  status: string;
  series_bindings: unknown[];
}

export async function validateCaseInputVariant(
  scenarioId: number,
  variantId: number,
  payload: CaseInputVariantRunPayload,
): Promise<CaseInputVariantValidationResult> {
  return postJsonWithCsrf<CaseInputVariantValidationResult>(
    `/api/scenarios/${scenarioId}/case/variants/${variantId}/validate`,
    payload,
  );
}

export async function getRun(
  runId: number,
  signal?: AbortSignal,
): Promise<ScenarioRun> {
  const response = await requestJson<{ run: ScenarioRun }>(
    `/api/runs/${runId}`,
    { signal },
  );
  return response.run;
}

export async function cancelRun(runId: number): Promise<ScenarioRun> {
  const response = await postJsonWithCsrf<{ run: ScenarioRun }>(
    `/api/runs/${runId}/cancel`,
  );
  return response.run;
}

export async function getRunResults(
  runId: number,
  signal?: AbortSignal,
): Promise<RunResults> {
  const response = await requestJson<{ results: RunResults }>(
    `/api/runs/${runId}/results`,
    { signal },
  );
  return response.results;
}

export async function compareRuns(
  params: { baselineRunId: number; candidateRunId: number; series?: string },
  signal?: AbortSignal,
): Promise<RunComparison> {
  const query = new URLSearchParams({
    baseline_run_id: String(params.baselineRunId),
    candidate_run_id: String(params.candidateRunId),
  });
  if (params.series) query.set("series", params.series);
  const response = await requestJson<{ comparison: RunComparison }>(
    `/api/run-comparisons?${query.toString()}`,
    { signal },
  );
  return response.comparison;
}

export async function listRunArtifacts(
  runId: number,
  signal?: AbortSignal,
): Promise<RunArtifact[]> {
  const response = await requestJson<{ artifacts: RunArtifact[] }>(
    `/api/runs/${runId}/artifacts`,
    { signal },
  );
  return response.artifacts;
}

export async function listDashboardTemplates(
  projectId: number,
  signal?: AbortSignal,
): Promise<DashboardTemplate[]> {
  const response = await requestJson<{
    dashboard_templates: DashboardTemplate[];
  }>(`/api/projects/${projectId}/dashboard-templates`, { signal });
  return response.dashboard_templates;
}

export async function createDashboardTemplate(
  projectId: number,
  payload: DashboardTemplatePayload,
): Promise<DashboardTemplate> {
  const response = await postJsonWithCsrf<{
    dashboard_template: DashboardTemplate;
  }>(`/api/projects/${projectId}/dashboard-templates`, payload);
  return response.dashboard_template;
}

export async function updateDashboardTemplate(
  templateId: number,
  payload: DashboardTemplatePayload,
): Promise<DashboardTemplate> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{
    dashboard_template: DashboardTemplate;
  }>(`/api/dashboard-templates/${templateId}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(payload),
  });
  return response.dashboard_template;
}

export async function listRunPublications(
  runId: number,
  signal?: AbortSignal,
): Promise<Publication[]> {
  const response = await requestJson<{ publications: Publication[] }>(
    `/api/runs/${runId}/publications`,
    { signal },
  );
  return response.publications;
}

export async function createRunPublicationDraft(
  runId: number,
  payload: PublicationPayload,
): Promise<Publication> {
  const response = await postJsonWithCsrf<{ publication: Publication }>(
    `/api/runs/${runId}/publications`,
    payload,
  );
  return response.publication;
}

export async function updatePublicationDraft(
  publicationId: number,
  payload: PublicationPayload,
): Promise<Publication> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ publication: Publication }>(
    `/api/publications/${publicationId}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
  return response.publication;
}

export async function publishPublication(
  publicationId: number,
): Promise<Publication> {
  const response = await postJsonWithCsrf<{ publication: Publication }>(
    `/api/publications/${publicationId}/publish`,
  );
  return response.publication;
}

export async function unpublishPublication(
  publicationId: number,
): Promise<Publication> {
  const response = await postJsonWithCsrf<{ publication: Publication }>(
    `/api/publications/${publicationId}/unpublish`,
  );
  return response.publication;
}

export async function getPortalCatalogs(
  signal?: AbortSignal,
): Promise<PortalCatalogs> {
  return requestJson<PortalCatalogs>("/api/portal-catalogs", { signal });
}

export async function getSignalCatalog(
  signal?: AbortSignal,
): Promise<SignalCatalogEntry[]> {
  const response = await requestJson<{ signals: SignalCatalogEntry[] }>(
    "/api/time-series/signal-catalog",
    { signal },
  );
  return response.signals;
}

export async function listOperatorConsoles(
  scenarioId: number,
  signal?: AbortSignal,
): Promise<OperatorConsole[]> {
  const response = await requestJson<{ operator_consoles: OperatorConsole[] }>(
    `/api/scenarios/${scenarioId}/consoles`,
    { signal },
  );
  return response.operator_consoles;
}

export async function createOperatorConsole(
  scenarioId: number,
  payload: OperatorConsoleCreatePayload,
): Promise<OperatorConsole> {
  const response = await postJsonWithCsrf<{
    operator_console: OperatorConsole;
  }>(`/api/scenarios/${scenarioId}/consoles`, payload);
  return response.operator_console;
}

export async function getOperatorConsole(
  scenarioId: number,
  consoleId: number,
  signal?: AbortSignal,
): Promise<OperatorConsole> {
  const response = await requestJson<{ operator_console: OperatorConsole }>(
    `/api/scenarios/${scenarioId}/consoles/${consoleId}`,
    { signal },
  );
  return response.operator_console;
}

export async function saveOperatorConsole(
  scenarioId: number,
  consoleId: number,
  payload: OperatorConsoleSavePayload,
): Promise<OperatorConsole> {
  const response = await putJsonWithCsrf<{ operator_console: OperatorConsole }>(
    `/api/scenarios/${scenarioId}/consoles/${consoleId}`,
    payload,
  );
  return response.operator_console;
}

export async function forceReleaseOperatorConsoleGroupLease(
  scenarioId: number,
  consoleId: number,
  groupId: string,
): Promise<void> {
  const csrfToken = await getCsrfToken();
  const response = await fetch(
    `/api/scenarios/${scenarioId}/consoles/${consoleId}/groups/${encodeURIComponent(groupId)}/lease`,
    {
      method: "DELETE",
      credentials: "same-origin",
      headers: { Accept: "application/json", "X-CSRF-Token": csrfToken },
    },
  );
  if (!response.ok) throw await errorFromResponse(response);
}

export async function restoreOperatorConsoleSeriesRevision(
  scenarioId: number,
  consoleId: number,
  copyId: number,
  payload: {
    revision_number: number;
    expected_current_revision: number;
    note: string;
  },
): Promise<{
  copy_id: number;
  revision_number: number;
  restored_from_revision: number;
}> {
  const response = await postJsonWithCsrf<{
    restored: {
      copy_id: number;
      revision_number: number;
      restored_from_revision: number;
    };
  }>(
    `/api/scenarios/${scenarioId}/consoles/${consoleId}/restore-series/${copyId}`,
    payload,
  );
  return response.restored;
}

export async function listOperableConsoles(
  signal?: AbortSignal,
): Promise<ConsoleListEntry[]> {
  const response = await requestJson<{ consoles: ConsoleListEntry[] }>(
    "/api/console",
    { signal },
  );
  return response.consoles;
}

export async function getConsoleShell(
  consoleId: number,
  signal?: AbortSignal,
): Promise<ConsoleShell> {
  return requestJson<ConsoleShell>(`/api/console/${consoleId}`, { signal });
}

export async function getConsoleSeriesOptions(
  consoleId: number,
  signal?: AbortSignal,
): Promise<ConsoleSeriesOptions> {
  return requestJson<ConsoleSeriesOptions>(
    `/api/console/${consoleId}/series-options`,
    { signal },
  );
}

export async function saveConsoleSeriesSelections(
  consoleId: number,
  selections: Array<{
    group_id: string;
    column_id: string;
    source_option_id: string;
  }>,
): Promise<ConsoleSeriesOptions> {
  return putJsonWithCsrf<ConsoleSeriesOptions>(
    `/api/console/${consoleId}/series-selections`,
    { selections },
  );
}

export async function requestConsoleReview(
  consoleId: number,
): Promise<ConsoleRunGate> {
  const response = await postJsonWithCsrf<{ run_gate: ConsoleRunGate }>(
    `/api/console/${consoleId}/request-review`,
  );
  return response.run_gate;
}

export async function saveConsoleParameters(
  consoleId: number,
  parameters: Array<{ id: string; value: number }>,
): Promise<ConsoleParameter[]> {
  const response = await putJsonWithCsrf<{ parameters: ConsoleParameter[] }>(
    `/api/console/${consoleId}/parameters`,
    { parameters },
  );
  return response.parameters;
}

function consoleGroupValuesPath(consoleId: number, groupId: string): string {
  return `/api/console/${consoleId}/groups/${encodeURIComponent(groupId)}/values`;
}

function consoleGroupLeasePath(consoleId: number, groupId: string): string {
  return `/api/console/${consoleId}/groups/${encodeURIComponent(groupId)}/lease`;
}

async function consoleGroupValuesSnapshot(
  response: Response,
): Promise<ConsoleGroupValuesSnapshot> {
  const body = (await response.json()) as { group_values: ConsoleGroupValues };
  return {
    values: body.group_values,
    etag: response.headers.get("etag") || "",
  };
}

async function consoleErrorFromResponse(
  response: Response,
): Promise<ConsoleSaveError | ApiError> {
  const isJson = response.headers
    .get("content-type")
    ?.includes("application/json");
  if (!isJson) {
    return new ApiError(
      `Request failed (${response.status})`,
      response.status,
      `http_${response.status}`,
    );
  }
  const body = (await response.json()) as {
    save_error?: {
      message: string;
      cells: ConsoleSaveErrorCell[];
      total_cells: number;
      shown_cells: number;
    };
    detail?: string;
  };
  if (!body.save_error) {
    return new ApiError(
      body.detail || `Request failed (${response.status})`,
      response.status,
      `http_${response.status}`,
    );
  }
  return new ConsoleSaveError(
    body.save_error.message,
    response.status,
    body.save_error.cells,
    body.save_error.total_cells,
    body.save_error.shown_cells,
  );
}

export async function getConsoleGroupValues(
  consoleId: number,
  groupId: string,
  range: { start: string; end: string; granularity: string },
  signal?: AbortSignal,
): Promise<ConsoleGroupValuesSnapshot> {
  const query = new URLSearchParams({
    start: range.start,
    end: range.end,
    granularity: range.granularity,
  });
  const response = await fetch(
    `${consoleGroupValuesPath(consoleId, groupId)}?${query}`,
    {
      credentials: "same-origin",
      headers: { Accept: "application/json" },
      signal,
    },
  );
  if (!response.ok) throw await consoleErrorFromResponse(response);
  return consoleGroupValuesSnapshot(response);
}

export async function acquireConsoleGroupLease(
  consoleId: number,
  groupId: string,
): Promise<ConsoleLease> {
  const csrfToken = await getCsrfToken();
  const response = await fetch(consoleGroupLeasePath(consoleId, groupId), {
    method: "POST",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
  });
  if (!response.ok) throw await consoleErrorFromResponse(response);
  const body = (await response.json()) as { lease: ConsoleLease };
  return body.lease;
}

export async function heartbeatConsoleGroupLease(
  consoleId: number,
  groupId: string,
  leaseToken: string,
): Promise<ConsoleLease> {
  const response = await putJsonWithCsrf<{ lease: ConsoleLease }>(
    consoleGroupLeasePath(consoleId, groupId),
    { lease_token: leaseToken },
  );
  return response.lease;
}

export async function releaseConsoleGroupLease(
  consoleId: number,
  groupId: string,
  leaseToken: string,
): Promise<void> {
  const csrfToken = await getCsrfToken();
  const query = new URLSearchParams({ lease_token: leaseToken });
  await fetch(`${consoleGroupLeasePath(consoleId, groupId)}?${query}`, {
    method: "DELETE",
    credentials: "same-origin",
    headers: { Accept: "application/json", "X-CSRF-Token": csrfToken },
  });
}

export async function saveConsoleGroupValues(
  consoleId: number,
  groupId: string,
  payload: {
    range_start: string;
    range_end: string;
    granularity: string;
    lease_token: string;
    note: string;
    cells: Array<{ column_id: string; row_index: number; value: number }>;
  },
  etag: string,
): Promise<ConsoleGroupValuesSnapshot> {
  const csrfToken = await getCsrfToken();
  const response = await fetch(consoleGroupValuesPath(consoleId, groupId), {
    method: "PUT",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      "If-Match": etag,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await consoleErrorFromResponse(response);
  return consoleGroupValuesSnapshot(response);
}

export async function getConsoleGroupHistory(
  consoleId: number,
  groupId: string,
  signal?: AbortSignal,
): Promise<ConsoleGroupHistoryEntry[]> {
  const response = await requestJson<{ history: ConsoleGroupHistoryEntry[] }>(
    `/api/console/${consoleId}/groups/${encodeURIComponent(groupId)}/history`,
    { signal },
  );
  return response.history;
}

export async function undoConsoleGroupSave(
  consoleId: number,
  groupId: string,
  leaseToken: string,
  etag: string,
): Promise<ConsoleGroupValuesSnapshot> {
  const csrfToken = await getCsrfToken();
  const response = await fetch(
    `/api/console/${consoleId}/groups/${encodeURIComponent(groupId)}/undo`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
        "If-Match": etag,
      },
      body: JSON.stringify({ lease_token: leaseToken }),
    },
  );
  if (!response.ok) throw await consoleErrorFromResponse(response);
  return consoleGroupValuesSnapshot(response);
}

export async function createConsoleRun(
  consoleId: number,
  payload: { range_start: string; range_end: string },
): Promise<ConsoleRunEntry> {
  const response = await postJsonWithCsrf<{ run: ConsoleRunEntry }>(
    `/api/console/${consoleId}/runs`,
    payload,
  );
  return response.run;
}

export async function listConsoleRuns(
  consoleId: number,
  signal?: AbortSignal,
): Promise<ConsoleRunEntry[]> {
  const response = await requestJson<{ history: ConsoleRunEntry[] }>(
    `/api/console/${consoleId}/runs`,
    { signal },
  );
  return response.history;
}

export async function getConsoleRun(
  consoleId: number,
  runId: number,
  signal?: AbortSignal,
): Promise<ConsoleRunDetail> {
  return requestJson<ConsoleRunDetail>(
    `/api/console/${consoleId}/runs/${runId}`,
    { signal },
  );
}

export async function getConsoleRunComparison(
  consoleId: number,
  left: number,
  right: number,
  signal?: AbortSignal,
): Promise<ConsoleRunComparison> {
  const query = new URLSearchParams({
    left: String(left),
    right: String(right),
  });
  return requestJson<ConsoleRunComparison>(
    `/api/console/${consoleId}/run-comparison?${query}`,
    { signal },
  );
}

export async function getPortalConfiguration(
  projectId: number,
  signal?: AbortSignal,
): Promise<PortalConfiguration> {
  const response = await requestJson<{
    portal_configuration: PortalConfiguration;
  }>(`/api/projects/${projectId}/portal-configuration`, { signal });
  return response.portal_configuration;
}

export async function savePortalConfiguration(
  projectId: number,
  payload: PortalConfigurationSavePayload,
): Promise<PortalConfiguration> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{
    portal_configuration: PortalConfiguration;
  }>(`/api/projects/${projectId}/portal-configuration`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify(payload),
  });
  return response.portal_configuration;
}

export async function uploadPortalLogo(
  projectId: number,
  logo: File,
  expectedRevision: number,
): Promise<PortalConfiguration> {
  const csrfToken = await getCsrfToken();
  const body = new FormData();
  body.append("logo", logo);
  body.append("expected_revision", String(expectedRevision));
  const response = await requestJson<{
    portal_configuration: PortalConfiguration;
  }>(`/api/projects/${projectId}/portal-configuration/logo`, {
    method: "PUT",
    headers: { "X-CSRF-Token": csrfToken },
    body,
  });
  return response.portal_configuration;
}

export async function removePortalLogo(
  projectId: number,
  expectedRevision: number,
): Promise<PortalConfiguration> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{
    portal_configuration: PortalConfiguration;
  }>(`/api/projects/${projectId}/portal-configuration/logo`, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify({ expected_revision: expectedRevision }),
  });
  return response.portal_configuration;
}

export async function getPublicationPreview(
  publicationId: number,
  signal?: AbortSignal,
): Promise<PublicationPreview> {
  return requestJson<PublicationPreview>(
    `/api/publications/${publicationId}/preview`,
    { signal },
  );
}

export async function listClientProjects(
  signal?: AbortSignal,
): Promise<ClientPortalProject[]> {
  const response = await requestJson<{ projects: ClientPortalProject[] }>(
    "/api/client/projects",
    { signal },
  );
  return response.projects;
}

export async function listClientProjectPublications(
  projectId: number,
  signal?: AbortSignal,
): Promise<ClientProjectPublications> {
  return requestJson<ClientProjectPublications>(
    `/api/client/projects/${projectId}/publications`,
    { signal },
  );
}

export async function getClientPublication(
  projectId: number,
  publicationId: number,
  signal?: AbortSignal,
): Promise<ClientPublicationDetail> {
  return requestJson<ClientPublicationDetail>(
    `/api/client/projects/${projectId}/publications/${publicationId}`,
    { signal },
  );
}

export async function getScenarioDraft(
  scenarioId: number,
  signal?: AbortSignal,
): Promise<ScenarioDraft> {
  const response = await requestJson<{ draft: ScenarioDraft }>(
    `/api/scenarios/${scenarioId}/draft`,
    { signal },
  );
  return response.draft;
}

export async function createScenarioDraft(
  scenarioId: number,
  payload: ScenarioDraftWritePayload = {},
): Promise<ScenarioDraft> {
  return postJsonWithCsrf<ScenarioDraft>(
    `/api/scenarios/${scenarioId}/draft`,
    payload,
  );
}

export async function updateScenarioDraft(
  scenarioId: number,
  document: ScenarioDraftDocument,
): Promise<ScenarioDraft> {
  const csrfToken = await getCsrfToken();
  return requestJson<ScenarioDraft>(`/api/scenarios/${scenarioId}/draft`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
    },
    body: JSON.stringify({ document }),
  });
}

export const hydraulicDiagramQueryKey = (scenarioId: number) =>
  ["hydraulic-diagram", scenarioId] as const;

export async function createHydraulicDiagram(
  scenarioId: number,
  { reactivate = false } = {},
): Promise<HydraulicDiagram> {
  const response = await postJsonWithCsrf<{ diagram: HydraulicDiagram }>(
    `/api/scenarios/${scenarioId}/hydraulic-diagram${reactivate ? "?reactivate=true" : ""}`,
  );
  return response.diagram;
}

export async function removeHydraulicDiagram(
  scenarioId: number,
  revision: string,
): Promise<void> {
  const csrfToken = await getCsrfToken();
  return requestJson<void>(
    `/api/scenarios/${scenarioId}/hydraulic-diagram?${new URLSearchParams({ revision })}`,
    { method: "DELETE", headers: { "X-CSRF-Token": csrfToken } },
  );
}

export async function getHydraulicDiagram(
  scenarioId: number,
  signal?: AbortSignal,
): Promise<HydraulicDiagram> {
  const response = await requestJson<{ diagram: HydraulicDiagram }>(
    `/api/scenarios/${scenarioId}/hydraulic-diagram`,
    { signal },
  );
  return response.diagram;
}

export async function saveHydraulicDiagram(
  scenarioId: number,
  payload: HydraulicDiagramSavePayload,
): Promise<HydraulicDiagram> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ diagram: HydraulicDiagram }>(
    `/api/scenarios/${scenarioId}/hydraulic-diagram`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
  return response.diagram;
}

export async function validateHydraulicDiagram(
  scenarioId: number,
): Promise<HydraulicDiagramValidation> {
  const response = await postJsonWithCsrf<{
    validation: HydraulicDiagramValidation;
  }>(`/api/scenarios/${scenarioId}/hydraulic-diagram/validate`);
  return response.validation;
}

export async function validateHydraulicV3Preview(
  scenarioId: number,
): Promise<HydraulicDiagramValidation> {
  const response = await postJsonWithCsrf<{
    validation: HydraulicDiagramValidation;
  }>(`/api/scenarios/${scenarioId}/hydraulic-diagram/v3-preview`);
  return response.validation;
}

export function selectHydraulicExecutionVersion(scenarioId: number, versionId: number) {
  return postJsonWithCsrf<ScenarioVersion>(
    `/api/scenarios/${scenarioId}/hydraulic-diagram/execution-version/${versionId}`,
  );
}

export async function promoteHydraulicDiagram(
  scenarioId: number,
): Promise<ScenarioVersion> {
  return postJsonWithCsrf<ScenarioVersion>(
    `/api/scenarios/${scenarioId}/hydraulic-diagram/promote`,
  );
}

export async function getGeneratedSystemCasePreview(
  scenarioId: number,
): Promise<unknown> {
  const response = await requestJson<{ system_case: unknown }>(
    `/api/scenarios/${scenarioId}/draft/generated-system-case`,
  );
  return response.system_case;
}

export async function validateGeneratedSystemCase(
  scenarioId: number,
): Promise<GeneratedSystemCaseValidationResponse> {
  return postJsonWithCsrf<GeneratedSystemCaseValidationResponse>(
    `/api/scenarios/${scenarioId}/draft/generated-system-case/validate`,
  );
}

export async function promoteGeneratedSystemCase(
  scenarioId: number,
): Promise<ScenarioVersion> {
  return postJsonWithCsrf<ScenarioVersion>(
    `/api/scenarios/${scenarioId}/draft/generated-system-case/promote`,
  );
}

export async function uploadTimeSeriesSource(
  scenarioId: number,
  file: File,
  sheetName = "",
): Promise<TimeSeriesSource> {
  const csrfToken = await getCsrfToken();
  const body = new FormData();
  body.append("source_file", file);
  if (sheetName.trim()) body.append("sheet_name", sheetName.trim());
  const response = await requestJson<{ source: TimeSeriesSource }>(
    `/api/scenarios/${scenarioId}/draft/time-series-sources/upload`,
    {
      method: "POST",
      headers: { "X-CSRF-Token": csrfToken },
      body,
    },
  );
  return response.source;
}

export async function getTimeSeriesRows(
  scenarioId: number,
  sourceId: string,
  signal?: AbortSignal,
): Promise<{ columns: string[]; rows: TimeSeriesRow[] }> {
  return requestJson<{ columns: string[]; rows: TimeSeriesRow[] }>(
    `/api/scenarios/${scenarioId}/draft/time-series-sources/${encodeURIComponent(
      sourceId,
    )}/rows`,
    { signal },
  );
}

export async function saveTimeSeriesRows(
  scenarioId: number,
  sourceId: string,
  rows: TimeSeriesRow[],
): Promise<TimeSeriesSource> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ source: TimeSeriesSource }>(
    `/api/scenarios/${scenarioId}/draft/time-series-sources/${encodeURIComponent(
      sourceId,
    )}/rows`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ rows }),
    },
  );
  return response.source;
}

export async function saveTimeSeriesMapping(
  scenarioId: number,
  sourceId: string,
  mapping: TimeSeriesMapping,
): Promise<TimeSeriesSource> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ source: TimeSeriesSource }>(
    `/api/scenarios/${scenarioId}/draft/time-series-sources/${encodeURIComponent(
      sourceId,
    )}/mapping`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ mapping }),
    },
  );
  return response.source;
}

export async function importTimeSeriesSourceToCatalog(
  scenarioId: number,
  sourceId: string,
  payload: TimeSeriesCatalogImportPayload,
): Promise<ProjectTimeSeriesSet> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ time_series_set: ProjectTimeSeriesSet }>(
    `/api/scenarios/${scenarioId}/draft/time-series-sources/${encodeURIComponent(
      sourceId,
    )}/catalog-import`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
  return response.time_series_set;
}

export interface CatalogImportPreview {
  content_hash: string;
  period_count: number;
  coverage_start: string;
  coverage_end: string;
  resolution_hours: number | null;
  signals: { signal_key: string; unit: string; source_column: string }[];
  rows: Record<string, unknown>[];
}

export function getTimeSeriesImportOptions(
  scenarioId: number,
  signal?: AbortSignal,
) {
  return requestJson<{ mode: "project_catalog" | "protected" }>(
    `/api/scenarios/${scenarioId}/draft/time-series-import-options`,
    { signal },
  );
}

export interface ImportErrorLocation {
  sheet?: string | null;
  row?: number | null;
  column?: string | null;
}

export async function previewTimeSeriesCatalogImport(
  scenarioId: number,
  sourceId: string,
  payload: TimeSeriesCatalogImportPayload,
): Promise<CatalogImportPreview> {
  const response = await postJsonWithCsrf<{ preview: CatalogImportPreview }>(
    `/api/scenarios/${scenarioId}/draft/time-series-sources/${encodeURIComponent(sourceId)}/catalog-preview`,
    payload,
  );
  return response.preview;
}

export async function extractDraftTimeSeriesSourceToCatalog(
  scenarioId: number,
  sourceId: string,
  payload: DraftSeriesExtractionPayload,
): Promise<ProjectTimeSeriesSet> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ time_series_set: ProjectTimeSeriesSet }>(
    `/api/scenarios/${scenarioId}/draft/time-series-sources/${encodeURIComponent(
      sourceId,
    )}/extract`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
  return response.time_series_set;
}

export async function listProjectTimeSeriesSets(
  projectId: number,
  signal?: AbortSignal,
): Promise<ProjectTimeSeriesSetSummary[]> {
  const response = await requestJson<{
    time_series_sets: ProjectTimeSeriesSetSummary[];
  }>(`/api/projects/${projectId}/time-series-sets`, { signal });
  return response.time_series_sets;
}

export async function getProjectTimeSeriesSet(
  projectId: number,
  timeSeriesSetId: number,
  signal?: AbortSignal,
): Promise<ProjectTimeSeriesSet> {
  const response = await requestJson<{ time_series_set: ProjectTimeSeriesSet }>(
    `/api/projects/${projectId}/time-series-sets/${timeSeriesSetId}`,
    { signal },
  );
  return response.time_series_set;
}

export async function listProjectHydraulicTimeSeriesSets(
  projectId: number,
  signal?: AbortSignal,
): Promise<HydraulicTimeSeriesSetSummary[]> {
  const response = await requestJson<{
    hydraulic_time_series_sets: HydraulicTimeSeriesSetSummary[];
  }>(`/api/projects/${projectId}/time-series-sets/hydraulic`, { signal });
  return response.hydraulic_time_series_sets;
}

export async function getProjectHydraulicTimeSeriesSet(
  projectId: number,
  hydraulicTimeSeriesSetId: number,
  signal?: AbortSignal,
): Promise<HydraulicTimeSeriesSet> {
  const response = await requestJson<{
    hydraulic_time_series_set: HydraulicTimeSeriesSet;
  }>(
    `/api/projects/${projectId}/time-series-sets/hydraulic/${hydraulicTimeSeriesSetId}`,
    { signal },
  );
  return response.hydraulic_time_series_set;
}

export interface HydraulicTimeSeriesSetMigrationResult {
  time_series_set: ProjectTimeSeriesSet;
  hydraulic_time_series_set_id: number;
  already_migrated: boolean;
}

export async function migrateHydraulicTimeSeriesSet(
  projectId: number,
  hydraulicTimeSeriesSetId: number,
): Promise<HydraulicTimeSeriesSetMigrationResult> {
  return postJsonWithCsrf<HydraulicTimeSeriesSetMigrationResult>(
    `/api/projects/${projectId}/time-series-sets/hydraulic/${hydraulicTimeSeriesSetId}/migrate`,
  );
}

export interface HydraulicTimeSeriesSetBulkMigrationFailure {
  hydraulic_time_series_set_id: number;
  error: string;
}

export interface HydraulicTimeSeriesSetBulkMigrationReport {
  migrated: number[];
  skipped: number[];
  failed: HydraulicTimeSeriesSetBulkMigrationFailure[];
}

export async function migrateAllHydraulicTimeSeriesSets(
  projectId: number,
): Promise<HydraulicTimeSeriesSetBulkMigrationReport> {
  return postJsonWithCsrf<HydraulicTimeSeriesSetBulkMigrationReport>(
    `/api/projects/${projectId}/time-series-sets/hydraulic/migrate-all`,
  );
}

export async function listTimeSeriesSetRevisions(
  projectId: number,
  timeSeriesSetId: number,
  signal?: AbortSignal,
): Promise<ProjectTimeSeriesSetRevision[]> {
  const response = await requestJson<{
    time_series_set_revisions: ProjectTimeSeriesSetRevision[];
  }>(
    `/api/projects/${projectId}/time-series-sets/${timeSeriesSetId}/revisions`,
    { signal },
  );
  return response.time_series_set_revisions;
}

export async function editTimeSeriesSetValues(
  projectId: number,
  timeSeriesSetId: number,
  payload: TimeSeriesSetValuesEditPayload,
): Promise<ProjectTimeSeriesSet> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ time_series_set: ProjectTimeSeriesSet }>(
    `/api/projects/${projectId}/time-series-sets/${timeSeriesSetId}/values`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
  return response.time_series_set;
}

export async function regenerateTimeSeriesSet(
  projectId: number,
  timeSeriesSetId: number,
): Promise<ProjectTimeSeriesSet> {
  const response = await postJsonWithCsrf<{
    time_series_set: ProjectTimeSeriesSet;
  }>(
    `/api/projects/${projectId}/time-series-sets/${timeSeriesSetId}/regenerate`,
  );
  return response.time_series_set;
}

export async function applyTimeSeriesTransformation(
  projectId: number,
  timeSeriesSetId: number,
  payload: TimeSeriesTransformationPayload,
): Promise<ProjectTimeSeriesSet> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ time_series_set: ProjectTimeSeriesSet }>(
    `/api/projects/${projectId}/time-series-sets/${timeSeriesSetId}/transformations`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
  return response.time_series_set;
}

export async function applyTimeSeriesCombination(
  projectId: number,
  payload: TimeSeriesTransformationPayload,
): Promise<ProjectTimeSeriesSet> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ time_series_set: ProjectTimeSeriesSet }>(
    `/api/projects/${projectId}/time-series-transformations`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
  return response.time_series_set;
}

export async function ingestTimeSeriesConnector(
  projectId: number,
  payload: TimeSeriesConnectorIngestionPayload,
): Promise<TimeSeriesConnectorIngestionResult> {
  const csrfToken = await getCsrfToken();
  return requestJson<TimeSeriesConnectorIngestionResult>(
    `/api/projects/${projectId}/time-series-sets/connector-ingest`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
}

export async function uploadTimeSeriesSetReplacementSource(
  projectId: number,
  timeSeriesSetId: number,
  file: File,
  sheetName = "",
): Promise<TimeSeriesSource> {
  const csrfToken = await getCsrfToken();
  const body = new FormData();
  body.append("source_file", file);
  if (sheetName.trim()) body.append("sheet_name", sheetName.trim());
  const response = await requestJson<{ source: TimeSeriesSource }>(
    `/api/projects/${projectId}/time-series-sets/${timeSeriesSetId}/replace/upload`,
    {
      method: "POST",
      headers: { "X-CSRF-Token": csrfToken },
      body,
    },
  );
  return response.source;
}

export async function replaceTimeSeriesSetSource(
  projectId: number,
  timeSeriesSetId: number,
  payload: TimeSeriesSetReplacePayload,
): Promise<ProjectTimeSeriesSet> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ time_series_set: ProjectTimeSeriesSet }>(
    `/api/projects/${projectId}/time-series-sets/${timeSeriesSetId}/replace`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify(payload),
    },
  );
  return response.time_series_set;
}

// TS-7 layered catalog. Reading is direct and this surface never mutates, so
// every call below is a GET and none of them carries a CSRF token.

export interface CatalogPageEnvelope<TItem> {
  items: TItem[];
  page: { limit: number; has_more: boolean; next_cursor: string | null };
  summary: { total_count: number } | null;
  facets: unknown;
  meta: { section: string; catalog_generation: number; request_id?: string };
}

export interface CatalogCoverageSummary {
  start: string | null;
  end: string | null;
  period_count: number;
  nominal_resolution_seconds: number;
  minimum_resolution_seconds: number;
  maximum_resolution_seconds: number;
  regularity: string;
  source_timezone: string | null;
}

export interface CatalogLinkSummary {
  association_count: number;
  binding_count: number;
}

export interface CatalogInputRow {
  entry_kind: "input";
  signal_id: number;
  identity: {
    series_key: string;
    display_name: string;
    description: string | null;
    status: string;
  };
  owner: { project_id: number; project_name: string };
  set: {
    id: number;
    name: string;
    version_number: number;
    version_label: string | null;
    description: string | null;
    status: string;
    visibility_scope: string;
  };
  classification: {
    semantic_type_key: string;
    data_class_key: string;
    unit_key: string;
  };
  current_revision: {
    id: number;
    number: number;
    sealed: boolean;
    created_at: string;
  };
  coverage_summary: CatalogCoverageSummary;
  origin_summary: { source_kind: string };
  link_summary: CatalogLinkSummary;
  resource_version: number;
}

export interface CatalogInputDetail {
  signal_id: number;
  identity: CatalogInputRow["identity"];
  owner: CatalogInputRow["owner"];
  set: CatalogInputRow["set"] & { scope_revision: number };
  contract: {
    semantic_type: {
      key: string;
      display_name: string;
      description: string | null;
      status: string;
      dimension_key: string;
      value_kind: string;
      default_aggregation: string;
    };
    data_class: { key: string; display_name: string; status: string };
    unit: {
      key: string;
      symbol: string;
      dimension_key: string;
      status: string;
    };
    signal_role: string;
    aggregation: string;
  };
  current_revision: {
    id: number;
    number: number;
    state: string;
    content_hash: string;
    timezone: string | null;
    timestamp_convention: string | null;
    created_at: string;
    created_by: string | null;
  };
  coverage_summary: CatalogCoverageSummary;
  origin_summary: { source_kind: string };
  link_summary: CatalogLinkSummary;
  provenance: {
    kind: string;
    source_key: string | null;
    filename: string | null;
    media_type: string | null;
    checksum: string | null;
  };
  validation_summary: { status: string | null; error_count: number };
}

export interface CatalogRevisionRow {
  id: number;
  number: number;
  state: string;
  content_hash: string | null;
  created_at: string;
  created_by: string | null;
  change_summary: string | null;
  source_kind: string;
}

export interface CatalogDescriptor {
  id: number;
  key: string;
  display_name: string;
  status: string;
  canonical_unit_key?: string;
}

export interface CatalogPreviewPoint {
  timestamp_start: string;
  timestamp_end: string;
  value: number;
  quality_flag: string | null;
}

export interface CatalogPreview {
  signal_id: number;
  revision: { id: number; content_hash: string };
  requested_range: { from: string; to: string };
  effective_range: { from: string; to: string } | null;
  sampling: string;
  max_points: number;
  source_point_count: number;
  returned_point_count: number;
  unit: { key: string; symbol: string };
  points: CatalogPreviewPoint[];
}

export interface CatalogInputQuery {
  q?: string;
  semantic_type_key?: string;
  data_class_key?: string;
  unit_key?: string;
  visibility_scope?: string;
  signal_status?: string;
  order?: string;
  limit?: number;
  cursor?: string | null;
}

export function catalogInputSearchParams(
  query: CatalogInputQuery,
): URLSearchParams {
  const params = new URLSearchParams();
  const append = (key: string, value: string | undefined) => {
    if (value && value.trim()) params.set(key, value.trim());
  };
  append("q", query.q);
  append("semantic_type_key", query.semantic_type_key);
  append("data_class_key", query.data_class_key);
  append("unit_key", query.unit_key);
  append("visibility_scope", query.visibility_scope);
  append("signal_status", query.signal_status);
  append("order", query.order);
  if (query.limit) params.set("limit", String(query.limit));
  if (query.cursor) params.set("cursor", query.cursor);
  return params;
}

export async function listCatalogInputs(
  query: CatalogInputQuery,
  signal?: AbortSignal,
): Promise<CatalogPageEnvelope<CatalogInputRow>> {
  const params = catalogInputSearchParams(query);
  const search = params.toString();
  return requestJson<CatalogPageEnvelope<CatalogInputRow>>(
    `/api/time-series/catalog/inputs${search ? `?${search}` : ""}`,
    { signal },
  );
}

export async function getCatalogInputDetail(
  signalId: number,
  signal?: AbortSignal,
): Promise<CatalogInputDetail> {
  return requestJson<CatalogInputDetail>(
    `/api/time-series/catalog/inputs/${signalId}`,
    { signal },
  );
}

export async function listCatalogInputRevisions(
  signalId: number,
  signal?: AbortSignal,
): Promise<CatalogPageEnvelope<CatalogRevisionRow>> {
  return requestJson<CatalogPageEnvelope<CatalogRevisionRow>>(
    `/api/time-series/catalog/inputs/${signalId}/revisions`,
    { signal },
  );
}

export async function listCatalogDescriptors(
  kind: string,
  signal?: AbortSignal,
  context?: { linkableObjectId: number; usage: "association" | "execution" },
): Promise<CatalogPageEnvelope<CatalogDescriptor>> {
  const params = new URLSearchParams({ kind, limit: "200" });
  if (context) {
    params.set("context_linkable_object_id", String(context.linkableObjectId));
    params.set("context_usage", context.usage);
  }
  return requestJson<CatalogPageEnvelope<CatalogDescriptor>>(
    `/api/time-series/catalog/descriptors?${params.toString()}`,
    { signal },
  );
}

export interface CatalogPreviewQuery {
  revisionId: number;
  from: string;
  to: string;
  sampling: string;
  maxPoints: number;
}

export async function getCatalogInputPreview(
  signalId: number,
  query: CatalogPreviewQuery,
  signal?: AbortSignal,
): Promise<CatalogPreview> {
  const params = new URLSearchParams({
    revision_id: String(query.revisionId),
    from: query.from,
    to: query.to,
    sampling: query.sampling,
    max_points: String(query.maxPoints),
  });
  return requestJson<CatalogPreview>(
    `/api/time-series/catalog/inputs/${signalId}/preview?${params.toString()}`,
    { signal },
  );
}

// TS-7 protected mutation journey. Chapter 6.7: the inverse flow, opened from
// an object, reads the same catalog with a candidate context so the compatible
// and the refused rows come back from the one evaluator.

export interface CatalogCompatibilityError {
  code: string;
  message_key: string;
  message: string;
  field: string | null;
  context: Record<string, unknown>;
}

export interface CatalogCompatibilityDecision {
  allowed: boolean;
  compatibility_rule_id: number | null;
  rule_version: number | null;
  contract_version: number;
  errors: CatalogCompatibilityError[];
  primary_error: CatalogCompatibilityError | null;
}

export interface CatalogCandidateRow extends CatalogInputRow {
  compatibility_decision: CatalogCompatibilityDecision;
}

export interface ObjectCandidateRow {
  object: {
    id: number;
    project_id: number;
    object_kind: string;
    object_type_key: string;
    object_key: string;
    display_name: string;
    status: string;
  };
  compatibility_decision: CatalogCompatibilityDecision;
  selectable: boolean;
}

export interface SignalObjectCandidateQuery {
  targetProjectId: number;
  bindingRoleKey: string;
  usage: "association" | "execution";
  scenarioId?: number | null;
  variantId?: number | null;
  q?: string;
  cursor?: string | null;
}

export async function listObjectCandidatesForSignal(
  signalId: number,
  query: SignalObjectCandidateQuery,
  signal?: AbortSignal,
): Promise<CatalogPageEnvelope<ObjectCandidateRow>> {
  const params = new URLSearchParams({
    target_project_id: String(query.targetProjectId),
    binding_role_key: query.bindingRoleKey,
    usage: query.usage,
    // Chapter 8.7: the refused rows are explained, so the surface asks for
    // them on purpose instead of showing a shorter list.
    include_denied: "true",
  });
  if (query.usage === "execution") {
    params.set("context_scenario_id", String(query.scenarioId ?? ""));
    params.set("context_variant_id", String(query.variantId ?? ""));
  }
  if (query.q?.trim()) params.set("q", query.q.trim());
  if (query.cursor) params.set("cursor", query.cursor);
  return requestJson<CatalogPageEnvelope<ObjectCandidateRow>>(
    `/api/time-series/catalog/inputs/${signalId}/object-candidates?${params.toString()}`,
    { signal },
  );
}

export interface ObjectSourceCandidateQuery {
  linkableObjectId: number;
  bindingRoleKey: string;
  usage: "association" | "execution";
  scenarioId?: number | null;
  variantId?: number | null;
  q?: string;
  limit?: number;
  cursor?: string | null;
  compatibility?: "allowed" | "all";
}

export async function listCatalogSourcesForObject(
  query: ObjectSourceCandidateQuery,
  signal?: AbortSignal,
): Promise<CatalogPageEnvelope<CatalogCandidateRow>> {
  const params = new URLSearchParams({
    context_linkable_object_id: String(query.linkableObjectId),
    context_binding_role_key: query.bindingRoleKey,
    context_usage: query.usage,
    compatibility: query.compatibility ?? "allowed",
  });
  if (query.usage === "execution") {
    params.set("context_scenario_id", String(query.scenarioId ?? ""));
    params.set("context_variant_id", String(query.variantId ?? ""));
  }
  if (query.q?.trim()) params.set("q", query.q.trim());
  if (query.limit) params.set("limit", String(query.limit));
  if (query.cursor) params.set("cursor", query.cursor);
  return requestJson<CatalogPageEnvelope<CatalogCandidateRow>>(
    `/api/time-series/catalog/inputs?${params.toString()}`,
    { signal },
  );
}

// Chapter 6.8: every mutation is a two-phase batch, even with a single row,
// and the commit never travels without its token, ETag and idempotency key.

export interface MutationCommitGuards {
  prevalidationToken: string;
  commitEtag: string;
  idempotencyKey: string;
}

export interface AssociationOperationRequest {
  client_operation_id: string;
  action: "add" | "replace" | "archive" | "revalidate";
  signal_id?: number;
  linkable_object_id?: number;
  binding_role_key?: string;
  expected_absent?: boolean;
  association_id?: number;
  expected_lifecycle_revision?: number;
  reason_code: string;
  reason_text?: string;
}

export interface AssociationBatchRequest {
  target_project_id: number;
  operations: AssociationOperationRequest[];
}

export interface BatchOperationVerdict {
  client_operation_id: string;
  action: string;
  verdict: "accepted" | "rejected" | "confirmation_required";
  compatibility_decision?: CatalogCompatibilityDecision;
  errors: CatalogCompatibilityError[];
  comparison: { before: unknown; after: unknown };
}

export interface BatchPrevalidation {
  normalized_request: unknown;
  request_hash: string;
  operations: BatchOperationVerdict[];
  can_commit: boolean;
  requires_confirmation: boolean;
  expires_at: string;
  prevalidation_token: string;
  commit_etag: string;
  request_id?: string;
}

export interface BatchCommitResult {
  outcome: string;
  batch_id: string;
  operations: Record<string, unknown>[];
  request_id?: string;
}

async function postJsonWithGuards<T>(
  path: string,
  body: unknown,
  guards: MutationCommitGuards,
): Promise<T> {
  const csrfToken = await getCsrfToken();
  return requestJson<T>(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      "If-Match": guards.commitEtag,
      "Idempotency-Key": guards.idempotencyKey,
    },
    body: JSON.stringify(body),
  });
}

export async function prevalidateCatalogAssociations(
  request: AssociationBatchRequest,
): Promise<BatchPrevalidation> {
  return postJsonWithCsrf<BatchPrevalidation>(
    "/api/time-series/catalog/association-prevalidations",
    request,
  );
}

export async function commitCatalogAssociations(
  request: AssociationBatchRequest,
  guards: MutationCommitGuards,
): Promise<BatchCommitResult> {
  return postJsonWithGuards<BatchCommitResult>(
    "/api/time-series/catalog/association-batches",
    {
      ...request,
      prevalidation_token: guards.prevalidationToken,
      confirmed: true,
    },
    guards,
  );
}

// Chapter 7.9 / 8.6: a shared generic source seen from one object. The whole
// impact is answered before the caller decides, and the two outcomes come back
// already ordered by the declared intent.

export interface SharedSourceImpact {
  source: {
    set_id: number;
    set_name: string | null;
    visibility_scope: string | null;
    owner_project_id: number | null;
    owner_project_name: string | null;
    current_revision_id: number | null;
    current_revision_number: number | null;
    current_content_hash: string | null;
    signal_count: number;
  };
  associations: { total: number; other_objects: number };
  bindings: {
    total_active: number;
    current: number;
    pinned: number;
    projects_affected: number;
    variants_affected: number;
  };
  effect: {
    bindings_will_become_stale: number;
    associations_will_require_revalidation: number;
  };
  listed_consumers: {
    linkable_object_id: number;
    project_id: number;
    relation: string;
  }[];
  consumers_truncated: boolean;
}

export interface SharedSourceAlternative {
  kind: "derive_object_specific" | "publish_shared";
  label_key: string;
  available: boolean;
  requires_admin: boolean;
  unavailable_code: string | null;
  href: string;
}

export interface ObjectCatalogAssociationView {
  association: {
    association_id: number;
    signal_id: number;
    set_id: number;
    series_key: string;
    display_name: string;
    binding_role_key: string;
    status: string;
    linkable_object_id: number;
    project_id: number;
  };
  impact: SharedSourceImpact;
  impact_fingerprint: string;
  recommendation: string;
  requires_confirmation: boolean;
  derivation_required: boolean;
  derivation_required_codes: string[];
  alternatives: SharedSourceAlternative[];
  set_signals: {
    signal_id: number;
    series_key: string;
    display_name: string;
    semantic_type_key: string;
    unit_key: string;
  }[];
  links: Record<string, string>;
  capabilities: {
    publish_shared: boolean;
    derive_object_specific: boolean;
    preview_source: boolean;
  };
  request_id?: string;
}

export interface SharedSourceTarget {
  projectId: number;
  linkableObjectId: number;
  associationId: number;
}

function associationRoot(target: SharedSourceTarget): string {
  return (
    `/api/projects/${target.projectId}/linkable-objects/` +
    `${target.linkableObjectId}/time-series/catalog-associations/` +
    `${target.associationId}`
  );
}

export async function getObjectCatalogAssociation(
  target: SharedSourceTarget,
  intent: "local" | "shared",
  signal?: AbortSignal,
): Promise<ObjectCatalogAssociationView> {
  return requestJson<ObjectCatalogAssociationView>(
    `${associationRoot(target)}?intent=${intent}`,
    { signal },
  );
}

export interface IngestionPoint {
  timestamp_start: string;
  duration_seconds: number;
  values: Record<string, { value: number }>;
}

export interface SharedSeriesIngestionRequest {
  mode: "replace_full" | "append_tail";
  expected_base: { revision_id: number; content_hash: string };
  revision_contract?: Record<string, unknown>;
  source?: { kind: string; display_name: string };
  points: IngestionPoint[];
}

export interface IngestionReceipt {
  file?: {
    original_filename: string;
    columns: string[];
    available_sheets: string[];
    selected_sheet: string | null;
    preview_rows: Record<string, unknown>[];
  };
  ingestion_id: string;
  channel: string;
  state: string;
  mode: string;
  normalized: {
    point_count?: number;
    period_count?: number;
    value_count?: number;
    coverage_start: string | null;
    coverage_end: string | null;
    content_hash: string | null;
    [key: string]: unknown;
  };
  validation: {
    valid: boolean;
    error_count: number;
    errors: {
      code: string;
      message?: string;
      location?: {
        sheet?: string;
        source_row_number?: number;
        column?: string;
      };
    }[];
    errors_truncated: boolean;
  };
  impact: Record<string, unknown>;
  requires_confirmation: boolean;
  validation_token: string | null;
  capabilities: Record<string, boolean>;
  expires_at: string;
  impact_fingerprint?: string;
  derivation_required?: boolean;
  derivation_required_codes?: string[];
  alternatives?: SharedSourceAlternative[];
  etag?: string;
}

export async function prepareSharedSeriesIngestion(
  target: SharedSourceTarget,
  request: SharedSeriesIngestionRequest,
): Promise<IngestionReceipt> {
  const response = await postJsonWithCsrf<{ ingestion: IngestionReceipt }>(
    `${associationRoot(target)}/shared-series/revision-ingestions/points`,
    request,
  );
  return response.ingestion;
}

export interface SharedSeriesPublicationRequest {
  validation_token: string;
  impact_fingerprint: string;
  confirm: boolean;
  comprehension_acknowledged: boolean;
  reason_code: string;
  reason_text: string;
}

export async function publishSharedSeriesIngestion(
  target: SharedSourceTarget,
  ingestionId: string,
  request: SharedSeriesPublicationRequest,
  guards: MutationCommitGuards,
): Promise<Record<string, unknown>> {
  const response = await postJsonWithGuards<{
    publication: Record<string, unknown>;
  }>(
    `${associationRoot(target)}/shared-series/revision-ingestions/` +
      `${encodeURIComponent(ingestionId)}/publications`,
    request,
    guards,
  );
  return response.publication;
}

// -- The object-specific series, created from its own object (chapter 7.5) --
//
// The object root is the only authority: the owner, the project and the entity
// pair never travel in the payload, so every call here goes through the object
// that owns the series and nothing else.

export interface ObjectSeriesTarget {
  projectId: number;
  linkableObjectId: number;
}

function objectSeriesRoot(target: ObjectSeriesTarget): string {
  return (
    `/api/projects/${target.projectId}/linkable-objects/` +
    `${target.linkableObjectId}/time-series/object-series`
  );
}

export interface ObjectSeriesDefinitionRequest {
  object_series_key: string;
  display_name: string;
  description?: string;
  intended_binding_role_key: string;
  semantic_type_key: string;
  unit_key: string;
  data_class_key: string;
  timezone: string;
  temporal_contract: {
    regularity: string;
    nominal_resolution_seconds: number;
    timestamp_convention: string;
  };
  source_expectation?: { kind: string; display_name: string };
}

export interface ObjectSeriesDefinition {
  signal_id: number;
  object_series_key: string;
  display_name: string;
  source_kind: string;
  set_status: string;
  availability: string;
  binding_ready: boolean;
  resource_version: number;
  current_revision: Record<string, unknown> | null;
  compatible_role_keys: string[];
  owner: {
    project_id: number;
    linkable_object_id: number;
    object_kind: string;
    object_type_key: string;
  };
  [key: string]: unknown;
}

export async function createObjectSeriesDefinition(
  target: ObjectSeriesTarget,
  request: ObjectSeriesDefinitionRequest,
  idempotencyKey: string,
): Promise<{ series: ObjectSeriesDefinition; etag: string }> {
  const csrfToken = await getCsrfToken();
  const response = await requestJsonWithHeaders<{
    object_series: ObjectSeriesDefinition;
  }>(objectSeriesRoot(target), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(request),
  });
  return {
    series: response.body.object_series,
    etag: response.headers.get("ETag") ?? "",
  };
}

export interface ObjectSeriesIngestionRequest {
  mode: "replace_full" | "append_tail";
  expected_base: { revision_id: number; content_hash: string } | null;
  revision_contract?: Record<string, unknown>;
  source?: { kind: string; display_name: string };
  points: IngestionPoint[];
}

export async function prepareObjectSeriesIngestion(
  target: ObjectSeriesTarget,
  signalId: number,
  request: ObjectSeriesIngestionRequest,
): Promise<IngestionReceipt> {
  const response = await postJsonWithCsrf<{ ingestion: IngestionReceipt }>(
    `${objectSeriesRoot(target)}/${signalId}/revision-ingestions/points`,
    request,
  );
  return response.ingestion;
}

export async function uploadObjectSeriesFile(
  target: ObjectSeriesTarget,
  signalId: number,
  file: File,
  idempotencyKey: string,
): Promise<IngestionReceipt> {
  const form = new FormData();
  form.append("file", file);
  const response = await requestJson<{ ingestion: IngestionReceipt }>(
    `${objectSeriesRoot(target)}/${signalId}/revision-ingestions/files`,
    {
      method: "POST",
      headers: {
        "X-CSRF-Token": await getCsrfToken(),
        "Idempotency-Key": idempotencyKey,
      },
      body: form,
    },
  );
  return response.ingestion;
}

export async function mapObjectSeriesFile(
  target: ObjectSeriesTarget,
  signalId: number,
  ingestionId: string,
  mapping: Record<string, unknown>,
): Promise<IngestionReceipt> {
  const response = await requestJson<{ ingestion: IngestionReceipt }>(
    `${objectSeriesRoot(target)}/${signalId}/revision-ingestions/${encodeURIComponent(ingestionId)}/mapping`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": await getCsrfToken(),
      },
      body: JSON.stringify(mapping),
    },
  );
  return response.ingestion;
}

export function previewObjectSeriesFile(
  target: ObjectSeriesTarget,
  signalId: number,
  ingestionId: string,
) {
  return requestJson<{
    source_row_count: number;
    returned_row_count: number;
    rows: Record<string, unknown>[];
  }>(
    `${objectSeriesRoot(target)}/${signalId}/revision-ingestions/${encodeURIComponent(ingestionId)}/preview?max_rows=5`,
  );
}

export interface ObjectSeriesPublicationRequest {
  validation_token: string;
  confirm: boolean;
  reason_code: string;
  reason_text?: string;
}

export async function publishObjectSeriesIngestion(
  target: ObjectSeriesTarget,
  signalId: number,
  ingestionId: string,
  request: ObjectSeriesPublicationRequest,
  guards: { commitEtag: string; idempotencyKey: string },
): Promise<Record<string, unknown>> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{
    publication: Record<string, unknown>;
  }>(
    `${objectSeriesRoot(target)}/${signalId}/revision-ingestions/` +
      `${encodeURIComponent(ingestionId)}/publications`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
        "If-Match": guards.commitEtag,
        "Idempotency-Key": guards.idempotencyKey,
      },
      body: JSON.stringify(request),
    },
  );
  return response.publication;
}

export interface ObjectSeriesDerivationRequest {
  object_series_key: string;
  display_name: string;
  description?: string;
  reason_code: string;
  reason_text: string;
}

export interface ObjectSeriesDerivationPrevalidation {
  can_commit: boolean;
  source: { revision_id: number; content_hash: string };
  reassignments: { associations: number; bindings: number };
  proposed: { period_count: number; [key: string]: unknown };
  prevalidation_token: string;
  request_id?: string;
}

export async function prevalidateObjectSeriesDerivation(
  target: SharedSourceTarget,
  request: ObjectSeriesDerivationRequest,
): Promise<ObjectSeriesDerivationPrevalidation> {
  return postJsonWithCsrf<ObjectSeriesDerivationPrevalidation>(
    `${associationRoot(target)}/object-series-derivation-prevalidations`,
    request,
  );
}

export async function commitObjectSeriesDerivation(
  target: SharedSourceTarget,
  request: ObjectSeriesDerivationRequest & {
    prevalidation_token: string;
    confirmed: boolean;
    source_revision: { revision_id: number; content_hash: string };
  },
  idempotencyKey: string,
): Promise<Record<string, unknown>> {
  const csrfToken = await getCsrfToken();
  const response = await requestJson<{ derivation: Record<string, unknown> }>(
    `${associationRoot(target)}/object-series-derivations`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(request),
    },
  );
  return response.derivation;
}

export interface CaseBindingRow {
  object: { id: number; display_name: string };
  binding_id: number;
  scenario_id: number;
  case_input_variant_id: number;
  signal_id: number;
  signal: { id: number; series_key: string; display_name: string };
  time_series_set_id: number;
  set_revision_id: number;
  bound_content_hash: string;
  revision: {
    mode: string | null;
    id: number;
    content_hash: string;
    observed_current_revision_id: number | null;
    current_revision_id: number;
  };
  binding_role: { id: number; key: string; display_name: string };
  catalog_association_id: number | null;
  source_kind: string;
  status: string;
  state: string;
  lifecycle_revision: number;
}

export interface CaseBindingPage {
  items: CaseBindingRow[];
  page: { limit: number; has_more: boolean; next_cursor: string | null };
  summary: { total_count: number };
  meta: {
    scenario_id: number;
    variant_id: number;
    bindings_revision: number;
    request_id?: string;
  };
}

export interface BindingRevisionSelection {
  mode: "current" | "pinned";
  revision_id: number;
  content_hash: string;
}

export interface BindingOperationRequest {
  client_operation_id: string;
  action:
    | "create"
    | "replace"
    | "remove"
    | "restore"
    | "revalidate_current"
    | "revalidate_pinned";
  linkable_object_id?: number;
  binding_role_key?: string;
  signal_id?: number;
  revision?: BindingRevisionSelection;
  catalog_association_id?: number | null;
  binding_id?: number;
  expected_lifecycle_revision?: number;
  reason_code: string;
  reason_text?: string;
}

export interface BindingBatchRequest {
  expected_bindings_revision: number;
  operations: BindingOperationRequest[];
}

export async function listCaseTimeSeriesBindings(
  scenarioId: number,
  variantId: number,
  signal?: AbortSignal,
): Promise<CaseBindingPage> {
  return requestJson<CaseBindingPage>(
    `/api/scenarios/${scenarioId}/case-variants/${variantId}/time-series-bindings`,
    { signal },
  );
}

export async function prevalidateCaseBindings(
  scenarioId: number,
  variantId: number,
  request: BindingBatchRequest,
): Promise<BatchPrevalidation> {
  return postJsonWithCsrf<BatchPrevalidation>(
    `/api/scenarios/${scenarioId}/case-variants/${variantId}/time-series-binding-prevalidations`,
    request,
  );
}

export async function commitCaseBindings(
  scenarioId: number,
  variantId: number,
  request: BindingBatchRequest,
  guards: MutationCommitGuards,
): Promise<BatchCommitResult> {
  return postJsonWithGuards<BatchCommitResult>(
    `/api/scenarios/${scenarioId}/case-variants/${variantId}/time-series-binding-batches`,
    {
      ...request,
      prevalidation_token: guards.prevalidationToken,
      confirmed: true,
    },
    guards,
  );
}

export interface ObjectTimeSeriesBindingUsage {
  binding_id: number;
  scenario_id: number;
  scenario_name: string;
  variant_id: number;
  variant_name: string;
  binding_role_key: string;
  revision_id: number;
  revision_number: number;
  content_hash: string;
  state: string;
  execution_blocked: boolean;
}

export interface ObjectTimeSeriesContextRow {
  source_kind: "catalog" | "object_specific";
  signal_id: number;
  set_id: number;
  series_key: string;
  display_name: string;
  semantic_type_key: string;
  unit_key: string;
  data_class_key: string;
  availability: string;
  current_revision: {
    revision_id: number;
    revision_number: number;
    content_hash?: string;
    coverage_start: string | null;
    coverage_end: string | null;
    period_count: number;
    value_count: number;
  } | null;
  temporal_contract: {
    regularity: string;
    nominal_resolution_seconds: number;
    timestamp_convention: string;
    timezone: string | null;
  };
  compatible_role_keys: string[];
  need: {
    binding_role_key: string;
    source: "catalog_association" | "object_specific_intention";
  };
  association: {
    association_id: number;
    binding_role_key: string;
    status: string;
    state: string;
  } | null;
  binding_state: "bound" | "unbound";
  binding_summary: {
    total_count: number;
    truncated: boolean;
    items: ObjectTimeSeriesBindingUsage[];
  };
  updated_at: string;
}

export interface ObjectTimeSeriesContextPage {
  items: ObjectTimeSeriesContextRow[];
  page: { limit: number; has_more: boolean; next_cursor: string | null };
  summary: { total_count: number };
  meta: {
    section: "object_context";
    project_id: number;
    linkable_object_id: number;
    object: {
      id: number;
      display_name: string;
      object_kind: string;
      object_type_key: string;
    };
    catalog_generation: number;
    request_id?: string;
  };
}

export interface ObjectTimeSeriesContextQuery {
  q?: string;
  kind?: "all" | "catalog" | "object_specific";
  cursor?: string | null;
}

export async function getObjectTimeSeriesContext(
  projectId: number,
  linkableObjectId: number,
  query: ObjectTimeSeriesContextQuery,
  signal?: AbortSignal,
): Promise<ObjectTimeSeriesContextPage> {
  const params = new URLSearchParams();
  if (query.q?.trim()) params.set("q", query.q.trim());
  if (query.kind && query.kind !== "all") params.set("kind", query.kind);
  if (query.cursor) params.set("cursor", query.cursor);
  const search = params.toString();
  return requestJson<ObjectTimeSeriesContextPage>(
    `/api/projects/${projectId}/linkable-objects/${linkableObjectId}/time-series${search ? `?${search}` : ""}`,
    { signal },
  );
}
