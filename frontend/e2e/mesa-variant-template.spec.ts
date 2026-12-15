import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as XLSX from "xlsx";

async function openHydraulicTemplate(page: Page, withRun = false) {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      `/api/auth/mesa-fixture?hydraulic=true&case_name=Caudales&with_run=${withRun}&market_prices=${withRun}`,
    )
  ).json();
  const { revision, nodes, reaches } = fixture.diagram;
  reaches[0].minimum_flow_series = {
    version_label: "v1",
    points: [0, 1].map((hour) => ({
      timestamp: `2026-10-20T0${hour}:00:00Z`,
      duration_hours: 1,
      value_m3s: 5,
    })),
  };
  const token = await (await page.request.get("/api/auth/csrf")).json();
  const saved = await page.request.put(
    `/api/scenarios/${fixture.scenario.id}/hydraulic-diagram`,
    {
      data: { revision, nodes, reaches },
      headers: { "X-CSRF-Token": token.csrf_token },
    },
  );
  expect(saved.ok(), await saved.text()).toBeTruthy();
  await page.goto(`/react/scenarios/${fixture.scenario.id}?section=data`);
  const excel = page.getByRole("button", { name: "Variantes por Excel" });
  await excel.click();
  const form = page.getByRole("form", { name: "Plantilla de variante" });
  async function download(minutes: number) {
    await form.getByLabel("Fecha de inicio").fill("2026-10-20");
    await form.getByLabel("Fecha de término").fill("2026-10-20");
    await form.getByLabel("Resolución (minutos)").fill(String(minutes));
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page
        .waitForResponse((r) => r.url().includes("/excel-template/download?"))
        .then(async (r) => {
          expect(r.status(), r.ok() ? undefined : await r.text()).toBe(200);
        }),
      form.getByRole("button", { name: "Descargar plantilla" }).click(),
    ]);
    return XLSX.read(await readFile((await file.path())!));
  }
  async function importAndSelect(source: XLSX.WorkBook, name: string) {
    const upload = page.getByRole("form", {
      name: "Importar variante de análisis",
    });
    await upload.getByLabel("Nombre de la variante").fill(name);
    await upload.getByLabel("Archivo Excel").setInputFiles({
      name: "aportes.xlsx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: XLSX.write(source, { type: "buffer", bookType: "xlsx" }),
    });
    await upload
      .getByRole("button", { name: "Crear variante de análisis" })
      .click();
    await expect(
      page.getByRole("heading", {
        name: `Variante de entrada: ${name}`,
      }),
    ).toBeVisible();
    await page.reload();
    await excel.click();
    await form
      .getByLabel("Tipo de plantilla")
      .selectOption({ label: "Copiar desde una variante del escenario" });
    await form.getByLabel("Variante de origen").selectOption({ label: name });
  }
  return { fixture, form, download, importAndSelect };
}

