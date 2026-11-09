import { useState, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { cloneCaseInputVariant, requestJson } from "./api/client";
import type { components } from "./api/schema";
import type { VariantDraft, VariantState } from "./mesaVariants";

export function MesaVariantSelector({
  context,
  draft,
}: {
  context: components["schemas"]["MesaContext"];
  draft: RefObject<VariantDraft | null>;
}) {
  const [search, setSearch] = useSearchParams();
  const [destination, setDestination] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [cloneBlocked, setCloneBlocked] = useState(false);
  const client = useQueryClient();
  const state = useQuery({
    queryKey: [
      "mesa-variant",
      context.scenario_id,
      context.variant_id,
      context.variant_revision_id,
    ],
    queryFn: ({ signal }) =>
      requestJson<VariantState>(
        `/api/scenarios/${context.scenario_id}/mesa/variants/${context.variant_id}?case_id=${context.case_id}`,
        { signal },
      ),
    refetchOnWindowFocus: false,
  });
  const variants = useQuery({
    queryKey: ["mesa-variants", context.scenario_id, context.case_id],
    queryFn: ({ signal }) =>
      requestJson<{ variants: Array<{ id: number; display_name: string }> }>(
        `/api/scenarios/${context.scenario_id}/mesa/variants?case_id=${context.case_id}`,
        { signal },
      ),
  });
  function select(id: number) {
    const next = new URLSearchParams(search);
    next.set("variant", String(id));
    next.delete("run");
    next.delete("reference");
    next.delete("comparison");
    setSearch(next);
    setDestination(null);
  }
  return (
    <div className="mesa-variant-selector">
      <label htmlFor="mesa-input-variant">Variante de entrada</label>
      <select
        id="mesa-input-variant"
        aria-label="Variante de entrada"
        value={context.variant_id}
        disabled={pending}
        onChange={(event) => {
          const id = Number(event.target.value);
          if (draft.current?.dirty) setDestination(id);
          else select(id);
        }}
      >
        {(
          variants.data?.variants ?? [
            { id: context.variant_id, display_name: context.variant_name },
          ]
        ).map((variant) => (
          <option key={variant.id} value={variant.id}>
            {variant.display_name}
          </option>
        ))}
      </select>
      {state.data && (
        <span>Revisión actual: {state.data.revision.revision_number}</span>
      )}
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          setName(`${context.variant_name} · alternativa`);
          setError("");
          setCloneBlocked(!!draft.current?.dirty);
          setCloning(true);
        }}
      >
        Crear otra variante
      </button>
      <p>
        Cada variante es una alternativa para comparar. Guardar cambios crea una
        revisión en el historial de esa misma variante.
      </p>
      {cloning && (
        <form
          role="dialog"
          aria-label="Crear otra variante"
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending || !name.trim()) return;
            if (draft.current?.dirty) {
              setCloneBlocked(true);
              return;
            }
            setPending(true);
            setError("");
            try {
              const clone = await cloneCaseInputVariant(
                context.scenario_id,
                context.variant_id,
                { display_name: name.trim() },
              );
              await client.invalidateQueries({
                queryKey: [
                  "mesa-variants",
                  context.scenario_id,
                  context.case_id,
                ],
              });
              setCloning(false);
              select(clone.id);
            } catch (failure) {
              setError((failure as Error).message);
            } finally {
              setPending(false);
            }
          }}
        >
          <p>
            Se copiará la configuración guardada de «{context.variant_name}».
            Después podrás editar la nueva variante de forma independiente.
          </p>
          <label>
            Nombre de la nueva variante
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={160}
              disabled={pending}
            />
          </label>
          {cloneBlocked && (
            <p role="status">
              Cierra este cuadro y guarda o descarta los cambios pendientes
              antes de duplicar.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <button
            type="submit"
            disabled={pending || cloneBlocked || !name.trim()}
          >
            Duplicar variante guardada
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setCloning(false)}
          >
            Cancelar
          </button>
        </form>
      )}
      {search.has("run") && (
        <p>
          Preparación: {context.variant_name}. Gráficos: corrida histórica #
          {search.get("run")}.
        </p>
      )}
      {variants.isError && (
        <p role="alert">
          No se pudieron cargar las variantes.{" "}
          <button onClick={() => void variants.refetch()}>
            Recargar variantes
          </button>
        </p>
      )}
      {destination !== null && (
        <div
          role="dialog"
          aria-label="Cambios pendientes de la variante"
          aria-modal="true"
        >
          <p>
            Hay cambios pendientes en «{context.variant_name}». Guarda en esta
            variante o descarta antes de cambiar.
          </p>
          <button
            disabled={pending}
            onClick={async () => {
              setPending(true);
              try {
                if (await draft.current?.save()) select(destination);
              } finally {
                setPending(false);
              }
            }}
          >
            Guardar y cambiar
          </button>
          <button
            disabled={pending}
            onClick={() => {
              draft.current?.discard();
              select(destination);
            }}
          >
            Descartar y cambiar
          </button>
          <button disabled={pending} onClick={() => setDestination(null)}>
            Seguir editando
          </button>
        </div>
      )}
    </div>
  );
}
