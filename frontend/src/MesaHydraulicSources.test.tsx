import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { MesaHydraulicExecution } from "./MesaHydraulicExecution";
import { requestJson } from "./api/client";
import type { components } from "./api/schema";

vi.mock("./api/client", () => ({
  requestJson: vi.fn(),
  getCsrfToken: vi.fn(),
  ApiError: class extends Error {},
}));

it("shows the saved network and prepares the active variant without a network picker", async () => {
  vi.mocked(requestJson).mockImplementation(async (path) => {
    if (path.includes("/initial-states?"))
      return { expected: "states", items: [] };
    const second =
      path.includes("variant_id=763") || path.includes("/variants/763?");
    const source = second ? 82 : 79;
    if (path.includes("/variants/"))
      return {
        hydraulic_source: {
          id: source,
          version_number: source,
          range_start: "2026-08-01T00:00:00Z",
          range_end: "2026-08-02T00:00:00Z",
          resolution_hours: 1,
          objective: "energy",
          terminal_water_values_usd_per_hm3: {},
          mip_rel_gap: 0.0001,
          components: [],
        },
        variant: { id: second ? 763 : 760 },
        revision: {
          id: 6,
          revision_number: 1,
          configuration: {
            base_scenario_version_id: source,
            parameters: {},
            series_references: [],
          },
        },
      };
    return { run: null };
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const view = (id: number) => (
    <QueryClientProvider client={client}>
      <MesaHydraulicExecution
        key={id}
        data={
          {
            context: {
              scenario_id: 788,
              case_id: 742,
              variant_id: id,
              variant_revision_id: 6,
              variant_name: `Variante ${id}`,
            },
            components: [],
          } as unknown as components["schemas"]["MesaResponse"]
        }
        editing={false}
        onRangeChange={() => {}}
        onResults={() => {}}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(view(760));
  await waitFor(() =>
    expect(screen.getByText(/Versión activa 79/)).toBeInTheDocument(),
  );
  expect(
    screen.queryByLabelText("Versión fuente de la red"),
  ).not.toBeInTheDocument();
  expect(screen.getByLabelText("Objetivo hidráulico")).toHaveValue("energy");
  expect(
    screen.getByText("Validar red hidráulica", { selector: "button" }),
  ).toBeEnabled();
  rerender(view(763));
  await waitFor(() =>
    expect(screen.getByText(/Versión activa 82/)).toBeInTheDocument(),
  );
  expect(screen.queryByText(/Versión activa 79/)).not.toBeInTheDocument();
  rerender(view(760));
  await waitFor(() =>
    expect(screen.getByText(/Versión activa 79/)).toBeInTheDocument(),
  );
});
