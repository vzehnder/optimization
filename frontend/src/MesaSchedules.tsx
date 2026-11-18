import { useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { getCsrfToken, requestJson } from "./api/client";
import type { components } from "./api/schema";

type Models = components["schemas"];
type Schedule = Models["ProductionSchedule"];
type Settings = Models["ProductionScheduleSettings"];
const cadence = {
  hourly: "Cada hora",
  daily: "Cada 24 horas",
  weekly: "Cada 168 horas",
};
const statuses: Record<string, string> = {
  delivery_pending: "Envío pendiente",
  queued: "En cola",
  running: "Ejecutando",
  succeeded: "Completada",
  failed: "Fallida",
  cancelled: "Cancelada",
};

export function MesaSchedules({ context }: { context: Models["MesaContext"] }) {
  const production = context.production!;
  const path = `/api/scenarios/${context.scenario_id}/mesa/production/schedules`;
  const [open, setOpen] = useState(false);
  const [editor, setEditor] = useState<Schedule | "new" | null>(null);
  const query = useQuery({
    queryKey: ["production-schedules", context.scenario_id],
    queryFn: ({ signal }) =>
      requestJson<Models["ProductionScheduleList"]>(path, { signal }),
    enabled: open,
    refetchInterval: open ? 4000 : false,
  });
  const change = useMutation({
    mutationFn: async ({
      settings,
      schedule,
      active,
    }: {
      settings: Settings;
      schedule?: Schedule;
      active?: boolean;
    }) =>
      requestJson<Schedule>(schedule ? `${path}/${schedule.id}` : path, {
        method: schedule ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": await getCsrfToken(),
        },
        body: JSON.stringify({
          ...settings,
          ...(schedule && {
            expected_updated_at: schedule.updated_at,
            is_active: active,
          }),
        }),
      }),
    onSuccess: async () => {
      setEditor(null);
      await query.refetch();
    },
    onError: () => {
      void query.refetch();
    },
  });
  function settings(s: Schedule): Settings {
    return {
      cadence: s.cadence,
      next_run_at: s.next_run_at,
      rolling_start_offset_hours: s.rolling_start_offset_hours,
      rolling_duration_hours: s.rolling_duration_hours,
    };
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const schedule = editor && editor !== "new" ? editor : undefined;
    change.mutate({
      schedule,
      active: schedule?.is_active,
      settings: {
        cadence: form.get("cadence") as Settings["cadence"],
        next_run_at: String(form.get("anchor")),
        rolling_start_offset_hours: Number(form.get("offset")),
        rolling_duration_hours: Number(form.get("duration")),
      },
    });
  }
  const clock = new Intl.DateTimeFormat("es-CL", {
    timeZone: production.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "shortOffset",
    hourCycle: "h23",
  });
  const local = (value: string) => clock.format(new Date(value));
  const edit = (value: Schedule | "new") => {
    change.reset();
    setEditor(value);
  };
  const saved = editor && editor !== "new" ? editor : null;
  return (
    <details
      className="mesa-production-output"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Programación de producción</summary>
      <section aria-label="Programaciones operativas">
        <p>
          Variante #{production.variant_id} · {production.timezone} · Grilla de{" "}
          {production.resolution_hours} h desde {local(production.grid_anchor)}.
        </p>
        <p>
          La frecuencia cuenta horas transcurridas desde el anclaje. La hora
          local puede cambiar. Al reanudar se omiten los disparos vencidos.
        </p>
        <p>
          La ejecución periódica requiere invocar{" "}
          <code>scripts/run_due_schedules.py</code> desde el planificador del
          servidor.
        </p>
        {query.error && <p role="alert">{query.error.message}</p>}
        {change.error && <p role="alert">{change.error.message}</p>}
        {query.isLoading && <p role="status">Cargando programaciones…</p>}
        {query.data?.schedules.length === 0 && <p>Sin programaciones.</p>}
        {query.data?.schedules.map((s) => (
          <article key={s.id}>
            <h3>
              Programación #{s.id} · {s.is_active ? "Activa" : "Pausada"}
            </h3>
            <p>
              {cadence[s.cadence]} · Horizonte de {s.rolling_duration_hours} h ·
              Desplazamiento de {s.rolling_start_offset_hours} h
            </p>
            <p>
              {s.is_active ? "Próximo disparo" : "Anclaje en pausa"} ·{" "}
              {local(s.next_run_at)}
            </p>
            <p>
              Último disparo ·{" "}
              {s.last_fired_at ? local(s.last_fired_at) : "Pendiente"}
            </p>
            <div className="mesa-execution-actions">
              <button
                type="button"
                disabled={change.isPending || !!editor}
                onClick={() => edit(s)}
              >
                Editar
              </button>
              <button
                type="button"
                disabled={change.isPending || !!editor}
                onClick={() =>
                  change.mutate({
                    settings: settings(s),
                    schedule: s,
                    active: !s.is_active,
                  })
                }
              >
                {s.is_active ? "Pausar" : "Reanudar"}
              </button>
            </div>
            <ul aria-label={`Disparos de la programación ${s.id}`}>
              {query.data.ticks
                .filter((t) => t.schedule_id === s.id)
                .map((t) => (
                  <li key={t.id}>
                    {local(t.due_at)} · {statuses[t.status] || t.status}
                    {t.run_id && (
                      <>
                        {" "}
                        · Corrida #{t.run_id} · Snapshot #
                        {t.scenario_version_id}
                      </>
                    )}
                    <div>
                      Horizonte desde {local(t.range_start)} hasta{" "}
                      {local(t.range_end)} (fin exclusivo).
                    </div>
                    {t.error_message && <div>{t.error_message}</div>}
                  </li>
                ))}
            </ul>
          </article>
        ))}
        {editor ? (
          <form
            className="mesa-production-range"
            key={saved?.id ?? "new"}
            onSubmit={submit}
          >
            <label>
              Frecuencia{" "}
              <select name="cadence" defaultValue={saved?.cadence ?? "daily"}>
                {Object.entries(cadence).map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Primer disparo o próximo anclaje{" "}
              <input
                name="anchor"
                required
                defaultValue={saved?.next_run_at}
                placeholder="2026-11-19T08:00:00-03:00"
              />
            </label>
            <label>
              Desplazamiento desde el disparo (h){" "}
              <input
                type="number"
                step="any"
                name="offset"
                required
                defaultValue={saved?.rolling_start_offset_hours ?? 0}
              />
            </label>
            <label>
              Duración del horizonte (h){" "}
              <input
                type="number"
                step={production.resolution_hours}
                min={production.resolution_hours}
                name="duration"
                required
                defaultValue={saved?.rolling_duration_hours ?? 168}
              />
            </label>
            <button disabled={change.isPending}>Guardar programación</button>
            <button
              type="button"
              disabled={change.isPending}
              onClick={() => {
                setEditor(null);
                change.reset();
              }}
            >
              Cancelar
            </button>
          </form>
        ) : (
          <button
            type="button"
            disabled={change.isPending}
            onClick={() => edit("new")}
          >
            Nueva programación
          </button>
        )}
      </section>
    </details>
  );
}
