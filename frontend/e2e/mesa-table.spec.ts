import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { read, utils } from "xlsx";

async function downloadRows(panel: Locator) {
  const [download] = await Promise.all([
    panel.page().waitForEvent("download"),
    panel.getByRole("button", { name: "Descargar Excel" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  const book = read(await readFile((await download.path())!));
  return utils.sheet_to_json<(string | number | null)[]>(
    book.Sheets["Series"],
    {
      header: 1,
      defval: null,
    },
  );
}

async function paste(cell: Locator, text: string) {
  await cell.evaluate((element, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", value);
    element.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, text);
}

async function openMesa(page: Page) {
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?case_name=Tabla%20por%20fecha",
    )
  ).json();
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/login", {
    data: {
      email: "mesa@example.local",
      password: "mesa test pass",
      next: "/react/projects",
    },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  return fixture;
}

test("pega ajustes por intervalo y recupera el original al borrar una celda", async ({
  page,
}) => {
  await openMesa(page);
  const panel = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  await panel
    .getByRole("button", { name: /Mostrar original y ajuste manual/ })
    .click();
  const cells = panel.getByRole("textbox", { name: /Ajuste manual ·/ });
  const save = panel.getByRole("button", {
    name: "Guardar cambios",
    exact: true,
  });
  await paste(cells.first(), "0\r\n14,5\r\n");
  await expect(cells.nth(1)).toHaveValue("14,5");
  expect(await downloadRows(panel)).toEqual([
    [
      "Fecha",
      "Demanda medida (MW) · Valor usado",
      "Demanda medida (MW) · Original importado",
      "Demanda medida (MW) · Ajuste manual",
    ],
    ["2026-10-20T00:00:00-03:00", 10, 10, 0],
    ["2026-10-20T01:00:00-03:00", 12, 12, 14.5],
  ]);
  await save.click();
  await expect(panel.getByText("Cambios guardados.")).toBeVisible();
  await expect(cells.nth(1)).toHaveValue("14.5");
  await paste(cells.nth(1), "7\r\n8");
  await expect(panel.getByText(/solo caben 1/)).toBeVisible();
  await expect(cells.nth(1)).toHaveValue("14.5");
  await expect(save).toBeDisabled();
  await paste(cells.first(), "\r\n");
  await save.click();
  await expect(panel.getByText("Cambios guardados.")).toBeVisible();
  await expect(cells.first()).toHaveValue("");
  await expect(
    panel.locator("tbody tr").first().locator("td").nth(1),
  ).toContainText("10");
  await expect(cells.nth(1)).toHaveValue("14.5");
  await page.reload();
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  await panel
    .getByRole("button", { name: /Mostrar original y ajuste manual/ })
    .click();
  await expect(cells.nth(1)).toHaveValue("14.5");
});

test("una columna por serie, fechas compartidas, salidas de lectura y desplazamiento horizontal", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.route("**/api/scenarios/*/mesa?*", async (route) => {
    const body = await (await route.fetch()).json();
    const component = body.components[0];
    component.additional_series = Array.from({ length: 6 }, (_, index) => ({
      ...component.series,
      signal_key: `output_${index}`,
      name: `Salida ${index + 1}`,
      editable: false,
      role: "output",
      points: component.series.points
        .slice(index === 5 ? 1 : 0)
        .map((point: object) => ({ ...point, value: index + 20 })),
    }));
    await route.fulfill({ json: body });
  });
  await openMesa(page);
  await page.getByRole("button", { name: "Configurar Demanda Norte" }).click();
  const dialog = page.getByRole("dialog", { name: "Configurar vista" });
  for (let index = 1; index <= 6; index++)
    await dialog
      .getByRole("checkbox", { name: `Salida ${index} · MW` })
      .check();
  await dialog.getByRole("button", { name: "Aplicar", exact: true }).click();
  const panel = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  const table = panel.locator(".mesa-series-table table");
  await expect(table).toHaveCount(1);
  await expect(table.getByRole("columnheader")).toHaveCount(8);
  await expect(table.getByRole("columnheader").first()).toHaveText("Fecha");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(table.locator("tbody tr").first().getByRole("cell")).toHaveText([
    "2026-10-20T00:00:00-03:00",
    "10Real · Original",
    "20",
    "21",
    "22",
    "23",
    "24",
    "—",
  ]);
  await expect(table.locator("tbody button")).toHaveCount(2);
  const exported = await downloadRows(panel);
  expect(exported[0]).toEqual([
    "Fecha",
    "Demanda medida (MW)",
    ...Array.from({ length: 6 }, (_, i) => `Salida ${i + 1} (MW)`),
  ]);
  expect(exported.slice(1)).toEqual([
    ["2026-10-20T00:00:00-03:00", 10, 20, 21, 22, 23, 24, null],
    ["2026-10-20T01:00:00-03:00", 12, 20, 21, 22, 23, 24, 25],
  ]);
  const slider = panel.getByRole("slider", {
    name: "Desplazar series · Demanda Norte",
  });
  await expect(slider).toBeEnabled();
  const dateX = (await table.locator("tbody td").first().boundingBox())!.x;
  await slider.focus();
  await page.keyboard.press("End");
  await expect
    .poll(() =>
      panel
        .locator(".mesa-wide-table-scroll")
        .evaluate((element) => element.scrollLeft),
    )
    .toBeGreaterThan(0);
  expect(
    (await table.locator("tbody td").first().boundingBox())!.x,
  ).toBeCloseTo(dateX, 0);
  await panel.screenshot({
    path: testInfo.outputPath("tabla-columnas-1440.png"),
  });
  expect(
    (await new AxeBuilder({ page }).include(".mesa-view").analyze()).violations,
  ).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(slider).toBeEnabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await panel.screenshot({
    path: testInfo.outputPath("tabla-columnas-390.png"),
  });
});

test("edita el período seleccionado, guarda en la variante y conserva las fechas ocultas", async ({
  page,
}) => {
  const fixture = await openMesa(page);
  await page.getByText("Preparar ejecución", { exact: true }).click();
  await page
    .getByLabel("Inicio de ejecución", { exact: true })
    .fill("2026-10-20T01:00");
  const panel = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  const table = panel.locator(".mesa-series-table table");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await expect(table.locator("tbody tr")).toContainText(
    "2026-10-20T01:00:00-03:00",
  );
  expect(await downloadRows(panel)).toEqual([
    ["Fecha", "Demanda medida (MW)"],
    ["2026-10-20T01:00:00-03:00", 12],
  ]);
  await table
    .getByTitle("Editar Demanda medida · 2026-10-20T01:00:00-03:00")
    .click();
  const editor = page.getByRole("dialog", {
    name: "Editar entrada · Demanda medida",
  });
  await expect(editor).toContainText(fixture.variant.display_name);
  await expect(editor.getByLabel("Valor del intervalo 1 (MW)")).toHaveCount(0);
  await expect(editor.getByLabel("Valor del intervalo 2 (MW)")).toBeFocused();
  await editor.getByLabel("Valor del intervalo 2 (MW)").fill("18");
  await editor
    .getByLabel("Motivo del cambio")
    .fill("Corrección de la hora seleccionada");
  await editor.getByLabel("Confirmo el alcance de esta edición").check();
  await editor.getByRole("button", { name: /Guardar cambios en/ }).click();
  await expect(editor).not.toBeVisible();
  await expect(table.locator("tbody tr")).toContainText("18");
  const body = await (
    await page.request.get(
      `/api/scenarios/${fixture.scenario.id}/mesa?case_id=${fixture.case.id}&variant_id=${fixture.variant.id}`,
    )
  ).json();
  const series = body.components.find(
    (component: { entity_id: string }) => component.entity_id === "load_north",
  ).series;
  expect(series.points.map((point: { value: number }) => point.value)).toEqual([
    10, 18,
  ]);
  expect(series.revision_id).toBe(fixture.receipt.revision_id);
  expect(series.real_layer_rows[1].original).toBe(12);
  expect(series.real_layer_rows[1].manual).toBe(18);
  await page.getByLabel("Inicio de ejecución", { exact: true }).fill("");
  await page.getByLabel("Fin de ejecución (exclusivo)").fill("");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(panel).toContainText("Todas las fechas");
  await page.reload();
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(table.locator("tbody tr").last()).toContainText("18");
});

test("pega la columna exportada con huecos de otras resoluciones sin cambiar de fecha", async ({
  page,
}) => {
  await page.route("**/api/scenarios/*/mesa?*", async (route) => {
    const body = await (await route.fetch()).json();
    const component = body.components[0];
    component.additional_series = [
      {
        ...component.series,
        signal_key: "half_hour_output",
        name: "Salida de media hora",
        role: "output",
        editable: false,
        points: component.series.points.map(
          (p: { start: string; value: number }) => ({
            ...p,
            end: new Date(Date.parse(p.start) + 30 * 60_000).toISOString(),
          }),
        ),
      },
    ];
    await route.fulfill({ json: body });
  });
  await openMesa(page);
  await page.getByRole("button", { name: "Configurar Demanda Norte" }).click();
  const dialog = page.getByRole("dialog", { name: "Configurar vista" });
  await dialog
    .getByRole("checkbox", { name: "Salida de media hora · MW" })
    .check();
  await dialog.getByRole("button", { name: "Aplicar", exact: true }).click();
  const panel = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  await panel.getByRole("button", { name: "Tabla", exact: true }).click();
  const rows = await downloadRows(panel);
  const column = rows.slice(1).map((row) => row[1]);
  expect(column).toEqual([null, 10, null, 12]);
  const edited = column.map((value) =>
    value === null ? "" : (Number(value) + 0.5).toLocaleString("es-CL"),
  );
  await panel
    .getByRole("button", { name: /Mostrar original y ajuste manual/ })
    .click();
  const start = panel.locator("tbody tr").first().getByRole("cell").nth(3);
  const cells = panel.getByRole("textbox", { name: /Ajuste manual ·/ });
  const save = panel.getByRole("button", {
    name: "Guardar cambios",
    exact: true,
  });
  await start.focus();
  await expect(start).toBeFocused();
  await paste(start, "\r\n10,5\r\n9\r\n12,5");
  await expect(panel.getByText(/La fila 3 .* no pertenece/)).toBeVisible();
  await expect(cells.first()).toHaveValue("");
  await expect(save).toBeDisabled();
  await paste(start, edited.join("\r\n"));
  await save.click();
  await expect(panel.getByText("Cambios guardados.")).toBeVisible();
  await expect(cells.first()).toHaveValue("10.5");
  await expect(cells.last()).toHaveValue("12.5");
});
