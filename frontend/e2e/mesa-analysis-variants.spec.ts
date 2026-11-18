import { expect, test, type Page } from "@playwright/test";

test.use({ actionTimeout: 15000 });

test("las identidades de comparación caben en los selectores móviles", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?comparison=true&versioned_comparison=true&case_name=Identidades",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}&run=${fixture.run.id}&reference=${fixture.reference.id}&comparison=compare`,
  );
  for (const name of ["Resultados de ejecución", "Ejecución de referencia"]) {
    const selector = page.getByRole("combobox", { name, exact: true });
    await expect(selector.locator("option:checked")).toContainText(
      "Variante #",
    );
    await expect(selector.locator("option:checked")).toContainText(
      /rev(?:isión|\.) #/,
    );
    const fits = await selector.evaluate((element: HTMLSelectElement) => {
      const style = getComputedStyle(element);
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d")!;
      context.font = style.font;
      return (
        context.measureText(element.selectedOptions[0].text).width <=
        element.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight) -
          24
      );
    });
    expect(fits, `${name}: identidad y snapshot completos`).toBe(true);
  }
  await page.screenshot({
    path: "../docs/mesa_optimizacion/modos_produccion_analisis/evidencia/MESA-MOD-005-identidades-390.png",
    fullPage: true,
  });
});

