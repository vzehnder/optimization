import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBlocker } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ApiError, getCsrfToken, requestJson } from "./api/client";
import type { components } from "./api/schema";
import type { ChartRange } from "./mesaChartAggregation";
import { MesaInputSources } from "./MesaInputSources";

type Layers = components["schemas"]["RealLayers"];
type Props = {
  context: components["schemas"]["MesaContext"];
  objectId: number;
  series: components["schemas"]["MesaSeries"];
  range?: ChartRange | null;
  start?: string;
  onClose: () => void;
  onSaved: () => void;
};
const showValue = (value: number | null) => value ?? "—";

function SourceCloseGuard({
  dirty,
  closeRef,
  onClose,
}: {
  dirty: boolean;
  closeRef: React.RefObject<() => void>;
  onClose: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const blocker = useBlocker(dirty);
  useEffect(() => {
    closeRef.current = () => (dirty ? setLeaving(true) : onClose());
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      closeRef.current = onClose;
    };
  }, [dirty, closeRef, onClose]);
  return (
    <>
      {(leaving || blocker.state === "blocked") && (
        <div role="alert">
          <p>Hay cambios sin guardar.</p>
          <button
            type="button"
            onClick={() => {
              setLeaving(false);
              blocker.reset?.();
            }}
          >
            Seguir editando
          </button>
          <button
            type="button"
            onClick={() => {
              if (blocker.state === "blocked") blocker.proceed();
              else onClose();
            }}
          >
            Descartar cambios
          </button>
        </div>
      )}
      <button type="button" onClick={() => closeRef.current()}>
        Cerrar
      </button>
    </>
  );
}

