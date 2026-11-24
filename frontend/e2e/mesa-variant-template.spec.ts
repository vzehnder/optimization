import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import * as XLSX from "xlsx";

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
