import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("El historial explica cómo recalcular un despacho retirado tras un solapamiento parcial", async ({
  page,
}, testInfo) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get("/api/auth/mesa-fixture?production_outputs=true")
  ).json();
  const run = fixture.production_runs[0];
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.production.variant_id}&history=open`,
  );
  const row = page.getByRole("row").filter({ hasText: `Run #${run.id} ·` });
  await expect(row).toContainText("4 de 7 intervalos vigentes");
  await expect(row).toContainText("Reproduce la corrida para recalcular");
  await expect(row.getByRole("button", { name: "Consultar" })).toHaveCount(0);
  await row.scrollIntoViewIfNeeded();
  await row.screenshot({ path: testInfo.outputPath("retencion.png") });
  await row.getByRole("button", { name: /Inspeccionar snapshot/ }).click();
  await expect(
    page.getByRole("region", { name: "Reproducción histórica" }),
  ).toContainText(`Snapshot #${run.scenario_version_id}`);
});

test("La salida operativa conserva valores, huecos y procedencia al alternar gráfico, tabla y recargar", async ({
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
      "/api/auth/mesa-fixture?production_outputs=true&case_name=Salida%20continua",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.production.variant_id}&output_start=2026-10-31T03%3A00%3A00Z&output_end=2026-11-12T03%3A00%3A00Z`,
  );
  await page.getByText("Salida operativa consolidada", { exact: true }).click();
  const output = page.getByRole("region", {
    name: "Consulta de salida operativa",
  });
  await output
    .getByLabel("Activo y variable de salida")
    .selectOption({ label: "battery_1 · Descarga BESS · MW" });
  await output.getByRole("button", { name: "Tabla", exact: true }).click();
  const table = output.getByRole("table", {
    name: "Salida operativa por intervalo",
  });
  await expect(table.locator("tbody tr")).toHaveCount(12);
  await expect(table.locator("tbody tr td:nth-child(2)")).toHaveText([
    "Sin optimizar",
    "11",
    "12",
    "13",
    "14",
    "25",
    "26",
    "27",
    "28",
    "29",
    "30",
    "Sin optimizar",
  ]);
  await expect(table.locator("tbody tr").nth(1)).toContainText(
    `Run #${fixture.production_runs[0].id}`,
  );
  await expect(table.locator("tbody tr").nth(5)).toContainText(
    `Run #${fixture.production_runs[1].id}`,
  );
  await page.reload();
  await expect(table).toBeVisible();
  await expect(output.getByLabel("Activo y variable de salida")).toHaveValue(
    /bess_discharge_power_mw/,
  );
  await output.getByRole("button", { name: "Gráfico", exact: true }).click();
  await expect(output.getByRole("img")).toBeVisible();
  expect(
    (await output.getByRole("img").boundingBox())!.height,
  ).toBeGreaterThanOrEqual(200);
  await expect(output.getByRole("img")).toContainText("11");
  await expect(output.getByRole("img")).toContainText("30");
  await page.screenshot({
    path: testInfo.outputPath("produccion-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await output.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(table.locator("tbody tr").nth(5)).toContainText("25");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("produccion-390.png"),
    fullPage: true,
  });
});

test("El solver completado y la consolidación fallida se distinguen y se recuperan desde producción", async ({
  page,
}) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?production_outputs=true&production_failure=true&case_name=Recuperacion",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.production.variant_id}&output_start=2026-11-05T03%3A00%3A00Z&output_end=2026-11-07T03%3A00%3A00Z&output_view=table`,
  );
  const output = page.getByRole("region", {
    name: "Consulta de salida operativa",
  });
  await output
    .getByLabel("Activo y variable de salida")
    .selectOption({ label: "battery_1 · Descarga BESS · MW" });
  await output
    .getByText("Solicitudes y consolidación (3)", { exact: true })
    .click();
  await expect(output).toContainText(
    "Solver: Completado · Consolidación: Fallida",
  );
  const table = output.getByRole("table", {
    name: "Salida operativa por intervalo",
  });
  await expect(table.locator("tbody tr td:nth-child(2)")).toHaveText([
    "25",
    "26",
  ]);
  await output
    .getByRole("button", {
      name: `Reintentar consolidación de run #${fixture.recovery_run.id}`,
    })
    .click();
  await expect(table.locator("tbody tr td:nth-child(2)")).toHaveText([
    "45",
    "46",
  ]);
  await expect(output).not.toContainText("Consolidación: Fallida");
  await page.reload();
  await expect(table.locator("tbody tr td:nth-child(2)")).toHaveText([
    "45",
    "46",
  ]);
  expect(
    (
      await new AxeBuilder({ page })
        .include(".mesa-production-output")
        .analyze()
    ).violations,
  ).toEqual([]);
});
