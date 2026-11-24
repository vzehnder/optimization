import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as XLSX from "xlsx";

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