async function addPlantTable(
  page: Page,
  fixture: { scenario: { id: number }; case: { id: number } },
  title: string,
  series: string,
) {
  const variant = await page.getByLabel("Variante activa").inputValue();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${variant}`,
  );
  await page
    .getByRole("button", { name: "Agregar vista", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Configurar vista" });
  const plant = dialog.getByRole("option").filter({ hasText: " · plant_1 ·" });
  await dialog
    .getByLabel("Componente")
    .selectOption({ label: (await plant.textContent())! });
  await dialog.getByLabel("Título").fill(title);
  await dialog.getByLabel(series, { exact: true }).check();
  await dialog.getByLabel("Presentación").selectOption("table");
  await dialog.getByRole("button", { name: "Aplicar", exact: true }).click();
  return page.getByRole("region", {
    name: `Central · ${title}`,
    exact: true,
  });
}

test("permite seleccionar el CMg de una planta aunque su Excel omita el precio", async ({
  page,
}) => {
  const { fixture, download, importAndSelect } =
    await openHydraulicTemplate(page);
  const book = await download(60);
  expect(book.Sheets["Precio"]).toBeUndefined();
  await importAndSelect(book, "Generación sin precios");
  const panel = await addPlantTable(
    page,
    fixture,
    "CMg de mi planta",
    "CMg · USD/MWh",
  );
  await expect(panel.getByRole("columnheader", { name: /CMg/ })).toContainText(
    "Esta planta no tiene una serie de CMg",
  );
  await page.getByRole("button", { name: "Guardar mesa", exact: true }).click();
  await expect(page.getByText("Mesa guardada", { exact: true })).toBeVisible();
  await page.reload();
  await expect(panel.getByRole("columnheader", { name: /CMg/ })).toBeVisible();
});

test("edita la generación real desde la tabla y recupera el valor importado", async ({
  page,
}) => {
  const { fixture, download, importAndSelect } = await openHydraulicTemplate(
    page,
    true,
  );
  const book = await download(60);
  XLSX.utils.sheet_add_aoa(book.Sheets["Generación real"], [[4.5]], {
    origin: "B2",
  });
  await importAndSelect(book, "Mediciones de planta");
  const panel = await addPlantTable(
    page,
    fixture,
    "Vista Gen",
    "Generación real · MW",
  );
  await page.getByRole("button", { name: "Guardar mesa", exact: true }).click();
  await expect(page.getByText("Mesa guardada", { exact: true })).toBeVisible();
  const edit = panel.getByRole("button", {
    name: "Editar medición de Generación real",
  });
  await expect(edit).toBeVisible();
  await page
    .getByLabel("Resultados de ejecución")
    .selectOption(String(fixture.run.id));
  await expect(page).toHaveURL(new RegExp(`[?&]run=${fixture.run.id}(?:&|$)`));
  await edit.click();
  const cells = panel.getByRole("textbox", {
    name: /Ajuste manual · Generación real/,
  });
  const save = panel.getByRole("button", { name: "Guardar cambios" });
  await cells.first().fill("0");
  await cells.nth(1).fill("-1");
  await save.click();
  await expect(
    panel.getByRole("status").filter({ hasText: /mayor o igual a cero/ }),
  ).toBeVisible();
  await cells.nth(1).fill("2,75");
  await save.click();
  await expect(panel.getByText("Cambios guardados.")).toBeVisible();

  await page.reload();
  await edit.click();
  await expect(cells.first()).toHaveValue("0");
  await expect(cells.nth(1)).toHaveValue("2.75");
  const first = panel
    .getByRole("table", { name: "Generación real · MW", exact: true })
    .getByRole("row")
    .nth(1)
    .getByRole("cell");
  await expect(first.nth(1)).toHaveText("0");
  await expect(first.nth(2)).toHaveText("4.5");
  await cells.first().fill("");
  await save.click();
  await expect(first.nth(1)).toHaveText("4.5");
});

test("grafica los ingresos acumulados reales y simulados de la planta con el CMg de la corrida", async ({
  page,
}) => {
  const { fixture, form, download, importAndSelect } =
    await openHydraulicTemplate(page, true);
  await form.getByRole("checkbox", { name: /CMg.*plant_1/ }).check();
  const book = await download(60);
  XLSX.utils.sheet_add_aoa(book.Sheets.Precio, [[100], [100]], {
    origin: "B2",
  });
  XLSX.utils.sheet_add_aoa(book.Sheets["Generación real"], [[4], [2]], {
    origin: "B2",
  });
  await importAndSelect(book, "Ingresos de planta");
  const panel = await addPlantTable(
    page,
    fixture,
    "Ingresos de planta",
    "Ingresos acumulados · generación real · USD",
  );
  await page
    .getByRole("button", { name: "Configurar Ingresos de planta" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Configurar vista" });
  await dialog
    .getByLabel("Ingresos acumulados · generación simulada · USD", {
      exact: true,
    })
    .check();
  await dialog.getByLabel("Presentación").selectOption("chart");
  await dialog.getByRole("button", { name: "Aplicar", exact: true }).click();
  await page.getByRole("button", { name: "Guardar mesa", exact: true }).click();
  await expect(page.getByText("Mesa guardada", { exact: true })).toBeVisible();
  await page
    .getByLabel("Resultados de ejecución")
    .selectOption(String(fixture.run.id));
  await page.reload();
  const chart = panel.locator(".mesa-chart");
  for (const [kind, first, last] of [
    ["real", -80, 80],
    ["simulada", -60, 420],
  ] as const) {
    const values = chart.locator("desc");
    await expect(values).toContainText(
      new RegExp(`generación ${kind}[^;]*: ${first} USD`),
    );
    await expect(values).toContainText(
      new RegExp(`generación ${kind}[^;]*: ${last} USD`),
    );
  }
});

test("edita el CMg de la variante junto al precio de la corrida seleccionada", async ({
  page,
}) => {
  const { fixture, form, download, importAndSelect } =
    await openHydraulicTemplate(page, true);
  await form.getByRole("checkbox", { name: /CMg.*plant_1/ }).check();
  const book = await download(60);
  XLSX.utils.sheet_add_aoa(book.Sheets.Precio, [[32], [16]], { origin: "B2" });
  await importAndSelect(book, "Precios de planta");
  const panel = await addPlantTable(
    page,
    fixture,
    "Vista Gen",
    "CMg · USD/MWh",
  );
  await page.getByRole("button", { name: "Guardar mesa", exact: true }).click();
  await expect(page.getByText("Mesa guardada", { exact: true })).toBeVisible();
  await page
    .getByLabel("Resultados de ejecución")
    .selectOption(String(fixture.run.id));
  const frozen = panel.getByRole("columnheader", { name: /CMg de la corrida/ });
  await expect(frozen).toContainText("Solo lectura");
  const edit = panel.getByRole("button", { name: "Editar CMg", exact: true });
  await edit.click();
  const changes = panel.getByRole("textbox", {
    name: /Ajuste manual · CMg de la variante/,
  });
  await changes.first().fill("-5");
  await changes.nth(1).fill("0");
  await panel.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(panel.getByText("Cambios guardados.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Resultados de ejecución")).toHaveValue(
    String(fixture.run.id),
  );
  await edit.click();
  await expect(changes.first()).toHaveValue("-5");
  await expect(changes.nth(1)).toHaveValue("0");
  const firstRow = panel
    .getByRole("table", { name: /CMg de la variante/ })
    .getByRole("row")
    .nth(1);
  await expect(
    firstRow.getByRole("cell", { name: "32", exact: true }),
  ).toBeVisible();
  await expect(
    firstRow.getByRole("cell", { name: "-20", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Después", exact: true }).click();
  await expect(
    panel.getByRole("table", { name: "Costo marginal · USD/MWh" }),
  ).toContainText("-20");
  await expect(edit).toHaveCount(0);
});

test("reimporta los originales en la variante activa", async ({ page }) => {
  const { fixture, download, importAndSelect } =
    await openHydraulicTemplate(page);
  const book = await download(60);
  XLSX.utils.sheet_add_aoa(book.Sheets["Aporte natural"], [[2]], {
    origin: "B2",
  });
  await importAndSelect(book, "Serie para actualizar");
  const variantId = await page.getByLabel("Variante activa").inputValue();
  const upload = page.getByRole("form", {
    name: "Importar variante de análisis",
  });
  await upload.getByLabel("Destino del archivo").selectOption("replace");
  XLSX.utils.sheet_add_aoa(book.Sheets["Aporte natural"], [[7]], {
    origin: "B2",
  });
  await upload.getByLabel("Archivo Excel").setInputFiles({
    name: "actualizada.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
  });
  await upload.getByRole("button", { name: "Actualizar originales" }).click();
  await expect(upload.getByRole("status")).toContainText(
    "Originales actualizados",
  );
  await expect(page.getByLabel("Variante activa")).toHaveValue(variantId);
  const data = await (
    await page.request.get(
      `/api/scenarios/${fixture.scenario.id}/mesa?case_id=${fixture.case.id}&variant_id=${variantId}`,
    )
  ).json();
  const reservoir = data.components.find(
    (c: { entity_id: string }) => c.entity_id === "reservoir",
  );
  expect(reservoir.series.real_layer_rows[0].original).toBe(7);
});

test("actualiza solo el CMg elegido desde una plantilla parcial", async ({
  page,
}) => {
  const { form, download, importAndSelect } = await openHydraulicTemplate(page);
  const original = await download(60);
  XLSX.utils.sheet_add_aoa(original.Sheets["Aporte natural"], [[7]], {
    origin: "B2",
  });
  await importAndSelect(original, "Análisis horario");
  const variantId = await page.getByLabel("Variante activa").inputValue();
  await form.getByRole("button", { name: "Desmarcar todas" }).click();
  const submit = form.getByRole("button", { name: "Descargar plantilla" });
  await expect(submit).toBeDisabled();
  await form.getByRole("checkbox", { name: /CMg.*plant_1/ }).check();
  await expect(form.getByLabel("Resolución (minutos)")).toHaveValue("60");
  await expect(form.getByLabel("Resolución (minutos)")).not.toBeEditable();
  await form.getByLabel("Fecha de inicio").fill("2026-10-20");
  await form.getByLabel("Fecha de término").fill("2026-10-20");
  const file = page.waitForEvent("download");
  await submit.click();
  const book = XLSX.read(await readFile((await (await file).path())!));
  expect(book.SheetNames).toEqual(["Referencia", "Precio"]);
  XLSX.utils.sheet_add_aoa(book.Sheets.Precio, [[0], [47]], { origin: "B2" });
  const upload = page.getByRole("form", {
    name: "Importar variante de análisis",
  });
  await upload.getByLabel("Destino del archivo").selectOption("replace");
  await upload.getByLabel("Archivo Excel").setInputFiles({
    name: "cmg.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
  });
  await upload.getByRole("button", { name: "Actualizar originales" }).click();
  await expect(upload.getByRole("status")).toContainText(
    "Originales actualizados",
  );
  await expect(page.getByLabel("Variante activa")).toHaveValue(variantId);
  await form.getByRole("button", { name: "Seleccionar todas" }).click();
  const full = await download(60);
  expect(full.Sheets["Precio"].B2.v).toBe(0);
  expect(full.Sheets["Precio"].B3.v).toBe(47);
  expect(full.Sheets["Aporte natural"].B2.v).toBe(7);
});

test("revisa el Excel y ejecuta su red hidráulica desde Datos", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const { fixture, download, importAndSelect } =
    await openHydraulicTemplate(page);
  const book = await download(60);
  XLSX.utils.sheet_add_aoa(book.Sheets["Aporte natural"], [[0], [8]], {
    origin: "B2",
  });
  XLSX.utils.sheet_add_aoa(book.Sheets["Caudal mínimo"], [[0], [0]], {
    origin: "B2",
  });
  XLSX.utils.sheet_add_aoa(book.Sheets["Cota de embalse"], [[710]], {
    origin: "B2",
  });
  await importAndSelect(book, "Excel para ejecutar");
  const variantId = Number(
    await page.getByLabel("Variante activa").inputValue(),
  );
  await expect(
    page.getByText("Fuentes del Excel importadas · 24 intervalos"),
  ).toBeVisible();
  await expect(page.getByText(/falta vincular/i)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Confirmar fuentes" }),
  ).toHaveCount(0);
  const review = page.getByRole("button", { name: "Revisar preparación" });
  const run = page.getByRole("button", {
    name: "Ejecutar variante",
    exact: true,
  });
  await review.click();
  await expect(
    page.getByRole("alert").filter({ hasText: /intervalo|vacía|falta/i }),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  await page
    .getByLabel("Fin del período", { exact: true })
    .fill("2026-10-20T02:00");
  const validated = page.waitForResponse(
    (response) => response.url().endsWith("/hydraulic-execution/preview"),
    { timeout: 90_000 },
  );
  await review.click();
  const preview = await validated;
  expect(preview.ok(), await preview.text()).toBeTruthy();
  await expect(run).toBeEnabled();
  await page
    .getByLabel("Fin del período", { exact: true })
    .fill("2026-10-20T01:00");
  await expect(run).toBeDisabled();
  await review.click();
  await run.click({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/react\/runs\/\d+$/, { timeout: 90_000 });
  const runs = (
    await (
      await page.request.get(`/api/scenarios/${fixture.scenario.id}/runs`)
    ).json()
  ).runs;
  const created = runs.filter(
    (r: { materialized_lineage?: { input_variant?: { id: number } } }) =>
      r.materialized_lineage?.input_variant?.id === variantId,
  );
  expect(created).toHaveLength(1);
  const snapshot = (
    await (
      await page.request.get(
        `/api/scenario-versions/${created[0].scenario_version_id}`,
      )
    ).json()
  ).scenario_version;
  expect(snapshot.system_case_json.time_series).toHaveLength(1);
  expect(
    snapshot.system_case_json.time_series[0].natural_inflow_m3s.reservoir,
  ).toBe(0);
});

test("convierte los caudales y estados de una variante de 20 minutos desde Datos", async ({
  page,
}) => {
  const { fixture, form, download, importAndSelect } =
    await openHydraulicTemplate(page);
  const source = await download(20);
  const sheet = "Aporte natural";
  expect(source.Sheets[sheet].A26.v).toContain("T08:00:");
  const flows = [10, 40, 70, 0, null, 0, 30, 0, 0];
  const level = "Cota de embalse";
  const minimum = "Caudal mínimo";
  XLSX.utils.sheet_add_aoa(
    source.Sheets[level],
    [[700], [712], [718], [], [709]],
    {
      origin: "B26",
    },
  );
  XLSX.utils.sheet_add_aoa(
    source.Sheets[minimum],
    [[5], [8], [5], [0], [0], [], [0], [0], [11]],
    { origin: "B26" },
  );
  XLSX.utils.sheet_add_aoa(
    source.Sheets[sheet],
    flows.map((v) => [v]),
    { origin: "B26" },
  );
  await importAndSelect(source, "Aportes cada 20 minutos");

  function morningFlows(book: XLSX.WorkBook, name = sheet) {
    const ws = book.Sheets[name];
    expect(ws.B1.v).toContain("(m3/s)");
    return XLSX.utils
      .sheet_to_json<[string, number | null]>(ws, { header: 1, defval: null })
      .filter(([at]) => /T(08|09|10):/.test(at))
      .map(([, value]) => value);
  }
  const grouped = await download(30);
  expect(grouped.SheetNames).not.toContain("Volumen calculado");
  expect(grouped.SheetNames).not.toContain("Curvas de embalse");
  expect(grouped.Sheets[level].B18).toMatchObject({ t: "n", v: 700 });
  expect(grouped.Sheets[level].B19).toMatchObject({ t: "n", v: 715 });
  expect(grouped.Sheets[level].B20).toBeUndefined();
  expect(grouped.Sheets[level].B21).toBeUndefined();
  expect(morningFlows(grouped)).toEqual([20, 60, null, null, 20, 0]);
  expect(morningFlows(grouped, minimum)).toEqual([8, 8, 0, null, 0, 11]);
  expect(grouped.Sheets[sheet].B18.t).toBe("n");
  expect(grouped.Sheets[sheet].B18.f).toBeUndefined();
  const quarters = await download(15);
  expect(morningFlows(quarters, minimum)).toEqual([
    5,
    8,
    8,
    5,
    0,
    0,
    null,
    null,
    0,
    0,
    11,
    11,
  ]);
  expect(morningFlows(quarters)).toEqual([
    10,
    30,
    50,
    70,
    0,
    null,
    null,
    0,
    30,
    10,
    0,
    0,
  ]);
  expect(morningFlows(await download(20))).toEqual(flows);
  const sourceId = await form.getByLabel("Variante de origen").inputValue();
  const saved = await page.request.get(
    `/api/scenarios/${fixture.scenario.id}/mesa/variants/${sourceId}`,
    {
      params: { case_id: fixture.case.id },
    },
  );
  expect(
    (await saved.json()).revision.configuration.excel_inputs.resolution_minutes,
  ).toBe(20);
});

test("interpola la cota horaria y conserva el mínimo más alto de los cuatro cuartos", async ({
  page,
}) => {
  const { download, importAndSelect } = await openHydraulicTemplate(page);
  const hourly = await download(60);
  const elevation = "Cota de embalse";
  const actual = "Generación real";
  const minimum = "Caudal mínimo";
  expect(hourly.Sheets[actual].B1.v).toContain("opcional");
  expect(hourly.Sheets[elevation].B1.v).toContain("opcional");
  XLSX.utils.sheet_add_aoa(hourly.Sheets[actual], [[0], [2.5]], {
    origin: "B10",
  });
  expect(hourly.Sheets[elevation].A10.v).toContain("T08:00:");
  XLSX.utils.sheet_add_aoa(
    hourly.Sheets[elevation],
    [[700], [702], [], [708]],
    { origin: "B10" },
  );
  await importAndSelect(hourly, "Cotas horarias");
  const quarters = await download(15);
  expect(quarters.Sheets[actual].B34.v).toBe(0);
  expect(quarters.Sheets[actual].B38.v).toBe(2.5);
  expect(quarters.Sheets[actual].B42).toBeUndefined();
  const levels = quarters.Sheets[elevation];
  expect(levels.B1.v).toContain("(m)");
  expect(levels.A34.v).toContain("T08:00:");
  expect([
    levels.B34.v,
    levels.B35.v,
    levels.B36.v,
    levels.B37.v,
    levels.B38.v,
  ]).toEqual([700, 700.5, 701, 701.5, 702]);
  expect(levels.B35.t).toBe("n");
  expect(levels.B35.f).toBeUndefined();
  expect(levels.B33).toBeUndefined();
  expect(levels.B39).toBeUndefined();
  expect(levels.B45).toBeUndefined();
  expect(levels.B46.v).toBe(708);
  expect(levels.B47).toBeUndefined();
  XLSX.utils.sheet_add_aoa(
    quarters.Sheets[minimum],
    [[5], [5], [8], [5], [11], [5], [5], [5]],
    { origin: "B34" },
  );
  await importAndSelect(quarters, "Mínimos por cuarto de hora");
  const grouped = await download(60);
  expect(grouped.Sheets[elevation].B10).toMatchObject({ t: "n", v: 700 });
  expect(grouped.Sheets[minimum].B10).toMatchObject({ t: "n", v: 8 });
  expect(grouped.Sheets[minimum].B11).toMatchObject({ t: "n", v: 11 });
});

test("precarga enero desde otra variante sin cambiar la variante activa", async ({
  page,
}) => {
  test.setTimeout(120000);
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&case_name=Precarga",
    )
  ).json();
  const variants = `/api/scenarios/${fixture.scenario.id}/case/variants`;
  const path = `${variants}/${fixture.variant.id}/excel-template`;
  const context = await (await page.request.get(path)).json();
  const annual = await page.request.get(path + "/download", {
    params: {
      revision_id: context.revision_id,
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      resolution_minutes: 60,
    },
  });
  expect(annual.ok()).toBeTruthy();
  const source = XLSX.read(await annual.body());
  XLSX.utils.sheet_add_aoa(source.Sheets.Demanda, [[0], [17]], {
    origin: "B2",
  });
  XLSX.utils.sheet_add_aoa(source.Sheets["Precio de compra"], [[-12.5]], {
    origin: "B3",
  });
  // El 1 de febrero y el 20 de octubre también tienen datos en el origen anual.
  XLSX.utils.sheet_add_aoa(source.Sheets.Demanda, [[31]], { origin: "B746" });
  const october = XLSX.utils
    .sheet_to_json<string[]>(source.Sheets.Demanda, { header: 1 })
    .findIndex(([at]) => at.startsWith("2026-10-20T00:00"));
  expect(october).toBeGreaterThan(0);
  XLSX.utils.sheet_add_aoa(source.Sheets.Demanda, [[28]], {
    origin: { r: october, c: 1 },
  });
  const token = await (await page.request.get("/api/auth/csrf")).json();
  const imported = await page.request.post(variants + "/import-excel", {
    headers: {
      "Idempotency-Key": "annual-source",
      "X-CSRF-Token": token.csrf_token,
    },
    multipart: {
      display_name: "Origen anual",
      file: {
        name: "anual.xlsx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: XLSX.write(source, { bookType: "xlsx", type: "buffer" }),
      },
    },
  });
  expect(imported.status(), await imported.text()).toBe(201);
  const origin = await imported.json();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}?section=data&variant=${fixture.variant.id}`,
  );
  await page.getByRole("button", { name: "Variantes por Excel" }).click();
  const form = page.getByRole("form", { name: "Plantilla de variante" });
  const mode = form.getByLabel("Tipo de plantilla");
  await expect(
    mode.getByRole("option", {
      name: "Copiar desde una variante del escenario",
    }),
  ).toHaveCount(1);
  await mode.selectOption({ label: "Copiar desde una variante del escenario" });
  await form
    .getByLabel("Variante de origen")
    .selectOption({ label: "Origen anual" });
  await expect(page.getByLabel("Variante activa")).toHaveValue(
    String(fixture.variant.id),
  );
  await expect(form).toContainText(`Revisión #${origin.revision_id}`);
  await form.getByLabel("Fecha de inicio").fill("2026-01-01");
  await form.getByLabel("Fecha de término").fill("2026-01-31");
  async function download() {
    const downloading = page.waitForEvent("download");
    await form.getByRole("button", { name: "Descargar plantilla" }).click();
    return XLSX.read(await readFile((await (await downloading).path())!));
  }
  const book = await download();
  expect(book.Sheets.Referencia.B3.v).toBe(origin.variant_id);
  expect(book.Sheets.Referencia.B5.v).toBe(origin.revision_id);
  const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets.Demanda, {
    header: 1,
  });
  expect(rows).toHaveLength(745);
  expect(rows.slice(1, 4)).toEqual([
    ["2026-01-01T00:00:00-03:00", 0],
    ["2026-01-01T01:00:00-03:00", 17],
    ["2026-01-01T02:00:00-03:00"],
  ]);
  expect(rows.at(-1)).toEqual(["2026-01-31T23:00:00-03:00"]);
  expect(book.Sheets["Precio de compra"].B3).toMatchObject({
    t: "n",
    v: -12.5,
  });
  await mode.selectOption({ label: "Plantilla limpia" });
  const clean = await download();
  expect(clean.Sheets.Referencia.B3.v).toBe(fixture.variant.id);
  for (const sheet of book.SheetNames.filter((s) => s !== "Referencia")) {
    const cleanRows = XLSX.utils.sheet_to_json<unknown[]>(clean.Sheets[sheet], {
      header: 1,
    });
    expect(cleanRows[0]).toEqual(
      XLSX.utils.sheet_to_json(book.Sheets[sheet], { header: 1 })[0],
    );
    expect(cleanRows.slice(1).every((row) => row.length === 1)).toBe(true);
  }
  await mode.selectOption({ label: "Copiar desde una variante del escenario" });
  await form.getByLabel("Fecha de término").fill("2026-10-20");
  await form.getByLabel("Fecha de inicio").fill("2026-10-20");
  expect((await download()).Sheets.Demanda.B2.v).toBe(28);
  await form
    .getByLabel("Variante de origen")
    .selectOption(String(fixture.variant.id));
  expect((await download()).Sheets.Demanda.B2.v).toBe(10);
});

