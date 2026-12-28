# EnergyDispatch

Julia package for the single-BESS price-taker dispatch MVP. The sample case
lives in `data/cases/arbitrage_mvp` and reads scalar configuration from YAML
plus hourly prices and durations from CSV.

## Run Tests

From the repository root:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

## React UI

React is the only supported application UI. FastAPI serves the compiled
`frontend/dist` bundle under `/react`, including direct React Router paths such
as `/react/system`, and keeps owning the JSON API, authentication, uploads,
orchestration, downloads, and static hosting. There is no legacy server-rendered
fallback: the obsolete HTML forms and presentation helpers have been removed, and
established bookmarks (`/login`, `/projects`, `/scenarios/:id`, `/runs/:id`,
`/client/...`, and the rest) now redirect to their `/react` equivalents. API,
generated asset, health, and artifact-download URLs are never captured by the SPA
fallback.

Install the locked frontend dependencies and run local development:

```powershell
cd frontend
npm ci
$env:BESS_API_ORIGIN = "http://127.0.0.1:8000"
npm run dev
```

Stable verification commands, run from `frontend/`:

```powershell
npm run api:generate  # regenerate OpenAPI document and TypeScript API types
npm run api:check     # fail when committed API types drift
npm run check         # TypeScript, ESLint, and formatting checks
npm test              # focused behavior tests
npm run browser:install # install isolated Chromium once
npm run test:browser  # production build + isolated FastAPI/Chromium smoke test
npm run build         # reproducible production bundle in frontend/dist
```

The browser suite under `frontend/e2e/` includes
`smoke-accessibility.spec.ts`, which runs automated axe-core accessibility
audits and keyboard-only smoke checks against representative auth, admin,
editor, results, and client portal pages. The isolated smoke app uses an
in-memory database; set `DATABASE_URL=sqlite:///:memory:` when a local
PostgreSQL instance is not running so the FastAPI import path does not require a
live database.

Cache headers support safe frontend deployment and rollback: the SPA entry
(`/react`) is served with `Cache-Control: no-cache` so a new build is picked up
immediately, while fingerprinted assets under `/react/assets` are served
`public, max-age=31536000, immutable`.

After `npm run build`, the normal FastAPI service serves the production React
application at `http://127.0.0.1:8000/react`. The browser smoke test uses an
isolated in-memory database and port `8123`; it does not modify application data.

## Public documentation

FastAPI serves `/llms.txt`, the HTML directory at `/docs/agents`, and the
Markdown directory at `/docs/agents/index.md` without requiring JavaScript or
a session. The sign-in screen and application header link to the reader.
Download all public guides as a single Markdown file at
`/docs/agents/completo.md` or one chapter at `/docs/agents/<slug>.md`.
`/llms-full.txt` serves the same complete document as plain text.
The combined file uses internal links for navigation between chapters.
The HTTP Link header and React metadata point to the current task's Markdown.
The public guides describe workflows only. Project data and OpenAPI keep
their existing access checks.

To publish a guide, add a reviewed Markdown file under `docs/agents/` with an
H1, a short plain-text summary and the instructions separated by blank lines.
Register its slug and route pattern in `docs/agents/guides.json`. This file is
both the publication list and the shared route map. Patterns must match the
whole path without `/react`, first with `?section=...` and then without it.
Use `/docs/agents/<slug>.md` for links between guides. The reader converts
these to HTML links automatically. Never include account or project data.

Deploy `docs/agents/` with the backend and install `requirements.txt`. Restart
FastAPI and rebuild React after changing the route map. Run
`python -m unittest tests.test_agent_docs` and, from `frontend/`,
`npm run test:browser -- e2e/agent-docs.spec.ts` for coverage.

## Optimization desk

The optimization desk is available to analysts/admins from **Escenario → Mesa**,
next to **Resumen**, with contextual help under
**Cómo usar la mesa**. It supports saved views, versioned inputs, electrical and
hydraulic runs, comparisons, history and CSV export. See the
[user guide](docs/mesa_optimizacion/guia_usuario.md) and
[local delivery tracker](docs/mesa_optimizacion/tracker.md).

## Hydraulic simulation from a promoted version


The run detail at `/react/runs/:id` shows live progress while waiting for results:
Julia data validation/preparation, model construction, optimization, and output
writing. It polls every second and displays elapsed time, the latest MIP gap
reported by HiGHS, and a scrollable solver log. The gap remains unavailable until
the solver reports it (continuous models may not report a MIP gap). Elapsed time
includes preparation and stops when the run finishes, including failures.

New executions retain `progress.jsonl` and `solver.log` in their artifact logs,
including on timeout, and expose them as downloadable audit artifacts. The API
returns only the last 64 KiB of each log. Existing runs launched before this
instrumentation cannot reconstruct live solver progress. Rebuild the frontend
and restart a backend running without reload to activate the feature.

In the hydraulic diagram, **Preparar simulación** opens the latest promoted
network. The same form is available at `/react/scenario-versions/:id` for a v3
version. Choose a CMg series, a UTC range `[start, end)`, and a step in hours;
then use **Revisar simulación** and **Ejecutar simulación**. For August through
October 2026, the exclusive end is `2026-11-01T00:00:00Z`.

CMg can be selected from the project's catalog or imported directly as CSV/XLSX
(first sheet), with columns `timestamp`, `duration_hours`, and
`price_usd_per_mwh`. Specify the file's time zone; explicit offsets are honored.
Negative prices are supported. Changed imports under the same name create a new
catalog version; identical values with the same data kind reuse the existing
version. The draft editor is not involved in this workflow.

The preparation uses the selected version's network, inflows, parameters,
terminal conditions and initial state. It creates a new immutable executable
version and preserves the source version and diagram. Initial reservoir volumes
and steady initial flows apply at the selected start; explicit initial-arrival
schedules retain their absolute timestamps and must be compatible with it.
Change physical parameters in the diagram and promote again when needed.

Resampling is explicit: inflows and CMg use duration-weighted means, reach minimum
flows use the maximum over each target interval, and finer intervals retain
constant source values. Refinement does not add information. Gaps, overlaps,
missing coverage and incomplete target steps block preparation. The selected
range, step, source version and CMg revision/hash are recorded with the run;
changes after review require another review. Stale derived CMg sets must be
regenerated. This adds a version-based workflow; existing draft/variant execution
retains its own semantics.

The v3 field `hydraulic_objective: "market_value"` requires a finite
`price_usd_per_mwh` in every period. This common price applies to all units;
the objective is generation revenue plus terminal water value minus configured
reach penalties. `energy` (also the legacy default when the field is absent)
preserves the existing energy objective. Economic outputs include prices and
`hydro_revenue_usd` in `dispatch.csv`, and `total_revenue_usd` in the hydraulic
summary totals. Julia still enforces the network's physical constraints.

