import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { postJsonWithCsrf, putJsonWithCsrf, requestJson } from "./api/client";
import type { components } from "./api/schema";

type Status = components["schemas"]["ImportStatus"];
const periodExample =
  "SELECT CURRENT_DATE::timestamptz AS desde,\n       (CURRENT_DATE + 1)::timestamptz AS hasta";
const dataExample =
  "SELECT m.fecha_hora, m.valor\nFROM mediciones AS m, periodo AS p\nWHERE m.fecha_hora >= p.desde AND m.fecha_hora < p.hasta";

function ImportForms({
  status,
  path,
  reload,
}: {
  status: Status;
  path: string;
  reload: () => Promise<void>;
}) {
  const [selected, select] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const series =
    status.series.find((s) => s.key === selected) ?? status.series[0];
  async function submit(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await reload();
      setNotice(message);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "No se pudo completar la operación.",
      );
    } finally {
      setBusy(false);
    }
  }
  function saveConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    void submit(async () => {
      await putJsonWithCsrf(path + "/connection", {
        ...Object.fromEntries(data),
        port: Number(data.get("port")),
      });
      form.reset();
    }, "Conexión verificada y guardada.");
  }
  return (
    <fieldset className="production-imports" disabled={busy}>
      <legend>Importación desde PostgreSQL</legend>
      <p>{status.connected ? "Conexión configurada" : "Conexión pendiente"}</p>
      {status.admin && (
        <details>
          <summary>
            {status.connected ? "Reemplazar conexión" : "Configurar conexión"}
          </summary>
          <form
            onSubmit={saveConnection}
            autoComplete="off"
            className="field-row"
          >
            <label>
              Servidor
              <input name="host" required />
            </label>
            <label>
              Puerto
              <input
                name="port"
                type="number"
                min={1}
                max={65535}
                defaultValue={5432}
                required
              />
            </label>
            <label>
              Base de datos
              <input name="dbname" required />
            </label>
            <label>
              Usuario PostgreSQL
              <input name="user" required />
            </label>
            <label>
              Contraseña
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                required
              />
            </label>
            <button>Probar y guardar conexión</button>
          </form>
        </details>
      )}
      <form
        className="field-row"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void submit(
            () =>
              putJsonWithCsrf(path + "/settings", {
                frequency_minutes: data.get("minutes")
                  ? Number(data.get("minutes"))
                  : null,
                resolution_minutes: Number(data.get("resolution")),
                timezone: data.get("timezone"),
              }),
            "Configuración guardada.",
          );
        }}
      >
        <label>
          Actualizar cada (minutos)
          <input
            type="number"
            name="minutes"
            min={1}
            max={525600}
            placeholder="Solo manual"
            defaultValue={status.frequency_minutes ?? ""}
          />
        </label>
        <label>
          Intervalo de la serie (minutos)
          <input
            name="resolution"
            type="number"
            min={1}
            max={1440}
            defaultValue={status.resolution_minutes}
            required
            readOnly={!status.grid_editable}
          />
        </label>
        <label>
          Zona horaria
          <input
            name="timezone"
            defaultValue={status.timezone}
            required
            readOnly={!status.grid_editable}
          />
        </label>
        <button>Guardar configuración</button>
      </form>
      {series ? (
        <>
          <label>
            Serie de Producción
            <select value={series.key} onChange={(e) => select(e.target.value)}>
              {status.series.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label} · {s.name} [{s.entity_id}] ({s.unit}) ·{" "}
                  {s.last_error
                    ? "Error"
                    : s.data_sql
                      ? "Configurada"
                      : "Sin consulta"}
                </option>
              ))}
            </select>
          </label>
          <form
            key={series.key}
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              void submit(
                () =>
                  putJsonWithCsrf(path + "/query", {
                    key: series.key,
                    ...Object.fromEntries(data),
                  }),
                "Consulta guardada.",
              );
            }}
          >
            <p>
              Devuelve fechas con zona horaria. Cada fila ausente dentro del
              período quedará vacía.
            </p>
            <label>
              periodo · desde y hasta
              <textarea
                name="period_sql"
                rows={3}
                defaultValue={series.period_sql ?? periodExample}
                required
                spellCheck={false}
              />
            </label>
            <label>
              datos · fecha_hora y valor
              <textarea
                name="data_sql"
                rows={5}
                defaultValue={series.data_sql ?? dataExample}
                required
                spellCheck={false}
              />
            </label>
            <button>Guardar consulta</button>
          </form>
        </>
      ) : (
        <p>Guarda el modelo del escenario para configurar sus series.</p>
      )}
      <button
        type="button"
        disabled={!status.connected || !status.series.some((s) => s.data_sql)}
        onClick={() =>
          void submit(
            () => postJsonWithCsrf(path + "/refresh"),
            "Actualización terminada. Revisa el resultado de cada serie.",
          )
        }
      >
        Actualizar ahora
      </button>
      {status.series.some((s) => s.data_sql) && (
        <table>
          <caption>Estado de las consultas</caption>
          <thead>
            <tr>
              <th>Serie</th>
              <th>Última carga exitosa</th>
              <th>Resultado</th>
            </tr>
          </thead>
          <tbody>
            {status.series
              .filter((s) => s.data_sql)
              .map((s) => (
                <tr key={s.key}>
                  <td>
                    {s.label} · {s.name}
                  </td>
                  <td>
                    {s.last_success
                      ? new Date(s.last_success).toLocaleString("es-CL", {
                          timeZone: status.timezone,
                          timeZoneName: "short",
                        })
                      : "Pendiente"}
                  </td>
                  <td>
                    {s.last_error ??
                      (s.last_success ? "Actualizada" : "Sin ejecutar")}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      )}
      {busy && <p role="status">Procesando…</p>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </fieldset>
  );
}

export function ProductionImports({ scenarioId }: { scenarioId: number }) {
  const path = `/api/scenarios/${scenarioId}/mesa/production/imports`;
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [path],
    queryFn: ({ signal }) => requestJson<Status>(path, { signal }),
    refetchInterval: 30000,
  });
  if (query.isError) return <p role="alert">{query.error.message}</p>;
  if (!query.data)
    return <p role="status">Cargando consultas de Producción…</p>;
  return (
    <ImportForms
      status={query.data}
      path={path}
      reload={async () => {
        await Promise.all([
          query.refetch(),
          client.invalidateQueries({
            queryKey: ["optimization-mesa", scenarioId],
          }),
          client.invalidateQueries({
            queryKey: ["case-input-variants", scenarioId],
          }),
        ]);
      }}
    />
  );
}