test("descarga desde Datos la plantilla limpia de la variante inicial", async ({
  page,
}) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&case_name=Planilla",
    )
  ).json();
  await page.goto(`/react/scenarios/${fixture.scenario.id}?section=data`);
  await page
    .getByText("Variantes por Excel", { exact: true })
    .click({ timeout: 7000 });
  const form = page.getByRole("form", { name: "Plantilla de variante" });
  await expect(form).toContainText("Planilla");
  await expect(form).toContainText(fixture.variant.display_name);
  await expect(form).toContainText("America/Santiago");
  await form
    .getByLabel("Tipo de plantilla")
    .selectOption({ label: "Plantilla limpia" });
  await form.getByLabel("Fecha de inicio").fill("2026-10-20");
  await form.getByLabel("Fecha de término").fill("2026-10-19");
  await expect(form.getByRole("alert")).toContainText("fecha de término");
  await expect(
    form.getByRole("button", { name: "Descargar plantilla" }),
  ).toBeDisabled();
  await form.getByLabel("Fecha de término").fill("2026-10-20");
  await form.getByLabel("Resolución (minutos)").fill("17");
  await form.getByRole("button", { name: "Descargar plantilla" }).click();
  await expect(form.getByRole("alert")).toContainText("pasos completos");
  await form.getByLabel("Resolución (minutos)").fill("15");
  const downloading = page.waitForEvent("download");
  await form.getByRole("button", { name: "Descargar plantilla" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const book = XLSX.read(await readFile((await download.path())!));
  for (const [sheet, component, unit] of [
    ["Demanda", "Demanda Norte", "MW"],
    ["Potencia disponible", "Solar Norte", "MW"],
    ["Precio de compra", "grid_1", "USD/MWh"],
    ["Precio de venta", "grid_1", "USD/MWh"],
    ["Energía almacenada", "battery_1", "MWh"],
  ]) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[sheet], {
      header: 1,
    });
    expect(rows[0][1]).toContain(component);
    expect(rows[0][1]).toContain(unit);
    expect(rows.slice(1)).toHaveLength(96);
    expect(rows[1]).toEqual(["2026-10-20T00:00:00-03:00"]);
    expect(rows[96]).toEqual(["2026-10-20T23:45:00-03:00"]);
    expect(rows.slice(1).every((row) => row.length === 1)).toBe(true);
  }
});

