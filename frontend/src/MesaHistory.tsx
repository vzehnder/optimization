import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { requestJson } from "./api/client";
import type { components } from "./api/schema";
import type { VariantRevision } from "./mesaVariants";

type Context = components["schemas"]["MesaContext"];
type History = components["schemas"]["MesaHistoryResponse"];
type RevisionHistory = VariantRevision & {
  versions: Array<{
    scenario_version_id: number;
    range_start: string;
    range_end: string;
    options: Record<string, unknown>;
    runs: History["runs"];
  }>;
};
const statuses: Record<string, string> = {
  queued: "En cola",
  running: "En ejecución",
  succeeded: "Completada",
  failed: "Fallida",
  cancelled: "Cancelada",
};
const dispatchLabels: Record<string, string> = {
  retired:
    "Despacho histórico retirado. Reproduce la corrida para recalcular sus resultados.",
  removing: "Retirada del despacho histórico en curso.",
  available: "Despacho histórico disponible",
  unavailable: "Sin despacho histórico disponible",
};
const fieldNames: Record<string, string> = {
  base_scenario_version_id: "Base de la red",
  base_model: "Base del modelo",
  parameters: "Parámetros",
  series_references: "Series de entrada",
  terminal_water_values_usd_per_hm3: "Valor terminal del agua (USD/hm³)",
  mip_rel_gap: "Gap relativo",
  objective: "Objetivo",
  components: "Componentes",
  price_time_series_set_id: "Fuente de CMg",
  price_signal_key: "Señal de CMg",
};
function changeLabel(field: string) {
  return field
    .split(".")
    .map((part) => fieldNames[part] ?? part)
    .join(" · ");
}

