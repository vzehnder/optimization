import { expect, test } from "@playwright/test";

test.use({ actionTimeout: 15000 });

test("protege una selección pendiente antes de tener capas reales o proyectadas", async ({
  page,
}) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&input_sources=true&synthetic_input=true&case_name=Sintetica",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  await page
    .getByRole("button", { name: "Fuentes por entrada", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Fuentes por entrada", exact: true })
    .getByRole("button", { name: "Demanda · Demanda Norte", exact: true })
    .click();
  const editor = page.getByRole("dialog", {
    name: "Editar entrada · Demanda",
    exact: true,
  });
  await editor
    .getByLabel("Fuente proyectada", { exact: true })
    .selectOption(String(fixture.forecast.signal_ids.forecast));
  await page.keyboard.press("Escape");
  await expect(
    editor.getByText("Hay cambios sin guardar.", { exact: true }),
  ).toBeVisible();
  await editor
    .getByRole("button", { name: "Seguir editando", exact: true })
    .click();
  await editor
    .getByRole("button", { name: "Guardar fuentes y política", exact: true })
    .click();
  await expect(editor).not.toBeVisible();
  const panel = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(panel.locator("tbody tr").first()).toContainText(
    "Proyección · Original",
  );
});

test("configura compra y venta de red como entradas independientes sin crear un panel", async ({
  page,
}) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&input_sources=true&case_name=Precios",
    )
  ).json();
  const url = `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`;
  await page.goto(url);
  const button = page.getByRole("button", {
    name: "Fuentes por entrada",
    exact: true,
  });
  await expect(button).toBeVisible();
  await button.click();
  const picker = page.getByRole("dialog", {
    name: "Fuentes por entrada",
    exact: true,
  });
  await picker
    .getByRole("button", { name: "Precio de compra · System", exact: true })
    .click();
  let editor = page.getByRole("dialog", {
    name: "Editar entrada · Precio de compra",
    exact: true,
  });
  await editor
    .getByLabel("Fuente proyectada", { exact: true })
    .selectOption(String(fixture.forecast_prices.signal_ids.price));
  await editor
    .getByLabel("Política de entrada", { exact: true })
    .selectOption("projected_only");
  await editor
    .getByRole("button", { name: "Guardar fuentes y política" })
    .click();
  await expect(editor).not.toBeVisible();
  await page.reload();
  await button.click();
  await picker
    .getByRole("button", { name: "Precio de compra · System", exact: true })
    .click();
  await expect(
    editor.getByLabel("Política de entrada", { exact: true }),
  ).toHaveValue("projected_only");
  await editor.getByRole("button", { name: "Descartar", exact: true }).click();
  await button.click();
  await picker
    .getByRole("button", { name: "Precio de venta · System", exact: true })
    .click();
  editor = page.getByRole("dialog", {
    name: "Editar entrada · Precio de venta",
    exact: true,
  });
  await expect(
    editor.getByLabel("Política de entrada", { exact: true }),
  ).toHaveValue("prefer_real");
  await expect(
    editor.getByLabel("Fuente proyectada", { exact: true }),
  ).toHaveValue("");
});