The simulation form also provides **Valor del agua al final del período** for
each reservoir, in USD/hm³, and **Gap relativo de parada (%)**. Existing reservoir
values and solver tolerances are loaded from the source version; absent values
start at zero water value and 0.01% gap (the HiGHS default). A gap input of `1`
means 1%, persisted as `solver.options.mip_rel_gap: 0.01`. This is a MIP stopping
tolerance, not a time limit or a continuous-model tolerance; other configured
stopping limits remain active. See the
[HiGHS option definitions](https://ergo-code.github.io/HiGHS/dev/options/definitions/#mip_rel_gap).

The economic objective adds `sum(water_value_usd_per_hm3 * final_storage_hm3)`
once at the end, alongside generation revenue and configured penalties. For
example, 2 hm³ remaining at 10,000 USD/hm³ contributes 20,000 USD. Final storage
constraints still apply: `equal_initial` makes that reservoir's terminal value
constant, while `min_terminal` remains a lower bound. For a cascade, specify the
future value of water at each reservoir's location, considering its downstream
generation opportunities. Pure energy preparation requires zero monetary water
values to avoid adding USD to MWh.

The preparation API accepts optional `terminal_water_values_usd_per_hm3` (a map
from reservoir ID to nonnegative value) and `mip_rel_gap` (a nonnegative fraction).
Omitted values inherit the source configuration. Overrides affect only the new
execution version; other solver options and physical parameters are preserved.
Both settings appear in the review and run provenance, and changing either
requires a new review. Results report `terminal_water_value_usd` separately from
generation revenue, with its CSV contribution only in the final period.

API: `GET/POST /api/scenarios/:id/hydraulic-simulation/prices` lists/imports CMg;
`POST /api/scenario-versions/:id/hydraulic-simulation/preview` validates the
configuration; `/run` requires the returned `expected_preparation_hash` and uses
the existing run queue. Python API tests are in `tests/test_hydraulic_simulation.py`
(including a real Julia executor integration), browser-component tests in
`frontend/src/HydraulicSimulation.test.tsx`, and solver examples in
`test/hydraulic_economics.jl` and `test/hydraulic_economic_validation.jl`.

## Run The Sample Case

This command loads `data/cases/arbitrage_mvp`, solves the dispatch model with
HiGHS, and writes a run folder under `outputs/arbitrage_mvp/<run_timestamp>/`.

```powershell
julia --project=. -e "using EnergyDispatch; run_output = EnergyDispatch.run_case(ARGS[1]); println(run_output.output_dir)" data/cases/arbitrage_mvp
```

Each run folder contains:

- `dispatch.csv`
- `summary.json`
- `config_resolved.yaml`
- `model_metadata.json`

## Run A System Case JSON

Iteration 2 adds a parallel hybrid system-dispatch API for a versioned
`system_case.json` containing graph nodes, edges, common time series, solver
settings, and asset constraints. The sample hybrid case lives at
`data/cases/hybrid_system/system_case.json` and includes one bus, one solar
renewable, one BESS, one grid connection with import/export limits, and one
local load.

Use the Julia API when embedding the optimizer in another Julia caller:

```powershell
julia --project=. -e "using EnergyDispatch; system_case = EnergyDispatch.load_system_case(ARGS[1]); data = EnergyDispatch.normalize_system_case(system_case); result = EnergyDispatch.solve_system_dispatch(data); println(result.termination_status)" data/cases/hybrid_system/system_case.json
```

Use `EnergyDispatch.run_system_case` to solve and persist machine-readable
outputs:

```powershell
julia --project=. -e "using EnergyDispatch; run_output = EnergyDispatch.run_system_case(ARGS[1]; output_root = ARGS[2]); println(run_output.output_dir)" data/cases/hybrid_system/system_case.json outputs
```

The process-friendly CLI for a future Python worker is:

```powershell
julia --project=. scripts/run_system_case.jl data/cases/hybrid_system/system_case.json --output-root outputs
```

On success the CLI prints compact JSON to stdout with `case_name`,
`run_timestamp`, `output_dir`, `summary_path`, and `termination_status`. On
validation or solve failure it exits nonzero and writes error JSON to stderr, so
stdout remains parseable by the caller.

System periods may use the legacy single price field:

```json
"price_usd_per_mwh": 45.0
```

or paired import/export prices:

```json
"import_price_usd_per_mwh": 55.0,
"export_price_usd_per_mwh": 38.0
```

When separate prices are present, import cost and export revenue drive the
objective and are included in result outputs. Legacy single-price cases remain
valid and keep the existing `price_usd_per_mwh` output column.

Iteration 5 adds `bess_system_dispatch.v2` Julia contract paths for
simple-reservoir hydro assets. The linear sample lives at
`data/cases/linear_hydro_system/system_case.json` and the piecewise sample lives
at `data/cases/piecewise_hydro_system/system_case.json`. Both can be run through
the same API or CLI:

```powershell
julia --project=. scripts/run_system_case.jl data/cases/linear_hydro_system/system_case.json --output-root outputs
julia --project=. scripts/run_system_case.jl data/cases/piecewise_hydro_system/system_case.json --output-root outputs
```

Hydro nodes use `hydro_inflow_m3s` time-series values, reservoir storage in
`hm3`, turbine and spill flows in `m3/s`, a mandatory reservoir
storage/elevation curve, terminal storage settings, spill penalty, and terminal
water value. Linear hydro uses `power_per_flow_mw_per_m3s`; piecewise hydro
uses explicit nonconvex or nonmonotone `(flow_m3s, power_mw)` breakpoints through
`PiecewiseLinearOpt`. Legacy `bess_system_dispatch.v1` cases remain accepted.

### Simple Reservoir Hydro Scope

`bess_system_dispatch.v2` adds one `hydro` node type. One hydro node represents
one independent reservoir and one associated plant connected to the common
one-bus PCC. Multiple hydro nodes are allowed, but they are independent and
share only the electrical bus balance.

The hydro scope excludes hydraulic cascades, hydraulic network routing,
travel-time delays, pumped storage, multiple reservoirs coupled to one plant,
multiple plants sharing one reservoir, and generation curves that depend on
reservoir elevation or head. Electrical modeling remains one-bus; graph edges
are logical connectivity only.

### Hydro Units And Flow Conversion

Hydro storage uses `hm3`. Inflow, turbine flow, spill flow, and minimum release
use `m3/s`. Power uses `MW`, period duration uses hours, and hydro water
economics use `USD/hm3`.

The reservoir balance converts any flow over a period into volume as:

```text
volume_hm3 = flow_m3s * duration_hours * 3600 / 1_000_000
```

That conversion is used for inflow volume, turbine volume, spill volume, spill
penalty, and storage updates.

### Hydro Generation Modes

Linear hydro uses:

```text
hydro_power_mw = power_per_flow_mw_per_m3s * turbine_flow_m3s
```

Linear mode requires `power_per_flow_mw_per_m3s` and
`turbine_flow_max_m3s`. Optional `power_max_mw` can cap generated power.

Piecewise hydro uses explicit `generation_curve` breakpoints:

```json
{"flow_m3s": 30.0, "power_mw": 2.4}
```

Flow breakpoints must be nonnegative and strictly increasing. Power values must
be finite and nonnegative, but may be nonconvex or nonmonotone. The model uses
`PiecewiseLinearOpt.piecewiselinear` with the package default method. Optional
turbine-flow bounds in piecewise mode must lie inside the curve domain.

### Reservoir Curves And Water Economics

Every hydro asset requires a `reservoir_curve` of
`(storage_hm3, elevation_masl)` breakpoints. Storage breakpoints must be
strictly increasing and elevation values must be finite and nondecreasing.
Storage bounds, initial storage, and terminal storage values must lie inside
the reservoir curve domain. The reservoir curve reports elevation; it does not
affect generation in Iteration 5.

`minimum_release_m3s` is met by turbine flow plus spill flow. Spill is always
allowed and may be penalized with `spill_penalty_usd_per_hm3`. Terminal storage
modes are `none`, `equal_initial`, and `min_terminal`.
`terminal_water_value_usd_per_hm3` adds value for final stored water and can be
used with any terminal mode; when `equal_initial` fixes final storage, that
terminal value is reported but normally not dispatch-decisional.

Each system run folder contains:

- `dispatch.csv`: one row per period with system totals including
  `grid_import_mw`, `grid_export_mw`, `renewable_curtailed_mw`,
  `load_demand_mw`, battery totals, market value, and period profit. Separate
  price runs also include import/export prices, import cost, export revenue,
  and net market value columns. Hydro v2 runs also include total hydro power,
  inflow, turbine flow, spill flow, storage, spill penalty, and terminal water
  value columns.
- `asset_dispatch.csv`: long asset-level rows keyed by `asset_id`, with the
  same grid, renewable, load, and battery dispatch fields for dynamic UI tables.
  Hydro v2 runs include `asset_type = hydro` rows with hydro power, inflow,
  turbine flow, spill flow, volumes, storage, reservoir elevation, spill
  penalty, and terminal water value.
- `summary.json`: compact run status, objective value, source identifiers, and
  model version. Hydro v2 runs include hydro KPIs by asset and hydro totals.
- `system_case_resolved.json`: normalized copy of the accepted input contract.
- `model_metadata.json`: model name, schema version, bus ID, period count,
  asset IDs, active constraint flags, and unit conventions, including hydro
  unit conventions when hydro assets are present.

## Generate The Plotly Report

Pass a completed run output folder to the report script:

```powershell
python python/plot_results.py outputs/arbitrage_mvp/<run_timestamp>
```

The script writes:

```text
outputs/arbitrage_mvp/<run_timestamp>/plots/dispatch_report.html
```

The report includes price and dispatch, stored energy, period profit, and
degradation cost traces.

## Run The Analyst Web App

Iteration 3 adds a private FastAPI analyst flow around the Julia system-case
CLI. From the repository root, install the Python web dependencies in the local
virtual environment and start the app:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
# Edit DB_PASSWORD in .env so it matches the local PostgreSQL role.
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

Open `http://127.0.0.1:8000/`. Iteration 6 enables local authentication for
the `app.main:app` entrypoint. On a fresh database the app redirects to
`/bootstrap`, where the first internal `admin` account is created. After that,
users sign in through `/login`; `admin` and `analyst` users enter the internal
analyst app, while `client` users enter `/client`.

Passwords are stored as PBKDF2-SHA256 hashes. Sessions use opaque server-side
tokens in an HTTP-only cookie. Programmatic tests can still instantiate
`create_app()` without auth by default, or pass `auth_enabled=True` to exercise
the Iteration 6 boundary.

### Database Configuration

#### Importar series en la variante Producción

En **Escenario → Datos → Variante activa → Producción**, un administrador puede probar y guardar la conexión PostgreSQL del escenario. El formulario verifica el certificado y el nombre del servidor antes de reemplazar las credenciales guardadas. Usa un rol PostgreSQL con permisos de lectura sobre las tablas o vistas de origen.

Configura `PRODUCTION_IMPORT_KEY` como secreto persistente del servidor. Todos los procesos de la aplicación deben usar la misma clave Fernet. Puedes generarla una vez con `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`. Si PostgreSQL usa una autoridad certificadora privada, define `PRODUCTION_IMPORT_CA` con la ruta a su certificado PEM. La aplicación usa el almacén de confianza del sistema por defecto.

La variante nueva parte con intervalos horarios en `America/Santiago`. La primera carga exitosa fija la grilla. También se protege mientras haya correcciones manuales guardadas.

El analista elige una serie y guarda dos bloques SQL. El bloque `periodo` devuelve una fila con `desde` y `hasta` de tipo `timestamptz`. El bloque `datos` puede referirse a `periodo` y devuelve `fecha_hora` (`timestamptz`) y `valor` (numérico). PostgreSQL ejecuta ambos bloques en una consulta de lectura, en la zona horaria de la variante. El formulario incluye un ejemplo editable.

**Actualizar ahora** ejecuta cada consulta guardada. Una frecuencia en minutos habilita las cargas automáticas mientras el servidor web está en ejecución. Cada serie publica su propia revisión. Dentro de `[desde, hasta)`, una fila ausente o un valor `NULL` dejan vacío el original de ese intervalo. Fuera del período se conservan los originales. Los ajustes manuales tienen prioridad en la mesa y en las corridas. La tabla de estado muestra por serie el último éxito y cualquier error de la última carga.

#### Base de datos de la aplicación

The app loads a repository-root `.env` file and builds its PostgreSQL
connection URL from separate settings:

```text
DB_HOST=127.0.0.1
DB_PORT=5432
DB_NAME=energy_dispatch
DB_USER=energy_dispatch_user
DB_PASSWORD=<local-role-password>
```

Create the local role and database as a PostgreSQL administrator:

```sql
CREATE ROLE energy_dispatch_user
    LOGIN
    PASSWORD '<same value as DB_PASSWORD>'
    NOSUPERUSER
    NOCREATEDB
    NOCREATEROLE
    NOREPLICATION;

CREATE DATABASE energy_dispatch OWNER energy_dispatch_user;
```

`DATABASE_URL` remains available as an explicit override. SQLite URLs,
including `sqlite:///:memory:`, remain supported for isolated tests.

The app domain is already organized around tables that map cleanly to a future
PostgreSQL or Supabase-backed deployment:

- `projects`
- `scenarios`
- `scenario_versions`
- `runs`
- `run_artifacts`

Supabase is not required for Iteration 3. Supabase Auth, Storage, Row Level
Security, Edge Functions, and platform-specific behavior remain out of scope for
this local analyst proof.

### Validate And Save A Scenario Version

Create a project, open it, create a scenario, then paste the full contents of
`data/cases/hybrid_system/system_case.json` into the scenario page's
`system_case_json` textarea. Click `Validate And Save`.

The backend first parses JSON, then delegates system-case contract validation to
Julia through:

```powershell
julia --project=. scripts/validate_system_case.jl <candidate-system-case.json>
```

Valid inputs are saved as immutable `ScenarioVersion` records. Invalid JSON or
Julia validation errors are returned to the API/UI and no version is created.
The JSON document remains the canonical optimization input for that version.

### Launch A Manual Run

Each saved scenario version has a `Launch Run` action. Launching a run creates a
queued `Run` quickly, then the local single-worker queue executes Julia through:

```powershell
julia --project=. scripts/run_system_case.jl <run-input-system-case.json> --output-root <run-output-root>
```

The run detail page polls `/api/runs/{run_id}` and shows `queued`, `running`,
`succeeded`, or `failed`, plus timestamps, exit code, and any stored error
message. Completed runs expose parsed summary, dispatch tables, asset dispatch
tables, and fixed basic charts from the Julia output artifacts.

### Auditable Artifacts And Downloads

Set `ARTIFACT_ROOT` to choose where run files are written. For a local run, the
backend stores files under:

```text
<ARTIFACT_ROOT>/runs/<run_id>/
```

The app preserves and registers:

- `input/system_case.json`: exact input snapshot used for execution.
- `logs/stdout.log`: captured Julia stdout.
- `logs/stderr.log`: captured Julia stderr.
- `outputs/<case>/<timestamp>/summary.json`: run summary.
- `outputs/<case>/<timestamp>/dispatch.csv`: system-level dispatch table.
- `outputs/<case>/<timestamp>/asset_dispatch.csv`: asset-level dispatch table.
- `outputs/<case>/<timestamp>/model_metadata.json`: model metadata.

The database stores artifact metadata and safe filesystem paths. Downloads are
served through `/api/run-artifacts/{artifact_id}/download` only when the
registered file is under `ARTIFACT_ROOT`.

### Iteration 3 Acceptance Verification

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Run the Julia optimizer regression suite:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

The Iteration 3 acceptance test covers project creation, scenario creation,
validated scenario version creation, manual run launch, successful completion,
artifact registration, summary/table review, chart payloads, artifact
downloads, malformed JSON rejection, and failed-run logs/errors.

## Use The Structured Draft Editor

Iteration 4 adds a structured editor path beside the paste/upload
`system_case_json` path. Create a project, create a scenario, then open
`/scenarios/{scenario_id}/draft` or use the `Open Draft` link on the scenario
page.

The draft is mutable and may be incomplete. Saving the draft does not create an
executable version. Execution still starts only from an immutable
`ScenarioVersion`.

The draft page supports:

- Structured case, PCC, grid, battery, renewable, load, and solver form fields.
- A raw `structured_draft_json` textarea for advanced edits.
- CSV/XLSX source upload, preview, mapping, and mapped-row validation.
- Read-only generated `system_case` preview.
- Julia-backed generated-case validation.
- Promotion of a current valid generated case to a new immutable scenario
  version.

### Supported Assets And One-Bus Assumptions

Structured editor cases generate one-bus `system_case` documents. Iteration 4
generated `bess_system_dispatch.v1`; Iteration 5 generates
`bess_system_dispatch.v2` by default, including cases without hydro. The editor
creates exactly one PCC or bus and automatically connects every modeled asset to
that PCC with logical edges. These edges express connectivity for the one-bus
optimizer; they are not physical lines and do not carry losses, impedance,
direction, or network-flow constraints. Paste/upload JSON still accepts legacy
`bess_system_dispatch.v1` cases.

Supported structured assets:

- `grid`: import/export limits and import/export anti-simultaneity.
- `battery`: charge/discharge power, energy bounds, initial energy,
  efficiencies, degradation cost, terminal condition, and charge/discharge
  anti-simultaneity.
- `renewable`: solar or wind display metadata, exogenous availability, and
  optional curtailment penalty.
- `load`: fixed demand by period.
- `hydro`: simple independent reservoir assets with linear or piecewise
  generation curves, reservoir storage/elevation curves, inflow mapping,
  spill/terminal economics, and hydro result tables/charts.

Iteration 5 structured editor cases generate `bess_system_dispatch.v2` by
default. Multiple physical buses, manual edge editing, scheduling, auth,
customer portals, and configurable dashboards remain out of scope for this
iteration.

### Hydro Structured Editor And Inflow Mapping

The draft editor can define hydro storage settings, terminal mode, spill
penalty, minimum release, terminal water value, linear parameters, piecewise
generation breakpoints, and reservoir storage/elevation breakpoints. Generated
previews include hydro nodes, hydro curves, and automatic hydro-to-PCC edges.

CSV and XLSX mapping supports `hydro_inflow_m3s.<hydro_id>` for every hydro
asset in the draft. Missing, nonnumeric, negative, or unmapped hydro inflow
values fail in Python validation before Julia validation or promotion. Promoted
versions retain safe source-file and mapping metadata without exposing absolute
local source paths.

### CSV And XLSX Source Files

Upload time-series data from the draft page. The app stores the original file
under `INPUT_SOURCE_ROOT` and keeps only safe source identifiers in exposed
editor-promoted metadata.

Local startup can set the source-file root explicitly:

```powershell
$env:INPUT_SOURCE_ROOT = ".tmp/input-sources"
```

CSV files must be UTF-8 with a single header row. XLSX files use a selected
sheet when provided or the first sheet by default. Basic XLSX workbooks are
supported; formulas, merged cells, Excel tables, missing sheets, empty headers,
duplicate headers, named ranges, unit conversion, and advanced ETL are rejected
or out of scope.

### Column Mapping Rules And Units

Source columns can be auto-suggested and manually corrected before generation.
Expected units match the optimizer contract:

- `timestamp`: period start timestamp, unique and sorted ascending.
- `duration_hours`: positive duration in hours.
- `price_usd_per_mwh`: legacy single energy price in USD/MWh.
- `import_price_usd_per_mwh`: import/buy price in USD/MWh.
- `export_price_usd_per_mwh`: export/sell price in USD/MWh.
- `renewable_available_power_mw`: nonnegative MW by renewable asset ID.
- `load_demand_mw`: nonnegative MW by load asset ID.
- `hydro_inflow_m3s`: nonnegative `m3/s` by hydro asset ID.

Each source must map `timestamp` and `duration_hours`. Blank numeric mappings
are treated as zero values, including price fields, renewable availability,
load demand, and hydro inflow series present in the draft. Use
`price_usd_per_mwh` for legacy single-price cases, or map either/both
`import_price_usd_per_mwh` and `export_price_usd_per_mwh` for separate pricing;
an unmapped side defaults to `0.0`. Numeric columns must contain numeric values
for every mapped row.

### Legacy Single Price And Separate Import/Export Prices

Legacy cases use one `price_usd_per_mwh` value per period for both grid import
cost and grid export revenue. Those cases remain valid and keep the legacy
price column in `dispatch.csv` and `asset_dispatch.csv`.

Structured editor cases can map separate buy/sell prices. Generated periods use
`import_price_usd_per_mwh` and `export_price_usd_per_mwh`; Julia uses import
price for grid import cost and export price for grid export revenue. Separate
price outputs include:

- `import_price_usd_per_mwh`
- `export_price_usd_per_mwh`
- `import_cost_usd`
- `export_revenue_usd`
- `net_market_value_usd`

Result tables show those columns and the price chart prefers import/export
price series. Legacy runs fall back to a single price series.

### Hydro Results And Artifacts

Hydro runs preserve the same audit boundary as earlier iterations: input
snapshot, stdout/stderr logs, `summary.json`, `dispatch.csv`,
`asset_dispatch.csv`, `system_case_resolved.json`, and `model_metadata.json`.

Hydro result tables expose total hydro columns from `dispatch.csv` and hydro
asset rows from `asset_dispatch.csv`. Hydro charts cover power, inflow, turbine
flow, spill flow, storage, and reservoir elevation. Runs without hydro continue
to render price, grid, renewable, BESS, load, and profit charts; hydro chart
panels degrade through missing-column messages instead of breaking legacy pages.

### Draft Validation, Preview, And Promotion

The generated preview is read-only because the structured draft remains the
editor source. The validation sequence is:

```text
structured draft + mapped source rows
-> Python editor and ingestion validation
-> generated system_case preview
-> Julia contract validation
-> promote to immutable ScenarioVersion
-> launch manual run
-> result tables, charts, and downloads
```

Error phases are separated for supportability: source-file parsing, mapping,
Python data validation, Julia validation, and run execution failures. Promoted
versions retain safe generation metadata with source filename, media type,
stored source identifier, accepted mapping, and generation timestamp.

### Iteration 4 Acceptance Verification

Run the final Iteration 4 Python acceptance test:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_iter4_acceptance -v
```

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Run the Julia optimizer regression suite:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

The Iteration 4 acceptance test proves CSV and XLSX structured draft flows from
draft creation through source mapping, generated preview, Julia-backed
validation, promotion, manual run, artifact registration, result tables, price
charts, and downloads. It also proves the Iteration 3 paste/upload JSON path and
legacy single-price result behavior remain intact.

### Iteration 5 Acceptance Verification

Run the focused Iteration 5 acceptance test:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_iter5_acceptance -v
```

The current Iteration 5 acceptance coverage proves linear hydro and piecewise
hydro structured editor flows, CSV and XLSX hydro inflow mapping, generated
`bess_system_dispatch.v2` previews, Julia-backed validation, promotion, manual
run execution, resolved-case and metadata artifacts, hydro result tables and
charts, paste/upload `bess_system_dispatch.v1` compatibility, structured
editor cases without hydro still generated as `v2`, and malformed hydro inputs
reported before promotion.

## Client Publication And Read-Only Portal

Iteration 6 adds the product boundary above completed analyst runs: local auth,
role-gated internal pages, admin user management, client project assignment,
minimal dashboard templates, publication drafts, client preview, publish and
unpublish controls, a read-only client portal, and allowlisted downloads.

The app still uses the Julia optimizer and artifact formats from earlier
iterations. Publications do not mutate runs or scenario versions; they curate
which completed results are visible to assigned clients.

### Local Auth Roles And Sessions

When auth is enabled, a fresh database redirects to `/bootstrap`. The bootstrap
form creates the first internal `admin` user and then closes. All later users
sign in through `/login` and end sessions through `/logout`.

Supported roles:

- `admin`: internal role that can manage users, assign clients to projects, and
  use analyst workflow pages.
- `analyst`: internal role that can create projects, scenarios, versions, runs,
  dashboard templates, and publications.
- `client`: read-only role that can only access `/client` routes for assigned
  projects and active publications.

Passwords are stored as PBKDF2-SHA256 hashes. Sessions are opaque server-side
tokens referenced by an HTTP-only cookie. Deactivated users cannot create new
sessions, and existing sessions stop resolving once the user is deactivated.

### Admin Users And Project Access

Admins manage local users from `/admin/users` or the `/api/admin/users`
endpoints. User records preserve email, display name, role, active state, and
audit timestamps without exposing password hashes through API responses.

Client project access is explicit many-to-many assignment. Admins add or remove
client users under a project through the admin project-access endpoints. A
client sees only assigned projects on `/client`, and assignment removal
immediately blocks project pages, publication pages, and downloads for that
project.

### Dashboard Templates

Dashboard templates belong to a project and control selected result sections
for client views. They can enable or disable summary KPIs, price charts, grid
charts, renewable charts, BESS charts, hydro charts, profit charts, system
dispatch table previews, and asset dispatch table previews. `table_preview_limit`
keeps client tables bounded.

Templates reuse existing result readers. Missing columns hide or mark only the
unavailable section, so legacy runs without hydro columns and older single-price
runs still render cleanly.

### Publication Drafts Preview Publish And Unpublish

Analysts create publication drafts from succeeded runs only. A publication
stores project, scenario, scenario version, run, selected dashboard template,
public title, analyst notes, status, allowed artifact types, and audit fields.

Drafts start hidden from clients. Internal users can open
`/publications/{publication_id}/preview` to see the same client renderer before
publishing. Publishing changes status to `published`; unpublishing changes
status to `unpublished` and removes client access immediately without deleting
the internal run or publication record.

### Client Portal And Read-Only Routes

Clients enter at `/client`, see assigned projects, open
`/client/projects/{project_id}`, and then open active publications under
`/client/projects/{project_id}/publications/{publication_id}`. These pages show
publication title, notes, run provenance, selected summary, selected charts,
limited table previews, and enabled downloads.

Client pages do not render analyst controls such as draft editing, validation,
source upload, promotion, run launch, publication editing, or internal artifact
downloads. Client attempts to access internal pages or APIs return a controlled
redirect, `403`, or `404` depending on authentication and object visibility.

### Artifact Allowlist And Revocation

Publication drafts default to business artifacts when those files are
registered:

- `summary_json`
- `dispatch_csv`
- `asset_dispatch_csv`

Technical artifacts such as input snapshots, stdout logs, stderr logs, resolved
system cases, and model metadata are disabled by default. Analysts can enable
registered artifact types explicitly. Client download routes validate client
role, active session, project assignment, publication status, artifact allowlist
membership, and safe registered paths under `ARTIFACT_ROOT` before returning a
file.

Revocation is immediate for three cases: user deactivation, project-assignment
removal, and publication unpublish. Those changes stop client page and download
access without changing the underlying analyst run history.

### Iteration 6 Acceptance Verification

Run the focused Iteration 6 acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_iter6_acceptance -v
```

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Iteration 6 does not change Julia-facing contracts or artifact formats. Run the
Julia suite only when a later change touches optimizer behavior or output
formats:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

## TS-1: Topology And Parameter Hierarchy

TS-1 (`docs/series_tiempo/iter1/`) introduces an explicit hierarchy inside the
existing `OptimizationCase` model without changing the executable contract:

```text
OptimizationCase
-> TopologyVersion
-> CaseParameterVersion
-> ScenarioVersion / execution snapshot
```

`ScenarioVersion` remains the immutable snapshot that Julia validates and
`Run` records reference. TS-1 does not add new tables or change that contract;
it splits the same `system_case_json` into a topology view (component
identity and connectivity) and a parameters view (limits, initial states,
costs, curve selections and solver settings), hashes each with SHA-256, and
stores both hashes as `generation_metadata` on the scenario version.

### Topology Versus Parameters

- **Topology**: component/node identity and type, one-bus edges, and for
  hydraulic diagrams the active nodes, reaches, plants, units and their
  intake/discharge relationships. Node layout (x/y position) is never
  topology.
- **Parameters**: scalar limits, initial states, efficiencies, costs,
  penalties, active constraints, solver settings, reservoir/curve/unit-limit
  values, and the concrete curve version selected for a run. Whether an
  entity requires a curve is topology; which curve version is selected is a
  parameter.

### Provenance And Stale Validation

Every scenario version created through `create_scenario_version` records
`generation_metadata.topology.content_hash` and
`generation_metadata.parameters.content_hash`. Structured drafts and
hydraulic v3 diagrams additionally stamp `generation_metadata.kind`
(`structured_draft` or `hydraulic_diagram_v3`).

Hydraulic diagram and structured draft validation snapshots record the same
two hashes. When a later edit changes one or both hashes relative to the
validated snapshot, the diagram/draft becomes stale and promotion is blocked
with a message naming exactly which part drifted ("topology", "parameters",
or "topology and parameters"). Layout-only edits never trigger staleness,
since node position is not part of either generated view. Revalidating
recomputes both hashes and clears staleness.

The React app surfaces this as a "Procedencia" section on scenario version
and run detail views (topology/parameter hash prefixes, plus a "Modelo" row
when `kind` is present) and as distinct amber/purple badges on the hydraulic
diagram editor when topology and/or parameters are stale.

### Legacy Compatibility

Scenario versions created before TS-1 have `generation_metadata: {}`. They
still list, load, launch runs, register artifacts and back publications
identically to hierarchy-generated versions; the React provenance panel falls
back to "Sin datos de procedencia" per hash instead of failing.

### Deferred To Later Iterations

TS-1 is architectural and semantic only. Out of scope, deferred to TS-2
through TS-6:

- Generic time-series catalog storage and input variant selection.
- Result series storage.
- Resampling, interpolation or other time-series transformations.
- A full migration off `ScenarioDraft` or a `Scenario -> OptimizationCase`
  cardinality change (multiple cases per scenario).

### TS-1 Acceptance Verification

Run the focused TS-1 acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_ts1_acceptance -v
```

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

TS-1 does not change Julia-facing contracts or artifact formats. Run the
Julia suite only when a later change touches optimizer behavior or output
formats:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

## TS-2: Generic Time-Series Catalog

TS-2 (`docs/series_tiempo/iter2/`) introduces a generic, project-scoped
time-series catalog in the database, independent of any single optimization
case:

```text
TimeSeriesSource
-> TimeSeriesSet (name, version_number, version_label, data_kind, timezone)
-> TimeSeriesSetRevision (revision_number, content_hash, change_summary, source)
-> TimeSeriesPeriod
-> TimeSeriesSignal
-> TimeSeriesValue
```

CSV and XLSX files remain the accepted way to load or correct data, but each
upload is recorded as a `time_series_source` (file name, media type,
checksum, sheet name) and the values consumed by the app live in the catalog
tables, not in the uploaded file. A set supports both a multi-signal package
(prices, demand and renewables aligned on one horizon) and a single-signal
set (one inflow series); the schema does not force one signal per set.

### Version Versus Revision

- `version_number`/`version_label` is the version an analyst picks (`v1`,
  `dry_year`, `corrected`), unique within `(project_id, name)`.
- `time_series_set_revisions.revision_number` records in-place edits to that
  same version: a manual value correction or a replacement file upload. Both
  create a new revision, recompute `content_hash` and leave
  `version_number`/`version_label` untouched, so identity cannot drift.
- Every revision records its source (or `NULL` for a manual edit),
  `superseded_revision_number`, `change_summary`, `created_by` and
  `created_at`, so audit lineage survives edit -> replace chains.
- Runs and future case bindings (TS-3) freeze the exact `content_hash` they
  used; older revisions remain queryable by their own stable hash.

### Signal Catalog And Validation

An initial code-level `signal_key` registry
(`app/time_series_catalog.py`) defines allowed keys, canonical units, entity
type and a nonnegative-or-any-sign rule, shared by CSV import, XLSX import
and manual edits so the three paths cannot diverge. Import, edit and
replacement validation is tied to source row and column (or, for manual
edits, to the specific edit index and period): duplicate/unordered/
overlapping timestamps, malformed timestamps, nonnumeric values and negative
values for nonnegative signals are all rejected with a message naming the
exact row/column/edit at fault, prefixed with the source file name (and XLSX
sheet, when applicable). A failed import, edit or replacement leaves no
partial set and no partial revision behind; the prior revision and its
content hash are provably untouched.

### Browsing The Catalog

`GET /api/projects/{project_id}/time-series-sets` lists every set in a
project with its latest revision number, content hash, signal count and
period count. `GET .../time-series-sets/{id}` returns full signal/period/
value detail plus a horizon summary and source provenance (including the
XLSX sheet, when relevant). `GET .../time-series-sets/{id}/revisions`
returns the full audit history. React exposes these as `TimeSeriesCatalogView`
and `TimeSeriesSetDetailView` under
`/projects/:projectId/time-series-sets[/:timeSeriesSetId]`.

### Deferred To Later Iterations

TS-2 builds the data library only. Out of scope, deferred to TS-3 and TS-4:

- Binding time-series sets to optimization cases or input variants, and
  running cases from a selected series version (TS-3).
- Result series storage (TS-4).
- Resampling, interpolation and other time-series transformations.
- Complex unit conversion beyond recording source unit and canonical unit.
- Migrating the legacy `hydraulic_time_series_sets`/`hydraulic_time_series_points`
  tables, which remain the draft-embedded ingestion path until TS-5.

### TS-2 Acceptance Verification

Run the focused TS-2 acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_ts2_acceptance -v
```

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

TS-2 does not change Julia-facing contracts or artifact formats. Run the
Julia suite only when a later change touches optimizer behavior or output
formats:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

## TS-3: Input Variants, Date Range And Run Lineage

TS-3 (`docs/series_tiempo/iter3/`) is the first iteration where one
`OptimizationCase` can run against more than one database-backed time-series
assumption without duplicating topology or parameters:

```text
OptimizationCase
-> InputSeriesVariant
-> DateRange
-> ScenarioVersion / execution snapshot
-> Run
```

An input variant is a named set of bindings from the case's required signals
to TS-2 catalog sets/signals. Variants store references only; they never copy
`time_series_values`. The default variant is created lazily the first time a
case without variants is opened. Analysts can then bind the required signal
families discovered from the current case shape:

- `price_usd_per_mwh` for the grid family.
- `load_demand_mw` per active load asset.
- `renewable_available_power_mw` per active renewable asset.
- `hydro_inflow_m3s` / `natural_inflow_m3s` / `minimum_flow_m3s` when the
  active hydro or hydraulic-diagram model requires them.

### Binding Completeness And Range Rules

The case page exposes variants, not raw sets, because a run needs a coherent
combination of all required signals. `GET /api/scenarios/{id}/case/default-variant`
and `GET .../case/variants` both return `required_signals` so React can show
which signals are still missing and which set currently satisfies each one.
Running or validating an incomplete variant fails with one clear error per
missing requirement.

The run date range belongs to the execution snapshot, not to the variant. A
variant can be validated or run for any explicit `[range_start, range_end)`
slice of its bound sets. TS-3 enforces exact coverage and exact cross-signal
horizon compatibility:

- no missing periods inside the selected range;
- no trailing or leading gaps;
- no mixed durations or mismatched timestamps;
- no implicit resampling.

Failures are returned before a run row is created, with messages naming the
binding, set and missing span or horizon mismatch.

### Validation, Stale State And Revalidation

Validating or running a variant records dependency hashes for the currently
bound time-series sets plus the case's TS-1 topology/parameter provenance
hashes. A variant becomes stale when:

- a bound time-series set gets a new revision and therefore a new
  `content_hash`; or
- the case topology or parameters drift relative to the validated snapshot.

Stale variants are visible in both the dropdown and the binding panel. A stale
variant cannot run until `POST .../case/variants/{id}/validate` succeeds
again. Revalidation clears the stale marker without mutating prior
`ScenarioVersion` lineage.

### Runs, Clone Workflow And Legacy Boundary

`POST /api/scenarios/{id}/case/variants/{variant_id}/run` materializes a fresh
immutable `ScenarioVersion` from:

```text
current case topology + current case parameters + selected variant + date range
```

The generated snapshot extends `generation_metadata_json` with:

- `kind: "case_input_variant"`
- `input_variant.id` / `input_variant.display_name`
- `date_range.start` / `date_range.end`
- one `series_bindings` entry per bound signal/entity, including
  set id, version, revision, hash and validated range

Run detail pages use that lineage to show which variant and range produced the
run, and the raw technical snapshot stays collapsed by default. Analysts can
clone a variant, keep the copied bindings by reference, and then rebind only
the differing series (for example, "Default" versus "Stress prices") before
running both on the same case.

The legacy scenario-version flow still exists alongside TS-3:

- `POST /api/scenarios/{id}/versions` still accepts a full raw
  `system_case_json`.
- `POST /api/scenario-versions/{id}/runs` still launches manual runs from that
  frozen version.
- Legacy runs simply omit TS-3 variant lineage fields.

### TS-3 Acceptance Verification

Run the focused TS-3 acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_ts3_acceptance -v
```

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Run frontend verification from `frontend/`:

```powershell
npm test -- --run
npx tsc -b
npx eslint .
npm run api:check
npm run build
```

TS-3 reuses the existing Julia contract and run worker. Run the Julia suite
only when a later change touches generated `system_case_json`, optimizer
behavior or artifact formats:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

## TS-4: Result Series, Rebuild, And Run Comparison

TS-4 (`docs/series_tiempo/iter4/`) makes run outputs queryable in BBDD while
keeping artifacts as the durable audit record:

```text
Run
-> Dispatch result index
-> Asset-dispatch result index
-> Summary result index
```

The accepted TS-4 storage model is a dedicated run-owned result layer, not
the editable TS-2 `time_series_sets` catalog. Indexed result rows are derived
only from a succeeded run's registered artifacts and are linked back to the
immutable execution snapshot (`scenario_version`) plus its frozen lineage.

### Indexed Surfaces And Artifact Boundary

TS-4 indexes three result surfaces independently:

- `dispatch.csv` into `run_dispatch_result_indexes` and
  `run_dispatch_result_rows`.
- `asset_dispatch.csv` into `run_asset_dispatch_result_indexes` and
  `run_asset_dispatch_result_rows`.
- `summary.json` into `run_summary_result_indexes`.

Artifacts are never replaced or removed by indexing. The read policy is
BBDD-first per surface, with artifact fallback when that surface has not been
indexed yet. That keeps pre-TS4 historical runs readable without migration
and keeps artifacts as the rebuild source if indexing ever fails.

### Signal Scope, Asset Rows, And Lineage

Dispatch indexing normalizes raw artifact columns into canonical signal keys so
comparison, charts and client-facing surfaces do not depend on CSV spelling.
The indexed scope now covers:

- core grid+BESS fields (`grid_import_mw`, `grid_export_mw`, prices, market
  value, charge/discharge, stored energy, period profit);
- demand, renewable and economics families
  (`load_demand_mw`, `renewable_used_mw`, `renewable_curtailed_mw`,
  import/export cost fields, degradation and curtailment penalties);
- hydro-only result families (`total_hydro_power_mw`, inflow, turbine flow,
  spill flow, storage, reservoir elevation and terminal water value); and
- asset-level rows from `asset_dispatch.csv`.

Each indexed surface stores frozen lineage copied from the immutable run
snapshot instead of live mutable state: case/scenario context, TS-1
topology/parameter provenance when present, TS-3 `input_variant`,
`date_range`, and any recorded input-series bindings.

### Idempotent Rebuild And Comparison

Indexing is replace-whole-run and idempotent: re-indexing the same run
converges to one dispatch index, one asset-dispatch index and one summary
index for that run. `index_run_results()` isolates failures per surface so an
indexing problem never changes a succeeded run's status or its artifacts.

Historical runs can be backfilled from their registered artifacts through:

- `POST /api/admin/runs/{run_id}/rebuild-results`
- `POST /api/admin/runs/rebuild-results`

Run comparison is intentionally narrow: `GET /api/run-comparisons` compares
two indexed succeeded runs of the same case, shows summary-KPI deltas, and
diffs one selected indexed series period by period. Runs without TS-4 indexes
must be rebuilt first, and cross-case comparisons are rejected.

### Deferred Beyond TS-4

TS-4 finishes BBDD-backed run-result storage, fallback, rebuild and basic
comparison. Out of scope and deferred beyond this slice:

- removing artifacts as the audit source;
- reusing outputs as editable inputs;
- cross-case BI / multi-run analytics beyond pairwise comparison; and
- resampling or transforming indexed result series.

### TS-4 Acceptance Verification

Run the focused TS-4 acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_ts4_acceptance -v
```

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Run frontend verification from `frontend/`:

```powershell
npm test -- --run
npx tsc -b
npx eslint .
npm run api:check
npm run build
```

TS-4 only reads run artifacts after success. Run the Julia suite only when a
later change touches optimizer behavior, generated `system_case_json`, or
artifact formats:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

## TS-5: Migration, Unification And Hardening

TS-5 (`docs/series_tiempo/iter5/`) closes the gap between the common model
built by TS-1 through TS-4 and everything that predates it: draft-embedded
series, hydraulic-specific tables, historical scenario versions and
artifact-only runs. See `docs/series_tiempo/iter5/architecture_ts5_final.md`
for the full settled architecture; the summary:

```text
ScenarioDraft (legacy authoring surface)
  -> extract on demand -> TimeSeriesSet (generic catalog)

hydraulic_time_series_sets (legacy)
  -> read adapter (no row migration)
  -> migrate on demand -----------------> TimeSeriesSet (generic catalog)

New hydraulic writes -----------------------------------^ (generic from creation)
```

### Per-Path Migration Strategy

No legacy path is migrated automatically. Each one is adapted, extracted on
demand, migrated on demand, or frozen read-only:

- Series embedded in `scenario_drafts.document_json` extract on demand into
  the generic catalog with origin metadata (draft id, source
  filename/checksum, extracted-by/at); the draft itself is never rewritten,
  and re-extraction is idempotent.
- `hydraulic_time_series_sets` / `..._points` are read through
  `app/hydraulic_time_series_adapter.py` (tagged
  `origin: {"kind": "hydraulic_legacy"}`), with no row migration. New
  hydraulic writes route to the generic model (`origin: {"kind": "generic"}`).
  Existing legacy sets migrate on demand, per set or via an admin-only bulk
  sweep, never automatically; migration carries
  `origin: {"kind": "hydraulic_legacy_migration", ...}` and never rewrites the
  original legacy row or its case binding.
- Historical `scenario_versions.system_case_json` stays frozen and read-only,
  already enforced by a DB trigger (`scenario_versions_immutable`).
- Runs with artifacts but no BBDD result index rebuild on demand through the
  existing TS-4 rebuild path; never a forced backfill.

### Cardinality, Labels And Deprecation Paths

`Scenario -> OptimizationCase` cardinality is confirmed one-to-one (not
migrated): `case_input_variants` already covers input-series alternatives
under one case, and a materially different topology/parameter set gets a new
`Scenario`. The UI states this outright (`scenario_versions.case_name`
labeled "Nombre del caso", not "Case") instead of implying hidden
multiplicity. The structured draft editor remains a permanent
compatibility/authoring surface with a labeled deprecation direction toward
the catalog-plus-variant path, not a forced removal.

### Permissions And Retention

The accepted permission matrix (analyst/admin read-write on sources, input
series and result series across all projects; clients never see input series
or raw result series, only published outputs on projects they have access
to) is enforced by one shared gate
(`require_authenticated_app_boundary` in `app/main.py`) so a future route
cannot bypass it by construction.

Retention distinguishes immutable audit data (`scenario_versions`, `runs`,
`run_artifacts`, `time_series_sources`, `time_series_set_revisions`,
unmigrated legacy hydraulic rows) from rebuildable derived data (the TS-4
result-index tables). `app/result_retention.py`
(`cleanup_run_result_data` / `cleanup_project_result_data`, admin-only) removes
only the rebuildable set and refuses everything else with a stable `kept`
reason; every removal is restorable through the existing
`rebuild_run_results` / `rebuild_all_run_results` path.

### Stale Validation Across Storage Origins

The TS-3 fail-closed staleness contract (`evaluate_case_input_variant_staleness`,
`VariantStaleError`, and the hydraulic v3 promote-time gate) is
origin-agnostic by construction: a bound series set going stale blocks
`materialize_system_case_for_variant` (or hydraulic promotion) the same way
whether the set is natively created, extracted from a legacy draft, migrated
from a legacy hydraulic table, or read live through the legacy hydraulic
adapter during the compatibility window.

### TS-5 Acceptance Verification

Run the focused TS-5 acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_ts5_acceptance -v
```

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Run frontend verification from `frontend/`:

```powershell
npm test -- --run
npx tsc -b
npx eslint .
npm run api:check
npm run build
```

TS-5's hydraulic write-path slices proved payload equivalence against the
Julia suite when they landed; run it again only if a later change touches
Julia-facing contracts, optimizer behavior, or artifact formats:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

## TS-6: Transformations, Connectors And Automation

TS-6 (`docs/series_tiempo/iter6/`) adds the layer on top of the settled
TS-1 through TS-5 model: declarative allowlisted transformations, external
data connectors and scheduled automation. See
`docs/series_tiempo/iter6/architecture_ts6_final.md` for the full settled
architecture; the summary:

```text
TimeSeriesSet (source) --> TRANSFORMATION_REGISTRY --> TimeSeriesSet (derived,
  scale_signal | resample |                            full lineage + staleness,
  interpolate_gaps | combine_signals                   regenerable revisions)

External API --> ForecastConnector (isolated module) --> common source/set path
                                                          (forecast / programmed
                                                           + issuer/validity)

run_schedules (case + variant + range rule + cadence)
  --> run-due invocation --> same gates/snapshot/run/indexing as manual runs
```

### Transformations

Transformations are explicit, declarative and versioned. The allowlist is a
code-level registry (`TRANSFORMATION_REGISTRY` in `app/transformations.py`)
— `scale_signal`, `resample`, `interpolate_gaps` and `combine_signals` —
each pinning an implementation version and a parameter schema version. No
user-provided script is ever stored in or executed from the database, and an
unknown type is rejected before anything is written.

A transformation never mutates its sources: the first run creates a new set
with `data_kind = "derived"` and full lineage (input sets, revisions,
content hashes, validated parameters, versions) in its revision metadata
plus generic `validation_dependencies` rows; regeneration appends a new
revision of the same set. When a source changes, the derived set goes stale
(catalog badge + regenerate action) and any variant bound to it fails
closed — for materialization and revalidation — until regenerated and
revalidated. No implicit resampling or gap filling ever happens at run time.

### Connectors

External data enters the catalog exactly like a file, through the isolated
`app/forecast_connector.py` module (narrow `ForecastConnector` protocol, one
config-driven HTTP+JSON implementation). Ingestion reuses the TS-2 pipeline:
connector-origin source rows (`kind = 'connector'`), validated sets
(`data_kind = "forecast"` or `"programmed"`), convergence on unchanged data
and one-revision advances on changed data. Programmed official data records
issuer and validity per revision; reissues land as new revisions so each
run's recorded hash maps to the exact program version it consumed.

### Scheduled Automation

Schedules are data (`run_schedules`: scenario, variant, range rule, cadence);
firing is external invocation via the admin-only API or
`scripts/run_due_schedules.py` — no in-process scheduler. Every firing is an
auditable `run_schedule_ticks` row; executions pass through the same
staleness/coverage gates, immutable snapshots (with automation lineage), run
queue and TS-4 result indexing as manual runs. Fixed ranges rerun the same
window; rolling schedules resolve each tick's range from its due time and
record the concrete range per tick. Gate failures stay visible on the tick
and never deactivate the schedule. Manual variant-driven runs are unchanged.

### TS-6 Acceptance Verification

Run the focused TS-6 acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_ts6_acceptance -v
```

Run the full Python web acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Run frontend verification from `frontend/`:

```powershell
npm test -- --run
npx tsc -b
npx eslint .
npm run api:check
npm run build
```

TS-6 reuses the manual pipeline and the existing materialization contract;
run the Julia suite only if a later change touches Julia-facing contracts,
optimizer behavior, or artifact formats:

```powershell
julia --project=. -e "import Pkg; Pkg.test()"
```

## TS-7: Global Catalog And Object-Specific Series

TS-7 (`docs/series_tiempo/iter7/`) settles the two paths a time series can take
into a case, on one canonical model. See
`docs/series_tiempo/iter7/acceptance_ts7.md` for the closing acceptance record;
the summary:

```text
Path A  catalog/inputs (signal-first)  --> association (signal + object + role)
        global or project scope             --> binding (variant, exact revision
        owner visible, cursor paged             + hash, stale on republication)

Path B  object --> object-specific series --> binding, with no catalog
        "Solo este objeto"                    association in between; never
        never in catalog/inputs               a candidate of another object

Shared  object --> shared generic source --> derive a local copy (lineage, and
        full impact shown first               nothing reassigned)
                                          --> "Publicar para todos" (admin,
                                              reason + comprehension, consumers
                                              left visibly stale)
```

### The Canonical Model

Content lives in `ts_next` on PostgreSQL and `_next` on SQLite: sources, sets,
signals, sealed revisions, periods, values and revision lineage. Revisions are
immutable and content-addressed; a publication seals a whole revision or leaves
nothing visible. The link layer beside it holds catalog associations, case
bindings and three append-only ledgers that no public route can erase.

Classification is data, not code: measurement dimensions, units, data classes,
semantic types, binding roles, object types and one positive compatibility
matrix, all seeded and drift-checked at deployment.

### The Protected Journey

Every mutation — from the catalog or from the object — passes through the same
four steps: origin and scope, definition or selection, data or revision, impact
and confirmation. Prevalidation writes nothing, the commit reauthorizes and
re-evaluates in one transaction, and a batch is all or nothing. An incompatible
candidate is shown explained and blocked with a stable code, and the API refuses
it too.

### Migration And Cutover

C0 takes a signed inventory manifest with a proven restore; C2 to C4 backfill
catalogs, objects, canonical content and links, converging on repeat with the
same manifest and zero new rows; C5 compares canonical against legacy reads in
shadow across semantics, counts, values, hashes, authorization and lineage; C6
flips the single canonical writer and closes every legacy write path in code and
by database permission. There is no return to the legacy writer after the first
canonical write — only a mutation pause and roll-forward.

### TS-7 Acceptance Verification

Run the focused TS-7 acceptance suite:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_ts7_acceptance -v
```

The PostgreSQL half of the matrix asserts over whole-database totals, so point
it at a database with no residue rather than at a working development one:

```powershell
$env:POSTGRES_TEST_DATABASE_URL = "postgresql://<user>:<pass>@127.0.0.1:5432/energy_dispatch_ts7_acceptance"
.\.venv\Scripts\python.exe -m unittest tests.test_ts7_acceptance -v
```

Run the performance fixture with its saved reference plans:

```powershell
.\.venv\Scripts\python.exe scripts\ts7_catalog_performance_fixture.py --scale 0.001 --repetitions 100 --keep `
  --database-url postgresql://<user>:<pass>@127.0.0.1:5432/energy_dispatch_ts7_performance
```

Frontend verification is the same as TS-6, from `frontend/`. The manual Chrome
checklist is `docs/series_tiempo/iter7/pruebas_manuales_ts7.md`; it runs with
the real `.env` credentials and never creates a test administrator.
