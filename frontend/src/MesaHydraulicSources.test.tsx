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

it("requests sources for the active variant and isolates their cached options when switching", async () => {
  vi.mocked(requestJson).mockImplementation(async (path) => {
    if (path.includes("/initial-states?"))
      return { expected: "states", items: [] };
    const second =
      path.includes("variant_id=763") || path.includes("/variants/763?");
    const source = second ? 82 : 79;
    if (path.includes("/sources?"))
      return {
        sources: [
          {
            id: source,
            version_number: source,
            range_start: "2026-08-01T00:00:00Z",
            range_end: "2026-08-02T00:00:00Z",
            resolution_hours: 1,
            terminal_water_values_usd_per_hm3: {},
            mip_rel_gap: 0.0001,
            components: [],
          },
        ],
      };
    if (path.includes("/variants/"))
      return {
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
    expect(screen.getByLabelText("Versión fuente de la red")).toHaveValue("79"),
  );
  rerender(view(763));
  await waitFor(() =>
    expect(screen.getByLabelText("Versión fuente de la red")).toHaveValue("82"),
  );
  expect(
    screen.queryByRole("option", { name: "Versión 79 · #79", hidden: true }),
  ).not.toBeInTheDocument();
  rerender(view(760));
  await waitFor(() =>
    expect(screen.getByLabelText("Versión fuente de la red")).toHaveValue("79"),
  );
  expect(
    screen.queryByRole("option", { name: "Versión 82 · #82", hidden: true }),
  ).not.toBeInTheDocument();
  const sourceCalls = vi
    .mocked(requestJson)
    .mock.calls.filter(([path]) => path.includes("/sources?"));
  expect(sourceCalls.map(([path]) => path)).toEqual(
    expect.arrayContaining([
      "/api/scenarios/788/mesa/hydraulic-execution/sources?case_id=742&variant_id=760",
      "/api/scenarios/788/mesa/hydraulic-execution/sources?case_id=742&variant_id=763",
    ]),
  );
  expect(sourceCalls.every(([path]) => path.includes("&variant_id="))).toBe(
    true,
  );
});
