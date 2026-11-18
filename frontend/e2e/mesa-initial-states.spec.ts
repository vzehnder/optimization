import { expect, test } from "@playwright/test";

test.use({ actionTimeout: 15000 });

test("vincula una medición real y ejecuta el volumen corregido desde la preparación hidráulica", async ({
  page,
}) => {
  test.setTimeout(300000);
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?hydraulic_execution=true&initial_states=true&case_name=VolumenInicial",
    )
  ).json();
  const root = `/api/scenarios/${fixture.scenario.id}/mesa`;
  const variantPath = `${root}/variants/${fixture.variant.id}`;
  const variant = await (
    await page.request.get(`${variantPath}?case_id=${fixture.case.id}`)
  ).json();
  const token = await (await page.request.get("/api/auth/csrf")).json();
  expect(
    (
      await page.request.put(variantPath, {
        headers: { "X-CSRF-Token": token.csrf_token },
        data: {
          case_id: fixture.case.id,
          expected_revision_id: variant.revision.id,
          base_scenario_version_id: fixture.version.id,
          parameters: { objective: "energy" },
        },
      })
    ).ok(),
  ).toBe(true);
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page.getByRole("button", { name: "Editar estados iniciales" }).click();
  const dialog = page.getByRole("dialog", { name: "Estados iniciales reales" });
  await dialog
    .getByLabel("Medición real de estado")
    .selectOption(String(fixture.state_source.signal_ids.state));
  await dialog
    .getByLabel("Convención de la medición")
    .selectOption("period_start");
  await dialog.getByRole("button", { name: "Guardar medición" }).click();
  await expect(
    dialog.getByRole("cell", {
      name: "10 hm³ · Medición original",
      exact: true,
    }),
  ).toBeVisible();
  await dialog.getByLabel("Ajuste manual (hm³)").fill("9");
  await dialog.getByLabel("Motivo").fill("Volumen verificado en terreno");
  await dialog
    .getByRole("button", { name: "Guardar ajuste", exact: true })
    .click();
  await expect(
    dialog.getByRole("cell", { name: "9 hm³ · Ajuste manual", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
  await page
    .getByRole("button", { name: "Validar red hidráulica", exact: true })
    .click();
  const execute = page.getByRole("button", {
    name: "Ejecutar red hidráulica",
    exact: true,
  });
  await expect(execute).toBeEnabled({ timeout: 90000 });
  await execute.click();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              `${root}/hydraulic-execution?case_id=${fixture.case.id}&variant_id=${fixture.variant.id}`,
            )
          ).json()
        ).run?.status,
      { timeout: 180000, intervals: [1000] },
    )
    .toBe("succeeded");
  const run = (
    await (
      await page.request.get(
        `${root}/hydraulic-execution?case_id=${fixture.case.id}&variant_id=${fixture.variant.id}`,
      )
    ).json()
  ).run;
  const snapshot = (
    await (
      await page.request.get(
        `/api/scenario-versions/${run.scenario_version_id}`,
      )
    ).json()
  ).scenario_version;
  expect(
    snapshot.system_case_json.hydraulic_network.nodes.find(
      (n: { type: string }) => n.type === "reservoir",
    ).reservoir.initial_storage_hm3,
  ).toBe(9);
  expect(snapshot.generation_metadata.initial_states[0].provenance).toBe(
    "manual",
  );
});

test("corrige el estado inicial puntual y conserva el borrador y la ausencia en otro inicio", async ({
  page,
}) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&initial_states=true&case_name=EstadoInicial",
    )
  ).json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page.getByRole("button", { name: "Editar estados iniciales" }).click();
  const dialog = page.getByRole("dialog", { name: "Estados iniciales reales" });
  await expect(
    dialog.getByText("Heredado: 4 MWh", { exact: true }),
  ).toBeVisible();
  await dialog.getByLabel("Ajuste manual (MWh)").fill("2");
  await dialog.getByLabel("Motivo").fill("Lectura confirmada al inicio");
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByText("Hay cambios sin guardar.", { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Seguir editando", exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "Guardar ajuste", exact: true })
    .click();
  await expect(
    dialog.getByRole("cell", { name: "2 MWh · Ajuste manual", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cerrar", exact: true }).click();
  await page.reload();
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await expect(
    page.getByText("battery_1: 2 MWh · Ajuste manual", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Inicio de ejecución", { exact: true })
    .fill("2026-10-20T01:00");
  await expect(
    page.getByText(/Falta estado inicial real: battery_1/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Ejecutar caso eléctrico" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Editar estados iniciales" }).click();
  await dialog.getByLabel("Ajuste manual (MWh)").fill("0");
  await dialog.getByLabel("Motivo").fill("Estado agotado a la una");
  await dialog
    .getByRole("button", { name: "Guardar ajuste", exact: true })
    .click();
  await expect(
    dialog.getByRole("cell", { name: "0 MWh · Ajuste manual", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: "../docs/mesa_optimizacion/modos_produccion_analisis/evidencia/MESA-MOD-004-estados-1440.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: "../docs/mesa_optimizacion/modos_produccion_analisis/evidencia/MESA-MOD-004-estados-390.png",
  });
});
