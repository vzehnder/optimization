import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { listCaseInputVariants } from "./api/client";
import {
  resolveSelectedInputVariantId,
  caseInputVariantsQueryKey,
} from "./workspaceNavigation";
import { Link, NavLink, useLocation, useSearchParams } from "react-router-dom";
import {
  preference,
  remember,
  toggleDarkMode,
  useDarkMode,
} from "./appearance";

const paths = {
  projects:
    "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 10h18",
  scenarios: "m12 3 10 5-10 5L2 8z M2 12l10 5 10-5 M2 16l10 5 10-5",
  model: "M9 3h6v5H9z M3 16h6v5H3z M15 16h6v5h-6z M12 8v4m-6 4v-4h12v4",
  data: "M3 3v18h18 M6 15l5-6 4 3 6-8",
  mesa: "M3 4h18v16H3z M3 10h18 M10 10v10",
  runs: "M3 11a9 9 0 1 1 3 8 M3 5v6h6 M12 7v5l4 2",
  reports: "M5 3h10l4 4v14H5z M14 3v5h5 M9 12h6m-6 4h5",
  consoles: "M3 4h18v16H3z M7 9l3 3-3 3m6 0h4",
  access: "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3",
  summary: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  advanced: "M3 6h4m4 0h10M3 18h10m4 0h4 M7 4h4v4H7z M13 16h4v4h-4z M3 12h18",
  users:
    "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2 M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M16 3a4 4 0 0 1 0 8m1 3q5 1 5 7",
  sidebar: "M3 4h18v16H3z M9 4v16",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  moon: "M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z",
  plus: "M5 12h14M12 5v14",
  close: "M6 6l12 12M6 18 18 6",
  play: "M6 4v16l14-8z",
  table: "M3 4h18v16H3z M3 9h18M3 14h18M10 9v11",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 5 2.2q-2 1.2-2 2.8 M12 17h.01",
};
export type IconName = keyof typeof paths;
export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="ui-icon"
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function ThemeButton() {
  const dark = useDarkMode();
  const label = dark ? "Usar modo claro" : "Usar modo oscuro";
  return (
    <button
      className="theme-toggle icon-action"
      type="button"
      onClick={toggleDarkMode}
      aria-label={label}
      title={label}
    >
      <Icon name={dark ? "sun" : "moon"} />
    </button>
  );
}

