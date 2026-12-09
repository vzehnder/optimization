import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("Cancelar una ejecución conserva el run cancelado en la mesa y el historial", async ({
  page,
}, testInfo) => {
  test.setTimeout(180000);
  await openHydraulicMesa(page, "Cancelación persistente");
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page
    .getByRole("button", { name: "Validar red hidráulica", exact: true })
    .click();
  await expect(
    page.getByRole("table", { name: "Vista previa hidráulica" }),
  ).toBeVisible({ timeout: 90000 });
  const accepted = page.waitForResponse(
    (response) =>
      response.url().endsWith("/mesa/hydraulic-execution/runs") &&
      response.request().method() === "POST",
    { timeout: 90000 },
  );
  await page
    .getByRole("button", { name: "Ejecutar red hidráulica", exact: true })
    .click();
  const response = await accepted;
  expect(response.status(), await response.text()).toBe(201);
  const run = await response.json();
  const cancellation = page.waitForResponse((result) =>
    result.url().endsWith(`/api/runs/${run.id}/cancel`),
  );
  await page
    .getByRole("button", { name: "Cancelar ejecución", exact: true })
    .click();
  const cancelled = await cancellation;
  expect(cancelled.ok(), await cancelled.text()).toBe(true);
  expect((await cancelled.json()).run).toMatchObject({
    id: run.id,
    status: "cancelled",
  });
  await expect(
    page
      .getByText(`Ejecución hidráulica #${run.id}`, { exact: true })
      .locator(".."),
  ).toContainText("Cancelada");
  await expect(
    page.getByRole("button", { name: "Cancelar ejecución", exact: true }),
  ).toHaveCount(0);
  await page.reload();
  await expect(
    page
      .getByText(`Ejecución hidráulica #${run.id}`, { exact: true })
      .locator(".."),
  ).toContainText("Cancelada");
  await page.getByText("Historial de ejecuciones", { exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Historial de ejecuciones", exact: true }),
  ).toContainText("Cancelada");
  await page.getByText("Ver avance y log hidráulico", { exact: true }).click();
  await expect(
    page.getByText("Simulación cancelada", { exact: true }),
  ).toBeVisible();
  const persisted = await (
    await page.request.get(`/api/runs/${run.id}`)
  ).json();
  expect(persisted.run.status).toBe("cancelled");
  expect(persisted.run.finished_at).toBeTruthy();
  await page.screenshot({
    path: testInfo.outputPath("ejecucion-cancelada.png"),
    fullPage: true,
  });
});

test("El avance hidráulico conserva el run al desconectar y muestra el fallo sin resultados", async ({
  page,
}) => {
  let status = "queued";
  let disconnected = false;
  await page.route("**/mesa/hydraulic-execution?*", (route) =>
    disconnected
      ? route.abort()
      : route.fulfill({
          json: {
            run: {
              id: 901,
              scenario_version_id: 902,
              status,
              created_at: "2026-10-20T00:00:00Z",
              error_message:
                status === "failed" ? "unit_1: red infactible" : "",
              materialized_lineage: {
                mesa_hydraulic_execution: {
                  source_scenario_version_id: 17,
                  range_start: "2026-10-20T00:00:00Z",
                  range_end: "2026-10-20T02:00:00Z",
                  resolution_hours: 2,
                  objective: "energy",
                },
              },
              progress: {
                stage: status,
                elapsed_seconds: 1,
                gap_percent: null,
                events: [],
                solver_log: "",
              },
            },
          },
        }),
  );
  await openHydraulicMesa(page, "Avance recuperable");
  await expect(
    page.getByText("Ejecución hidráulica #901", { exact: true }),
  ).toBeVisible();
  await page.getByText("Ver avance y log hidráulico", { exact: true }).click();
  await expect(
    page.getByText("Esperando turno para iniciar", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Fuente #17 · Período del run:/)).toContainText(
    "Objetivo energy",
  );
  status = "running";
  await expect(
    page.getByText("Ejecución en curso", { exact: true }),
  ).toBeVisible();
  disconnected = true;
  await expect(
    page.getByText(/No se pudo actualizar el avance hidráulico/),
  ).toBeVisible();
  await expect(
    page.getByText("Ejecución hidráulica #901", { exact: true }),
  ).toBeVisible();
  disconnected = false;
  await page
    .getByRole("button", { name: "Reintentar conexión hidráulica" })
    .click();
  await page.reload();
  await expect(
    page.getByText("Ejecución hidráulica #901", { exact: true }),
  ).toBeVisible();
  status = "failed";
  await expect(
    page.getByText(/La ejecución hidráulica falló: unit_1/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ver resultados hidráulicos en la mesa" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("img", { name: "Aporte natural · m3/s" }),
  ).toContainText("2 m3/s");
});

test("La preparación hidráulica cambia con sus opciones y se recupera de una huella obsoleta", async ({
  page,
}, testInfo) => {
  const previewTimeouts: number[] = [];
  await page.route("**/mesa/hydraulic-execution/preview", (route) => {
    const body = route.request().postDataJSON();
    previewTimeouts.push(body.timeout_seconds);
    const periods = [
      {
        timestamp: "2026-10-20T00:00:00+00:00",
        duration_hours: 1,
        natural_inflow_m3s: { reservoir: 2 },
      },
      {
        timestamp: "2026-10-20T01:00:00+00:00",
        duration_hours: 1,
        natural_inflow_m3s: { reservoir: 4 },
      },
    ].slice(0, body.range_end === "2026-10-20T01:00:00Z" ? 1 : 2);
    return route.fulfill({
      json: {
        preparation_hash: "a".repeat(64),
        period_count: periods.length,
        preview_periods: periods,
        generation_metadata: {
          date_range: { start: body.range_start, end: body.range_end },
        },
      },
    });
  });
  await page.route("**/mesa/hydraulic-execution/runs", (route) => {
    expect(route.request().postDataJSON().timeout_seconds).toBe(1800);
    return route.fulfill({
      status: 409,
      json: { detail: "La preparación cambió. Vuelve a validar." },
    });
  });
  const fixture = await openHydraulicMesa(page, "Revalidar red");
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await expect(
    page.getByText(
      `Versión activa ${fixture.version.version_number} · #${fixture.version.id}.`,
      { exact: false },
    ),
  ).toBeVisible();
  await page.getByLabel("Objetivo hidráulico").selectOption("energy");
  const timeout = page.getByLabel("Timeout de la corrida (segundos)");
  await expect(timeout).toHaveValue("300");
  await timeout.fill("900");
  const validate = page.getByRole("button", {
    name: "Validar red hidráulica",
    exact: true,
  });
  const execute = page.getByRole("button", {
    name: "Ejecutar red hidráulica",
    exact: true,
  });
  await page.getByLabel("Valor terminal reservoir (USD/hm³)").fill("1");
  await expect(validate).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("iguales a cero");
  await page.getByLabel("Valor terminal reservoir (USD/hm³)").fill("0");
  await page.getByRole("button", { name: /Guardar cambios en/ }).click();
  await expect(validate).toBeEnabled();
  await validate.focus();
  await page.keyboard.press("Enter");
  await expect(execute).toBeEnabled();
  expect(previewTimeouts).toEqual([900]);
  await timeout.fill("1800");
  await expect(execute).toBeDisabled();
  await expect(
    page.getByText("Sin cambios pendientes en la variante."),
  ).toBeVisible();
  await validate.click();
  await expect(execute).toBeEnabled();
  expect(previewTimeouts).toEqual([900, 1800]);
  await expect(page.getByText(/Preparación válida ·/)).toContainText(
    "Timeout: 1800 s",
  );
  await page
    .getByLabel("Fin de ejecución (exclusivo, UTC)")
    .fill("2026-10-20T01:00");
  await expect(execute).toBeDisabled();
  await validate.click();
  await expect(execute).toBeEnabled();
  await execute.click();
  await expect(page.getByRole("alert")).toContainText("Vuelve a validar");
  await expect(execute).toBeDisabled();
  await validate.click();
  await expect(execute).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const intervals = page.getByRole("region", {
    name: "Intervalos preparados de la red",
  });
  await intervals.focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => intervals.evaluate((node) => node.scrollLeft))
    .toBeGreaterThan(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("mesa-red-preparacion-390.png"),
    fullPage: true,
  });
  await page.getByLabel("Gap relativo hidráulico").fill("0.02");
  await expect(execute).toBeDisabled();
});

async function openHydraulicMesa(
  page: Page,
  name: string,
  electricalDraft = false,
) {
  const fixture = await (
    await page.request.get(
      `/api/auth/mesa-fixture?hydraulic_execution=true&plant_prices=true&electrical_draft=${electricalDraft}&case_name=${encodeURIComponent(name)}`,
    )
  ).json();
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}&preparation=version`,
  );
  return fixture;
}

test("La red activa se cambia en el editor y persiste al volver a la mesa", async ({
  page,
}) => {
  test.setTimeout(150000);
  const fixture = await openHydraulicMesa(
    page,
    "Selección de red en el editor",
  );
  await page
    .getByRole("button", { name: "Editar activos hidráulicos" })
    .click();
  const active = page.getByLabel("Red activa para la ejecución");
  await expect(active).toHaveValue(String(fixture.version.id));
  await page.getByRole("button", { name: "Generar preview v3" }).click();
  const promote = page.getByRole("button", { name: "Promover version v3" });
  await expect(promote).toBeEnabled({ timeout: 60000 });
  const promoted = page.waitForResponse((response) =>
    response.url().endsWith("/hydraulic-diagram/promote"),
  );
  await promote.click();
  const newVersion = await (await promoted).json();
  await expect(active).toHaveValue(String(newVersion.id));
  await active.selectOption(String(fixture.version.id));
  await expect(
    page.getByText(
      `Versión ${fixture.version.version_number} activa para la ejecución.`,
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Preparar versión en la mesa" })
    .click();
  await page.reload();
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await expect(
    page.getByText(
      `Versión activa ${fixture.version.version_number} · #${fixture.version.id}.`,
      { exact: false },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Validar red hidráulica", exact: true }),
  ).toBeEnabled();
  await expect(page.getByLabel("Red activa para la ejecución")).toHaveCount(0);
});

