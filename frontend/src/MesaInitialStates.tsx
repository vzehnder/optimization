import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBlocker } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getCsrfToken, requestJson } from "./api/client";
import type { components } from "./api/schema";

type Context = components["schemas"]["MesaContext"];
type States = components["schemas"]["InitialStates"];
type State = components["schemas"]["InitialState"];
const fromElevation = (state: State) => state.provenance === "excel_elevation";
const origin = (state: State) =>
  fromElevation(state)
    ? state.source?.origin === "postgresql"
      ? "Calculado desde la cota de PostgreSQL"
      : "Calculado desde la cota del Excel"
    : state.provenance === "manual"
      ? "Ajuste manual"
      : state.provenance === "excel"
        ? "Variante Excel"
        : state.provenance === "postgresql"
          ? "PostgreSQL"
          : state.provenance === "original"
            ? "Medición original"
            : "Sin dato";
const value = (v: number | null | undefined, unit: string) =>
  v == null ? "Sin dato" : `${v} ${unit}`;

export function MesaInitialStates({
  context,
  at,
  timezone,
  disabled,
  onChange,
}: {
  context: Context;
  at: string;
  timezone: string;
  disabled: boolean;
  onChange: () => void;
}) {
  const path = `/api/scenarios/${context.scenario_id}/mesa/initial-states`;
  const params = new URLSearchParams({
    case_id: String(context.case_id),
    variant_id: String(context.variant_id),
    at,
    timezone,
  });
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [
      "mesa-initial-states",
      path,
      params.toString(),
      context.variant_revision_id,
    ],
    queryFn: ({ signal }) =>
      requestJson<States>(`${path}?${params}`, { signal }),
    enabled: !!at,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [opened, setOpened] = useState<States | null>(null);
  const hasElevation = query.data?.items.some(fromElevation);
  return (
    <section
      className="mesa-initial-states"
      aria-label="Estado inicial de ejecución"
    >
      <h3>
        {hasElevation
          ? "Estado inicial de la ejecución"
          : "Estado inicial real"}
      </h3>
      <p>
        {hasElevation
          ? "El volumen inicial se calcula con la cota importada en el instante de inicio."
          : "Se requiere una medición o un ajuste para el instante exacto de inicio."}
      </p>
      {query.isError && (
        <p role="alert">
          {query.error.message}{" "}
          <button type="button" onClick={() => void query.refetch()}>
            Recargar estados
          </button>
        </p>
      )}
      {query.data?.items.map((state) => (
        <p key={state.object_id ?? state.entity_id}>
          <span>
            {state.error ||
              `${state.entity_id}: ${value(state.effective, state.unit)} · ${origin(state)}`}
          </span>
          {!state.error && <small> · {state.at}</small>}
        </p>
      ))}
      <button
        type="button"
        disabled={disabled || !query.data}
        onClick={() => {
          onChange();
          setOpened(query.data ?? null);
        }}
      >
        {hasElevation && query.data?.items.every(fromElevation)
          ? "Ver estados iniciales"
          : "Editar estados iniciales"}
      </button>
      {opened && (
        <StateDialog
          data={opened}
          context={context}
          path={path}
          onClose={() => setOpened(null)}
          onSaved={() => {
            onChange();
            void query.refetch();
            void client.invalidateQueries({ queryKey: ["optimization-mesa"] });
            void client.invalidateQueries({ queryKey: ["mesa-variant"] });
          }}
        />
      )}
    </section>
  );
}

