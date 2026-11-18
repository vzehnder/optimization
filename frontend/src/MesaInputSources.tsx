import { useEffect, useState } from "react";
import { getCsrfToken, requestJson } from "./api/client";
import type { components } from "./api/schema";

type Sources = components["schemas"]["InputSources"];
export function MesaInputSources({
  data,
  target,
  context,
  disabled,
  onDirty,
  onSaved,
}: {
  data: Sources;
  target: string;
  context: components["schemas"]["MesaContext"];
  disabled: boolean;
  onDirty: (dirty: boolean) => void;
  onSaved: () => void;
}) {
  const [real, setReal] = useState(String(data.real?.signal_id ?? ""));
  const [projected, setProjected] = useState(
    String(data.projected?.signal_id ?? ""),
  );
  const [policy, setPolicy] = useState(data.policy);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const dirty =
    real !== String(data.real?.signal_id ?? "") ||
    projected !== String(data.projected?.signal_id ?? "") ||
    policy !== data.policy;
  useEffect(() => {
    onDirty(dirty || pending);
  }, [dirty, pending, onDirty]);
  return (
    <form
      className="mesa-source-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (disabled || pending) return;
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
              policy,
              real_signal_id: real ? Number(real) : null,
              projected_signal_id: projected ? Number(projected) : null,
              confirm: true,
            }),
          });
          onSaved();
        } catch (caught) {
          setError(
            caught instanceof Error ? caught.message : "No se pudo guardar.",
          );
        } finally {
          setPending(false);
        }
      }}
    >
      <fieldset disabled={disabled || pending}>
        <legend>Fuentes y política de esta entrada</legend>
        {(["real", "projected"] as const).map((kind) => (
          <label key={kind}>
            {kind === "real" ? "Fuente real" : "Fuente proyectada"}
            <select
              aria-label={kind === "real" ? "Fuente real" : "Fuente proyectada"}
              value={kind === "real" ? real : projected}
              onChange={(event) =>
                (kind === "real" ? setReal : setProjected)(event.target.value)
              }
            >
              <option value="">Sin fuente</option>
              {(data.candidates ?? [])
                .filter((c) => c.data_class === kind)
                .map((c) => (
                  <option key={String(c.signal_id)} value={String(c.signal_id)}>
                    {String(c.name)} · #{String(c.signal_id)}
                  </option>
                ))}
            </select>
          </label>
        ))}
        <label>
          Política de entrada
          <select
            aria-label="Política de entrada"
            value={policy}
            onChange={(event) =>
              setPolicy(event.target.value as Sources["policy"])
            }
          >
            <option value="prefer_real">Prioridad real</option>
            <option value="projected_only">Usar proyectada</option>
          </select>
        </label>
        <p>
          {policy === "prefer_real"
            ? "Usa real efectiva; donde falta, proyectada efectiva."
            : "Usa solo proyectada efectiva. Un faltante bloquea la ejecución."}
        </p>
        <button type="submit">
          {pending ? "Guardando fuentes…" : "Guardar fuentes y política"}
        </button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