test("El período se puede cambiar usando la versión activa del escenario", async ({
  page,
}, testInfo) => {
  test.setTimeout(120000);
  const fixture = await openHydraulicMesa(page, "Fechas antes de la versión");
  await page.getByText("Preparar ejecución", { exact: true }).click();
  const start = page.getByLabel("Inicio de ejecución (UTC)");
  const end = page.getByLabel("Fin de ejecución (exclusivo, UTC)");
  await expect(page.getByLabel("Versión fuente de la red")).toHaveCount(0);
  const validate = page.getByRole("button", {
    name: "Validar red hidráulica",
    exact: true,
  });
  await expect(start).toBeVisible();
  await expect(start).toBeEnabled();
  await expect(end).toBeEnabled();
  await start.fill("2026-10-20T01:00");
  await expect(validate).toBeEnabled();
  await end.fill("");
  await expect(end).toHaveValue("");
  await end.fill("2026-10-20T02:00");
  await page.getByLabel("Objetivo hidráulico").selectOption("energy");
  await page.getByRole("button", { name: /Guardar cambios en/ }).click();
  const previewResponse = page.waitForResponse((response) =>
    response.url().endsWith("/mesa/hydraulic-execution/preview"),
  );
  await validate.click();
  const response = await previewResponse;
  expect(response.ok(), await response.text()).toBe(true);
  expect(response.request().postDataJSON()).toMatchObject({
    variant_id: fixture.variant.id,
    range_start: "2026-10-20T01:00:00Z",
    range_end: "2026-10-20T02:00:00Z",
  });
  await expect(
    page.getByText(/Preparación válida · 1 intervalos/),
  ).toBeVisible();
  await page
    .getByText("Qué son las versiones y qué hace cada botón", { exact: true })
    .click();
  await expect(
    page.getByText(/La variante conserva su identidad al guardar/),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: testInfo.outputPath("mesa-preparacion-fechas-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("mesa-preparacion-fechas-390.png"),
    fullPage: true,
  });
});

