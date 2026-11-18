import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { MesaVariantSelector } from "./MesaVariantSelector";
import { cloneCaseInputVariant, requestJson } from "./api/client";
import type { components } from "./api/schema";
import type { VariantDraft } from "./mesaVariants";

vi.mock("./api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api/client")>()),
  requestJson: vi.fn(),
  cloneCaseInputVariant: vi.fn(),
}));
const context = {
  scenario_id: 788,
  case_id: 742,
  variant_id: 760,
  variant_name: "Default",
  variant_revision_id: 6,
} as components["schemas"]["MesaContext"];

beforeEach(() => {
  vi.mocked(requestJson).mockReset();
  vi.mocked(cloneCaseInputVariant).mockReset();
  vi.mocked(requestJson).mockImplementation(async (path) =>
    path.includes("/variants/760")
      ? {
          variant: { id: 760, display_name: "Default" },
          revision: {
            id: 6,
            revision_number: 3,
            configuration: {
              parameters: {},
              series_references: [],
              base_scenario_version_id: null,
            },
          },
        }
      : {
          variants: [
            { id: 760, display_name: "Default" },
            { id: 761, display_name: "Aportes -5 %" },
          ],
        },
  );
});

function Location() {
  return <output aria-label="URL actual">{useLocation().search}</output>;
}
function show(draft: VariantDraft | null = null) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter
        initialEntries={[
          "/scenarios/788/mesa?case=742&variant=760&run=10&reference=9&comparison=compare",
        ]}
      >
        <MesaVariantSelector context={context} draft={{ current: draft }} />
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("duplicates the saved alternative and leaves historical results out of the new context", async () => {
  vi.mocked(cloneCaseInputVariant).mockResolvedValue({ id: 761 } as Awaited<
    ReturnType<typeof cloneCaseInputVariant>
  >);
  show();
  expect(await screen.findByText("Revisión actual: 3")).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "Crear otra variante" }),
  );
  const name = screen.getByLabelText("Nombre de la nueva variante");
  await userEvent.clear(name);
  await userEvent.type(name, "Aportes -5 %");
  await userEvent.click(
    screen.getByRole("button", { name: "Duplicar variante guardada" }),
  );
  await waitFor(() =>
    expect(cloneCaseInputVariant).toHaveBeenCalledWith(788, 760, {
      display_name: "Aportes -5 %",
      expected_revision_id: 6,
    }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText("URL actual")).toHaveTextContent(
      "?case=742&variant=761",
    ),
  );
  expect(screen.getByLabelText("URL actual")).not.toHaveTextContent("run=");
});

it("requires resolving pending edits before copying a saved variant", async () => {
  show({ dirty: true, save: vi.fn(), discard: vi.fn() });
  expect(await screen.findByText("Revisión actual: 3")).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "Crear otra variante" }),
  );
  expect(
    screen.getByRole("button", { name: "Duplicar variante guardada" }),
  ).toBeDisabled();
  expect(cloneCaseInputVariant).not.toHaveBeenCalled();
});

it("keeps the original selected when cloning fails", async () => {
  vi.mocked(cloneCaseInputVariant).mockRejectedValue(
    new Error("No se pudo crear la variante"),
  );
  show();
  expect(await screen.findByText("Revisión actual: 3")).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "Crear otra variante" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Duplicar variante guardada" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "No se pudo crear la variante",
  );
  expect(screen.getByLabelText("URL actual")).toHaveTextContent("variant=760");
});