function LayerForm({
  data: initial,
  target,
  context,
  range,
  start,
  onClose,
  onSaved,
  closeRef,
  onDirty,
  externalDirty,
  dataClass,
}: Props & {
  data: Layers;
  target: string;
  closeRef: React.RefObject<() => void>;
  onDirty: (dirty: boolean) => void;
  externalDirty: boolean;
  dataClass: string;
}) {
  const [data, setData] = useState(initial);
  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<Layers | null>(null);
  const [leaving, setLeaving] = useState(false);
  const dirty = Object.keys(draft).length > 0;
  const invalid = Object.values(draft).some(
    (v) => v !== null && (!v.trim() || !Number.isFinite(Number(v))),
  );
  const blocker = useBlocker(dirty || pending || externalDirty);
  useEffect(() => {
    onDirty(dirty || pending);
  }, [dirty, pending, onDirty]);
  useEffect(() => {
    closeRef.current = () =>
      dirty || pending || externalDirty ? setLeaving(true) : onClose();
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty || pending || externalDirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      closeRef.current = onClose;
    };
  }, [dirty, pending, externalDirty, closeRef, onClose]);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (
          !dirty ||
          invalid ||
          !confirmed ||
          pending ||
          conflict ||
          externalDirty
        )
          return;
        setPending(true);
        setError("");
        try {
          await requestJson(target, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-CSRF-Token": await getCsrfToken(),
            },
            body: JSON.stringify({
              case_id: context.case_id,
              variant_id: context.variant_id,
              expected: data.expected,
              unit: data.unit,
              reason,
              confirm: confirmed,
              changes: data.rows
                .filter((r) => r.start in draft)
                .map((r) => ({
                  start: r.start,
                  end: r.end,
                  value:
                    draft[r.start] === null ? null : Number(draft[r.start]),
                })),
            }),
          });
          blocker.proceed?.();
          onSaved();
        } catch (caught) {
          setError(
            caught instanceof Error ? caught.message : "No se pudo guardar.",
          );
          setConflict(caught instanceof ApiError && caught.status === 409);
        } finally {
          setPending(false);
        }
      }}
    >
      <p>
        {dataClass === "real" ? "Real" : "Proyección"} · Original / Manual /
        Efectiva · Variante {context.variant_name} · Objeto #{data.object_id} ·
        Señal #{data.signal_id}
      </p>
      <p>
        Los ajustes pertenecen a esta variante. La fuente original conserva sus
        cargas. Un campo vacío no crea un cero; usa «Retirar ajuste» para volver
        a la original vigente.
      </p>
      <p>
        Zona: {data.timezone} · Original: revisión #{data.original_revision_id}{" "}
        · Manual: {data.manual_revision_id ?? "Sin ajustes"}
      </p>
      <div
        className="mesa-table-scroll mesa-real-table"
        role="region"
        aria-label={
          dataClass === "real"
            ? "Capas de la medición real"
            : "Capas de la proyección"
        }
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th>Intervalo [inicio, fin)</th>
              <th>Original ({data.unit})</th>
              <th>Manual ({data.unit})</th>
              <th>Efectiva ({data.unit})</th>
              <th>Procedencia</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, index) => {
              if (
                range &&
                (Date.parse(row.start) >= range.end ||
                  Date.parse(row.end) <= range.start)
              )
                return null;
              const edited = row.start in draft;
              const manual = edited ? draft[row.start] : row.manual;
              const value =
                manual === null
                  ? row.original
                  : manual === ""
                    ? null
                    : Number(manual);
              return (
                <tr key={row.start}>
                  <td>
                    {row.start}
                    <br />
                    {row.end}
                  </td>
                  <td>{showValue(row.original)}</td>
                  <td>
                    <input
                      aria-label={`Valor del intervalo ${index + 1} (${data.unit})`}
                      autoFocus={
                        !!start && Date.parse(start) === Date.parse(row.start)
                      }
                      type="text"
                      inputMode="decimal"
                      placeholder="Sin ajuste"
                      value={manual ?? ""}
                      disabled={pending || externalDirty}
                      onChange={(e) =>
                        setDraft({ ...draft, [row.start]: e.target.value })
                      }
                    />
                  </td>
                  <td>{showValue(value)}</td>
                  <td>
                    {manual !== null
                      ? "Manual"
                      : row.original !== null
                        ? "Original"
                        : "Sin dato"}
                  </td>
                  <td>
                    <button
                      type="button"
                      aria-label={`Retirar ajuste del intervalo ${index + 1}`}
                      disabled={
                        pending ||
                        externalDirty ||
                        (row.manual === null && !edited)
                      }
                      onClick={() => setDraft({ ...draft, [row.start]: null })}
                    >
                      Retirar ajuste
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p role="status">{dirty ? "Cambios pendientes" : "Sin cambios"}</p>
      {invalid && (
        <p role="alert">
          Ingresa un número finito o usa «Retirar ajuste». Un campo vacío no es
          cero.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {conflict && (
        <button
          type="button"
          disabled={pending}
          onClick={async () => {
            try {
              setLatest(
                await requestJson<Layers>(
                  `${target}?case_id=${context.case_id}&variant_id=${context.variant_id}`,
                ),
              );
            } catch (caught) {
              setError(
                caught instanceof Error
                  ? caught.message
                  : "No se pudo recargar.",
              );
            }
          }}
        >
          Recargar y comparar
        </button>
      )}
      {latest && (
        <div>
          <p>
            Tu borrador se conserva. Revisa la efectiva actual antes de
            descartarlo.
          </p>
          <div
            className="mesa-table-scroll"
            tabIndex={0}
            role="region"
            aria-label="Diferencias de valores"
          >
            <table aria-label="Comparación de revisiones">
              <thead>
                <tr>
                  <th>Intervalo</th>
                  <th>Efectiva al abrir</th>
                  <th>Tu borrador</th>
                  <th>Efectiva actual</th>
                </tr>
              </thead>
              <tbody>
                {latest.rows.map((r) => (
                  <tr key={r.start}>
                    <td>{r.start}</td>
                    <td>
                      {showValue(
                        data.rows.find(
                          (p) => p.start === r.start && p.end === r.end,
                        )?.effective ?? null,
                      )}
                    </td>
                    <td>{draft[r.start] ?? "Sin ajuste nuevo"}</td>
                    <td>{showValue(r.effective)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            type="button"
            onClick={() => {
              setData(latest);
              setDraft({});
              setLatest(null);
              setConflict(false);
              setError("");
              setConfirmed(false);
            }}
          >
            Usar revisión actual
          </button>
        </div>
      )}
      <details>
        <summary>Historial de ajustes ({data.history.length})</summary>
        {data.history.map((change) => (
          <p key={String(change.revision_id)}>
            {String(change.created_at)} · {String(change.created_by)} ·{" "}
            {String(change.reason)}
          </p>
        ))}
      </details>
      <label>
        Motivo del cambio
        <input
          required
          maxLength={1000}
          value={reason}
          disabled={pending}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <label className="mesa-edit-confirm">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={pending}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        Confirmo el alcance de esta edición
      </label>
      {(leaving || blocker.state === "blocked") && (
        <div role="alert">
          <p>Hay cambios sin guardar.</p>
          <button
            type="button"
            onClick={() => {
              setLeaving(false);
              blocker.reset?.();
            }}
          >
            Seguir editando
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (blocker.state === "blocked") blocker.proceed();
              else onClose();
            }}
          >
            Descartar cambios
          </button>
        </div>
      )}
      <div className="mesa-tab-actions">
        <button
          type="submit"
          disabled={
            !dirty ||
            invalid ||
            !confirmed ||
            !reason.trim() ||
            pending ||
            conflict ||
            externalDirty
          }
        >
          {pending
            ? "Guardando ajustes…"
            : `Guardar cambios en «${context.variant_name}»`}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => closeRef.current()}
        >
          Descartar
        </button>
      </div>
    </form>
  );
}

export function MesaRealEditor(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(props.onClose);
  const base = `/api/scenarios/${props.context.scenario_id}/mesa/inputs/${props.objectId}/${props.series.signal_key}`;
  const [layer, setLayer] = useState<"real" | "projected" | null>(null);
  const [layerDirty, setLayerDirty] = useState(false);
  const [sourceDirty, setSourceDirty] = useState(false);
  const params = new URLSearchParams({
    case_id: String(props.context.case_id),
    variant_id: String(props.context.variant_id),
  });
  const sources = useQuery({
    queryKey: ["mesa-input-sources", base, props.context.variant_id],
    queryFn: ({ signal }) =>
      requestJson<components["schemas"]["InputSources"]>(
        `${base}/sources?case_id=${props.context.case_id}&variant_id=${props.context.variant_id}`,
        { signal },
      ),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const selectedLayer = layer ?? (sources.data?.real ? "real" : "projected");
  const target = `${base}/${selectedLayer}-layers`;
  if (props.range) {
    const first = props.series.points?.[0]?.start;
    const last = props.series.points?.at(-1)?.end;
    params.set(
      "range_start",
      new Date(
        Math.min(
          props.range.start,
          first ? Date.parse(first) : props.range.start,
        ),
      ).toISOString(),
    );
    params.set(
      "range_end",
      new Date(
        Math.max(props.range.end, last ? Date.parse(last) : props.range.end),
      ).toISOString(),
    );
  }
  const query = useQuery({
    queryKey: ["mesa-real-layers", target, params.toString()],
    queryFn: ({ signal }) =>
      requestJson<Layers>(`${target}?${params}`, { signal }),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    enabled: !!sources.data,
  });
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className="mesa-dialog mesa-input-editor mesa-real-editor"
      aria-labelledby="mesa-real-title"
      onCancel={(event) => {
        event.preventDefault();
        closeRef.current();
      }}
    >
      <h2 id="mesa-real-title">Editar entrada · {props.series.name}</h2>
      {sources.data && (
        <>
          <MesaInputSources
            key={sources.data.expected}
            data={sources.data}
            target={`${base}/sources`}
            context={props.context}
            disabled={layerDirty}
            onDirty={setSourceDirty}
            onSaved={props.onSaved}
          />
          <div className="mesa-tab-actions">
            <button
              type="button"
              aria-pressed={selectedLayer === "real"}
              disabled={layerDirty || sourceDirty || !sources.data.real}
              onClick={() => setLayer("real")}
            >
              Capas reales
            </button>
            <button
              type="button"
              aria-pressed={selectedLayer === "projected"}
              disabled={layerDirty || sourceDirty || !sources.data.projected}
              onClick={() => setLayer("projected")}
            >
              Capas proyectadas
            </button>
          </div>
        </>
      )}
      {sources.isError && <p role="alert">{sources.error.message}</p>}
      {(query.isPending || query.isFetching || query.isError) && (
        <SourceCloseGuard
          dirty={sourceDirty}
          closeRef={closeRef}
          onClose={props.onClose}
        />
      )}
      {sources.isError ? null : query.isPending || query.isFetching ? (
        <p role="status">Cargando capas…</p>
      ) : query.isError ? (
        <p role="alert">{query.error.message}</p>
      ) : (
        <LayerForm
          key={target + query.data.expected}
          {...props}
          data={query.data}
          target={target}
          closeRef={closeRef}
          onDirty={setLayerDirty}
          externalDirty={sourceDirty}
          dataClass={selectedLayer}
        />
      )}
    </dialog>,
    document.body,
  );
}
