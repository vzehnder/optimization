import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { requestDownload, requestJson } from "./api/client";
import type { components } from "./api/schema";

type TemplateContext = components["schemas"]["VariantTemplateContext"];

export function MesaVariantTemplate({
  scenarioId,
  variantId,
  onRevision,
}: {
  scenarioId: number;
  variantId: number;
  onRevision: (revisionId: number) => void;
}) {
  const path = `/api/scenarios/${scenarioId}/case/variants/${variantId}/excel-template`;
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
      onRevision(data.revision_id);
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
              <select>
                <option>Plantilla limpia</option>
              </select>
            </label>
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
    </div>
  );
}