function StateDialog({
  data,
  context,
  path,
  onClose,
  onSaved,
}: {
  data: States;
  context: Context;
  path: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState(data);
  const [selected, setSelected] = useState(0);
  const state = current.items[selected];
  const [draft, setDraft] = useState("");
  const [reason, setReason] = useState("");
  const [sourceDraft, setSourceDraft] = useState<string | null>(null);
  const [conventionDraft, setConventionDraft] = useState<string | null>(null);
  const sourceId = sourceDraft ?? String(state?.source?.signal_id ?? "");
  const convention =
    conventionDraft ??
    String(state?.source?.timestamp_convention ?? "period_start");
  const sourceDirty =
    sourceId !== String(state?.source?.signal_id ?? "") ||
    convention !==
      String(state?.source?.timestamp_convention ?? "period_start");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const dirty = !!draft || !!reason || sourceDirty || pending;
  const blocker = useBlocker(dirty);
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement as HTMLElement | null;
    element?.showModal();
    return () => {
      element?.close();
      if (trigger?.isConnected) trigger.focus();
    };
  }, []);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function close() {
    if (dirty) setLeaving(true);
    else onClose();
  }
  async function save(withdraw = false) {
    if (!state || pending || !reason.trim() || (!withdraw && !draft.trim()))
      return;
    setPending(true);
    setError("");
    try {
      const result = await requestJson<States>(
        `${path}/${state.object_id}/${state.signal_key}/manual`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": await getCsrfToken(),
          },
          body: JSON.stringify({
            case_id: context.case_id,
            variant_id: context.variant_id,
            expected: current.expected,
            at: state.at,
            unit: state.unit,
            value: withdraw ? null : Number(draft),
            reason,
            confirm: true,
          }),
        },
      );
      setCurrent(result);
      setDraft("");
      setReason("");
      onSaved();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function saveSource() {
    if (!state || pending) return;
    setPending(true);
    setError("");
    try {
      const result = await requestJson<States>(
        `${path}/${state.object_id}/${state.signal_key}/source`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": await getCsrfToken(),
          },
          body: JSON.stringify({
            case_id: context.case_id,
            variant_id: context.variant_id,
            expected: current.expected,
            at: state.at,
            signal_id: sourceId ? Number(sourceId) : null,
            timestamp_convention: convention,
            confirm: true,
          }),
        },
      );
      setCurrent(result);
      setSourceDraft(null);
      setConventionDraft(null);
      onSaved();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setPending(false);
    }
  }
  return createPortal(
    <dialog
      ref={dialog}
      className="mesa-dialog mesa-state-dialog"
      aria-labelledby="mesa-state-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2 id="mesa-state-title">
        {data.items.some(fromElevation)
          ? "Estados iniciales"
          : "Estados iniciales reales"}
      </h2>
      <p>
        Variante «{context.variant_name}». Cada ajuste vale solo para su
        instante. Cambiar de horizonte requiere otro estado.
      </p>
      {current.items.length > 1 && (
        <label>
          Activo
          <select
            disabled={dirty}
            value={selected}
            onChange={(e) => {
              setSelected(Number(e.target.value));
              setSourceDraft(null);
              setConventionDraft(null);
            }}
          >
            {current.items.map((item, i) => (
              <option key={item.object_id ?? item.entity_id} value={i}>
                {item.name} · {item.entity_id}
              </option>
            ))}
          </select>
        </label>
      )}
      {state && fromElevation(state) && (
        <>
          <h3>{state.name}</h3>
          <p>
            Cota al inicio: {value(state.source?.value as number | null, "m")}
          </p>
          <p>Volumen calculado: {value(state.effective, state.unit)}</p>
          <p>
            Para cambiar este estado, corrige la cota en la tabla de la
            variante.
          </p>
          {state.error && <p role="status">{state.error}</p>}
        </>
      )}
      {state && !fromElevation(state) && (
        <>
          <h3>
            {state.name} · {state.entity_id}
          </h3>
          <p>
            Inicio: {state.at} · Límites: {state.minimum}–{state.maximum}{" "}
            {state.unit}
          </p>
          <p>Heredado: {value(state.inherited_value, state.unit)}</p>
          {state.source?.origin === "postgresql" ? (
            <p>Original importado desde PostgreSQL.</p>
          ) : (
            <>
              <p>
                El parámetro heredado es una referencia; introduce un ajuste
                explícito o vincula una medición.
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void saveSource();
                }}
              >
                <fieldset disabled={pending || !!draft || !!reason}>
                  <legend>Medición original</legend>
                  <label>
                    Medición real de estado
                    <select
                      value={sourceId}
                      onChange={(e) => setSourceDraft(e.target.value)}
                    >
                      <option value="">Sin medición vinculada</option>
                      {state.candidates?.map((candidate) => (
                        <option
                          key={String(candidate.signal_id)}
                          value={String(candidate.signal_id)}
                        >
                          {String(candidate.name)} · #
                          {String(candidate.signal_id)}
                        </option>
                      ))}
                      {state.source &&
                        !state.candidates?.some(
                          (c) => c.signal_id === state.source?.signal_id,
                        ) && (
                          <option value={String(state.source.signal_id)}>
                            Fuente no disponible · #
                            {String(state.source.signal_id)}
                          </option>
                        )}
                    </select>
                  </label>
                  <label>
                    Convención de la medición
                    <select
                      value={convention}
                      onChange={(e) => setConventionDraft(e.target.value)}
                    >
                      <option value="period_start">
                        Estado al inicio del período
                      </option>
                      <option value="period_end">
                        Estado al fin del período
                      </option>
                    </select>
                  </label>
                  <p>
                    Solo se usa la muestra cuyo instante coincide exactamente
                    con el inicio. No se promedian estados.
                  </p>
                  <button type="submit" disabled={!sourceDirty}>
                    Guardar medición
                  </button>
                </fieldset>
              </form>
            </>
          )}
          {state.source && state.source.origin !== "postgresql" && (
            <p>
              Original: {String(state.source.name)} · revisión #
              {String(state.source.revision_id)} ·{" "}
              {String(state.source.timezone)}
            </p>
          )}
          <div className="mesa-state-table">
            <table>
              <thead>
                <tr>
                  <th>Original</th>
                  <th>Manual</th>
                  <th>Efectiva</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{value(state.original, state.unit)}</td>
                  <td>{value(state.manual, state.unit)}</td>
                  <td>
                    {value(state.effective, state.unit)} · {origin(state)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {state.error && <p role="status">{state.error}</p>}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <fieldset disabled={pending || sourceDirty}>
              <legend>Ajuste para este inicio</legend>
              <label>
                Ajuste manual ({state.unit})
                <input
                  type="number"
                  step="any"
                  min={state.minimum}
                  max={state.maximum}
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
                />
              </label>
              <button type="submit" disabled={!draft.trim() || !reason.trim()}>
                Guardar ajuste
              </button>
              <button
                type="button"
                disabled={state.manual == null || !reason.trim()}
                onClick={() => void save(true)}
              >
                Retirar ajuste
              </button>
            </fieldset>
          </form>
          <details>
            <summary>Historial de ajustes</summary>
            {state.history?.map((item) => (
              <p key={String(item.revision_id)}>
                {String(item.created_at)} · {String(item.created_by)} ·{" "}
                {String(item.reason)}
              </p>
            ))}
          </details>
        </>
      )}
      {error && (
        <p role="alert">
          {error}
          <button
            type="button"
            disabled={pending}
            onClick={async () => {
              try {
                const params = new URLSearchParams({
                  case_id: String(context.case_id),
                  variant_id: String(context.variant_id),
                  at: state.at,
                });
                setCurrent(await requestJson<States>(`${path}?${params}`));
                setError("");
              } catch (caught) {
                setError((caught as Error).message);
              }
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
            disabled={pending}
            onClick={() => {
              if (blocker.state === "blocked") blocker.proceed();
              onClose();
            }}
          >
            Descartar cambios
          </button>
        </div>
      )}
      <button type="button" onClick={close}>
        Cerrar
      </button>
    </dialog>,
    document.body,
  );
}