// The current page owns its links, including variant selection and permissions.
const SectionSlot = createContext<HTMLDivElement | null>(null);
export function SectionNav({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const slot = useContext(SectionSlot);
  const links = (
    <nav className="workspace-nav" aria-label={label}>
      {children}
    </nav>
  );
  return slot ? createPortal(links, slot) : links;
}

export function ScenarioMesaLink({ scenarioId }: { scenarioId: number }) {
  const [params] = useSearchParams();
  const rawVariantId = params.get("variant") ?? "";
  const preferredVariantId =
    /^[1-9]\d*$/.test(rawVariantId) &&
    Number.isSafeInteger(Number(rawVariantId))
      ? Number(rawVariantId)
      : null;
  const variants = useQuery({
    queryKey: caseInputVariantsQueryKey(scenarioId),
    queryFn: ({ signal }) => listCaseInputVariants(scenarioId, signal),
    retry: false,
  });
  const selectedVariantId = resolveSelectedInputVariantId(
    preferredVariantId,
    variants.data?.variants ?? [],
    variants.data?.default_variant_id ?? null,
  );
  const activeVariant = variants.data?.variants.find(
    (entry) => entry.variant.id === selectedVariantId,
  )?.variant;

  if (!activeVariant) return null;

  return (
    <Link
      to={`/scenarios/${scenarioId}/mesa?case=${activeVariant.case_id}&variant=${activeVariant.id}`}
      aria-label="Abrir mesa de optimización"
      title="Mesa de optimización"
    >
      <Icon name="mesa" />
      <span>Mesa de optimización</span>
    </Link>
  );
}

export function Shortcuts({
  projectId,
  scenarioId,
  variantId,
}: {
  projectId: number;
  scenarioId?: number;
  variantId?: number;
}) {
  const { pathname, search } = useLocation();
  const activeVariant =
    variantId ?? Number(new URLSearchParams(search).get("variant"));
  const project = "/projects/" + projectId;
  const scenario = "/scenarios/" + scenarioId;
  const variant =
    Number.isSafeInteger(activeVariant) && activeVariant > 0
      ? "&variant=" + activeVariant
      : "";
  return (
    <SectionNav label="Accesos del proyecto">
      <Link to={project} title="Escenarios">
        <Icon name="scenarios" />
        <span>Escenarios</span>
      </Link>
      {scenarioId && (
        <>
          {variant && pathname !== scenario + "/mesa" ? (
            <ScenarioMesaLink scenarioId={scenarioId} />
          ) : (
            <NavLink
              to={
                scenario +
                "/mesa" +
                (pathname === scenario + "/mesa" ? search : "")
              }
              title="Mesa de optimización"
            >
              <Icon name="mesa" />
              <span>Mesa de optimización</span>
            </NavLink>
          )}
          <NavLink
            to={scenario + "/draft" + (variant ? "?" + variant.slice(1) : "")}
            title="Modelo"
          >
            <Icon name="model" />
            <span>Modelo</span>
          </NavLink>
          <Link
            to={scenario + "?section=data" + variant}
            title="Datos del escenario"
          >
            <Icon name="data" />
            <span>Datos del escenario</span>
          </Link>
          <Link to={scenario + "?section=runs" + variant} title="Ejecuciones">
            <Icon name="runs" />
            <span>Ejecuciones</span>
          </Link>
        </>
      )}
      <NavLink to={project + "/time-series-sets"} title="Series de tiempo">
        <Icon name="data" />
        <span>Series de tiempo</span>
      </NavLink>
      <Link to={project + "?section=reports"} title="Informes">
        <Icon name="reports" />
        <span>Informes</span>
      </Link>
    </SectionNav>
  );
}

export function AnalystShell({
  identity,
  admin,
  catalog,
  children,
}: {
  identity: ReactNode;
  admin: boolean;
  catalog?: boolean;
  children: ReactNode;
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(
    () => preference("sidebar") === "compact",
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { pathname } = useLocation();
  const toggle = compact ? "Expandir barra lateral" : "Contraer barra lateral";
  return (
    <div
      className="app-frame analyst-shell"
      data-compact={compact}
      data-menu={mobileOpen}
      onClick={(event) => {
        // Section links are portaled into the sidebar from the active page.
        if (mobileOpen && (event.target as Element).closest("a"))
          setMobileOpen(false);
      }}
      onKeyDown={(event) => {
        if (mobileOpen && event.key === "Escape") {
          setMobileOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <header className="topbar">
        <div className="brand-group">
          <button
            type="button"
            className="icon-action desktop-toggle"
            aria-label={toggle}
            title={toggle}
            aria-expanded={!compact}
            aria-controls="workspace-menu"
            onClick={() => {
              remember("sidebar", compact ? "full" : "compact");
              setCompact(!compact);
            }}
          >
            <Icon name="sidebar" />
          </button>
          <button
            type="button"
            className="icon-action mobile-toggle"
            ref={trigger}
            aria-label="Menú de navegación"
            aria-controls="workspace-menu"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen(!mobileOpen)}
          >
            <Icon name={mobileOpen ? "close" : "sidebar"} />
          </button>
          <Link className="brand" to="/">
            <span className="brand-mark" aria-hidden="true">
              Z
            </span>
            EnergyDispatch
          </Link>
        </div>
        {identity}
      </header>
      <aside id="workspace-menu" aria-label="Barra lateral">
        <nav className="primary-nav" aria-label="Navegación principal">
          <NavLink to="/projects" end title="Proyectos">
            <Icon name="projects" />
            <span>Proyectos</span>
          </NavLink>
          {catalog && (
            <NavLink to="/time-series/catalog" title="Catálogo de series">
              <Icon name="data" />
              <span>Catálogo de series</span>
            </NavLink>
          )}
          {admin && (
            <NavLink to="/admin/users" title="Administración">
              <Icon name="users" />
              <span>Administración</span>
            </NavLink>
          )}
        </nav>
        <div ref={setSlot} className="section-slot" />
        <details
          className="workspace-utilities"
          open={pathname === "/system" || undefined}
        >
          <summary title="Utilidades">
            <Icon name="advanced" />
            <span>Utilidades</span>
          </summary>
          <NavLink to="/system" title="Estado del sistema">
            <Icon name="consoles" />
            <span>Estado del sistema</span>
          </NavLink>
        </details>
      </aside>
      <main id="main-content">
        <SectionSlot.Provider value={slot}>{children}</SectionSlot.Provider>
      </main>
    </div>
  );
}
