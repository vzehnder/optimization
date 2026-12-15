import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { ProductionImports } from "./ProductionImports";

it("guarda las consultas como analista y muestra el resultado por serie", async () => {
  const path = "/api/scenarios/12/mesa/production/imports";
  const series = {
    key: '["component:load","norte","load_demand_mw"]',
    label: "Demanda",
    name: "Norte",
    entity_id: "norte",
    unit: "MW",
    period_sql: "",
    data_sql: "",
    last_error: "",
    last_success: null,
  };
  const status = {
    connected: true,
    admin: false,
    frequency_minutes: null,
    resolution_minutes: 60,
    timezone: "America/Santiago",
    grid_editable: true,
    series: [series],
  };
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/auth/csrf")
        return Response.json({ csrf_token: "test" });
      if (url === path) return Response.json(status);
      if (url === path + "/query") {
        Object.assign(series, JSON.parse(String(init?.body)));
        return new Response(null, { status: 204 });
      }
      if (url === path + "/refresh") {
        series.last_error = "Fecha duplicada";
        return new Response(null, { status: 204 });
      }
      throw new Error(url);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <ProductionImports scenarioId={12} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Conexión configurada")).toBeVisible();
  expect(screen.queryByLabelText("Contraseña")).toBeNull();
  const refresh = screen.getByRole("button", { name: "Actualizar ahora" });
  expect(refresh).toBeDisabled();
  fireEvent.change(screen.getByLabelText("periodo · desde y hasta"), {
    target: { value: "SELECT a AS desde, b AS hasta FROM rango" },
  });
  fireEvent.change(screen.getByLabelText("datos · fecha_hora y valor"), {
    target: { value: "SELECT fecha_hora, valor FROM lecturas" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Guardar consulta" }));
  await waitFor(() => expect(refresh).toBeEnabled());
  fireEvent.click(refresh);
  expect(
    await screen.findByRole("cell", { name: "Fecha duplicada" }),
  ).toBeVisible();
});
