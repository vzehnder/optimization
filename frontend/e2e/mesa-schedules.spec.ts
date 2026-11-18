import { expect, test } from "@playwright/test";

test("El administrador programa producción, consulta el disparo y reanuda desde la mesa", async ({
  page,
}, testInfo) => {
  test.setTimeout(240000);
  const csrf = async () => ({
    "X-CSRF-Token": (await (await page.request.get("/api/auth/csrf")).json())
      .csrf_token,
  });
  await page.request.post("/api/auth/login", {
    headers: await csrf(),
    data: {
      email: "dispatch@example.local",
      password: "dispatch password",
    },
  });
  const f = await (
    await page.request.get(
      "/api/auth/mesa-fixture?hydraulic_execution=true&plant_prices=true&case_name=Programada",
    )
  ).json();
  const mesa = `/api/scenarios/${f.scenario.id}/mesa`;
  const source = await (
    await page.request.get(
      `${mesa}/variants/${f.variant.id}?case_id=${f.case.id}`,
    )
  ).json();
  const activated = await page.request.post(`${mesa}/production`, {
    headers: await csrf(),
    data: {
      case_id: f.case.id,
      source_variant_id: f.variant.id,
      expected_revision_id: source.revision.id,
      resolution_hours: 1,
      timezone: "UTC",
      grid_anchor: "2026-10-20T00:00:00Z",
    },
  });
  expect(activated.status(), await activated.text()).toBe(201);
  const { production } = await activated.json();
  await page.goto(
    `/react/scenarios/${f.scenario.id}/mesa?case=${f.case.id}&variant=${production.variant_id}`,
  );
  const open = () =>
    page
      .getByText("Programación de producción", { exact: true })
      .click({ timeout: 10000 });
  await open();
  await page.getByRole("button", { name: "Nueva programación" }).click();
  await page
    .getByLabel("Primer disparo o próximo anclaje")
    .fill("2026-10-20T00:00:00Z");
  await page.getByLabel("Duración del horizonte (h)").fill("2");
  await page.getByRole("button", { name: "Guardar programación" }).click();
  await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible();
  await page.reload();
  await open();
  const due = await page.request.post("/api/admin/schedules/run-due", {
    headers: await csrf(),
    data: { now: "2026-10-20T00:00:00Z" },
  });
  const [tick] = (await due.json()).ticks;
  expect(tick.status, tick.error_message).toBe("queued");
  const panel = page.getByRole("region", { name: "Programaciones operativas" });
  await expect(panel).toContainText(`Corrida #${tick.run_id}`);
  await expect(panel).toContainText("Completada", { timeout: 180000 });
  await panel.getByRole("button", { name: "Editar" }).click();
  await page.getByLabel("Duración del horizonte (h)").fill("1");
  await page.getByRole("button", { name: "Guardar programación" }).click();
  await expect(panel).toContainText("Horizonte de 1 h");
  await panel.getByRole("button", { name: "Pausar" }).click();
  await panel.getByRole("button", { name: "Reanudar" }).click();
  await expect(panel.getByRole("button", { name: "Pausar" })).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(panel).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`programacion-${width}.png`),
      fullPage: true,
    });
  }
});
