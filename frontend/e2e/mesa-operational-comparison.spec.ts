import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("Comparar operación real conserva capas, diferencias y huecos al corregir y recargar", async ({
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
      "/api/auth/mesa-fixture?production_outputs=true&case_name=Operación%20real",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.production.variant_id}&output_start=2026-11-01T03%3A00%3A00Z&output_end=2026-11-04T03%3A00%3A00Z&output_view=table`,
  );
  const output = page.getByRole("region", {
    name: "Consulta de salida operativa",
  });
  await output
    .getByLabel("Activo y variable de salida")
    .selectOption({ label: "battery_1 · Descarga BESS · MW" });
  await output.getByLabel("Comparar con operación real").check();
  await output
    .getByLabel("Medición real de operación")
    .selectOption(String(fixture.measurement.signal_ids.observed_discharge));
  await output
    .getByRole("button", { name: "Guardar medición", exact: true })
    .click();
  const table = output.getByRole("table", {
    name: "Operación real y óptima por intervalo",
  });
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(table.locator("tbody tr td:nth-child(2)")).toHaveText([
    "10",
    "0",
    "Sin dato",
  ]);
  await expect(table.locator("tbody tr td:nth-child(5)")).toHaveText([
    "1",
    "12",
    "Sin dato",
  ]);
  await output
    .getByRole("button", { name: "Corregir intervalo 1", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Corregir medición real" });
  await dialog.getByLabel("Ajuste manual").fill("0");
  await dialog.getByLabel("Motivo").fill("Lectura revisada");
  await dialog
    .getByRole("button", { name: "Guardar ajuste", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    table.locator("tbody tr").first().locator("td").nth(4),
  ).toHaveText("11");
  await expect(table.locator("tbody tr").first()).toContainText(
    "Ajuste manual",
  );
  await page.reload();
  await expect(output.getByLabel("Comparar con operación real")).toBeChecked();
  await expect(table.locator("tbody tr td:nth-child(4)")).toHaveText([
    "0",
    "0",
    "Sin dato",
  ]);
  await expect(output).toContainText("no prueba por sí sola ahorro");
  await output.getByRole("button", { name: "Gráfico", exact: true }).click();
  await expect(output.getByRole("img")).toBeVisible();
  await expect(output.getByRole("img")).toContainText("Real efectiva");
  const chart = output.getByRole("img");
  await expect(
    chart.locator('[data-series="effective"] g line').first(),
  ).not.toHaveCSS("stroke-dasharray", "none");
  await expect(
    chart.locator('[data-series="optimal"] g line').first(),
  ).toHaveCSS("stroke-dasharray", "none");
  await page.screenshot({
    path: testInfo.outputPath("comparacion-real-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await output.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(table).toBeVisible();
  expect(
    (await table
      .locator("tbody tr")
      .first()
      .locator("td")
      .first()
      .boundingBox())!.height,
  ).toBeLessThan(110);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    (
      await new AxeBuilder({ page })
        .include(".mesa-production-output")
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("comparacion-real-390.png"),
    fullPage: true,
  });
});

test("El volumen real se alinea al fin y permite recuperar un conflicto conservando el borrador", async ({
  page,
}, testInfo) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?production_outputs=true&hydraulic_execution=true&initial_states=true&case_name=Volumen%20real",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.production.variant_id}&output_start=2026-10-20T00%3A00%3A00Z&output_end=2026-10-20T03%3A00%3A00Z&output_view=table&output_comparison=real`,
  );
  const output = page.getByRole("region", {
    name: "Consulta de salida operativa",
  });
  const selector = output.getByLabel("Activo y variable de salida");
  const option = await selector
    .locator("option")
    .filter({ hasText: "Volumen almacenado" })
    .first()
    .getAttribute("value");
  await selector.selectOption(option!);
  await output
    .getByLabel("Medición real de operación")
    .selectOption(String(fixture.measurement.signal_ids.observed_volume));
  await output
    .getByRole("button", { name: "Guardar medición", exact: true })
    .click();
  const table = output.getByRole("table", {
    name: "Operación real y óptima por intervalo",
  });
  await expect(table.locator("tbody tr td:nth-child(5)")).toHaveText([
    "0.8",
    "1.6",
    "Sin dato",
  ]);
  await expect(table.locator("tbody tr").first()).toContainText(
    "Estado en 2026-10-20T01:00:00+00:00",
  );
  await output
    .getByRole("button", { name: "Corregir intervalo 1", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Corregir medición real" });
  await dialog.getByLabel("Ajuste manual").fill("8");
  await dialog.getByLabel("Motivo").fill("Volumen revisado");
  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("Hay cambios sin guardar");
  await dialog.getByRole("button", { name: "Seguir editando" }).click();
  const root = `/api/scenarios/${fixture.scenario.id}/mesa/production/comparison/${option!.replace(":", "/")}`;
  const params = {
    case_id: fixture.case.id,
    range_start: "2026-10-20T00:00:00Z",
    range_end: "2026-10-20T03:00:00Z",
  };
  const current = await (await page.request.get(root, { params })).json();
  const token = await (await page.request.get("/api/auth/csrf")).json();
  const concurrent = await page.request.post(root + "/manual", {
    headers: { "X-CSRF-Token": token.csrf_token },
    data: {
      ...params,
      expected: current.expected,
      unit: "hm3",
      confirm: true,
      reason: "Otra sesión",
      changes: [
        { start: current.rows[0].start, end: current.rows[0].end, value: 7 },
      ],
    },
  });
  expect(concurrent.status()).toBe(201);
  await dialog
    .getByRole("button", { name: "Guardar ajuste", exact: true })
    .click();
  await expect(dialog.getByRole("alert")).toContainText("cambió");
  await dialog.getByRole("button", { name: "Recargar y comparar" }).click();
  await expect(dialog.getByLabel("Ajuste manual")).toHaveValue("8");
  await expect(dialog).toContainText("Manual: 7");
  await dialog
    .getByRole("button", { name: "Guardar ajuste", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(
    table.locator("tbody tr").first().locator("td").nth(4),
  ).toHaveText("1.8");
  await page.reload();
  await expect(
    table.locator("tbody tr").first().locator("td").nth(3),
  ).toHaveText("8");
  await output.getByRole("button", { name: "Gráfico", exact: true }).click();
  await expect(output.getByRole("img")).toBeVisible();
  await expect(output).toContainText(
    "Muestras en el instante de fin de período",
  );
  await page.screenshot({
    path: testInfo.outputPath("volumen-real.png"),
    fullPage: true,
  });
});
