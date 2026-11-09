import { useEffect, useState, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { requestJson } from "./api/client";
import type { components } from "./api/schema";
import {
  saveVariant,
  type VariantState,
  type VariantParameters,
  type VariantDraft,
} from "./mesaVariants";

type Props = {
  data: components["schemas"]["MesaResponse"];
  draftRef: RefObject<VariantDraft | null>;
  onDirty: (dirty: boolean) => void;
  disabled: boolean;
};

export function MesaVariantParameters(props: Props) {
  const c = props.data.context;
  const state = useQuery({
    queryKey: [
      "mesa-variant",
      c.scenario_id,
      c.variant_id,
      c.variant_revision_id,
    ],
    queryFn: ({ signal }) =>
      requestJson<VariantState>(
        `/api/scenarios/${c.scenario_id}/mesa/variants/${c.variant_id}?case_id=${c.case_id}`,
        { signal },
      ),
    refetchOnWindowFocus: false,
    placeholderData: (previous) => previous,
  });
  if (state.isError)
    return (
      <p role="alert">
        No se pudieron leer los parámetros.{" "}
        <button onClick={() => void state.refetch()}>
          Recargar parámetros
        </button>
      </p>
    );
  if (!state.data) return null;
  return <ParameterForm {...props} state={state.data} />;
}

function ParameterForm({
  data,
  draftRef,
  onDirty,
  disabled,
  state,
}: Props & { state: VariantState }) {
  const c = data.context;
  const client = useQueryClient();
  const [saved, setSaved] = useState(state.revision);
  const [params, setParams] = useState<VariantParameters>(
    saved.configuration.parameters,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const dirty =
    JSON.stringify(params) !== JSON.stringify(saved.configuration.parameters);
  if (!dirty && state.revision.revision_number > saved.revision_number) {
    setSaved(state.revision);
    setParams(state.revision.configuration.parameters);
  }
  async function save() {
    if (pending) return false;
    setPending(true);
    setError("");
    try {
      const result = await saveVariant(
        c.scenario_id,
        c.variant_id,
        c.case_id,
        saved.id,
        saved.configuration.base_scenario_version_id,
        params,
      );
      setSaved(result.revision);
      setParams(result.revision.configuration.parameters);
      void client.invalidateQueries({ queryKey: ["optimization-mesa"] });
      void client.invalidateQueries({ queryKey: ["mesa-history"] });
      return true;
    } catch (failure) {
      setError((failure as Error).message);
      return false;
    } finally {
      setPending(false);
    }
  }
  function discard() {
    setParams(saved.configuration.parameters);
    setError("");
  }
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => {
    draftRef.current = { dirty, save, discard };
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      draftRef.current = null;
      window.removeEventListener("beforeunload", warn);
    };
  });
  function change(
    entity: string,
    key: string,
    value: number | string | boolean,
  ) {
    setParams({
      ...params,
      components: {
        ...params.components,
        [entity]: { ...params.components?.[entity], [key]: value },
      },
    });
  }
  return (
    <details className="mesa-variant-parameters">
      <summary>Parámetros de la variante</summary>
      <p>
        Variante «{c.variant_name}» · revisión {saved.revision_number}.
      </p>
      <fieldset disabled={pending || disabled}>
        {data.components
          .filter((component) => component.entity_type === "component:battery")
          .map((component) => (
            <fieldset key={component.entity_id}>
              <legend>{component.name}</legend>
              {component.parameters?.map((parameter) => {
                const value =
                  params.components?.[component.entity_id]?.[parameter.key] ??
                  parameter.value;
                return (
                  <label key={parameter.key}>
                    {parameter.name} ({parameter.unit})
                    {typeof parameter.value === "boolean" ? (
                      <input
                        type="checkbox"
                        checked={Boolean(value)}
                        onChange={(e) =>
                          change(
                            component.entity_id,
                            parameter.key,
                            e.target.checked,
                          )
                        }
                      />
                    ) : (
                      <input
                        type={
                          typeof parameter.value === "number"
                            ? "number"
                            : "text"
                        }
                        step="any"
                        value={String(value)}
                        onChange={(e) =>
                          change(
                            component.entity_id,
                            parameter.key,
                            typeof parameter.value === "number"
                              ? Number(e.target.value)
                              : e.target.value,
                          )
                        }
                      />
                    )}
                  </label>
                );
              })}
            </fieldset>
          ))}
      </fieldset>
      <p role="status">
        {dirty
          ? "Cambios pendientes. Guarda o descarta antes de ejecutar."
          : "Sin cambios pendientes."}
      </p>
      {error && (
        <p role="alert">
          {error}
          <button
            onClick={async () => {
              const latest = await requestJson<VariantState>(
                `/api/scenarios/${c.scenario_id}/mesa/variants/${c.variant_id}?case_id=${c.case_id}`,
              );
              setSaved(latest.revision);
              setParams(latest.revision.configuration.parameters);
              setError("");
            }}
          >
            Descartar y recargar revisión actual
          </button>
        </p>
      )}
      <button disabled={pending || disabled} onClick={() => void save()}>
        Guardar cambios en «{c.variant_name}»
      </button>
      <p>
        Guardar agrega una revisión al historial de esta variante si hay
        cambios. Para comparar otra alternativa, usa «Crear otra variante» antes
        de editar la copia.
      </p>
      <button disabled={pending || !dirty} onClick={discard}>
        Descartar cambios de parámetros
      </button>
    </details>
  );
}