test("protege la política y los ajustes pendientes antes de cambiar de capa", async ({
  page,
}) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&input_sources=true&case_name=Pendientes",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  const panel = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  await panel
    .getByRole("button", { name: "Editar entrada", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Editar entrada · Demanda medida",
  });
  const value = dialog.getByLabel("Valor del intervalo 1 (MW)", {
    exact: true,
  });
  await expect(value).toBeEnabled();
  await dialog
    .getByLabel("Política de entrada", { exact: true })
    .selectOption("projected_only");
  await expect(value).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByText("Hay cambios sin guardar.", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Seguir editando" }).click();
  await dialog
    .getByLabel("Política de entrada", { exact: true })
    .selectOption("prefer_real");
  await value.fill("9");
  await expect(
    dialog.getByLabel("Fuente real", { exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await dialog
    .getByRole("button", { name: "Descartar cambios", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(panel.locator("tbody tr").first()).toContainText("10");
});

test("configura, recarga y ejecuta proyecciones corregidas en análisis y producción", async ({
  page,
}, testInfo) => {
  test.setTimeout(360000);
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&input_sources=true&case_name=Fuentes",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  const panel = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  const dialog = page.getByRole("dialog", {
    name: "Editar entrada · Demanda medida",
  });
  for (const mode of ["Análisis", "Producción"]) {
    if (mode === "Producción") {
      await page
        .getByRole("button", { name: "Activar producción", exact: true })
        .click();
      const activation = page.getByRole("dialog", {
        name: "Activar producción",
      });
      await activation.getByLabel("Resolución de producción (horas)").fill("1");
      await activation
        .getByLabel("Zona de producción")
        .fill("America/Santiago");
      await activation
        .getByLabel("Anclaje de la grilla (con offset)")
        .fill("2026-10-20T00:00:00-03:00");
      await activation
        .getByRole("button", { name: "Crear variante de producción" })
        .click();
      await expect(
        page.getByRole("button", { name: "Producción", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await page.reload();
    }
    await panel.getByRole("button", { name: "Tabla", exact: true }).click();
    await panel
      .getByRole("button", { name: "Editar entrada", exact: true })
      .click();
    await expect(
      dialog.getByLabel("Fuente proyectada", { exact: true }),
    ).toBeVisible();
    await dialog
      .getByLabel("Fuente proyectada", { exact: true })
      .selectOption(String(fixture.forecast.signal_ids.forecast));
    await dialog
      .getByLabel("Política de entrada", { exact: true })
      .selectOption("projected_only");
    await dialog
      .getByRole("button", { name: "Guardar fuentes y política" })
      .click();
    await expect(dialog).not.toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("button", { name: mode, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await panel.getByRole("button", { name: "Tabla", exact: true }).click();
    await expect(panel.locator("tbody tr").first()).toContainText(
      mode === "Producción"
        ? "Proyección · Ajuste manual"
        : "Proyección · Original",
    );
    await panel
      .getByRole("button", { name: "Editar entrada", exact: true })
      .click();
    await expect(
      dialog.getByLabel("Política de entrada", { exact: true }),
    ).toHaveValue("projected_only");
    await dialog
      .getByRole("button", { name: "Capas proyectadas", exact: true })
      .click();
    await expect(
      dialog.getByLabel("Valor del intervalo 1 (MW)", { exact: true }),
    ).toHaveValue(mode === "Producción" ? "7" : "");
    await dialog
      .getByLabel("Valor del intervalo 1 (MW)", { exact: true })
      .fill(mode === "Producción" ? "6" : "7");
    await dialog.getByLabel("Motivo del cambio").fill(`Corrección en ${mode}`);
    await dialog.getByLabel("Confirmo el alcance de esta edición").check();
    await page.setViewportSize({ width: 1440, height: 900 });
    await dialog.screenshot({
      path: testInfo.outputPath(`fuentes-${mode}-1440.png`),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.screenshot({
      path: testInfo.outputPath(`fuentes-${mode}-390.png`),
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await dialog.getByRole("button", { name: /Guardar cambios en/ }).click();
    await expect(dialog).not.toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(panel.locator("tbody tr").first()).toContainText(
      "Proyección · Ajuste manual",
    );
    await page.getByText("Preparar ejecución", { exact: true }).click();
    await page
      .getByRole("button", { name: "Validar preparación", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Ejecutar caso eléctrico",
        exact: true,
      }),
    ).toBeEnabled({ timeout: 90000 });
    await page
      .getByRole("button", { name: "Ejecutar caso eléctrico", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Ver resultados en la mesa",
        exact: true,
      }),
    ).toBeVisible({ timeout: 180000 });
    const variant = await page
      .getByLabel("Variante de entrada", { exact: true })
      .inputValue();
    const execution = await (
      await page.request.get(
        `/api/scenarios/${fixture.scenario.id}/mesa/execution?case_id=${fixture.case.id}&variant_id=${variant}`,
      )
    ).json();
    const snapshot = await (
      await page.request.get(
        `/api/scenario-versions/${execution.run.scenario_version_id}`,
      )
    ).json();
    expect(
      snapshot.scenario_version.system_case_json.time_series.map(
        (p: { load_demand_mw: { load_north: number } }) =>
          p.load_demand_mw.load_north,
      ),
    ).toEqual([mode === "Producción" ? 6 : 7, 9]);
    await page.goto(
      `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${variant}`,
    );
  }
});
