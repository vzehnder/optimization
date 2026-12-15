import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { writeFile } from "node:fs/promises";

test("La ayuda acompaña el acceso desde el escenario y devuelve el foco sin perder la mesa", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?case_name=Aceptación%20mesa&electrical=true",
    )
  ).json();
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  expect(
    (
      await page.request.post("/api/auth/login", {
        data: {
          email: "mesa@example.local",
          password: "mesa test pass",
          next: "/react/projects",
        },
        headers: { "X-CSRF-Token": csrf.csrf_token },
      })
    ).ok(),
  ).toBe(true);
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}?section=data&variant=${fixture.variant.id}`,
  );
  await page.getByRole("link", { name: "Abrir mesa de optimización" }).click();
  await expect(page).toHaveURL(
    new RegExp(
      `/mesa\\?case=${fixture.case.id}&variant=${fixture.variant.id}$`,
    ),
  );
  const demand = page.getByRole("region", {
    name: "Demanda · Demanda Norte",
    exact: true,
  });
  await demand.getByRole("button", { name: "Tabla", exact: true }).click();
  const help = page.getByRole("button", {
    name: "Cómo usar la mesa",
    exact: true,
  });
  await expect(help).toBeVisible();
  await help.focus();
  await page.keyboard.press("Enter");
  const guide = page.getByRole("dialog", {
    name: "Cómo usar la mesa",
    exact: true,
  });
  await expect(guide).toBeVisible();
  await expect(guide).toContainText("Guardar mesa");
  await expect(guide).toContainText("fin exclusivo");
  await expect(guide).toContainText("Sin referencia previa");
  await expect(guide).toContainText("Historial de ejecuciones");
  await expect(guide).toContainText("Exportar CSV de vistas visibles");
  await expect(guide).toContainText("Vincular revisión publicada");
  await expect(
    guide.getByRole("button", { name: "Cerrar ayuda" }),
  ).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("mesa-ayuda-1440.png") });
  await writeFile(
    testInfo.outputPath("mesa-entorno.json"),
    JSON.stringify(
      {
        browser: page.context().browser()?.version(),
        viewport: page.viewportSize(),
        ...(await page.evaluate(() => ({
          dpr: devicePixelRatio,
          locale: navigator.language,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          font: getComputedStyle(document.body).fontFamily,
          colorScheme: matchMedia("(prefers-color-scheme: dark)").matches
            ? "dark"
            : "light",
          reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
        }))),
      },
      null,
      2,
    ),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const closeBox = await guide
    .getByRole("button", { name: "Cerrar ayuda" })
    .boundingBox();
  expect(closeBox!.y).toBeGreaterThanOrEqual(0);
  expect(closeBox!.y + closeBox!.height).toBeLessThanOrEqual(844);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("mesa-ayuda-390.png") });
  await page.keyboard.press("Escape");
  await expect(guide).not.toBeVisible();
  await expect(help).toBeFocused();
  await expect(
    demand.getByRole("cell", { name: "12 Real · Original", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Cambios sin guardar", { exact: true }),
  ).toBeVisible();
});

test("Conserva el lavanda inicial, las preferencias y el acceso móvil al escenario", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixture = await (
    await page.request.get(
      "/api/auth/mesa-fixture?case_name=Revisar%20aspecto&comparison=true",
    )
  ).json();
  const csrf = await (await page.request.get("/api/auth/csrf")).json();
  const signIn = await page.request.post("/api/auth/login", {
    data: { email: "mesa@example.local", password: "mesa test pass" },
    headers: { "X-CSRF-Token": csrf.csrf_token },
  });
  expect(signIn.ok()).toBeTruthy();
  await page.goto(
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}&run=${fixture.run.id}`,
  );
  const graphic = page.getByRole("img", { name: "Demanda medida · MW" });
  await expect(graphic).toBeVisible();
  await expect(page.locator("html")).toHaveCSS(
    "background-color",
    "rgb(248, 243, 255)",
  );
  const before = (await graphic.boundingBox())!;
  await page.getByRole("button", { name: "Contraer barra lateral" }).click();
  await expect
    .poll(async () => (await graphic.boundingBox())!.width)
    .toBeGreaterThan(before.width);
  await page.getByRole("button", { name: "Usar modo oscuro" }).click();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Expandir barra lateral" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Usar modo claro" }),
  ).toBeVisible();
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    audit.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical",
    ),
  ).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(graphic).toBeVisible();
  const mobile = (await graphic.boundingBox())!;
  expect(mobile.y + mobile.height).toBeLessThanOrEqual(844);
  await page.getByRole("button", { name: "Más opciones" }).click();
  await expect(
    page.getByRole("button", { name: "Organizar mesa" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Menos opciones" }).click();
  await page.getByRole("button", { name: "Usar modo claro" }).click();
  await page.setViewportSize({ width: 320, height: 800 });
  await expect
    .poll(() =>
      graphic.locator("text").evaluateAll((labels) => {
        const [from, to] = labels
          .slice(-2)
          .map((label) => label.getBoundingClientRect());
        return to.left - from.right;
      }),
    )
    .toBeGreaterThan(4);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: "Menú de navegación" }).click();
  await page.getByRole("link", { name: "Ejecuciones", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Corridas" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Menú de navegación" }),
  ).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Menú de navegación" }).click();
  await page.getByRole("link", { name: "Modelo", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Modelo en edición" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Menú de navegación" }).click();
  const backToMesa = page.getByRole("link", {
    name: "Abrir mesa de optimización",
  });
  await expect(backToMesa).toHaveAttribute(
    "href",
    `/react/scenarios/${fixture.scenario.id}/mesa?case=${fixture.case.id}&variant=${fixture.variant.id}`,
  );
  await backToMesa.click();
  await expect(graphic).toBeVisible();
});
