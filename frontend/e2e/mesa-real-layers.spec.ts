import { expect, test } from "@playwright/test";

test("edita reales por capas, conserva la original y retira el ajuste explícitamente", async ({
  page,
}, testInfo) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get("/api/auth/mesa-fixture?case_name=Capas%20reales")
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
  await expect(
    dialog.getByRole("columnheader", { name: "Original (MW)", exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("columnheader", { name: "Efectiva (MW)", exact: true }),
  ).toBeVisible();
  await dialog
    .getByLabel("Valor del intervalo 1 (MW)", { exact: true })
    .fill("9");
  await dialog.getByLabel("Motivo del cambio").fill("Corrección comprobada");
  await dialog.getByLabel("Confirmo el alcance de esta edición").check();
  await page.setViewportSize({ width: 1440, height: 900 });
  await dialog.screenshot({
    path: testInfo.outputPath("capas-reales-1440.png"),
  });
  await dialog.getByRole("button", { name: /Guardar cambios en/ }).click();
  await expect(dialog).not.toBeVisible();
  await expect(panel.locator("tbody tr").first()).toContainText("9");
  await page.reload();
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  await panel
    .getByRole("button", { name: "Editar entrada", exact: true })
    .click();
  await expect(
    dialog.getByLabel("Valor del intervalo 1 (MW)", { exact: true }),
  ).toHaveValue("9");
  await expect(
    dialog.locator("tbody tr").first().getByRole("cell").nth(1),
  ).toHaveText("10");
  await dialog
    .getByRole("button", {
      name: "Retirar ajuste del intervalo 1",
      exact: true,
    })
    .click();
  await dialog.getByLabel("Motivo del cambio").fill("Restaurar fuente vigente");
  await dialog.getByLabel("Confirmo el alcance de esta edición").check();
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.screenshot({
    path: testInfo.outputPath("capas-reales-390.png"),
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await dialog.getByRole("button", { name: /Guardar cambios en/ }).click();
  await expect(dialog).not.toBeVisible();
  await expect(panel.locator("tbody tr").first()).toContainText("10");
});

test("completa un intervalo sin medición y protege los cambios pendientes", async ({
  page,
}) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?case_name=Medicion%20ausente",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page
    .getByLabel("Fin de ejecución (exclusivo)", { exact: true })
    .fill("2026-10-20T03:00");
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
  const field = dialog.getByLabel("Valor del intervalo 3 (MW)", {
    exact: true,
  });
  await expect(field).toBeVisible();
  await expect(
    dialog.locator("tbody tr").last().getByRole("cell").nth(1),
  ).toHaveText("—");
  await field.fill("0");
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByText("Hay cambios sin guardar.", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Seguir editando" }).click();
  await field.fill("");
  await expect(
    dialog.getByRole("button", { name: /Guardar cambios en/ }),
  ).toBeDisabled();
  await field.fill("0");
  await dialog.getByLabel("Motivo del cambio").fill("Completar medición");
  await dialog.getByLabel("Confirmo el alcance de esta edición").check();
  await dialog.getByRole("button", { name: /Guardar cambios en/ }).click();
  await expect(dialog).not.toBeVisible();
  await expect(panel.locator("tbody tr").last()).toContainText("0");
});