async function openProduction(page: Page) {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?hydraulic_execution=true&plant_prices=true&case_name=Sensibilidades",
    )
  ).json();
  const root = `/api/scenarios/${fixture.scenario.id}/mesa`;
  const statePath = (id: number) =>
    `${root}/variants/${id}?case_id=${fixture.case.id}`;
  const source = await (
    await page.request.get(statePath(fixture.variant.id))
  ).json();
  const token = await (await page.request.get("/api/auth/csrf")).json();
  const response = await page.request.post(`${root}/production`, {
    headers: { "X-CSRF-Token": token.csrf_token },
    data: {
      case_id: fixture.case.id,
      source_variant_id: fixture.variant.id,
      expected_revision_id: source.revision.id,
      resolution_hours: 1,
      timezone: "UTC",
      grid_anchor: "2026-10-20T00:00:00Z",
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const production = (await response.json()).production;
  const state = await (
    await page.request.get(statePath(production.variant_id))
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${production.variant_id}`,
  );
  return { fixture, root, production, state, statePath };
}

test("copia producción a análisis con revisión de origen visible y contexto persistente", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { production, state, statePath } = await openProduction(page);
  await page
    .getByRole("button", { name: "Copiar a análisis", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Crear variante de análisis",
    exact: true,
  });
  await expect(dialog).toContainText("Producción");
  await page.getByLabel("Nombre de la nueva variante").fill("Base");
  const copied = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/case/variants/${production.variant_id}/clone`) &&
      r.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Duplicar variante guardada", exact: true })
    .click();
  const response = await copied;
  expect(response.status(), await response.text()).toBe(201);
  expect(response.request().postDataJSON().expected_revision_id).toBe(
    state.revision.id,
  );
  const clone = await response.json();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(String(clone.id));
  await expect(
    page.getByRole("button", { name: "Análisis", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByText(
      `Origen: variante #${production.variant_id} · revisión #${state.revision.id}`,
      { exact: true },
    ),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(String(clone.id));
  expect(
    await (await page.request.get(statePath(production.variant_id))).json(),
  ).toEqual(state);
  await page.screenshot({
    path: testInfo.outputPath("analisis-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("button", { name: "Crear otra variante", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("analisis-390.png"),
    fullPage: true,
  });
});

test("protege los parámetros pendientes y permite revisar una fuente concurrente sin perder el nombre", async ({
  page,
}) => {
  const { fixture, root, production, state, statePath } =
    await openProduction(page);
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page.getByLabel("Valor terminal reservoir (USD/hm³)").fill("2000");
  await page
    .getByRole("button", { name: "Copiar a análisis", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Crear variante de análisis",
    exact: true,
  });
  await expect(
    dialog.getByRole("button", { name: "Duplicar variante guardada" }),
  ).toBeDisabled();
  await expect(dialog).toContainText(
    "guarda o descarta los cambios pendientes",
  );
  await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page
    .getByRole("button", { name: "Descartar cambios de parámetros" })
    .click();
  await page
    .getByRole("button", { name: "Copiar a análisis", exact: true })
    .click();
  await dialog
    .getByLabel("Nombre de la nueva variante")
    .fill("Sensibilidad revisada");
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  const saved = await page.request.put(
    `${root}/variants/${production.variant_id}`,
    {
      headers: { "X-CSRF-Token": csrf.csrf_token },
      data: {
        case_id: fixture.case.id,
        expected_revision_id: state.revision.id,
        parameters: {
          objective: "market_value",
          terminal_water_values_usd_per_hm3: { reservoir: 3000 },
        },
      },
    },
  );
  expect(saved.ok(), await saved.text()).toBe(true);
  await dialog
    .getByRole("button", { name: "Duplicar variante guardada" })
    .click();
  await expect(dialog.getByRole("alert")).toContainText("La variante cambió");
  await dialog
    .getByRole("button", {
      name: "Revisar revisión actual de origen",
      exact: true,
    })
    .click();
  await expect(dialog).toContainText(
    `Revisión de origen: #${(await saved.json()).revision.id}`,
  );
  await expect(dialog.getByLabel("Nombre de la nueva variante")).toHaveValue(
    "Sensibilidad revisada",
  );
  const accepted = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/case/variants/${production.variant_id}/clone`) &&
      r.request().method() === "POST",
  );
  await dialog
    .getByRole("button", { name: "Duplicar variante guardada" })
    .click();
  const response = await accepted;
  expect(response.status(), await response.text()).toBe(201);
  const clone = await response.json();
  const reloaded = await (await page.request.get(statePath(clone.id))).json();
  expect(
    reloaded.revision.configuration.parameters.terminal_water_values_usd_per_hm3
      .reservoir,
  ).toBe(3000);
});

test("ejecuta Base y Sensibilidad, compara sus snapshots y conserva producción al recargar", async ({
  page,
}, testInfo) => {
  test.setTimeout(600000);
  const { fixture, root, production, state, statePath } =
    await openProduction(page);
  const original = await (
    await page.request.get(statePath(fixture.variant.id))
  ).json();
  async function copy(name: string) {
    await page
      .getByRole("button", { name: "Copiar a análisis", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Crear variante de análisis",
      exact: true,
    });
    await dialog.getByLabel("Nombre de la nueva variante").fill(name);
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/case/variants/${production.variant_id}/clone`) &&
        r.request().method() === "POST",
    );
    await dialog
      .getByRole("button", { name: "Duplicar variante guardada" })
      .click();
    const accepted = await response;
    expect(accepted.status(), await accepted.text()).toBe(201);
    const variant = await accepted.json();
    await expect(
      page.getByLabel("Variante de entrada", { exact: true }),
    ).toHaveValue(String(variant.id));
    return variant;
  }
  async function execute() {
    const preview = page.waitForResponse(
      (r) =>
        r.url().endsWith("/mesa/hydraulic-execution/preview") &&
        r.request().method() === "POST",
      { timeout: 90000 },
    );
    await page
      .getByRole("button", { name: "Validar red hidráulica", exact: true })
      .click();
    const validation = await preview;
    expect(validation.status(), await validation.text()).toBe(200);
    await expect(
      page.getByRole("button", {
        name: "Ejecutar red hidráulica",
        exact: true,
      }),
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
    const response = await accepted;
    expect(response.status(), await response.text()).toBe(201);
    const run = await response.json();
    expect(run.purpose).toBe("analysis");
    await expect(
      page.getByRole("button", {
        name: "Ver resultados hidráulicos en la mesa",
      }),
    ).toBeVisible({ timeout: 240000 });
    return run;
  }
  const base = await copy("Base");
  const baseState = await (await page.request.get(statePath(base.id))).json();
  await page.getByText("Preparar ejecución", { exact: true }).click();
  const baseRun = await execute();
  await page.getByRole("button", { name: "Producción", exact: true }).click();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(String(production.variant_id));
  const sensitivity = await copy("Sensibilidad");
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page.getByLabel("Valor terminal reservoir (USD/hm³)").fill("50000");
  await page
    .getByRole("button", {
      name: "Guardar cambios en «Sensibilidad»",
      exact: true,
    })
    .click();
  await expect(
    page.getByText("Sin cambios pendientes en la variante.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Editar estados iniciales" }).click();
  const states = page.getByRole("dialog", { name: "Estados iniciales reales" });
  await states.getByLabel("Ajuste manual (hm³)").fill("9");
  await states.getByLabel("Motivo").fill("Estado de sensibilidad");
  await states
    .getByRole("button", { name: "Guardar ajuste", exact: true })
    .click();
  await expect(
    states.getByRole("cell", { name: "9 hm³ · Ajuste manual", exact: true }),
  ).toBeVisible();
  await states.getByRole("button", { name: "Cerrar", exact: true }).click();
  const sensitivityRun = await execute();
  await page
    .getByRole("button", { name: "Ver resultados hidráulicos en la mesa" })
    .click();
  await page.getByRole("button", { name: "Comparar", exact: true }).click();
  await page
    .getByLabel("Ejecución de referencia")
    .selectOption(String(baseRun.id));
  await expect(
    page.getByLabel("Resultados de ejecución").locator("option:checked"),
  ).toContainText(`Variante #${sensitivity.id}`);
  await expect(
    page.getByLabel("Ejecución de referencia").locator("option:checked"),
  ).toContainText(`Variante #${base.id}`);
  await page
    .getByRole("button", { name: "Agregar vista", exact: true })
    .click();
  const configuration = page.getByRole("dialog", { name: "Configurar vista" });
  const plant = await configuration
    .getByRole("option")
    .filter({ hasText: " · plant_1 ·" })
    .textContent();
  await configuration.getByLabel("Componente").selectOption({ label: plant! });
  await configuration.getByLabel("Título").fill("Comparación de alternativas");
  for (const checkbox of await configuration.getByRole("checkbox").all())
    await checkbox.uncheck();
  await configuration
    .getByRole("checkbox", { name: "Potencia hidráulica · MW", exact: true })
    .check();
  await configuration.getByLabel("Presentación").selectOption("table");
  await configuration
    .getByRole("button", { name: "Aplicar", exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: "Central · Comparación de alternativas",
    exact: true,
  });
  await expect(
    panel.getByRole("table").getByRole("row").nth(1).getByRole("cell"),
  ).toHaveText([/.+/, "30", "0", "-30"]);
  await page.getByRole("button", { name: "Guardar mesa", exact: true }).click();
  await expect(page.getByText("Mesa guardada", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Ejecución de referencia")).toHaveValue(
    String(baseRun.id),
  );
  await expect(panel).toContainText(`Snapshot #${baseRun.scenario_version_id}`);
  await expect(panel).toContainText(
    `Snapshot #${sensitivityRun.scenario_version_id}`,
  );
  const comparison = await (
    await page.request.get(
      `${root}/comparison?case_id=${fixture.case.id}&variant_id=${sensitivity.id}&run_id=${sensitivityRun.id}&reference_run_id=${baseRun.id}`,
    )
  ).json();
  const power = comparison.series.find(
    (s: { entity_id: string; name: string }) =>
      s.entity_id === "plant_1" && s.name === "Potencia hidráulica",
  );
  expect(power.delta.map((p: { value: number }) => p.value)).toEqual([
    -30, -30,
  ]);
  expect(
    await (await page.request.get(statePath(production.variant_id))).json(),
  ).toEqual(state);
  expect(await (await page.request.get(statePath(base.id))).json()).toEqual(
    baseState,
  );
  expect(
    await (await page.request.get(statePath(fixture.variant.id))).json(),
  ).toEqual(original);
  const history = await (
    await page.request.get(
      `${root}/history?case_id=${fixture.case.id}&variant_id=${production.variant_id}`,
    )
  ).json();
  expect(history.runs).toEqual([]);
  for (const [run, initial, water] of [
    [baseRun, 10, 0],
    [sensitivityRun, 9, 50000],
  ] as const) {
    const snapshot = (
      await (
        await page.request.get(
          `/api/scenario-versions/${run.scenario_version_id}`,
        )
      ).json()
    ).scenario_version;
    const reservoir = snapshot.system_case_json.hydraulic_network.nodes.find(
      (n: { type: string }) => n.type === "reservoir",
    ).reservoir;
    expect(reservoir.initial_storage_hm3).toBe(initial);
    expect(reservoir.terminal_water_value_usd_per_hm3).toBe(water);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: testInfo.outputPath("comparacion-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("comparacion-390.png"),
    fullPage: true,
  });
});