test("sube la plantilla corregida y reabre sus valores y vacíos en la mesa", async ({
  page,
}) => {
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&case_name=Importación",
    )
  ).json();
  await page.goto(`/react/scenarios/${fixture.scenario.id}?section=data`);
  await page
    .getByLabel("Variante activa", { exact: true })
    .selectOption(String(fixture.variant.id));
  const excel = page.getByRole("button", { name: "Variantes por Excel" });
  await excel.click();
  const form = page.getByRole("form", { name: "Plantilla de variante" });
  await form.getByLabel("Fecha de inicio").fill("2026-10-20");
  await form.getByLabel("Fecha de término").fill("2026-10-20");
  const downloading = page.waitForEvent("download");
  await form.getByRole("button", { name: "Descargar plantilla" }).click();
  const book = XLSX.read(await readFile((await (await downloading).path())!));
  XLSX.utils.sheet_add_aoa(book.Sheets["Demanda"], [[0]], { origin: "B2" });
  XLSX.utils.sheet_add_aoa(book.Sheets["Precio de compra"], [[-12.5]], {
    origin: "B4",
  });

  await page.getByText("Gestionar variantes", { exact: true }).click();
  await page
    .getByLabel("Nombre nueva variante", { exact: true })
    .fill("Otra referencia");
  await page.getByRole("button", { name: "Clonar variante activa" }).click();
  await expect(
    page.getByRole("heading", { name: "Variante de entrada: Otra referencia" }),
  ).toBeVisible();
  await excel.click();
  const upload = page.getByRole("form", {
    name: "Importar variante de análisis",
  });
  await expect(upload).toBeVisible();
  await upload.getByLabel("Nombre de la variante").fill("Planilla ajustada");
  const secondSheet = book.SheetNames.filter((s) => s !== "Referencia")[1];
  const file = () => ({
    name: "ajustada.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
  });
  XLSX.utils.sheet_add_aoa(book.Sheets[secondSheet], [["inválido"]], {
    origin: "B5",
  });
  await upload.getByLabel("Archivo Excel").setInputFiles(file());
  await upload
    .getByRole("button", { name: "Crear variante de análisis" })
    .click();
  await expect(upload.getByRole("alert")).toContainText(`${secondSheet}!B5`);
  await expect(
    page
      .getByLabel("Variante activa")
      .getByRole("option", { name: "Planilla ajustada" }),
  ).toHaveCount(0);
  delete book.Sheets[secondSheet].B5;
  await upload.getByLabel("Archivo Excel").setInputFiles(file());
  await upload
    .getByRole("button", { name: "Crear variante de análisis" })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Variante de entrada: Planilla ajustada",
    }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Abrir mesa de optimización" }).click();
  const select = page.getByRole("combobox", { name: "Variante de entrada" });
  const panel = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  await select.selectOption(String(fixture.variant.id));
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(
    panel
      .locator(".mesa-series-table tbody tr")
      .first()
      .getByRole("cell")
      .nth(1),
  ).toHaveText(/^10(?:\D|$)/);
  await select.selectOption({ label: "Planilla ajustada" });
  await page.reload();
  await expect(select.locator("option:checked")).toHaveText(
    "Planilla ajustada",
  );
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  const cells = panel.locator(".mesa-series-table tbody tr td:nth-child(2)");
  await expect(cells).toHaveCount(24);
  await expect(cells.nth(0)).toHaveText("0");
  await expect(cells.nth(1)).toHaveText("—");
  async function addPanel(
    entity: string,
    title: string,
    col: number,
    row: number,
  ) {
    await page
      .getByRole("button", {
        name: `Agregar vista en fila ${row}, columna ${col}`,
      })
      .click();
    const dialog = page.getByRole("dialog", { name: "Configurar vista" });
    const option = dialog.getByRole("option").filter({ hasText: entity });
    await dialog
      .getByLabel("Componente")
      .selectOption({ label: (await option.textContent())! });
    await dialog.getByLabel("Título").fill(title);
    await dialog.getByRole("button", { name: "Aplicar" }).click();
  }
  await page.getByRole("button", { name: "Organizar mesa" }).click();
  await addPanel("solar_north", "Solar Norte", 2, 1);
  const solar = page.getByRole("region", {
    name: "Renovable · Solar Norte",
    exact: true,
  });
  await solar.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(
    solar.locator(".mesa-series-table tbody tr td:nth-child(2)"),
  ).toHaveText(Array(24).fill("—"));
  await addPanel("grid_1", "Precio de compra", 1, 2);
  const price = page.getByRole("region", {
    name: "Componente · Precio de compra",
    exact: true,
  });
  await price.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(
    price
      .locator(".mesa-series-table tbody tr")
      .nth(2)
      .getByRole("cell")
      .nth(1),
  ).toHaveText("-12.5");
});

