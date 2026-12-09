import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getCsrfToken, requestDownload, requestJson } from "./api/client";
import type { components } from "./api/schema";

type TemplateContext = components["schemas"]["VariantTemplateContext"];

function ImportVariantForm({
  scenarioId,
  target,
  onImported,
}: {
  scenarioId: number;
  target?: TemplateContext;
  onImported: (variantId: number) => void;
}) {
  const [pending, setPending] = useState(false);
  const [replace, setReplace] = useState(false);
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const key = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const body = new FormData(event.currentTarget);
    if (replace && target) {
      body.set("target_variant_id", String(target.variant_id));
      body.set("expected_revision_id", String(target.revision_id));
    }
    const controller = new AbortController();
    request.current = controller;
    key.current ??= crypto.randomUUID();
    setPending(true);
    setError("");
    setNotice("");
    try {
      const result = await requestJson<
        components["schemas"]["VariantImportResult"]
      >(`/api/scenarios/${scenarioId}/case/variants/import-excel`, {
        method: "POST",
        body,
        signal: controller.signal,
        headers: {
          "Idempotency-Key": key.current,
          "X-CSRF-Token": await getCsrfToken(),
        },
      });
      if (!controller.signal.aborted) {
        onImported(result.variant_id);
        if (replace) {
          await client.invalidateQueries({
            queryKey: [
              `/api/scenarios/${scenarioId}/case/variants/${result.variant_id}/excel-template`,
            ],
          });
          await client.invalidateQueries({
            queryKey: ["optimization-mesa", scenarioId],
          });
          setNotice(
            "Originales actualizados. Se conservaron los ajustes de los intervalos coincidentes.",
          );
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : "Error de conexión.");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <form
      aria-label="Importar variante de análisis"
      onSubmit={upload}
      onChange={() => {
        key.current = null;
        setError("");
      }}
    >
      <fieldset disabled={pending}>
        <legend>Importar variante de análisis</legend>
        <div className="field-row">
          {target?.can_reimport && (
            <label>
              Destino del archivo
              <select
                value={replace ? "replace" : "create"}
                onChange={(event) =>
                  setReplace(event.target.value === "replace")
                }
              >
                <option value="create">Crear variante de análisis</option>
                <option value="replace">
                  Actualizar originales de {target.variant_name}
                </option>
              </select>
            </label>
          )}
          {!replace && (
            <label>
              Nombre de la variante{" "}
              <input name="display_name" required maxLength={160} />
            </label>
          )}
          <label>
            Archivo Excel{" "}
            <input name="file" type="file" accept=".xlsx" required />
          </label>
          <button type="submit">
            {pending
              ? "Importando…"
              : replace
                ? "Actualizar originales"
                : "Crear variante de análisis"}
          </button>
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </form>
  );
}

export function MesaVariantTemplate({
  scenarioId,
  variantId,
  variants,
  onRevision,
  onImported,
}: {
  scenarioId: number;
  variantId: number;
  variants: { id: number; display_name: string }[];
  onRevision: (revisionId: number) => void;
  onImported: (variantId: number) => void;
}) {
  const [copy, setCopy] = useState(false);
  const [origin, setOrigin] = useState(variantId);
  const referenceId = copy ? origin : variantId;
  const path = `/api/scenarios/${scenarioId}/case/variants/${referenceId}/excel-template`;
  const [open, setOpen] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [minutes, setMinutes] = useState("60");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const context = useQuery({
    queryKey: [path],
    queryFn: async ({ signal }) => {
      const data = await requestJson<TemplateContext>(path, { signal });
      if (referenceId === variantId) onRevision(data.revision_id);
      return data;
    },
    enabled: open,
    retry: false,
  });
  const inverted = Boolean(start && end && end < start);

  async function download(event: FormEvent) {
    event.preventDefault();
    if (!context.data || pending || inverted) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const query = new URLSearchParams({
        revision_id: String(context.data.revision_id),
        start_date: start,
        end_date: end,
        resolution_minutes: minutes,
      });
      if (copy) query.set("prefill", "true");
      const file = await requestDownload(`${path}/download?${query}`, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(file.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename ?? "plantilla.xlsx";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : "Error de conexión.");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        Variantes por Excel
      </button>
      {open && (
        <form
          aria-label="Plantilla de variante"
          onSubmit={download}
          onChange={() => setError("")}
        >
          {context.data && (
            <p>
              Escenario {context.data.scenario_name} · Variante de referencia{" "}
              {context.data.variant_name} · Revisión #{context.data.revision_id}{" "}
              · Zona horaria {context.data.timezone}
            </p>
          )}
          {context.error && <p role="alert">{context.error.message}</p>}
          <div className="field-row">
            <label>
              Tipo de plantilla{" "}
              <select
                value={copy ? "copy" : "clean"}
                onChange={(event) => setCopy(event.target.value === "copy")}
                disabled={pending}
              >
                <option value="clean">Plantilla limpia</option>
                <option value="copy">
                  Copiar desde una variante del escenario
                </option>
              </select>
            </label>
            {copy && (
              <label>
                Variante de origen{" "}
                <select
                  value={origin}
                  onChange={(event) => setOrigin(Number(event.target.value))}
                  disabled={pending}
                >
                  {variants.map((variant) => (
                    <option key={variant.id} value={variant.id}>
                      {variant.display_name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Fecha de inicio{" "}
              <input
                type="date"
                required
                value={start}
                onChange={(event) => setStart(event.target.value)}
              />
            </label>
            <label>
              Fecha de término{" "}
              <input
                type="date"
                required
                value={end}
                onChange={(event) => setEnd(event.target.value)}
              />
            </label>
            <label>
              Resolución (minutos){" "}
              <input
                type="number"
                required
                min="1"
                step="1"
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
              />
            </label>
            <button
              type="submit"
              disabled={
                pending || !context.data || context.isFetching || inverted
              }
            >
              {pending ? "Preparando archivo…" : "Descargar plantilla"}
            </button>
          </div>
          {inverted && (
            <p role="alert">
              La fecha de término debe ser igual o posterior a la fecha de
              inicio.
            </p>
          )}
          {error && <p role="alert">{error}</p>}
        </form>
      )}
      {open && (
        <ImportVariantForm
          key={referenceId}
          scenarioId={scenarioId}
          target={referenceId === variantId ? context.data : undefined}
          onImported={onImported}
        />
      )}
    </div>
  );
}