test("Red v3 prepara, ejecuta y recupera potencia y volumen sin salir de la mesa", async ({
  page,
}, testInfo) => {
  test.setTimeout(360000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await openHydraulicMesa(page, "Red ejecutable", true);
  await expect(
    page.getByRole("region", { name: "Ejecución del caso", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Editar activos hidráulicos" }),
  ).toBeVisible();
  await page
    .getByText("Preparar ejecución", { exact: true })
    .click({ timeout: 5000 });
  await expect(
    page.getByText(
      `Versión activa ${fixture.version.version_number} · #${fixture.version.id}.`,
      { exact: false },
    ),
  ).toBeVisible();
  const execution = page.getByRole("region", {
    name: "Ejecución de red hidráulica",
  });
  await expect(execution).toContainText("plant_1");
  await expect(execution).toContainText("reservoir");
  await expect(execution).toContainText("series guardados en la variante");
  await expect(page.getByLabel("CMg para la ejecución")).toHaveCount(0);
  await page.getByLabel("Valor terminal reservoir (USD/hm³)").fill("1");
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/mesa/variants/${fixture.variant.id}`) &&
      response.request().method() === "PUT",
  );
  await page.getByRole("button", { name: /Guardar cambios en/ }).click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page.getByLabel("Resolución hidráulica (horas)").fill("2");
  await page
    .getByRole("button", { name: "Validar red hidráulica", exact: true })
    .click();
  await expect(
    execution.getByText(/Preparación válida · 1 intervalos/),
  ).toBeVisible({ timeout: 60000 });
  await expect(execution).toContainText("Cobertura completa");
  await expect(execution).toContainText("promedio ponderado");
  await expect(
    execution.getByRole("table", { name: "Vista previa hidráulica" }),
  ).toContainText("50");
  await page.screenshot({
    path: testInfo.outputPath("mesa-red-preparacion-1440.png"),
    fullPage: true,
  });
  const accepted = page.waitForResponse(
    (r) =>
      r.url().endsWith("/mesa/hydraulic-execution/runs") &&
      r.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Ejecutar red hidráulica", exact: true })
    .dblclick();
  const run = await (await accepted).json();
  await expect(
    page.getByText(`Ejecución hidráulica #${run.id}`, { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByText(`Ejecución hidráulica #${run.id}`, { exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Resultados de ejecución")).toHaveValue(
    String(run.id),
    { timeout: 120000 },
  );
  await expect(page).toHaveURL(new RegExp(`[?&]run=${run.id}(?:&|$)`));
  const reservoir = page.getByRole("region", {
    name: "Embalse · Embalse Alto",
    exact: true,
  });
  await reservoir.getByRole("button", { name: /Configurar/ }).click();
  let dialog = page.getByRole("dialog", { name: "Configurar vista" });
  await dialog.getByRole("checkbox", { name: /Aporte natural/ }).uncheck();
  await dialog.getByRole("checkbox", { name: /Volumen almacenado/ }).check();
  await dialog.getByRole("button", { name: "Aplicar" }).click();
  await expect(
    reservoir.getByRole("img", { name: "Volumen almacenado · hm3" }),
  ).toContainText("9.7336 hm3");
  await page
    .getByRole("button", { name: "Agregar vista", exact: true })
    .click();
  dialog = page.getByRole("dialog", { name: "Configurar vista" });
  const label = await dialog
    .getByRole("option")
    .filter({ hasText: / · plant_1 · #/ })
    .textContent();
  await dialog.getByLabel("Componente").selectOption({ label: label! });
  await dialog.getByLabel("Título").fill("Central ejecutada");
  await dialog.getByRole("button", { name: "Aplicar" }).click();
  await expect(
    page.getByRole("img", { name: "Potencia hidráulica · MW" }),
  ).toContainText("30 MW");
  const runs = await (
    await page.request.get(`/api/scenarios/${fixture.scenario.id}/runs`)
  ).json();
  expect(runs.runs.map((r: { id: number }) => r.id)).toEqual([run.id]);
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page
    .getByRole("button", { name: "Validar red hidráulica", exact: true })
    .click();
  const nextAccepted = page.waitForResponse(
    (response) =>
      response.url().endsWith("/mesa/hydraulic-execution/runs") &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Ejecutar red hidráulica", exact: true })
    .click();
  const nextRun = await (await nextAccepted).json();
  expect(nextRun.id).not.toBe(run.id);
  await expect(page.getByLabel("Resultados de ejecución")).toHaveValue(
    String(nextRun.id),
    { timeout: 120000 },
  );
  await expect(page).toHaveURL(new RegExp(`[?&]run=${nextRun.id}(?:&|$)`));
  // An explicit historical selection must still work after automatic selection.
  await page.getByLabel("Resultados de ejecución").selectOption(String(run.id));
  await expect(page.getByLabel("Resultados de ejecución")).toHaveValue(
    String(run.id),
  );
  await expect(
    reservoir.getByRole("img", { name: "Volumen almacenado · hm3" }),
  ).toContainText("9.7336 hm3");
  await page.screenshot({
    path: testInfo.outputPath("mesa-red-resultados-1440.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("mesa-red-resultados-390.png"),
    fullPage: true,
  });
  await expect(page).toHaveURL(/\/mesa\?/);
});
