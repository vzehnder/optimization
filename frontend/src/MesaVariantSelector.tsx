import { useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { requestJson } from "./api/client";
import type { components } from "./api/schema";
import type { VariantDraft } from "./mesaVariants";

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
      {context.variant_revision_id && (
        <span>Revisión guardada #{context.variant_revision_id}</span>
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
