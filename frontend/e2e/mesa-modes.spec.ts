import { expect, test } from "@playwright/test";

test("La producción hidráulica conserva resolución y protege parámetros pendientes al cambiar de modo", async ({
  page,
}, testInfo) => {
  test.setTimeout(300000);
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?hydraulic_execution=true&plant_prices=true&case_name=Produccion%20hidraulica",
    )
  ).json();
  const root = `/api/scenarios/${fixture.scenario.id}/mesa`;
  const source = await (
    await page.request.get(
      `${root}/variants/${fixture.variant.id}?case_id=${fixture.case.id}`,
    )
  ).json();
  const token = await (await page.request.get("/api/auth/csrf")).json();
  const response = await page.request.post(`${root}/production`, {
    headers: { "X-CSRF-Token": token.csrf_token },
    data: {
      case_id: fixture.case.id,
      source_variant_id: fixture.variant.id,
      expected_revision_id: source.revision.id,
      resolution_hours: 2,
      timezone: "UTC",
      grid_anchor: "2026-10-20T00:00:00Z",
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const production = (await response.json()).production;
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${production.variant_id}`,
  );
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await expect(page.getByLabel("Resolución hidráulica (horas)")).toHaveValue(
    "2",
  );
  await expect(page.getByLabel("Resolución hidráulica (horas)")).toBeDisabled();
  await page.getByLabel("Valor terminal reservoir (USD/hm³)").fill("2000");
  await page.getByRole("button", { name: "Análisis", exact: true }).click();
  const warning = page.getByRole("dialog", {
    name: "Cambios pendientes de la variante",
  });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Seguir editando" }).click();
  await expect(
    page.getByLabel("Valor terminal reservoir (USD/hm³)"),
  ).toHaveValue("2000");
  await page.getByRole("button", { name: "Análisis", exact: true }).click();
  await warning.getByRole("button", { name: "Descartar y cambiar" }).click();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(String(fixture.variant.id));
  await page.getByRole("button", { name: "Producción", exact: true }).click();
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page
    .getByRole("button", { name: "Validar red hidráulica", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Ejecutar red hidráulica", exact: true }),
  ).toBeEnabled({ timeout: 90000 });
  const accepted = page.waitForResponse(
    (r) =>
      r.url().endsWith("/mesa/hydraulic-execution/runs") &&
      r.request().method() === "POST",
    { timeout: 90000 },
  );
  await page
    .getByRole("button", { name: "Ejecutar red hidráulica", exact: true })
    .click();
  const runResponse = await accepted;
  expect(runResponse.status(), await runResponse.text()).toBe(201);
  const run = await runResponse.json();
  expect(run.purpose).toBe("production");
  await expect(
    page.getByRole("button", { name: "Ver resultados hidráulicos en la mesa" }),
  ).toBeVisible({ timeout: 180000 });
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Producción", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const snapshot = await (
    await page.request.get(`/api/scenario-versions/${run.scenario_version_id}`)
  ).json();
  expect(
    snapshot.scenario_version.system_case_json.time_series.map(
      (p: { duration_hours: number }) => p.duration_hours,
    ),
  ).toEqual([2]);
  await page.getByText("Salida operativa consolidada", { exact: true }).click();
  await page
    .getByText("Solicitudes y consolidación (1)", { exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Consulta de salida operativa" }),
  ).toContainText("Solver: Completado · Consolidación: Consolidada");
  await page.screenshot({
    path: testInfo.outputPath("produccion-hidraulica.png"),
    fullPage: true,
  });
});

test("Activar producción copia la variante, recarga y alterna con análisis", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&with_run=true&case_name=Modos",
    )
  ).json();
  const token = await (await page.request.get("/api/auth/csrf")).json();
  const alternative = await page.request.post(
    `/api/scenarios/${fixture.scenario.id}/case/variants/${fixture.variant.id}/clone`,
    {
      headers: { "X-CSRF-Token": token.csrf_token },
      data: { display_name: "Alternativa de análisis" },
    },
  );
  expect(alternative.status(), await alternative.text()).toBe(201);
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  await expect(
    page.getByRole("button", { name: "Análisis", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }).locator("option"),
  ).toHaveCount(2);
  await page
    .getByRole("button", { name: "Activar producción", exact: true })
    .click();
  const activation = page.getByRole("dialog", { name: "Activar producción" });
  await activation.getByLabel("Resolución de producción (horas)").fill("1");
  await activation.getByLabel("Zona de producción").fill("America/Santiago");
  await activation
    .getByLabel("Anclaje de la grilla (con offset)")
    .fill("2026-10-20T00:00:00-03:00");
  await page.screenshot({
    path: testInfo.outputPath("activar-produccion.png"),
    fullPage: true,
  });
  await activation
    .getByRole("button", { name: "Crear variante de producción" })
    .click();
  await expect(
    page.getByRole("button", { name: "Producción", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByText("Salida operativa consolidada", { exact: true }).click();
  await expect(
    page.getByText(/Sin salida operativa consolidada para este período/),
  ).toBeVisible();
  await page.getByText("Salida operativa consolidada", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Crear otra variante", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }).locator("option"),
  ).toHaveCount(1);
  const productionId = await page
    .getByLabel("Variante de entrada", { exact: true })
    .inputValue();
  expect(productionId).not.toBe(String(fixture.variant.id));
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Producción", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(productionId);
  await page.getByRole("button", { name: "Análisis", exact: true }).click();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(String(fixture.variant.id));
  await expect(
    page.getByRole("button", { name: "Crear otra variante", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Producción", exact: true }).click();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(productionId);
  expect(
    await page
      .locator(".mesa-grid")
      .evaluate((grid) => grid.getBoundingClientRect().bottom),
  ).toBeLessThanOrEqual(900);
  await page.screenshot({
    path: testInfo.outputPath("produccion-desktop.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("produccion-mobile.png"),
    fullPage: true,
  });
});

test("Producción ejecuta con su grilla fija y conserva su propósito en el historial", async ({
  page,
}, testInfo) => {
  test.setTimeout(240000);
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&case_name=Produccion%20real",
    )
  ).json();
  const root = `/api/scenarios/${fixture.scenario.id}/mesa`;
  const source = await (
    await page.request.get(
      `${root}/variants/${fixture.variant.id}?case_id=${fixture.case.id}`,
    )
  ).json();
  const token = await (await page.request.get("/api/auth/csrf")).json();
  const activated = await page.request.post(`${root}/production`, {
    headers: { "X-CSRF-Token": token.csrf_token },
    data: {
      case_id: fixture.case.id,
      source_variant_id: fixture.variant.id,
      expected_revision_id: source.revision.id,
      resolution_hours: 1,
      timezone: "America/Santiago",
      grid_anchor: "2026-10-20T00:00:00-03:00",
    },
  });
  expect(activated.status(), await activated.text()).toBe(201);
  const production = (await activated.json()).production;
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${production.variant_id}`,
  );
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await expect(
    page.getByLabel("Resolución de ejecución (horas)"),
  ).toBeDisabled();
  await expect(page.getByLabel("Zona horaria de ejecución")).toBeDisabled();
  await page
    .getByRole("button", { name: "Validar preparación", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Ejecutar caso eléctrico", exact: true }),
  ).toBeEnabled({ timeout: 90000 });
  const accepted = page.waitForResponse(
    (response) =>
      response.url().endsWith("/mesa/execution/runs") &&
      response.request().method() === "POST",
    { timeout: 90000 },
  );
  await page
    .getByRole("button", { name: "Ejecutar caso eléctrico", exact: true })
    .click();
  const response = await accepted;
  expect(response.status(), await response.text()).toBe(201);
  const run = await response.json();
  expect(run.purpose).toBe("production");
  expect(run.variant_id).toBe(production.variant_id);
  await expect(
    page.getByRole("button", {
      name: "Ver resultados en la mesa",
      exact: true,
    }),
  ).toBeVisible({ timeout: 120000 });
  await page.reload();
  const history = await (
    await page.request.get(
      `${root}/history?case_id=${fixture.case.id}&variant_id=${production.variant_id}`,
    )
  ).json();
  expect(
    history.runs.map((item: { id: number; purpose: string }) => [
      item.id,
      item.purpose,
    ]),
  ).toEqual([[run.id, "production"]]);
  await page.getByText("Salida operativa consolidada", { exact: true }).click();
  await page
    .getByText("Solicitudes y consolidación (1)", { exact: true })
    .click();
  await expect(
    page.getByRole("region", { name: "Consulta de salida operativa" }),
  ).toContainText("Solver: Completado · Consolidación: Consolidada");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("button", { name: "Producción", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("produccion-mobile.png"),
    fullPage: true,
  });
});
