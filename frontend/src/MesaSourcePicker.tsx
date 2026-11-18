import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { requestJson } from "./api/client";
import type { components } from "./api/schema";

type Entry = components["schemas"]["InputSourceEntry"];
export function MesaSourcePicker({
  context,
  onClose,
  onSelect,
}: {
  context: components["schemas"]["MesaContext"];
  onClose: () => void;
  onSelect: (entry: Entry) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const query = useQuery({
    queryKey: [
      "mesa-source-picker",
      context.scenario_id,
      context.variant_id,
      context.variant_revision_id,
    ],
    queryFn: ({ signal }) =>
      requestJson<Entry[]>(
        `/api/scenarios/${context.scenario_id}/mesa/input-sources?case_id=${context.case_id}&variant_id=${context.variant_id}`,
        { signal },
      ),
    retry: false,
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
      className="mesa-dialog"
      aria-labelledby="mesa-source-picker-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id="mesa-source-picker-title">Fuentes por entrada</h2>
      <p>
        Configura cada entrada de la variante {context.variant_name}, incluidos
        los precios de la red. Las entradas deben tener un vínculo canónico
        actual desde Datos.
      </p>
      {query.isPending ? (
        <p role="status">Cargando entradas…</p>
      ) : query.isError ? (
        <p role="alert">{query.error.message}</p>
      ) : (
        <ul className="mesa-source-list">
          {query.data.map((entry) => (
            <li key={`${entry.object_id}:${entry.signal_key}`}>
              <button type="button" onClick={() => onSelect(entry)}>
                {entry.name} · {entry.object_name}
              </button>{" "}
              <span>{entry.unit}</span>
            </li>
          ))}
          {!query.data.length && (
            <li>
              Sin entradas canónicas actuales. Vincula una fuente desde Datos.
            </li>
          )}
        </ul>
      )}
      <button type="button" onClick={onClose}>
        Cerrar
      </button>
    </dialog>,
    document.body,
  );
}
