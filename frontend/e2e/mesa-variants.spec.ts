import { expect, test } from "@playwright/test";

test("Variante editable persiste al recargar y dos corridas comparten versión y conservan resultados", async ({
  page,
}, testInfo) => {
  test.setTimeout(300000);
  page.setDefaultTimeout(15000);
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?hydraulic_execution=true&plant_prices=true&case_name=Variantes%20editables",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  await page
    .getByRole("button", { name: "Crear otra variante", exact: true })
    .click();
  await page.getByLabel("Nombre de la nueva variante").fill("Seca");
  const copied = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/case/variants/${fixture.variant.id}/clone`) &&
      response.request().method() === "POST",
  );
  await page
    .getByRole("button", { name: "Duplicar variante guardada", exact: true })
    .click();
  const created = await copied;
  expect(created.ok()).toBe(true);
  const dry = await created.json();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(String(dry.id));
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await expect(page.getByLabel("CMg para la ejecución")).toHaveCount(0);
  await expect(
    page.getByText(
      `Versión activa ${fixture.version.version_number} · #${fixture.version.id}.`,
      { exact: false },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "CMg por central", exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Valor terminal reservoir (USD/hm³)").fill("2000");
  await expect(
    page.getByRole("button", { name: "Validar red hidráulica", exact: true }),
  ).toBeDisabled();
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/mesa/variants/${dry.id}`) &&
      r.request().method() === "PUT",
  );
  await page
    .getByRole("button", { name: "Guardar cambios en «Seca»", exact: true })
    .click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(String(dry.id));
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await expect(
    page.getByLabel("Valor terminal reservoir (USD/hm³)"),
  ).toHaveValue("2000");
  await page.getByLabel("Valor terminal reservoir (USD/hm³)").fill("3000");
  await page
    .getByLabel("Variante de entrada", { exact: true })
    .selectOption(String(fixture.variant.id));
  const warning = page.getByRole("dialog", {
    name: "Cambios pendientes de la variante",
  });
  await expect(warning).toContainText("Seca");
  await warning.getByRole("button", { name: "Seguir editando" }).click();
  await page
    .getByRole("button", { name: "Descartar cambios de parámetros" })
    .click();
  await expect(
    page.getByLabel("Valor terminal reservoir (USD/hm³)"),
  ).toHaveValue("2000");
  await page
    .getByRole("button", { name: "Validar red hidráulica", exact: true })
    .click();
  await expect(
    page.getByRole("table", { name: "Vista previa hidráulica" }),
  ).toBeVisible({ timeout: 90000 });
  const runs: Array<{
    id: number;
    scenario_version_id: number;
    variant_revision_id: number;
    scenario_version_reused: boolean;
  }> = [];
  for (let i = 0; i < 2; i++) {
    const accepted = page.waitForResponse(
      (r) =>
        r.url().endsWith("/mesa/hydraulic-execution/runs") &&
        r.request().method() === "POST",
      { timeout: 90000 },
    );
    await page
      .getByRole("button", { name: "Ejecutar red hidráulica", exact: true })
      .click();
    const response = await accepted;
    expect(response.status(), await response.text()).toBe(201);
    runs.push(await response.json());
    await expect(
      page.getByRole("button", {
        name: "Ver resultados hidráulicos en la mesa",
      }),
    ).toBeVisible({ timeout: 120000 });
  }
  expect(runs[0].id).not.toBe(runs[1].id);
  expect(runs[0].scenario_version_id).toBe(runs[1].scenario_version_id);
  expect(runs[0].variant_revision_id).toBe(runs[1].variant_revision_id);
  expect(runs[1].scenario_version_reused).toBe(true);
  await page.getByText("Historial de ejecuciones", { exact: true }).click();
  for (const run of runs) {
    await page
      .getByRole("button", { name: `Abrir corrida #${run.id}`, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`run=${run.id}(?:&|$)`));
    await expect(page.getByText(/2000 USD\/hm³/).first()).toBeVisible();
    await expect(
      page.getByLabel("Variante de entrada", { exact: true }),
    ).toHaveValue(String(dry.id));
  }
  const detail = await (
    await page.request.get(
      `/api/scenario-versions/${runs[0].scenario_version_id}`,
    )
  ).json();
  expect(
    detail.scenario_version.system_case_json.hydraulic_network.nodes.find(
      (n: { type: string }) => n.type === "reservoir",
    ).reservoir.terminal_water_value_usd_per_hm3,
  ).toBe(2000);
  await page.screenshot({
    path: testInfo.outputPath("variantes-historial.png"),
    fullPage: true,
  });
});

test("El CMg se edita en la tabla de la central, alterna con gráfico y persiste al recargar la variante", async ({
  page,
}, testInfo) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?hydraulic_execution=true&plant_prices=true&case_name=CMg%20por%20central",
    )
  ).json();
  const url = `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}&preparation=version`;
  await page.goto(url);
  await expect(
    page.getByRole("region", { name: "CMg por central", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: "Agregar vista", exact: true })
    .click();
  const configuration = page.getByRole("dialog", { name: "Configurar vista" });
  const plant = await configuration
    .getByRole("option")
    .filter({ hasText: " · plant_1 ·" })
    .textContent();
  await configuration.getByLabel("Componente").selectOption({ label: plant! });
  await configuration.getByLabel("Título").fill("CMg Central Norte");
  await configuration
    .getByRole("checkbox", { name: "CMg · USD/MWh", exact: true })
    .check();
  await configuration.getByLabel("Presentación").selectOption("table");
  await configuration
    .getByRole("button", { name: "Aplicar", exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: "Central · CMg Central Norte",
    exact: true,
  });
  const table = panel.getByRole("table", { name: /CMg · USD\/MWh/ });
  const firstPrice = table.getByTitle(/^Editar CMg ·/).first();
  await expect(firstPrice).toHaveText("10");
  await expect(
    table
      .getByRole("columnheader", { name: /CMg/ })
      .getByRole("button", { name: "Editar entrada", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Guardar mesa", exact: true }).click();
  await expect(page.getByText("Mesa guardada", { exact: true })).toBeVisible();
  await firstPrice.click();
  await expect(
    page.getByLabel("Valor del intervalo 1 (USD/MWh)"),
  ).toBeFocused();
  await page.getByLabel("Valor del intervalo 1 (USD/MWh)").fill("-12");
  await page
    .getByLabel("Motivo del cambio")
    .fill("Precio negativo de prueba para la central");
  await page.getByLabel("Confirmo el alcance de esta edición").check();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Guardar cambios en/ })
    .click();
  await expect(firstPrice).toHaveText("-12");
  await panel.getByRole("button", { name: "Gráfico", exact: true }).click();
  await expect(
    panel.locator('.mesa-chart g[data-series="price_usd_per_mwh"]'),
  ).toBeVisible();
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(firstPrice).toHaveText("-12");
  await page.reload();
  await expect(firstPrice).toHaveText("-12");
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await expect(page.getByLabel("CMg para la ejecución")).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("cmg-central-variante.png"),
    fullPage: true,
  });
});