test("ejecuta el lunes importado y localiza el precio del martes antes de crear una corrida", async ({
  page,
}) => {
  test.setTimeout(240000);
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?executable=true&case_name=Semana",
    )
  ).json();
  const scenario = fixture.scenario.id;
  await page.goto("/react/scenarios/" + scenario + "?section=data");
  await page.getByRole("button", { name: "Variantes por Excel" }).click();
  const form = page.getByRole("form", { name: "Plantilla de variante" });
  await form.getByLabel("Fecha de inicio").fill("2026-10-19");
  await form.getByLabel("Fecha de término").fill("2026-10-20");
  const downloading = page.waitForEvent("download");
  await form.getByRole("button", { name: "Descargar plantilla" }).click();
  const book = XLSX.read(await readFile((await (await downloading).path())!));
  for (const [sheet, value] of Object.entries({
    Demanda: 9,
    "Precio de compra": 37,
    "Precio de venta": 4,
    "Potencia disponible": 0,
  })) {
    XLSX.utils.sheet_add_aoa(
      book.Sheets[sheet],
      Array.from({ length: 48 }, () => [value]),
      { origin: "B2" },
    );
  }
  delete book.Sheets["Precio de compra"].B41; // martes a las 15:00
  XLSX.utils.sheet_add_aoa(book.Sheets["Energía almacenada"], [[3]], {
    origin: "B2",
  });
  const upload = page.getByRole("form", {
    name: "Importar variante de análisis",
  });
  await upload.getByLabel("Nombre de la variante").fill("Semana Excel");
  await upload.getByLabel("Archivo Excel").setInputFiles({
    name: "semana.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }),
  });
  const importing = page.waitForResponse((r) =>
    r.url().endsWith("/variants/import-excel"),
  );
  await upload
    .getByRole("button", { name: "Crear variante de análisis" })
    .click();
  const imported = await (await importing).json();
  await expect(
    page.getByRole("heading", { name: "Variante de entrada: Semana Excel" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Abrir mesa de optimización" }).click();
  await page.getByText("Preparar ejecución", { exact: true }).click();
  const end = page.getByLabel("Fin de ejecución (exclusivo)");
  const validate = page.getByRole("button", { name: "Validar preparación" });
  const execute = page.getByRole("button", { name: "Ejecutar caso eléctrico" });
  await validate.click();
  const diagnostic = page
    .getByRole("alert")
    .filter({ hasText: "Precio de compra" });
  for (const detail of [
    "grid_1",
    "2026-10-20T15:00:00-03:00",
    "2026-10-20T16:00:00-03:00",
    "America/Santiago",
  ]) {
    await expect(diagnostic).toContainText(detail);
  }
  await expect(execute).toBeDisabled();
  await expect(
    page.getByLabel("Variante de entrada", { exact: true }),
  ).toHaveValue(String(imported.variant_id));
  const runsUrl = "/api/scenarios/" + scenario + "/runs";
  expect((await (await page.request.get(runsUrl)).json()).runs).toEqual([]);
  await end.fill("2026-10-20T00:00");
  const validating = page.waitForResponse(
    (r) => r.url().endsWith("/execution/preview"),
    { timeout: 90000 },
  );
  await validate.click();
  const preview = await validating;
  expect(preview.status(), await preview.text()).toBe(200);
  await expect(
    page.getByText(/Preparación válida · 24 intervalos/),
  ).toBeVisible();
  const launching = page.waitForResponse(
    (r) => r.url().endsWith("/execution/runs"),
    { timeout: 90000 },
  );
  await execute.click();
  const accepted = await launching;
  expect(accepted.status(), await accepted.text()).toBe(201);
  const run = await accepted.json();
  await expect(
    page.getByRole("button", { name: "Ver resultados en la mesa" }),
  ).toBeVisible({ timeout: 120000 });
  expect(run.variant_id).toBe(imported.variant_id);
  expect(run.variant_revision_id).toBe(imported.revision_id);
  const snapshot = (
    await (
      await page.request.get(
        "/api/scenario-versions/" + run.scenario_version_id,
      )
    ).json()
  ).scenario_version;
  expect(snapshot.scenario_id).toBe(scenario);
  expect(snapshot.generation_metadata.date_range).toEqual({
    start: "2026-10-19T00:00:00-03:00",
    end: "2026-10-20T00:00:00-03:00",
  });
  expect(snapshot.system_case_json.time_series).toHaveLength(24);
  for (const period of snapshot.system_case_json.time_series) {
    expect(period).toMatchObject({
      load_demand_mw: { load_north: 9 },
      import_price_usd_per_mwh: 37,
      export_price_usd_per_mwh: 4,
      renewable_available_power_mw: { solar_north: 0 },
    });
  }
  expect(
    snapshot.system_case_json.nodes.find(
      (node: { id: string }) => node.id === "battery_1",
    ).initial_energy_mwh,
  ).toBe(3);
  await page.getByText("Historial de ejecuciones", { exact: true }).click();
  const history = page.getByRole("region", {
    name: "Historial de ejecuciones",
    exact: true,
  });
  await expect(history).toContainText("Historial de «Semana Excel»");
  const entry = history
    .getByRole("row")
    .filter({ hasText: "Run #" + run.id + " ·" });
  for (const detail of [
    "Completada",
    "Variante #" + imported.variant_id,
    "Revisión #" + imported.revision_id,
    "2026-10-19",
    "2026-10-20",
    "America/Santiago",
  ]) {
    await expect(entry).toContainText(detail);
  }
});
