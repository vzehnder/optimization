import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("visitors can discover the guides from the sign-in screen", async ({
  page,
}) => {
  await page.goto("/react/login");
  const docs = page.getByRole("link", { name: "Documentación", exact: true });
  await expect(docs).toBeVisible();
  await expect(docs).toHaveAttribute("href", "/docs/agents");
  await expect(page.locator('head link[rel="describedby"]')).toHaveAttribute(
    "href",
    "/llms.txt",
  );
  await expect(page.locator('head link[type="text/markdown"]')).toHaveAttribute(
    "href",
    "/docs/agents/index.md",
  );
});

test.describe("agents without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("can follow the application link and find the simulation instructions", async ({
    page,
  }) => {
    await page.goto("/react");
    await page
      .getByRole("link", { name: "Documentación", exact: true })
      .click();
    await expect(page).toHaveTitle("EnergyDispatch · Documentación");
    const complete = page.getByRole("link", {
      name: "Markdown completo",
      exact: true,
    });
    await expect(complete).toHaveAttribute("href", "/docs/agents/completo.md");
    const download = page.waitForEvent("download");
    await complete.click();
    expect((await download).suggestedFilename()).toBe("EnergyDispatch.md");
    await page.getByRole("link", { name: "Por guía", exact: true }).click();
    await expect(
      page.getByRole("link", { name: "Markdown de Simulación hidráulica" }),
    ).toHaveAttribute("href", "/docs/agents/hidraulica.md");
    await page
      .getByRole("link", { name: "Simulación hidráulica", exact: true })
      .click();
    await expect(
      page.getByText("Revisar simulación", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Markdown de esta guía" }),
    ).toHaveAttribute("href", "/docs/agents/hidraulica.md");
    await expect(complete).toHaveAttribute("href", "/docs/agents/completo.md");
    const single = page.waitForEvent("download");
    await page.getByRole("link", { name: "Markdown de esta guía" }).click();
    expect((await single).suggestedFilename()).toBe("hidraulica.md");
  });
});

test("the public reader is accessible on small and large screens", async ({
  page,
}, testInfo) => {
  for (const topic of ["", "/hidraulica"]) {
    await page.goto(`/docs/agents${topic}`);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 860 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: testInfo.outputPath(`${topic.slice(1) || "index"}-${width}.png`),
      });
    }
    const report = await new AxeBuilder({ page }).analyze();
    expect(
      report.violations.filter((issue) =>
        ["serious", "critical"].includes(issue.impact ?? ""),
      ),
    ).toEqual([]);
  }
});