export function MesaHistory({
  context,
  editing,
}: {
  context: Context;
  editing: boolean;
}) {
  const [search, setSearch] = useSearchParams();
  const [open, setOpen] = useState(search.get("history") === "open");
  const history = useQuery({
    queryKey: [
      "mesa-history",
      context.scenario_id,
      context.case_id,
      context.variant_id,
    ],
    queryFn: ({ signal }) =>
      requestJson<History>(
        `/api/scenarios/${context.scenario_id}/mesa/history?case_id=${context.case_id}&variant_id=${context.variant_id}`,
        { signal },
      ),
    enabled: open,
    refetchInterval: open ? 5000 : false,
    retry: false,
  });
  return (
    <details
      className="mesa-history"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>Historial de ejecuciones</summary>
      {open && (
        <section role="region" aria-label="Historial de ejecuciones">
          <p>
            Historial de «{context.variant_name}»: cada revisión conserva una
            configuración guardada de esta misma variante. Las corridas indican
            con qué revisión y período se calculó. Consulta de solo lectura.
          </p>
          {history.isPending && <p role="status">Cargando historial…</p>}
          {history.isError ? (
            <p role="alert">
              No se pudo leer el historial. {history.error.message}{" "}
              <button type="button" onClick={() => void history.refetch()}>
                Reintentar historial
              </button>
            </p>
          ) : (
            history.data &&
            (!history.data.runs.length ? (
              <p role="status">Sin ejecuciones en este contexto.</p>
            ) : (
              <div
                className="mesa-history-scroll"
                tabIndex={0}
                role="region"
                aria-label="Ejecuciones del contexto"
              >
                <table>
                  <thead>
                    <tr>
                      <th>Ejecución y estado</th>
                      <th>Período [inicio, fin)</th>
                      <th>Procedencia</th>
                      <th>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.data.runs.map((run) => (
                      <tr key={run.id}>
                        <td>
                          Run #{run.id} · {statuses[run.status] ?? run.status}
                          <br />
                          Creada: {run.created_at}
                        </td>
                        <td>
                          {run.range_start ?? "Sin rango registrado"}
                          <br />
                          {run.range_end}
                          <br />
                          Zona:{" "}
                          {run.timezone ??
                            "Offset del snapshot; si no existe, zona no registrada"}
                        </td>
                        <td>
                          Snapshot #{run.scenario_version_id}
                          <br />
                          {run.model_contract}
                          <br />
                          {run.source_scenario_version_id
                            ? `Versión fuente #${run.source_scenario_version_id}`
                            : !run.production_history &&
                              `Variante #${run.variant_id}`}
                          {run.production_history && (
                            <p>
                              Variante #{run.variant_id} ·{" "}
                              {run.variant_revision_id
                                ? `Revisión #${run.variant_revision_id}`
                                : "Revisión sin registrar"}
                            </p>
                          )}
                        </td>
                        <td>
                          {run.production_history && (
                            <>
                              <p>
                                {run.production_history.current_intervals} de{" "}
                                {run.production_history.total_intervals}{" "}
                                intervalos vigentes.
                              </p>
                              <p>
                                {
                                  dispatchLabels[
                                    run.production_history.dispatch_status
                                  ]
                                }
                              </p>
                              {run.production_history.retention_detail && (
                                <p>{run.production_history.retention_detail}</p>
                              )}
                              <p>
                                {run.production_history.reason ??
                                  "Disponible para reproducir"}
                              </p>
                              <button
                                type="button"
                                disabled={editing}
                                onClick={() => {
                                  const next = new URLSearchParams(search);
                                  next.set("reproduce", String(run.id));
                                  setSearch(next);
                                }}
                              >
                                Inspeccionar snapshot de corrida #{run.id}
                              </button>
                            </>
                          )}
                          {run.status === "succeeded" &&
                          (!run.production_history ||
                            run.production_history.dispatch_status ===
                              "available") ? (
                            <button
                              type="button"
                              disabled={editing}
                              onClick={() => {
                                const next = new URLSearchParams(search);
                                next.set("run", String(run.id));
                                next.set("comparison", "compare");
                                next.delete("reference");
                                setSearch(next);
                              }}
                            >
                              Consultar
                            </button>
                          ) : (
                            !run.production_history &&
                            "Sin resultados disponibles"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))
          )}
          {!!history.data?.revisions?.length && (
            <h2>Revisiones de esta variante</h2>
          )}
          {(history.data?.revisions as RevisionHistory[] | undefined)?.map(
            (revision) => (
              <details key={revision.id} open className="mesa-revision-history">
                <summary>
                  Revisión {revision.revision_number}
                  {revision.id === context.variant_revision_id
                    ? " · actual"
                    : " · anterior"}{" "}
                  ·{" "}
                  {revision.versions.reduce(
                    (count, version) => count + version.runs.length,
                    0,
                  )}{" "}
                  corridas
                </summary>
                <p>
                  {revision.created_by} · {revision.created_at}
                  <br />
                  Cambios:{" "}
                  {revision.changed_fields.map(changeLabel).join(", ") ||
                    "Configuración inicial"}
                </p>
                <p>
                  Base:{" "}
                  {revision.configuration.base_scenario_version_id
                    ? `#${revision.configuration.base_scenario_version_id}`
                    : "Modelo registrado"}
                </p>
                {Object.entries(
                  revision.configuration.parameters
                    .terminal_water_values_usd_per_hm3 ?? {},
                ).map(([id, value]) => (
                  <p key={id}>
                    Valor terminal {id}: {value} USD/hm³
                  </p>
                ))}
                {revision.versions.length === 0 && (
                  <p>Guardada sin ejecutar.</p>
                )}
                <details>
                  <summary>
                    Series guardadas (
                    {revision.configuration.series_references.length})
                  </summary>
                  <ul>
                    {revision.configuration.series_references.map(
                      (source, index) => (
                        <li key={index}>
                          {source.entity_id ?? "Sistema"} · {source.signal_key}{" "}
                          ·{" "}
                          {source.mode === "inherit"
                            ? "Heredada de la base"
                            : `Revisión ${source.set_revision_id ? `#${source.set_revision_id}` : (source.revision_number ?? "registrada")}`}
                          {source.content_hash && (
                            <span title={source.content_hash}>
                              {" "}
                              · Huella{" "}
                              {source.content_hash
                                .replace("sha256:", "")
                                .slice(0, 12)}
                            </span>
                          )}
                        </li>
                      ),
                    )}
                  </ul>
                </details>
                {revision.versions.map((version) => (
                  <div key={version.scenario_version_id}>
                    <p>
                      Versión ejecutable #{version.scenario_version_id} ·{" "}
                      {version.range_start} → {version.range_end} (fin
                      exclusivo)
                    </p>
                    <p>
                      {typeof version.options.objective === "string" &&
                        `Objetivo: ${version.options.objective}. `}
                      {typeof version.options.resolution_hours === "number" &&
                        `Resolución: ${version.options.resolution_hours} h. `}
                      {typeof version.options.mip_rel_gap === "number" &&
                        `Gap: ${version.options.mip_rel_gap}.`}
                    </p>
                    {Object.entries(
                      (version.options.terminal_water_values_usd_per_hm3 ??
                        {}) as Record<string, number>,
                    ).map(([id, value]) => (
                      <p key={id}>
                        Valor terminal ejecutado {id}: {value} USD/hm³
                      </p>
                    ))}
                    <ul>
                      {version.runs.map((run) => (
                        <li key={run.id}>
                          Corrida #{run.id} ·{" "}
                          {statuses[run.status] ?? run.status}{" "}
                          <button
                            onClick={() => {
                              const next = new URLSearchParams(search);
                              next.set("run", String(run.id));
                              next.set("comparison", "compare");
                              next.delete("reference");
                              setSearch(next);
                            }}
                            disabled={
                              editing ||
                              run.status !== "succeeded" ||
                              (!!run.production_history &&
                                run.production_history.dispatch_status !==
                                  "available")
                            }
                          >
                            Abrir corrida #{run.id}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </details>
            ),
          )}
          {!!history.data?.unassigned_runs?.length && (
            <details>
              <summary>
                Sin variante registrada ({history.data.unassigned_runs.length})
              </summary>
              <p>Se conserva la procedencia documentada de estas corridas.</p>
              <ul>
                {history.data.unassigned_runs.map((run) => (
                  <li key={run.id}>
                    Corrida #{run.id} · Versión #{run.scenario_version_id} ·{" "}
                    {statuses[run.status] ?? run.status}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </details>
  );
}
