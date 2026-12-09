import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBlocker } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getCsrfToken, requestJson } from "./api/client";
import type { components } from "./api/schema";
import { measuredStroke } from "./mesaChartData";

type Comparison = components["schemas"]["OperationalComparison"];
type Context = components["schemas"]["MesaContext"];
type Target = components["schemas"]["ProductionOutputSeries"];
const shown = (value: number | null | undefined) =>
  value == null ? "Sin dato" : String(Number(value.toPrecision(10)));

export function MesaOperationalComparison({
  context,
  target,
  start,
  end,
  table,
}: {
  context: Context;
  target: Target;
  start: string;
  end: string;
  table: boolean;
}) {
  const path = `/api/scenarios/${context.scenario_id}/mesa/production/comparison/${target.object_id}/${target.signal_key}`;
  const params = {
    case_id: context.case_id,
    range_start: start,
    range_end: end,
  };
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["mesa-operational-comparison", path, start, end],
    queryFn: ({ signal }) =>
      requestJson<Comparison>(
        `${path}?${new URLSearchParams({ ...params, case_id: String(context.case_id) })}`,
        { signal },
      ),
    retry: false,
    refetchInterval: 2000,
  });
  const [sourceDraft, setSourceDraft] = useState<{
    id: string;
    expected: string;
  } | null>(null);
  const [convention, setConvention] = useState<"period_start" | "period_end">(
    "period_start",
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<{
    data: Comparison;
    index: number;
  } | null>(null);
  const data = query.data;
  async function save(action: string, body: object) {
    const csrf = await getCsrfToken();
    const result = await requestJson<Comparison>(`${path}/${action}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: JSON.stringify({ ...params, ...body, confirm: true }),
    });
    await query.refetch();
    void queryClient.invalidateQueries({ queryKey: ["mesa-variant"] });
    void queryClient.invalidateQueries({ queryKey: ["optimization-mesa"] });
    void queryClient.invalidateQueries({ queryKey: ["mesa-initial-states"] });
    return result;
  }
  return (
    <section
      aria-label="Comparación con operación real"
      className="mesa-operational-comparison"
    >
      <p>
        La diferencia es óptimo menos real. El óptimo puede contener recálculos
        posteriores; la diferencia no prueba por sí sola ahorro ni desviación
        respecto del programa originalmente emitido.
      </p>
      {query.isPending && <p role="status">Cargando mediciones…</p>}
      {query.isError && <p role="alert">{query.error.message}</p>}
      {data && (
        <>
          <form
            className="mesa-production-range"
            onSubmit={async (event) => {
              event.preventDefault();
              setPending(true);
              setError("");
              try {
                await save("source", {
                  signal_id: sourceDraft?.id ? Number(sourceDraft.id) : null,
                  timestamp_convention: convention,
                  expected: sourceDraft?.expected ?? data.expected,
                });
                setSourceDraft(null);
              } catch (failure) {
                setError((failure as Error).message);
              } finally {
                setPending(false);
              }
            }}
          >
            <label>
              Medición real de operación
              <select
                value={sourceDraft?.id ?? String(data.source?.signal_id ?? "")}
                onChange={(e) => {
                  setSourceDraft({
                    id: e.target.value,
                    expected: data.expected,
                  });
                  setConvention(
                    data.candidates?.find(
                      (s) => String(s.signal_id) === e.target.value,
                    )?.timestamp_convention ?? "period_start",
                  );
                }}
                disabled={pending}
              >
                <option value="">Sin medición vinculada</option>
                {data.source &&
                  !data.candidates?.some(
                    (s) => s.signal_id === data.source?.signal_id,
                  ) && (
                    <option value={data.source.signal_id}>
                      {data.source.name} · Revisar compatibilidad
                    </option>
                  )}
                {data.candidates?.map((s) => (
                  <option key={s.signal_id} value={s.signal_id}>
                    {s.name} · #{s.signal_id} ·{" "}
                    {s.timezone === "UTC" ? "UTC" : s.timezone} ·{" "}
                    {s.timestamp_convention === "period_end" ? "Fin" : "Inicio"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Convención de la medición
              <select
                value={
                  sourceDraft
                    ? convention
                    : (data.source?.timestamp_convention ?? "period_start")
                }
                disabled={!sourceDraft || pending}
                onChange={(e) =>
                  setConvention(e.target.value as "period_start" | "period_end")
                }
              >
                <option value="period_start">Inicio del período</option>
                <option value="period_end">Fin del período</option>
              </select>
            </label>
            <button disabled={pending || !sourceDraft} type="submit">
              Guardar medición
            </button>
            {sourceDraft && (
              <button
                type="button"
                onClick={() => {
                  setSourceDraft(null);
                  setError("");
                }}
              >
                Descartar selección
              </button>
            )}
          </form>
          <p>
            Selecciona una fuente real cargada en Datos con la magnitud de{" "}
            {target.name}, unidad {target.unit} y{" "}
            {target.temporal_convention === "period_end"
              ? "muestras de estado (last). Se compara el instante exacto del fin de cada período"
              : "promedios (mean) de los mismos intervalos"}
            . Sin conversiones, interpolación ni respaldo proyectado.
          </p>
          {error && (
            <p role="alert">
              {error}{" "}
              <button
                type="button"
                onClick={async () => {
                  const refreshed = await query.refetch();
                  if (sourceDraft && refreshed.data)
                    setSourceDraft({
                      ...sourceDraft,
                      expected: refreshed.data.expected,
                    });
                  setError("");
                }}
              >
                Recargar y comparar
              </button>
            </p>
          )}
          {data.error && <p role="alert">{data.error}</p>}
          {data.source && (
            <details>
              <summary>
                Fuente real #{data.source.signal_id} · Revisión #
                {data.source.revision_id} · {data.source.timezone}
              </summary>
              <p>
                {data.source.name} · Hash: {data.source.content_hash}
              </p>
            </details>
          )}
          {data.manual_revision_id && (
            <details>
              <summary>Revisión manual {data.manual_revision_id}</summary>
              <p>Hash: {data.manual_content_hash}</p>
              {data.history?.map((h, i) => (
                <p key={i}>
                  {String(h.created_at)} · {String(h.created_by)} ·{" "}
                  {String(h.reason)}
                </p>
              ))}
            </details>
          )}
          {!table && <OperationalChart data={data} start={start} end={end} />}
          <details open={table} className="mesa-production-provenance">
            <summary>Valores reales, óptimos y procedencia</summary>
            <div
              className="mesa-production-table"
              tabIndex={0}
              role="region"
              aria-label="Tabla de comparación operativa"
            >
              <table aria-label="Operación real y óptima por intervalo">
                <thead>
                  <tr>
                    <th>Intervalo UTC [inicio, fin)</th>
                    <th>Original ({data.unit})</th>
                    <th>Manual ({data.unit})</th>
                    <th>Real efectiva ({data.unit})</th>
                    <th>Óptimo − real ({data.unit})</th>
                    <th>Óptimo ({data.unit})</th>
                    <th>Procedencia</th>
                    <th>Corrección</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((r, index) => (
                    <tr key={r.start}>
                      <td>
                        {r.start}
                        <br />
                        {r.end}
                        {r.at && (
                          <>
                            <br />
                            Estado en {r.at}
                          </>
                        )}
                      </td>
                      <td>{shown(r.original)}</td>
                      <td>{shown(r.manual)}</td>
                      <td>{shown(r.effective)}</td>
                      <td>{shown(r.difference)}</td>
                      <td>{shown(r.optimal)}</td>
                      <td>
                        {r.provenance === "manual"
                          ? "Ajuste manual"
                          : r.provenance === "original"
                            ? "Medición original"
                            : r.provenance === "excel"
                              ? "Medición del Excel"
                              : "Sin medición"}
                        {r.optimal_origin.run_id && (
                          <details>
                            <summary>
                              Run #{r.optimal_origin.run_id} · Snapshot #
                              {r.optimal_origin.scenario_version_id}
                            </summary>
                            <p>
                              Orden {r.optimal_origin.request_order} ·{" "}
                              {r.optimal_origin.requested_at}
                              <br />
                              Hash: {r.optimal_origin.snapshot_hash}
                            </p>
                          </details>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          disabled={!!sourceDraft || pending}
                          aria-label={`Corregir intervalo ${index + 1}`}
                          onClick={() => setEditing({ data, index })}
                        >
                          Corregir
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
      {editing && (
        <CorrectionDialog
          data={editing.data}
          index={editing.index}
          save={save}
          reload={async () => (await query.refetch()).data}
          close={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function OperationalChart({
  data,
  start,
  end,
}: {
  data: Comparison;
  start: string;
  end: string;
}) {
  const series = [
    { key: "effective", label: "Real efectiva", color: "#a84416" },
    { key: "optimal", label: "Óptimo consolidado", color: "#087f80" },
    { key: "difference", label: "Óptimo − real", color: "#6654a2" },
  ] as const;
  const values = data.rows
    .flatMap((r) => [r.effective, r.optimal, r.difference])
    .filter((v): v is number => v != null);
  const minimum = values.reduce((bound, value) => Math.min(bound, value), 0),
    maximum = values.reduce((bound, value) => Math.max(bound, value), 1);
  const x = (time: string) =>
    65 +
    ((Date.parse(time) - Date.parse(start)) /
      (Date.parse(end) - Date.parse(start))) *
      900;
  const y = (value: number) =>
    225 - ((value - minimum) / (maximum - minimum)) * 185;
  return (
    <div className="mesa-operational-chart">
      <svg
        viewBox="0 0 1000 290"
        role="img"
        aria-label={`Comparación de operación real y óptima en ${data.unit}`}
      >
        <title>Real efectiva, óptimo consolidado y óptimo menos real</title>
        <text x="6" y="38">
          {shown(maximum)} {data.unit}
        </text>
        <text x="6" y="228">
          {shown(minimum)}
        </text>
        <path d="M65 35 V225 H965" fill="none" stroke="#626b75" />
        {series.map((s, index) => (
          <g key={s.key} fill={s.color} stroke={s.color}>
            {data.temporal_convention === "period_end" ? (
              <circle cx={81 + index * 300} cy="265" r="4" />
            ) : (
              <line
                x1={70 + index * 300}
                x2={92 + index * 300}
                y1="265"
                y2="265"
                strokeWidth="2.5"
                {...(s.key === "effective" && measuredStroke)}
              />
            )}
            <text x={99 + index * 300} y="270" stroke="none">
              {s.label}
            </text>
          </g>
        ))}
        {[...series].reverse().map((s) => (
          <g key={s.key} data-series={s.key} fill={s.color} stroke={s.color}>
            {data.rows.map((r) =>
              r[s.key] == null ? null : (
                <g key={r.start}>
                  <title>
                    {s.label}: {shown(r[s.key])} {data.unit} ·{" "}
                    {r.at ?? `[${r.start}, ${r.end})`} · {r.provenance} · Run #
                    {r.optimal_origin.run_id ?? "—"}
                  </title>
                  {r.at ? (
                    <circle cx={x(r.at)} cy={y(r[s.key]!)} r="4" />
                  ) : (
                    <line
                      x1={x(r.start)}
                      x2={x(r.end)}
                      y1={y(r[s.key]!)}
                      y2={y(r[s.key]!)}
                      strokeWidth="2.5"
                      {...(s.key === "effective" && measuredStroke)}
                    />
                  )}
                </g>
              ),
            )}
          </g>
        ))}
        <text x="65" y="245">
          {start}
        </text>
        <text x="965" y="245" textAnchor="end">
          {end}
        </text>
      </svg>
      <p>
        {data.temporal_convention === "period_end"
          ? "Muestras en el instante de fin de período; no se unen ni promedian estados."
          : "Cada segmento representa el promedio de su intervalo."}{" "}
        Los huecos permanecen vacíos.
      </p>
    </div>
  );
}

function CorrectionDialog({
  data,
  index,
  save,
  reload,
  close,
}: {
  data: Comparison;
  index: number;
  save: (action: string, body: object) => Promise<Comparison>;
  reload: () => Promise<Comparison | undefined>;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState(data);
  const row = current.rows[index];
  const [draft, setDraft] = useState(
    row.manual == null ? "" : String(row.manual),
  );
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const dirty =
    draft !==
      (data.rows[index].manual == null
        ? ""
        : String(data.rows[index].manual)) || !!reason;
  const blocker = useBlocker(dirty);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  async function submit(value: number | null) {
    setPending(true);
    setError("");
    try {
      await save("manual", {
        expected: current.expected,
        unit: current.unit,
        reason,
        changes: [{ start: row.start, end: row.end, value }],
      });
      close();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setPending(false);
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      aria-label="Corregir medición real"
      className="mesa-operational-dialog"
      onCancel={(e) => {
        e.preventDefault();
        if (dirty) setLeaving(true);
        else close();
      }}
    >
      <h2>Corregir medición real</h2>
      <p>
        {row.at ?? `${row.start} → ${row.end}`} · {current.unit}
      </p>
      <p>
        Original: {shown(row.original)} · Manual: {shown(row.manual)} ·
        Efectiva: {shown(row.effective)}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit(Number(draft));
        }}
      >
        <label>
          Ajuste manual
          <input
            type="number"
            step="any"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <label>
          Motivo
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={1000}
            required
          />
        </label>
        <button
          type="submit"
          disabled={pending || !draft.trim() || !reason.trim()}
        >
          Guardar ajuste
        </button>
        <button
          type="button"
          disabled={pending || row.manual == null || !reason.trim()}
          onClick={() => void submit(null)}
        >
          Retirar ajuste
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => (dirty ? setLeaving(true) : close())}
        >
          Cerrar
        </button>
      </form>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            onClick={async () => {
              const next = await reload();
              if (next) setCurrent(next);
              setError("");
            }}
          >
            Recargar y comparar
          </button>
        </p>
      )}
      {(leaving || blocker.state === "blocked") && (
        <div role="alert">
          <p>Hay cambios sin guardar.</p>
          <button
            type="button"
            onClick={() => {
              setLeaving(false);
              if (blocker.state === "blocked") blocker.reset();
            }}
          >
            Seguir editando
          </button>
          <button
            type="button"
            onClick={() => {
              if (blocker.state === "blocked") blocker.proceed();
              close();
            }}
          >
            Descartar cambios
          </button>
        </div>
      )}
    </dialog>,
    document.body,
  );
}
