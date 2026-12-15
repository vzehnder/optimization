import { useState, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import {
  ApiError,
  cloneCaseInputVariant,
  getCsrfToken,
  requestJson,
} from "./api/client";
import type { components } from "./api/schema";
import type { VariantDraft, VariantState } from "./mesaVariants";

export function MesaVariantSelector({
  context,
  draft,
  editing = false,
}: {
  context: components["schemas"]["MesaContext"];
  draft: RefObject<VariantDraft | null>;
  editing?: boolean;
}) {
  const [search, setSearch] = useSearchParams();
  const [destination, setDestination] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [cloneBlocked, setCloneBlocked] = useState(false);
  const [cloneConflict, setCloneConflict] = useState(false);
  const [activating, setActivating] = useState(false);
  const [resolution, setResolution] = useState("1");
  const [zone, setZone] = useState("America/Santiago");
  const [anchor, setAnchor] = useState("");
  const mode = context.operating_mode ?? "analysis";
  const production = context.production;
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
      requestJson<{
        variants: Array<{
          id: number;
          display_name: string;
          operating_mode?: string;
        }>;
      }>(
        `/api/scenarios/${context.scenario_id}/mesa/variants?case_id=${context.case_id}`,
        { signal },
      ),
  });
  function select(
    id: number,
    nextMode = production?.variant_id === id ? "production" : "analysis",
  ) {
    const next = new URLSearchParams(search);
    next.set("case", String(context.case_id));
    next.set("variant", String(id));
    next.set("mode", nextMode);
    if (mode === "analysis")
      next.set("analysis_variant", String(context.variant_id));
    next.delete("run");
    next.delete("reference");
    next.delete("comparison");
    setSearch(next);
    setDestination(null);
  }
  function changeVariant(id: number) {
    if (id === context.variant_id) return;
    if (draft.current?.dirty) setDestination(id);
    else select(id);
  }
  const allVariants = variants.data?.variants ?? [
    {
      id: context.variant_id,
      display_name: context.variant_name,
      operating_mode: mode,
    },
  ];
  const analysisVariants = allVariants.filter(
    (variant) => (variant.operating_mode ?? "analysis") === "analysis",
  );
  const analysisId =
    analysisVariants.find(
      (variant) => String(variant.id) === search.get("analysis_variant"),
    )?.id ??
    analysisVariants.find(
      (variant) => variant.id === production?.source_variant_id,
    )?.id ??
    analysisVariants[0]?.id;
  return (
    <div className="mesa-variant-selector">
      <div
        className="mesa-operating-modes"
        role="group"
        aria-label="Modo de trabajo"
      >
        <button
          type="button"
          aria-pressed={mode === "analysis"}
          disabled={pending || editing || !analysisId}
          onClick={() => analysisId && changeVariant(analysisId)}
        >
          Análisis
        </button>
        <button
          type="button"
          aria-pressed={mode === "production"}
          disabled={pending || editing || !production}
          onClick={() => production && changeVariant(production.variant_id)}
        >
          Producción
        </button>
        <strong>
          Modo activo: {mode === "production" ? "Producción" : "Análisis"}
        </strong>
      </div>
      {!production && (
        <button
          type="button"
          disabled={pending || editing || !state.data}
          onClick={() => {
            setError("");
            setActivating(true);
          }}
        >
          Activar producción
        </button>
      )}
      {activating && (
        <form
          role="dialog"
          aria-modal="true"
          aria-label="Activar producción"
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending || draft.current?.dirty || !state.data) return;
            setPending(true);
            setError("");
            try {
              const result = await requestJson<
                components["schemas"]["ProductionState"]
              >(`/api/scenarios/${context.scenario_id}/mesa/production`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "X-CSRF-Token": await getCsrfToken(),
                },
                body: JSON.stringify({
                  case_id: context.case_id,
                  source_variant_id: context.variant_id,
                  expected_revision_id: state.data.revision.id,
                  resolution_hours: Number(resolution),
                  timezone: zone,
                  grid_anchor: anchor,
                }),
              });
              await client.invalidateQueries({
                queryKey: [
                  "mesa-variants",
                  context.scenario_id,
                  context.case_id,
                ],
              });
              await client.invalidateQueries({
                queryKey: ["optimization-mesa"],
              });
              setActivating(false);
              if (result.production)
                select(result.production.variant_id, "production");
            } catch (failure) {
              setError((failure as Error).message);
            } finally {
              setPending(false);
            }
          }}
        >
          <p>
            Se copiará «{context.variant_name}» a una única variante de
            producción. La resolución y la grilla quedarán fijas.
          </p>
          <label>
            Resolución de producción (horas)
            <input
              type="number"
              min="0.000001"
              step="any"
              required
              value={resolution}
              onChange={(event) => setResolution(event.target.value)}
              disabled={pending}
            />
          </label>
          <label>
            Zona de producción
            <input
              required
              value={zone}
              onChange={(event) => setZone(event.target.value)}
              disabled={pending}
            />
          </label>
          <label>
            Anclaje de la grilla (con offset)
            <input
              required
              placeholder="2026-11-17T00:00:00-03:00"
              value={anchor}
              onChange={(event) => setAnchor(event.target.value)}
              disabled={pending}
            />
          </label>
          {draft.current?.dirty && (
            <p role="status">
              Guarda o descarta los cambios pendientes antes de activar
              producción.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <button type="submit" disabled={pending || !!draft.current?.dirty}>
            Crear variante de producción
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setActivating(false)}
          >
            Cancelar
          </button>
        </form>
      )}
      {mode === "production" && production && (
        <div className="mesa-production-summary">
          <p>
            Grilla fija: {production.resolution_hours} h · {production.timezone}{" "}
            · Anclaje: {production.grid_anchor}
          </p>
        </div>
      )}
      <label htmlFor="mesa-input-variant">Variante de entrada</label>
      <select
        id="mesa-input-variant"
        aria-label="Variante de entrada"
        value={context.variant_id}
        disabled={pending || editing || mode === "production"}
        onChange={(event) => {
          const id = Number(event.target.value);
          changeVariant(id);
        }}
      >
        {allVariants
          .filter((variant) => (variant.operating_mode ?? "analysis") === mode)
          .map((variant) => (
            <option key={variant.id} value={variant.id}>
              {variant.display_name}
            </option>
          ))}
      </select>
      {state.data && (
        <span>Revisión actual: {state.data.revision.revision_number}</span>
      )}
      {state.data?.revision.configuration.copy_origin && (
        <span>
          Origen: variante #
          {state.data.revision.configuration.copy_origin.variant_id} · revisión
          #{state.data.revision.configuration.copy_origin.revision_id}
        </span>
      )}
      <button
        type="button"
        disabled={pending || editing || !state.data}
        onClick={() => {
          setName(`${context.variant_name} · alternativa`);
          setError("");
          setCloneBlocked(!!draft.current?.dirty);
          setCloneConflict(false);
          setCloning(true);
        }}
      >
        {mode === "production" ? "Copiar a análisis" : "Crear otra variante"}
      </button>
      {mode === "analysis" && (
        <p>
          Cada variante es una alternativa para comparar. Guardar cambios crea
          una revisión en el historial de esa misma variante.
        </p>
      )}
      {cloning && (
        <form
          role="dialog"
          aria-label={
            mode === "production"
              ? "Crear variante de análisis"
              : "Crear otra variante"
          }
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending || cloneConflict || !name.trim() || !state.data) return;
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
                {
                  display_name: name.trim(),
                  expected_revision_id: state.data.revision.id,
                },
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
              setCloneConflict(
                failure instanceof ApiError && failure.status === 409,
              );
            } finally {
              setPending(false);
            }
          }}
        >
          <p>
            Se copiará la configuración guardada de «{context.variant_name}». La
            nueva variante pertenece a análisis y conserva fuentes, ajustes,
            políticas y estados iniciales. Después podrás editarla de forma
            independiente.
          </p>
          <p>Revisión de origen: #{state.data?.revision.id}</p>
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
          {cloneConflict && (
            <button
              type="button"
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  const refreshed = await state.refetch();
                  if (refreshed.error) throw refreshed.error;
                  setCloneConflict(false);
                  setError("");
                } catch (failure) {
                  setError((failure as Error).message);
                } finally {
                  setPending(false);
                }
              }}
            >
              Revisar revisión actual de origen
            </button>
          )}
          <button
            type="submit"
            disabled={pending || cloneBlocked || cloneConflict || !name.trim()}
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
