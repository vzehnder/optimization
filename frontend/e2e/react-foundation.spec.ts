import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { OperatorConsole } from "../src/api/client";

import {
  expect,
  request as requestFactory,
  test,
  type APIRequestContext,
  type Page,
  type TestInfo,
} from "@playwright/test";

async function csrfToken(api: APIRequestContext): Promise<string> {
  const response = await api.get("/api/auth/csrf");
  expect(response.ok()).toBeTruthy();
  return ((await response.json()) as { csrf_token: string }).csrf_token;
}

async function verifyCatalogLayout(
  page: Page,
  testInfo: TestInfo,
  surface: string,
) {
  for (const width of [1440, 1280, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
    await page.screenshot({
      path: testInfo.outputPath(`${surface}-${width}.png`),
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = "2";
  });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.getBoundingClientRect().width <=
        window.innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: testInfo.outputPath(`${surface}-zoom200.png`),
    fullPage: true,
  });
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(
    accessibility.violations.filter((entry) =>
      ["serious", "critical"].includes(entry.impact ?? ""),
    ),
  ).toEqual([]);
  await page.evaluate(() => {
    document.documentElement.style.zoom = "1";
  });
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function postWithCsrf(
  api: APIRequestContext,
  path: string,
  data?: unknown,
) {
  return api.post(path, {
    data,
    headers: { "X-CSRF-Token": await csrfToken(api) },
  });
}

async function deleteWithCsrf(api: APIRequestContext, path: string) {
  return api.delete(path, {
    headers: { "X-CSRF-Token": await csrfToken(api) },
  });
}

async function putWithCsrf(
  api: APIRequestContext,
  path: string,
  data?: unknown,
) {
  return api.put(path, {
    data,
    headers: { "X-CSRF-Token": await csrfToken(api) },
  });
}

async function apiLogin(
  api: APIRequestContext,
  email: string,
  password: string,
) {
  const response = await postWithCsrf(api, "/api/auth/login", {
    email,
    password,
    next: "/react/projects",
  });
  expect(response.ok()).toBeTruthy();
}

async function ensureAdminSession(page: Page) {
  await page.goto("/react");
  await expect(
    page.getByRole("heading", {
      name: /Crear admin|Iniciar sesión|Proyectos/,
    }),
  ).toBeVisible();
  const bootstrapHeading = page.getByRole("heading", { name: "Crear admin" });
  const loginHeading = page.getByRole("heading", { name: "Iniciar sesión" });
  if (await bootstrapHeading.isVisible()) {
    await page.getByLabel("Email").fill("admin@example.local");
    await page.getByLabel("Nombre").fill("Admin User");
    await page.getByLabel("Contraseña").fill("admin-pass");
    await page.getByRole("button", { name: "Crear admin" }).click();
  } else if (await loginHeading.isVisible()) {
    await page.getByLabel("Email").fill("admin@example.local");
    await page.getByLabel("Contraseña").fill("admin-pass");
    await page.getByRole("button", { name: "Entrar" }).click();
  }
  await expect(page).toHaveURL(/\/react\/projects$/);
  await expect(
    page.getByRole("heading", { name: "Proyectos", exact: true }),
  ).toBeVisible();
}

function pythonExecutable(): string {
  return (
    process.env.PYTHON ||
    [
      resolve("..", ".venv/Scripts/python.exe"),
      resolve("..", ".venv/bin/python"),
    ].find(existsSync) ||
    "python"
  );
}

function workbookBuffer(): Buffer {
  const workbookPath = join(
    mkdtempSync(join(tmpdir(), "bess-react-xlsx-")),
    "source.xlsx",
  );
  const script = `
import sys
from openpyxl import Workbook

wb = Workbook()
sheet = wb.active
sheet.title = "Ignored"
sheet.append(["ignored"])
sheet.append(["not active"])
inputs = wb.create_sheet("Inputs")
for row in [
    ["period_start", "hours", "buy_cost", "sell_revenue", "solar_1_available_mw", "load_1_demand_mw", "hydro_inflow_m3s"],
    ["2026-01-02T00:00:00", 1.0, 61.0, 49.0, 4.5, 2.1, 31.0],
    ["2026-01-02T01:00:00", 1.0, 62.0, 50.0, 4.8, 2.3, 32.0],
]:
    inputs.append(row)
wb.save(sys.argv[1])
`;
  execFileSync(pythonExecutable(), ["-c", script, workbookPath], {
    cwd: resolve(".."),
  });
  return readFileSync(workbookPath);
}

function portalKpiDocument(displayName: string) {
  return {
    schema_version: "portal_config.v1",
    display_name: displayName,
    sections: {
      kpis: {
        enabled: true,
        label: "Summary",
        items: [
          {
            id: "objective",
            path: "objective_value_usd",
            label: "Objective Value",
            unit: "USD",
            decimals: 1,
            sign: "auto",
            emphasis: "strong",
          },
        ],
      },
      charts: { enabled: false, label: "Charts", items: [] },
      tables: { enabled: false, label: "Tables", items: [] },
      downloads: { enabled: true, label: "Downloads" },
    },
  };
}

test("React auth handles bootstrap, login, refresh, roles, logout, and deactivation", async ({
  page,
  baseURL,
}) => {
  await page.goto("/react");
  await expect(
    page.getByRole("heading", { name: "Crear admin" }),
  ).toBeVisible();
  await page.getByLabel("Email").fill("admin@example.local");
  await page.getByLabel("Nombre").fill("Admin User");
  await page.getByLabel("Contraseña").fill("admin-pass");
  await page.getByRole("button", { name: "Crear admin" }).click();

  await expect(page).toHaveURL(/\/react\/projects$/);
  await expect(
    page.getByRole("heading", { name: "Proyectos", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Admin User")).toBeVisible();

  const analystResponse = await postWithCsrf(
    page.context().request,
    "/api/admin/users",
    {
      email: "ada@example.local",
      display_name: "Ada Analyst",
      role: "analyst",
      password: "smoke-test-password",
    },
  );
  expect(analystResponse.status()).toBe(201);
  const clientResponse = await postWithCsrf(
    page.context().request,
    "/api/admin/users",
    {
      email: "client@example.local",
      display_name: "Client User",
      role: "external",
      password: "client-pass",
    },
  );
  expect(clientResponse.status()).toBe(201);
  const clientUser = ((await clientResponse.json()) as { user: { id: number } })
    .user;

  await page.getByRole("button", { name: "Salir" }).click();
  await expect(
    page.getByRole("heading", { name: "Iniciar sesión" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Documentación", exact: true }),
  ).toHaveAttribute("href", "/docs/agents");

  await page.getByLabel("Email").fill("ada@example.local");
  await page.getByLabel("Contraseña").fill("wrong-password");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Invalid email or password.",
  );

  await page.getByLabel("Contraseña").fill("smoke-test-password");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/react\/projects$/);
  await expect(page.getByText("Ada Analyst")).toBeVisible();
  await page.reload();
  await expect(page.getByText("Ada Analyst")).toBeVisible();

  await page.getByRole("button", { name: "Salir" }).click();
  await page.getByLabel("Email").fill("client@example.local");
  await page.getByLabel("Contraseña").fill("client-pass");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/react\/client$/);
  await expect(
    page.getByRole("heading", { name: "No encontrado" }),
  ).toBeVisible();
  await page.goto("/react/projects");
  await expect(
    page.getByRole("heading", { name: "No encontrado" }),
  ).toBeVisible();

  const adminApi = await requestFactory.newContext({ baseURL });
  await apiLogin(adminApi, "admin@example.local", "admin-pass");
  const deactivate = await postWithCsrf(
    adminApi,
    `/api/admin/users/${clientUser.id}/deactivate`,
  );
  expect(deactivate.ok()).toBeTruthy();
  await adminApi.dispose();

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Iniciar sesión" }),
  ).toBeVisible();
  await page.getByLabel("Email").fill("client@example.local");
  await page.getByLabel("Contraseña").fill("client-pass");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Invalid email or password.",
  );
});

test("React hydraulic diagram persists reservoir parameters curves junction and plant nodes across reload", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const suffix = Date.now();
  const api = page.context().request;
  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: `Hydro Diagram ${suffix}`,
    description: "Hydraulic diagram browser acceptance",
  });
  expect(projectResponse.status()).toBe(201);
  const project = (await projectResponse.json()) as { id: number };
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    {
      name: `Hydraulic topology ${suffix}`,
      description: "Minimal persisted hydraulic graph",
    },
  );
  expect(scenarioResponse.status()).toBe(201);
  const scenario = (await scenarioResponse.json()) as {
    id: number;
    name: string;
  };

  const diagramUrl = `/react/scenarios/${scenario.id}/hydraulic-diagram?section=summary`;
  await page.goto(diagramUrl);
  await expect(
    page.getByRole("heading", { name: "Diagrama hidráulico" }),
  ).toBeVisible();
  await expect(page.getByText("Estado: saved")).toBeVisible();

  await page.getByRole("button", { name: "Agregar embalse" }).click();
  await page.getByRole("button", { name: "Agregar union" }).click();
  await page.getByRole("button", { name: "Agregar central" }).click();
  await page.evaluate(() => {
    const source = document.querySelector(
      '[data-testid="hydraulic-node-out-reservoir_1"]',
    );
    const target = document.querySelector(
      '[data-testid="hydraulic-node-in-junction_1"]',
    );
    if (!source || !target) throw new Error("hydraulic drag ports not found");
    const dataTransfer = new DataTransfer();
    source.dispatchEvent(
      new DragEvent("dragstart", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      }),
    );
    target.dispatchEvent(
      new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      }),
    );
    target.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer,
      }),
    );
  });
  await expect(
    page.getByText("reach_reservoir_1_junction_1", { exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Tipo reach_reservoir_1_junction_1")
    .selectOption("canal");
  await page
    .getByLabel("Caudal minimo m3/s reach_reservoir_1_junction_1")
    .fill("3");

  // Select the plant on the canvas to edit its properties in the panel.
  await page.locator('[data-testid="hydraulic-canvas-node-plant_1"]').click();
  await page.getByLabel("Etiqueta plant_1").fill("Plant Laja");

  const minPower = page.getByLabel("Potencia mínima central (MW) plant_1");
  const maxPower = page.getByLabel("Potencia máxima central (MW) plant_1");
  const fieldTop = (element: Element) => element.getBoundingClientRect().top;
  expect(await minPower.evaluate(fieldTop)).toBe(
    await maxPower.evaluate(fieldTop),
  );
  const desktop = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await maxPower.evaluate(fieldTop)).toBeGreaterThan(
    await minPower.evaluate(fieldTop),
  );
  await page.setViewportSize(desktop);

  // Add a generation unit with intake/discharge nodes and a flow-power curve.
  await page.getByRole("button", { name: "Agregar unidad plant_1" }).click();
  await page.getByLabel("Nodo de toma unit_1").selectOption("reservoir_1");
  await page.getByLabel("Nodo de descarga unit_1").selectOption("junction_1");
  await page.getByLabel("Potencia máxima (MW) unit_1").fill("30");
  await page.getByLabel("Caudal máximo (m³/s) unit_1").fill("40");
  await page
    .getByRole("button", { name: "Agregar punto de curva unit_1" })
    .click();
  await page.getByLabel("Caudal punto 1 (m³/s) unit_1").fill("0");
  await page.getByLabel("Potencia punto 1 (MW) unit_1").fill("0");
  await page
    .getByRole("button", { name: "Agregar punto de curva unit_1" })
    .click();
  await page.getByLabel("Caudal punto 2 (m³/s) unit_1").fill("40");
  await page.getByLabel("Potencia punto 2 (MW) unit_1").fill("30");
  const useCurve = page.getByRole("checkbox", {
    name: "Usar curva lineal por partes",
  });
  const coefficient = page.getByLabel(
    "Coeficiente lineal (MW por m³/s) unit_1",
  );
  await useCurve.uncheck();
  await coefficient.fill("0.625");

  // Define storage and the curve, leaving the inflow for the variant.
  await page
    .locator('[data-testid="hydraulic-canvas-node-reservoir_1"]')
    .click();
  await page.getByLabel("Almacenamiento mínimo (hm³) reservoir_1").fill("5");
  await page.getByLabel("Almacenamiento máximo (hm³) reservoir_1").fill("50");
  await page.getByLabel("Almacenamiento inicial (hm³) reservoir_1").fill("20");
  await page
    .getByRole("button", { name: "Agregar punto de curva reservoir_1" })
    .click();
  await page.getByLabel("Almacenamiento punto 1 (hm³) reservoir_1").fill("5");
  await page.getByLabel("Cota punto 1 (m s. n. m.) reservoir_1").fill("700");
  await page
    .getByRole("button", { name: "Agregar punto de curva reservoir_1" })
    .click();
  await page.getByLabel("Almacenamiento punto 2 (hm³) reservoir_1").fill("50");
  await page.getByLabel("Cota punto 2 (m s. n. m.) reservoir_1").fill("760");

  await expect(page.getByText("Estado: dirty")).toBeVisible();
  await page.getByRole("button", { name: "Guardar diagrama" }).click();
  await expect(page.getByText("Estado: saved")).toBeVisible();
  await page.getByRole("button", { name: "Validar topologia" }).click();
  await expect(
    page.getByRole("heading", { name: "Hydraulic topology valid" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Generar preview v3" }).click();
  await page.getByRole("button", { name: "Promover version v3" }).click();
  await expect(
    page.getByRole("link", { name: "Vincular series en Datos" }),
  ).toHaveAttribute("href", `/react/scenarios/${scenario.id}?section=data`);

  await page
    .getByRole("navigation", { name: "Ruta", exact: true })
    .getByRole("link", { name: scenario.name, exact: true })
    .click();
  await page.getByRole("link", { name: "Vincular series de tiempo" }).click();
  await expect(
    page.getByRole("heading", { name: "Datos y período" }),
  ).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: "Editar sistema" }).click();
  await expect(page).toHaveURL(
    `/react/scenarios/${scenario.id}/draft?section=summary`,
  );
  const hydro = page.getByRole("region", { name: "Hidro", exact: true });
  await expect(
    hydro.getByRole("button", { name: "Abrir diagrama hidráulico" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Crear borrador" }).click();
  await page.getByRole("button", { name: "Agregar Batería" }).click();
  await hydro
    .getByRole("button", { name: "Guardar y abrir diagrama hidráulico" })
    .click();
  await expect(page).toHaveURL(diagramUrl);
  await page
    .getByRole("navigation", { name: "Ruta", exact: true })
    .getByRole("link", { name: "Sistema", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Editar Batería · battery_1" }),
  ).toBeVisible();
  await hydro
    .getByRole("button", { name: "Abrir diagrama hidráulico" })
    .click();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Diagrama hidráulico" }),
  ).toBeVisible();
  // Selection resets on reload, so re-select each entity before reading values.
  await page
    .locator('[data-testid="hydraulic-canvas-node-reservoir_1"]')
    .click();
  await expect(page.getByLabel("Etiqueta reservoir_1")).toHaveValue(
    "Reservoir 1",
  );
  await expect(
    page.getByLabel("Almacenamiento máximo (hm³) reservoir_1"),
  ).toHaveValue("50");
  await expect(
    page.getByLabel("Cota punto 2 (m s. n. m.) reservoir_1"),
  ).toHaveValue("760");
  await expect(page.getByLabel("Versión de curva reservoir_1")).not.toHaveValue(
    "",
  );
  await page
    .locator('[data-testid="hydraulic-canvas-node-junction_1"]')
    .click();
  await expect(page.getByLabel("Etiqueta junction_1")).toHaveValue(
    "Junction 1",
  );

  await page.locator('[data-testid="hydraulic-canvas-node-plant_1"]').click();
  await expect(page.getByLabel("Etiqueta plant_1")).toHaveValue("Plant Laja");
  await expect(page.getByLabel("Nodo de toma unit_1")).toHaveValue(
    "reservoir_1",
  );
  await expect(page.getByLabel("Nodo de descarga unit_1")).toHaveValue(
    "junction_1",
  );
  await expect(page.getByLabel("Caudal máximo (m³/s) unit_1")).toHaveValue(
    "40",
  );
  await expect(useCurve).not.toBeChecked();
  await expect(coefficient).toHaveValue("0.625");
  await useCurve.check();
  await expect(page.getByLabel("Potencia punto 2 (MW) unit_1")).toHaveValue(
    "30",
  );
  await expect(page.getByLabel("Versión de curva unit_1")).not.toHaveValue("");

  // Selecting the reach link opens its properties in the panel.
  await page
    .locator('[data-testid="hydraulic-link-reach_reservoir_1_junction_1"]')
    .click();
  await expect(
    page.getByText("reach_reservoir_1_junction_1", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Tipo reach_reservoir_1_junction_1"),
  ).toHaveValue("canal");
  await expect(
    page.getByLabel("Caudal minimo m3/s reach_reservoir_1_junction_1"),
  ).toHaveValue("3");
});

test("React hydraulic diagram reveals and selects new components after connecting nodes", async ({
  page,
}) => {
  await ensureAdminSession(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  const api = page.context().request;
  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: `Hydro visibility ${Date.now()}`,
    description: "New hydraulic components stay visible",
  });
  expect(projectResponse.status()).toBe(201);
  const project = (await projectResponse.json()) as { id: number };
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    { name: "Connected diagram", description: "Component visibility" },
  );
  expect(scenarioResponse.status()).toBe(201);
  const scenario = (await scenarioResponse.json()) as { id: number };

  await page.goto(`/react/scenarios/${scenario.id}/hydraulic-diagram`);
  await page.getByRole("button", { name: "Agregar embalse" }).click();
  await page.getByRole("button", { name: "Agregar union" }).click();
  await page.getByRole("button", { name: "Salida reservoir_1" }).click();
  await page.getByRole("button", { name: "Entrada junction_1" }).click();

  const additions = [
    ...Array.from({ length: 10 }, (_, index) => ({
      button: "Agregar central",
      key: `plant_${index + 1}`,
    })),
    { button: "Agregar embalse", key: "reservoir_2" },
    { button: "Agregar union", key: "junction_2" },
  ];
  for (const { button, key } of additions) {
    await page.getByRole("button", { name: button }).click();
    const node = page.getByTestId(`hydraulic-canvas-node-${key}`);
    // Visibility alone does not detect a node clipped by the canvas's scroll area.
    await expect(node).toBeInViewport({ ratio: 1 });
    await expect(node).toHaveAttribute("data-focused", "true");
    await expect(page.getByLabel(`Etiqueta ${key}`)).toBeVisible();
  }
  await expect(
    page.getByTestId("hydraulic-link-reach_reservoir_1_junction_1"),
  ).toHaveCount(1);
  expect(
    await page
      .getByRole("group", { name: "Editor visual de diagrama hidráulico" })
      .evaluate((canvas) => canvas.scrollLeft),
  ).toBeGreaterThan(0);
});

test("React admin users and project access cover assignment, removal, deactivation, and denials", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const suffix = Date.now();
  const clientEmail = `portal-client-${suffix}@example.local`;
  const analystEmail = `ops-analyst-${suffix}@example.local`;
  const secondAdminEmail = `second-admin-${suffix}@example.local`;
  const projectName = `Access PMGD ${suffix}`;

  async function createUser(
    email: string,
    name: string,
    role: "admin" | "analyst" | "external",
    password: string,
  ) {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Nombre", { exact: true }).fill(name);
    await page.getByLabel("Contraseña").fill(password);
    await page.getByLabel("Rol", { exact: true }).selectOption(role);
    await page.getByRole("button", { name: "Crear usuario" }).click();
    await expect(page.getByText(`${email} creado.`)).toBeVisible();
  }

  async function login(email: string, password: string) {
    await expect(
      page.getByRole("heading", { name: "Iniciar sesión" }),
    ).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Contraseña").fill(password);
    await page.getByRole("button", { name: "Entrar" }).click();
  }

  await page.getByRole("link", { name: "Administración", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Administración" }),
  ).toBeVisible();
  await createUser(clientEmail, "Portal Client", "external", "client-pass");
  await createUser(analystEmail, "Ops Analyst", "analyst", "analyst-pass");
  await createUser(secondAdminEmail, "Second Admin", "admin", "admin-pass");

  await page.getByLabel("Email").fill(clientEmail);
  await page.getByLabel("Nombre", { exact: true }).fill("Duplicate Client");
  await page.getByLabel("Contraseña").fill("client-pass");
  await page.getByLabel("Rol", { exact: true }).selectOption("external");
  await page.getByRole("button", { name: "Crear usuario" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Ya existe un usuario con este email.",
  );

  await page
    .getByRole("navigation", { name: "Navegación principal" })
    .getByRole("link", { name: "Proyectos", exact: true })
    .click();
  await page.getByRole("button", { name: "Nuevo proyecto" }).click();
  await page.getByLabel("Nombre del proyecto").fill(projectName);
  await page
    .getByLabel("Descripción del proyecto")
    .fill("Client access browser acceptance");
  await page.getByRole("button", { name: "Crear proyecto" }).click();
  await page.getByRole("link", { name: projectName }).click();
  await page.getByRole("link", { name: "Accesos", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Capacidades externas" }),
  ).toBeVisible();

  await page.getByLabel("Usuario externo").selectOption({ label: clientEmail });
  await page
    .getByRole("checkbox", { name: "Ver informes", exact: true })
    .check();
  await page.getByRole("button", { name: "Revisar acceso" }).click();
  await page.getByRole("button", { name: "Otorgar capacidades" }).click();
  await expect(
    page.getByText(
      `Capacidades de ${clientEmail} otorgadas en ${projectName}.`,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Revocar ${clientEmail}` }),
  ).toBeVisible();

  await page.getByRole("button", { name: `Revocar ${clientEmail}` }).click();
  await expect(
    page.getByText(`Confirma revocar a ${clientEmail}`),
  ).toBeVisible();
  await page
    .getByRole("button", { name: `Confirmar revocar ${clientEmail}` })
    .click();
  await expect(
    page.getByText(
      `Capacidades de ${clientEmail} revocadas en ${projectName}.`,
    ),
  ).toBeVisible();
  await expect(
    page.getByLabel(`Ver informes para ${clientEmail}`),
  ).not.toBeChecked();

  await page.getByRole("button", { name: "Salir" }).click();
  await login(analystEmail, "analyst-pass");
  await expect(page).toHaveURL(/\/react\/projects$/);
  await page.goto("/react/admin/users");
  await expect(page.getByRole("heading", { name: "Forbidden" })).toBeVisible();

  await page.getByRole("button", { name: "Salir" }).click();
  await login(clientEmail, "client-pass");
  await expect(page).toHaveURL(/\/react\/client$/);
  await page.goto("/react/admin/users");
  await expect(
    page.getByRole("heading", { name: "No encontrado" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Salir" }).click();
  await login("admin@example.local", "admin-pass");
  await page.getByRole("link", { name: "Administración", exact: true }).click();
  await page.getByRole("button", { name: `Desactivar ${clientEmail}` }).click();
  await expect(
    page.getByText(`Confirma desactivar ${clientEmail}`),
  ).toBeVisible();
  await page
    .getByRole("button", { name: `Confirmar desactivar ${clientEmail}` })
    .click();
  await expect(page.getByText(`${clientEmail} desactivado.`)).toBeFocused();

  await page.getByRole("button", { name: "Salir" }).click();
  await login(clientEmail, "client-pass");
  await expect(page.getByRole("alert")).toContainText(
    "Invalid email or password.",
  );
});

test("React client portal reviews published results, downloads allowlisted artifacts, and honors revocation", async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  await ensureAdminSession(page);
  const suffix = Date.now();
  const api = page.context().request;
  const analystEmail = `portal-analyst-${suffix}@example.local`;
  const clientEmail = `published-client-${suffix}@example.local`;
  const projectName = `Published PMGD ${suffix}`;
  const templateName = `Client Summary ${suffix}`;
  const publicationTitle = `Client Dispatch Review ${suffix}`;
  const sampleCase = readFileSync(
    resolve("..", "data/cases/hybrid_system/system_case.json"),
    "utf-8",
  );

  async function loginThroughPage(email: string, password: string) {
    await expect(
      page.getByRole("heading", { name: "Iniciar sesión" }),
    ).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Contraseña").fill(password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(/\/react\/(projects|client)$/);
  }

  const analystResponse = await postWithCsrf(api, "/api/admin/users", {
    email: analystEmail,
    display_name: "Portal Analyst",
    role: "analyst",
    password: "analyst-pass",
  });
  expect(analystResponse.status()).toBe(201);
  const clientResponse = await postWithCsrf(api, "/api/admin/users", {
    email: clientEmail,
    display_name: "Published Client",
    role: "external",
    password: "client-pass",
  });
  expect(clientResponse.status()).toBe(201);
  const clientUser = ((await clientResponse.json()) as { user: { id: number } })
    .user;
  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: projectName,
    description: "Published client project",
  });
  expect(projectResponse.status()).toBe(201);
  const project = (await projectResponse.json()) as { id: number };
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    {
      name: `Client scenario ${suffix}`,
      description: "Published results branch",
    },
  );
  expect(scenarioResponse.status()).toBe(201);
  const scenario = (await scenarioResponse.json()) as { id: number };
  const versionResponse = await postWithCsrf(
    api,
    `/api/scenarios/${scenario.id}/versions`,
    { system_case_json: sampleCase },
  );
  expect(versionResponse.status()).toBe(201);
  const version = (await versionResponse.json()) as { id: number };
  const runResponse = await postWithCsrf(
    api,
    `/api/scenario-versions/${version.id}/runs`,
  );
  expect(runResponse.status()).toBe(201);
  const run = (await runResponse.json()) as { id: number };
  const portalConfiguration = await putWithCsrf(
    api,
    `/api/projects/${project.id}/portal-configuration`,
    {
      document: portalKpiDocument(projectName),
      status: "active",
      expected_revision: 0,
    },
  );
  expect(portalConfiguration.status()).toBe(200);

  await page.goto(`/react/projects/${project.id}`);
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();
  await page.getByRole("link", { name: "Accesos", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Capacidades externas" }),
  ).toBeVisible();
  await page.getByLabel("Usuario externo").selectOption({ label: clientEmail });
  await page
    .getByRole("checkbox", { name: "Ver informes", exact: true })
    .check();
  await page.getByRole("button", { name: "Revisar acceso" }).click();
  await page.getByRole("button", { name: "Otorgar capacidades" }).click();
  await expect(
    page.getByText(
      `Capacidades de ${clientEmail} otorgadas en ${projectName}.`,
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Salir" }).click();
  await loginThroughPage(analystEmail, "analyst-pass");
  await page.goto(`/react/projects/${project.id}`);
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();
  await page.getByRole("link", { name: "Informes", exact: true }).click();
  await page.getByLabel("Nombre de la nueva plantilla").fill(templateName);
  await page.getByLabel("Tabla de despacho por componente").uncheck();
  await page.getByRole("button", { name: "Crear plantilla" }).click();
  await expect(page.getByText(templateName).first()).toBeVisible();

  await page.goto(`/react/runs/${run.id}`);
  await expect(
    page.getByRole("heading", { name: `Ejecución ${run.id}` }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Informes de esta ejecución" }),
  ).toBeVisible();
  await page.getByLabel("Título del informe").fill(publicationTitle);
  await page
    .getByLabel("Comentario para el cliente")
    .fill("Approved for client review.");
  await page.getByLabel("dispatch_csv", { exact: true }).uncheck();
  await page.getByLabel("asset_dispatch_csv", { exact: true }).uncheck();
  const createPublication = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/runs/${run.id}/publications`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  const publication = (
    (await (await createPublication).json()) as { publication: { id: number } }
  ).publication;
  await expect(page.getByText(publicationTitle).first()).toBeVisible();
  await page
    .getByRole("button", { name: `Publicar ${publicationTitle}` })
    .click();
  await expect(
    page.getByRole("button", { name: `Despublicar ${publicationTitle}` }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Salir" }).click();
  await loginThroughPage(clientEmail, "client-pass");
  await expect(page).toHaveURL(/\/react\/client$/);
  await expect(
    page.getByRole("heading", { name: "Portal cliente" }),
  ).toBeVisible();
  await page.getByRole("link", { name: projectName }).click();
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();
  await expect(page.getByText(publicationTitle)).toBeVisible();
  await page.getByRole("link", { name: publicationTitle }).click();
  await expect(
    page.getByRole("heading", { name: publicationTitle }),
  ).toBeVisible();
  await expect(page.getByText("Approved for client review.")).toBeVisible();
  await expect(page.getByText("1250.5")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "System Dispatch" }),
  ).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Energy Price" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("heading", { name: "Asset Dispatch" }),
  ).toHaveCount(0);
  await expect(page.getByText("Informes de esta ejecución")).toHaveCount(0);
  await expect(page.getByText("Guardar borrador")).toHaveCount(0);
  await expect(page.getByText("Iniciar ejecución")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "dispatch.csv" })).toHaveCount(0);
  const summaryDownload = page.waitForEvent("download");
  await page.getByRole("link", { name: "summary.json" }).click();
  expect((await summaryDownload).suggestedFilename()).toBe("summary.json");

  const adminApi = await requestFactory.newContext({ baseURL });
  await apiLogin(adminApi, "admin@example.local", "admin-pass");
  const removeAccess = await deleteWithCsrf(
    adminApi,
    `/api/admin/projects/${project.id}/external-access/${clientUser.id}`,
  );
  expect(removeAccess.ok()).toBeTruthy();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "No encontrado" }),
  ).toBeVisible();
  await expect(page.getByText(publicationTitle)).toHaveCount(0);

  const reassign = await putWithCsrf(
    adminApi,
    `/api/admin/projects/${project.id}/external-access/${clientUser.id}`,
    { portal_view: true, operate: false },
  );
  expect(reassign.status()).toBe(200);
  await page.goto(
    `/react/client/projects/${project.id}/publications/${publication.id}`,
  );
  await expect(
    page.getByRole("heading", { name: publicationTitle }),
  ).toBeVisible();
  const unpublish = await postWithCsrf(
    adminApi,
    `/api/publications/${publication.id}/unpublish`,
  );
  expect(unpublish.ok()).toBeTruthy();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "No encontrado" }),
  ).toBeVisible();
  await expect(page.getByText(publicationTitle)).toHaveCount(0);

  const republish = await postWithCsrf(
    adminApi,
    `/api/publications/${publication.id}/publish`,
  );
  expect(republish.ok()).toBeTruthy();
  await page.goto(
    `/react/client/projects/${project.id}/publications/${publication.id}`,
  );
  await expect(
    page.getByRole("heading", { name: publicationTitle }),
  ).toBeVisible();
  const deactivate = await postWithCsrf(
    adminApi,
    `/api/admin/users/${clientUser.id}/deactivate`,
  );
  expect(deactivate.ok()).toBeTruthy();
  await adminApi.dispose();

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Iniciar sesión" }),
  ).toBeVisible();
});

test("UX-005 confirms sources, reloads, reviews an explicit period and submits one variant run", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await ensureAdminSession(page);
  const api = page.context().request;
  const project = await (
    await postWithCsrf(api, "/api/projects", { name: `UX-005 ${Date.now()}` })
  ).json();
  const scenario = await (
    await postWithCsrf(api, `/api/projects/${project.id}/scenarios`, {
      name: "Dos horas de invierno",
    })
  ).json();
  const root = `/api/scenarios/${scenario.id}`;
  const url = `/react/scenarios/${scenario.id}?section=data`;
  await page.goto(`/react/scenarios/${scenario.id}/draft?section=data`);
  await page
    .getByRole("button", { name: "Crear borrador", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Agregar Batería", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Guardar modelo", exact: true })
    .click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();
  const uploaded = await api.post(`${root}/draft/time-series-sources/upload`, {
    headers: { "X-CSRF-Token": await csrfToken(api) },
    multipart: {
      source_file: {
        name: "precios.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "time,hours,price\n2026-01-01T00:00:00,1,50\n2026-01-01T01:00:00,1,70\n",
        ),
      },
    },
  });
  expect(uploaded.ok()).toBeTruthy();
  const source = (await uploaded.json()).source;
  const imported = await postWithCsrf(
    api,
    `${root}/draft/time-series-sources/${source.id}/catalog-import`,
    {
      set_name: "Precio invierno",
      version_label: "v1",
      data_kind: "real",
      timezone: "America/Santiago",
      timestamp_column: "time",
      duration_hours_column: "hours",
      signal_mappings: [
        {
          source_column: "price",
          signal_key: "import_price_usd_per_mwh",
          source_unit: "USD/MWh",
        },
      ],
    },
  );
  expect(imported.ok()).toBeTruthy();
  const price = (await imported.json()).time_series_set;
  await page.goto(url);
  await expect(
    page.getByRole("button", { name: "Ejecutar variante", exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath("preparacion-pendiente.png"),
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "Corregir price_usd_per_mwh (grid_1)" })
    .focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByLabel("Serie de precio (price_usd_per_mwh)"),
  ).toBeFocused();
  await page
    .getByLabel("Serie de precio (price_usd_per_mwh)")
    .selectOption(String(price.id));
  await page
    .getByRole("button", { name: "Confirmar fuentes", exact: true })
    .click();
  await expect(
    page.getByText(
      "Fuentes confirmadas. Revisa la preparación antes de ejecutar.",
    ),
  ).toBeVisible();
  expect((await (await api.get(`${root}/runs`)).json()).runs).toEqual([]);
  expect((await (await api.get(`${root}/versions`)).json()).versions).toEqual(
    [],
  );
  await page.reload();
  await expect(
    page.getByLabel("Serie de precio (price_usd_per_mwh)"),
  ).toHaveValue(String(price.id));
  await page
    .getByRole("button", { name: "Revisar preparación", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Ejecutar variante", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText("Duración: 2 horas")).toBeVisible();
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
    { width: 320, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.screenshot({
      path: testInfo.outputPath(`preparacion-${viewport.width}.png`),
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBeTruthy();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = "2";
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: testInfo.outputPath("preparacion-zoom-200.png"),
    fullPage: true,
  });
  await page.evaluate(() => {
    document.documentElement.style.zoom = "1";
  });
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(
    accessibility.violations.filter((item) =>
      ["serious", "critical"].includes(item.impact ?? ""),
    ),
  ).toEqual([]);
  await page
    .getByRole("button", { name: "Ejecutar variante", exact: true })
    .dblclick();
  await expect(page).toHaveURL(/\/react\/runs\/\d+$/);
  const runs = (await (await api.get(`${root}/runs`)).json()).runs;
  expect(runs).toHaveLength(1);
  const version = (
    await (
      await api.get(`/api/scenario-versions/${runs[0].scenario_version_id}`)
    ).json()
  ).scenario_version;
  expect(version.generation_metadata.date_range).toEqual({
    start: "2026-01-01T00:00:00-03:00",
    end: "2026-01-01T02:00:00-03:00",
  });
});

test("UX-001 keeps task context and pending model edits through navigation and reload", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await ensureAdminSession(page);
  const api = page.context().request;
  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: `UX-001 Planta Norte ${Date.now()}`,
  });
  expect(projectResponse.status()).toBe(201);
  const project = (await projectResponse.json()) as {
    id: number;
    name: string;
  };
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    { name: "Preparación de invierno" },
  );
  expect(scenarioResponse.status()).toBe(201);
  const scenario = (await scenarioResponse.json()) as {
    id: number;
    name: string;
  };
  const scenarioPath = `/react/scenarios/${scenario.id}`;

  await page.goto(`${scenarioPath}?origin=review&section=advanced`);
  await page.getByRole("link", { name: "Modelo", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Modelo en edición" }),
  ).toBeFocused();
  await page
    .getByRole("button", { name: "Crear borrador", exact: true })
    .click();
  await page.getByLabel("Nombre del caso").fill("Invierno guardado");
  await page
    .getByRole("navigation", { name: "Navegación principal" })
    .getByRole("link", { name: "Proyectos", exact: true })
    .click();
  await page.getByRole("button", { name: "Seguir editando" }).click();
  await expect(page.getByLabel("Nombre del caso")).toHaveValue(
    "Invierno guardado",
  );
  await page
    .getByRole("button", { name: "Guardar modelo", exact: true })
    .click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Ruta", exact: true })
    .getByRole("link", { name: scenario.name, exact: true })
    .click();
  await expect(page).toHaveURL(
    `${scenarioPath}?origin=review&section=advanced`,
  );
  await expect(
    page.getByRole("heading", { name: "Versiones inmutables" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Avanzado", exact: true }),
  ).toHaveAttribute("aria-current", "page");

  await page.getByRole("link", { name: "Datos", exact: true }).click();
  // Production has a fixed period. Exercise the editable analysis variant.
  await page
    .getByLabel("Variante activa", { exact: true })
    .selectOption({ label: "Default" });
  await page.getByText("Entrada ISO avanzada", { exact: true }).click();
  await page
    .getByLabel("Inicio de rango", { exact: true })
    .fill("2026-01-01T00:00:00-03:00");
  await page.getByRole("link", { name: "Ejecuciones", exact: true }).click();
  await page.goBack();
  await expect(page.getByLabel("Inicio de rango", { exact: true })).toHaveValue(
    "2026-01-01T00:00:00-03:00",
  );
  await page.goForward();
  await expect(
    page.getByRole("heading", { name: "Corridas", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Resumen", exact: true }).click();
  await page.getByRole("link", { name: "Editar sistema", exact: true }).click();
  await page.reload();
  await expect(page.getByLabel("Nombre del caso")).toHaveValue(
    "Invierno guardado",
  );

  // An unknown section is not a redirect target and falls back to the summary.
  await page.goto(`${scenarioPath}?section=https%3A%2F%2Fexample.com`);
  await expect(
    page.getByRole("link", { name: "Resumen", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  for (const width of [1440, 1280, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
    await page.goto(`${scenarioPath}?section=summary`);
    await expect(
      page.getByRole("link", { name: "Editar sistema" }),
    ).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath(`escenario-${width}.png`),
      fullPage: true,
    });
    if (width === 320) {
      const audit = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(
        audit.violations.filter((v) =>
          ["serious", "critical"].includes(v.impact || ""),
        ),
      ).toEqual([]);
    }
    await page.goto(`/react/projects/${project.id}`);
    await expect(
      page.getByRole("heading", { name: project.name }),
    ).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath(`proyecto-${width}.png`),
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(
    audit.violations.filter((v) =>
      ["serious", "critical"].includes(v.impact || ""),
    ),
  ).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
  // CSS zoom exercises enlarged controls and reflow; this is not a screen-reader audit.
  await page.evaluate(() => {
    document.body.style.zoom = "2";
  });
  await page.getByRole("link", { name: "Consolas", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: project.name })).toBeFocused();
  await expect(
    page.getByRole("link", { name: `Consolas de ${scenario.name}` }),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath("proyecto-zoom-200.png"),
    fullPage: true,
  });
});

test("React analyst workspace creates a project and scenario, then preserves direct scenario refresh", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const suffix = Date.now();
  const projectName = `Hybrid PMGD ${suffix}`;
  const scenarioName = `Base case ${suffix}`;
  const guide = page.getByRole("link", { name: "Documentación", exact: true });
  await expect(guide).toHaveAttribute("href", "/docs/agents/proyectos");

  await page.getByRole("button", { name: "Nuevo proyecto" }).click();
  await page.getByLabel("Nombre del proyecto").fill(projectName);
  await page
    .getByLabel("Descripción del proyecto")
    .fill("Browser acceptance workspace");
  await page.getByRole("button", { name: "Crear proyecto" }).click();

  await expect(page.getByRole("link", { name: projectName })).toBeVisible();
  await page.getByRole("link", { name: projectName }).click();
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();
  await expect(
    page.getByText("Crea un escenario para guardar variantes del proyecto."),
  ).toBeVisible();

  await page.getByLabel("Nombre del escenario").fill(scenarioName);
  await page
    .getByLabel("Descripción del escenario")
    .fill("Initial modeling branch");
  await page.getByRole("button", { name: "Crear escenario" }).click();

  await expect(page).toHaveURL(/\/react\/scenarios\/\d+$/);
  await expect(page.getByRole("heading", { name: scenarioName })).toBeVisible();
  await expect(guide).toHaveAttribute("href", "/docs/agents/escenarios");
  await page.getByRole("link", { name: "Avanzado", exact: true }).click();
  await expect(
    page.getByText("Aun no hay versiones inmutables."),
  ).toBeVisible();
  await page.getByRole("link", { name: "Ejecuciones", exact: true }).click();
  await expect(
    page.getByText("Aún no hay corridas para este escenario."),
  ).toBeVisible();

  const scenarioUrl = page.url();
  const markdown = page.locator('head link[type="text/markdown"]');
  await expect(markdown).toHaveAttribute("href", "/docs/agents/resultados.md");
  const opened = page.waitForEvent("popup");
  await guide.click();
  const reader = await opened;
  await expect(
    reader.getByRole("heading", { name: "Ejecuciones y resultados" }),
  ).toBeVisible();
  await reader.close();
  await page.reload();
  await expect(page).toHaveURL(scenarioUrl);
  await expect(markdown).toHaveAttribute("href", "/docs/agents/resultados.md");
  await expect(page.getByRole("heading", { name: scenarioName })).toBeVisible();

  await page.goBack();
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole("heading", { name: projectName })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: scenarioName })).toBeVisible();
});

test("UX-002 preserves omitted fields null curves zero limits and false flags after saving a basic edit", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const api = page.context().request;
  const project = await (
    await postWithCsrf(api, "/api/projects", {
      name: `UX-002 paridad ${Date.now()}`,
    })
  ).json();
  const scenario = await (
    await postWithCsrf(api, `/api/projects/${project.id}/scenarios`, {
      name: "Paridad del modelo",
    })
  ).json();
  const document = {
    schema_version: "bess_editor_draft.v1",
    case: { name: "Modelo con campos opcionales" },
    pcc: { id: "bus_1", type: "bus" },
    grid: {
      id: "grid_1",
      import_power_max_mw: 0,
      export_power_max_mw: null,
      prevent_simultaneous_grid_import_export: false,
    },
    solver: { name: "HiGHS" },
    assets: [
      {
        id: "hydro_1",
        type: "hydro",
        storage_min_hm3: 1,
        storage_max_hm3: 5,
        initial_storage_hm3: 2.5,
        generation_mode: "linear",
        power_per_flow_mw_per_m3s: 0.08,
        generation_curve: null,
        reservoir_curve: [
          { storage_hm3: 1, elevation_masl: 700 },
          { storage_hm3: 5, elevation_masl: 720 },
        ],
        terminal_condition: "none",
        terminal_storage_min_hm3: null,
      },
    ],
  };
  expect(
    (
      await postWithCsrf(api, `/api/scenarios/${scenario.id}/draft`, {
        document,
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto(`/react/scenarios/${scenario.id}/draft`);
  await page
    .getByRole("textbox", { name: "Nombre del caso" })
    .fill("Modelo revisado");
  await page
    .getByRole("button", { name: "Guardar modelo", exact: true })
    .click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();
  const { draft } = await (
    await api.get(`/api/scenarios/${scenario.id}/draft`)
  ).json();
  expect(draft.document).toEqual({
    ...document,
    case: { name: "Modelo revisado" },
  });
  await page.reload();
  await expect(
    page.getByRole("textbox", { name: "Nombre del caso" }),
  ).toHaveValue("Modelo revisado");
  await expect(
    page.getByRole("spinbutton", { name: "Importación máxima (MW)" }),
  ).toHaveValue("0");
  await expect(
    page.getByRole("spinbutton", { name: "Exportación máxima (MW)" }),
  ).toHaveValue("");
});

test("UX-002 protects pending model edits through browser back and forward", async ({
  page,
}, testInfo) => {
  await ensureAdminSession(page);
  const api = page.context().request;
  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: `UX-002 ${Date.now()}`,
  });
  expect(projectResponse.ok()).toBeTruthy();
  const project = await projectResponse.json();
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    { name: "Modelo progresivo" },
  );
  expect(scenarioResponse.ok()).toBeTruthy();
  const scenario = await scenarioResponse.json();
  await page.goto(`/react/scenarios/${scenario.id}`);
  await page.getByRole("link", { name: "Crear modelo", exact: true }).click();
  await page
    .getByRole("button", { name: "Crear borrador", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Agregar Batería", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Guardar modelo", exact: true })
    .click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();
  await page
    .getByRole("spinbutton", { name: "Capacidad máxima (MWh)" })
    .fill("12");
  await page.evaluate(() => window.history.back());
  await expect(
    page.getByRole("dialog", { name: "Cambios sin guardar" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Seguir editando" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Seguir editando" }).click();
  await expect(
    page.getByRole("spinbutton", { name: "Capacidad máxima (MWh)" }),
  ).toHaveValue("12");
  await page.evaluate(() => window.history.back());
  await page.getByRole("button", { name: "Descartar cambios" }).click();
  await expect(page).toHaveURL(new RegExp(`/react/scenarios/${scenario.id}$`));
  await page.goForward();
  await expect(
    page.getByRole("spinbutton", { name: "Capacidad máxima (MWh)" }),
  ).toHaveValue("8");
  // A forward destination exists after returning to the saved editor.
  await page
    .getByRole("navigation", { name: "Ruta" })
    .getByRole("link", { name: "Modelo progresivo", exact: true })
    .click();
  await page.goBack();
  await page
    .getByRole("spinbutton", { name: "Capacidad máxima (MWh)" })
    .fill("13");
  await page.evaluate(() => window.history.forward());
  await expect(
    page.getByRole("dialog", { name: "Cambios sin guardar" }),
  ).toBeVisible();
  await page.keyboard.press("Shift+Tab");
  await expect(
    page.getByRole("button", { name: "Descartar cambios" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Seguir editando" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("spinbutton", { name: "Capacidad máxima (MWh)" }),
  ).toHaveValue("13");
  const reloadDialog = page.waitForEvent("dialog");
  await page.evaluate(() => {
    window.setTimeout(() => window.location.reload(), 0);
  });
  const dialog = await reloadDialog;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await expect(
    page.getByRole("spinbutton", { name: "Capacidad máxima (MWh)" }),
  ).toHaveValue("13");
  const popupEvent = page.context().waitForEvent("page");
  await page
    .getByRole("navigation", { name: "Ruta" })
    .getByRole("link", { name: "Modelo progresivo", exact: true })
    .click({ modifiers: ["Control"] });
  const popup = await popupEvent;
  await popup.waitForLoadState();
  await popup.close();
  await expect(
    page.getByRole("spinbutton", { name: "Capacidad máxima (MWh)" }),
  ).toHaveValue("13");
  await page
    .getByRole("button", { name: "Guardar modelo", exact: true })
    .click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("spinbutton", { name: "Capacidad máxima (MWh)" }),
  ).toHaveValue("13");
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
    { width: 320, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await page
      .getByRole("heading", { name: "Modelo en edición" })
      .scrollIntoViewIfNeeded();
    await page.screenshot({
      path: testInfo.outputPath(`modelo-${size.width}.png`),
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = "2";
  });
  await page.screenshot({
    path: testInfo.outputPath("modelo-zoom200.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.evaluate(() => {
    document.documentElement.style.zoom = "1";
  });
  await expect(
    page.getByRole("button", { name: "Agregar Hidro" }),
  ).toBeVisible();
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(
    accessibility.violations.filter((item) =>
      ["serious", "critical"].includes(item.impact || ""),
    ),
  ).toEqual([]);
});

test("React structured draft editor saves multi-asset edits, recovers from one failed save, and reopens persisted state", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const suffix = Date.now();
  const projectName = `Draft PMGD ${suffix}`;
  const scenarioName = `Structured case ${suffix}`;
  let failNextDraftSave = true;

  await page.route("**/api/scenarios/*/draft", async (route) => {
    if (route.request().method() === "PUT" && failNextDraftSave) {
      failNextDraftSave = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ detail: "synthetic save failure" }),
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole("button", { name: "Nuevo proyecto" }).click();
  await page.getByLabel("Nombre del proyecto").fill(projectName);
  await page
    .getByLabel("Descripción del proyecto")
    .fill("Browser draft acceptance");
  await page.getByRole("button", { name: "Crear proyecto" }).click();
  await page.getByRole("link", { name: projectName }).click();
  await page.getByLabel("Nombre del escenario").fill(scenarioName);
  await page
    .getByLabel("Descripción del escenario")
    .fill("Structured editor branch");
  await page.getByRole("button", { name: "Crear escenario" }).click();

  await page.getByRole("link", { name: "Modelo", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Modelo en edición" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Crear borrador" }).click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();

  await page.getByLabel("Nombre del caso").fill("PMGD verano");
  await page.getByLabel("Importación máxima (MW)").fill("12");
  await page.getByLabel("Exportación máxima (MW)").fill("8");
  await page.getByRole("button", { name: "Agregar Batería" }).click();
  await page
    .getByText("Identificación técnica de la batería", { exact: true })
    .click();
  await page.getByLabel("ID de la batería").fill("battery_alpha");
  await page.getByLabel("Potencia máxima de carga (MW)").fill("3");
  await page.getByLabel("Potencia máxima de descarga (MW)").fill("4");
  await page.getByRole("button", { name: "Agregar Renovable" }).click();
  await page
    .getByText("Identificación técnica de renovable", { exact: true })
    .click();
  await page.getByLabel("ID de la renovable").fill("solar_north");
  await expect(page.getByText("Cambios sin guardar")).toBeVisible();

  await page.getByRole("button", { name: "Guardar modelo" }).click();
  await expect(page.getByRole("alert")).toContainText("synthetic save failure");
  await expect(page.getByLabel("Nombre del caso")).toHaveValue("PMGD verano");

  await page.getByRole("button", { name: "Guardar modelo" }).click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();

  await page
    .getByRole("button", { name: "Editar Renovable · solar_north" })
    .click();
  await page.getByRole("button", { name: "Quitar solar_north" }).click();
  await expect(
    page.getByText("Confirma para quitar solar_north"),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Confirmar quitar solar_north" })
    .click();
  await page.getByRole("button", { name: "Guardar modelo" }).click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();

  const draftUrl = page.url();
  await page.reload();
  await expect(page).toHaveURL(draftUrl);
  await expect(page.getByLabel("Nombre del caso")).toHaveValue("PMGD verano");
  await expect(page.getByLabel("ID de la batería")).toHaveValue(
    "battery_alpha",
  );
  await expect(page.getByLabel("ID de la renovable")).toHaveCount(0);
  const hydro = page.getByRole("region", { name: "Hidro", exact: true });
  await expect(hydro).toHaveCount(0);
  await page.getByRole("button", { name: "Agregar Hidro" }).click();
  await expect(page).toHaveURL(draftUrl);
  await expect(hydro.getByRole("heading", { name: "Hidro" })).toBeVisible();
  await hydro.getByRole("button", { name: "Quitar Hidro" }).click();
  await hydro.getByRole("button", { name: "Mantener" }).click();
  await expect(hydro).toBeVisible();
  await hydro.getByRole("button", { name: "Quitar Hidro" }).click();
  await hydro.getByRole("button", { name: "Confirmar quitar Hidro" }).click();
  await expect(hydro).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Agregar Hidro" }).click();
  await expect(hydro).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Agregar Hidro" })).toHaveCount(
    0,
  );
  await hydro
    .getByRole("button", { name: "Abrir diagrama hidráulico" })
    .click();
  await expect(page).toHaveURL(
    draftUrl.replace(/\/draft$/, "/hydraulic-diagram"),
  );
  await expect(
    page.getByRole("heading", { name: "Diagrama hidráulico" }),
  ).toBeVisible();
});

test("React draft editor uploads, maps, edits, and validates time-series sources", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const suffix = Date.now();
  const projectName = `Time-series PMGD ${suffix}`;
  const scenarioName = `Source workflow ${suffix}`;

  await page.getByRole("button", { name: "Nuevo proyecto" }).click();
  await page.getByLabel("Nombre del proyecto").fill(projectName);
  await page
    .getByLabel("Descripción del proyecto")
    .fill("Browser time-series acceptance");
  await page.getByRole("button", { name: "Crear proyecto" }).click();
  await page.getByRole("link", { name: projectName }).click();
  await page.getByLabel("Nombre del escenario").fill(scenarioName);
  await page
    .getByLabel("Descripción del escenario")
    .fill("Upload and mapping branch");
  await page.getByRole("button", { name: "Crear escenario" }).click();

  await page.getByRole("link", { name: "Modelo", exact: true }).click();
  await page.getByRole("button", { name: "Crear borrador" }).click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Agregar Demanda" }).click();
  await page.getByRole("button", { name: "Agregar Renovable" }).click();
  await page.getByRole("button", { name: "Guardar modelo" }).click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();

  await page
    .getByText(
      "Herramientas de compatibilidad: fuente del modelo y extracción",
      { exact: true },
    )
    .click();
  const csvText = [
    "period_start,hours,buy_cost,sell_revenue,solar_1_available_mw,load_1_demand_mw,hydro_inflow_m3s",
    "2026-01-01T00:00:00,1.0,55.0,42.0,3.5,2.0,25.0",
    "2026-01-01T01:00:00,1.0,60.0,48.0,4.0,2.5,30.0",
    "",
  ].join("\n");
  await page.getByLabel("Source file").setInputFiles({
    name: "source.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csvText),
  });
  await page.getByRole("button", { name: "Upload source" }).click();
  await expect(page.getByText("source.csv")).toBeVisible();
  await expect(
    page.getByLabel("Source preview").getByRole("columnheader", {
      name: "buy_cost",
    }),
  ).toBeVisible();
  await expect(page.getByText("2026-01-01T00:00:00")).toBeVisible();

  await page.getByLabel("Import price column").selectOption("buy_cost");
  await page.getByLabel("Export price column").selectOption("sell_revenue");
  await page.getByRole("button", { name: "Save mapping" }).click();
  await expect(page.getByText("Valid mapped rows: 2")).toBeVisible();

  await page.getByLabel("Row 1 load_1_demand_mw").fill("-1");
  await page.getByRole("button", { name: "Save rows" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "row 2: load load_1 demand must be nonnegative",
  );
  await page.getByLabel("Row 1 load_1_demand_mw").fill("2.25");
  await page.getByRole("button", { name: "Save rows" }).click();
  await expect(page.getByText("Rows saved")).toBeVisible();
  await expect(page.getByText("Valid mapped rows: 2")).toBeVisible();

  const workbook = workbookBuffer();
  await page.getByLabel("Source file").setInputFiles({
    name: "source.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: workbook,
  });
  await page.getByRole("button", { name: "Upload source" }).click();
  await expect(page.getByText("source.xlsx")).toBeVisible();
  await page.getByLabel("Sheet").selectOption("Inputs");
  await expect(page.getByText("Selected sheet: Inputs")).toBeVisible();
  await expect(page.getByText("2026-01-02T00:00:00")).toBeVisible();
});

test("React case validation and versioning covers generated and expert paths", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await ensureAdminSession(page);
  const suffix = Date.now();
  const projectName = `Validation PMGD ${suffix}`;
  const scenarioName = `Version loop ${suffix}`;
  const sampleCasePath = resolve(
    "..",
    "data/cases/hybrid_system/system_case.json",
  );
  const sampleCase = readFileSync(sampleCasePath, "utf-8");

  await page.getByRole("button", { name: "Nuevo proyecto" }).click();
  await page.getByLabel("Nombre del proyecto").fill(projectName);
  await page
    .getByLabel("Descripción del proyecto")
    .fill("Browser validation acceptance");
  await page.getByRole("button", { name: "Crear proyecto" }).click();
  await page.getByRole("link", { name: projectName }).click();
  await page.getByLabel("Nombre del escenario").fill(scenarioName);
  await page
    .getByLabel("Descripción del escenario")
    .fill("Generate validate promote branch");
  await page.getByRole("button", { name: "Crear escenario" }).click();

  await page.getByRole("link", { name: "Modelo", exact: true }).click();
  await page.getByRole("button", { name: "Crear borrador" }).click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Agregar Batería" }).click();
  await page.getByRole("button", { name: "Agregar Demanda" }).click();
  await page.getByRole("button", { name: "Agregar Renovable" }).click();
  await page.getByRole("button", { name: "Guardar modelo" }).click();
  await expect(page.getByText("Guardado", { exact: true })).toBeVisible();

  const csvText = [
    "period_start,hours,buy_cost,sell_revenue,solar_1_available_mw,load_1_demand_mw",
    "2026-01-01T00:00:00,1.0,55.0,42.0,3.5,2.0",
    "2026-01-01T01:00:00,1.0,60.0,48.0,4.0,2.5",
    "",
  ].join("\n");
  await page.getByLabel("Source file").setInputFiles({
    name: "validation-source.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csvText),
  });
  await page
    .getByText(
      "Herramientas de compatibilidad: fuente del modelo y extracción",
      { exact: true },
    )
    .click();
  await page.getByRole("button", { name: "Upload source" }).click();
  await expect(page.getByText("validation-source.csv")).toBeVisible();
  await page.getByLabel("Import price column").selectOption("buy_cost");
  await page.getByLabel("Export price column").selectOption("sell_revenue");
  await page.getByRole("button", { name: "Save mapping" }).click();
  await expect(page.getByText("Valid mapped rows: 2")).toBeVisible();

  await page.getByRole("button", { name: "Generar preview" }).click();
  await expect(page.getByLabel("Generated system_case")).toHaveValue(
    /import_price_usd_per_mwh/,
  );
  await page.getByRole("button", { name: "Validar con Julia" }).click();
  await expect(page.getByText("Validacion vigente")).toBeVisible({
    timeout: 30_000,
  });
  await page.getByRole("button", { name: "Promover version" }).click();
  await expect(page.locator("a", { hasText: "Versión 1" })).toBeVisible();
  await page.locator("a", { hasText: "Versión 1" }).click();
  await page.getByText("Ver instantánea técnica").click();
  await expect(
    page
      .locator("pre.json-panel")
      .filter({ hasText: "import_price_usd_per_mwh" })
      .last(),
  ).toBeVisible();

  await page.getByRole("link", { name: scenarioName }).click();
  await page.getByRole("link", { name: "Modelo", exact: true }).click();
  await page.getByLabel("Nombre del caso").fill(`${scenarioName} stale`);
  await expect(
    page.getByText("Validacion stale; valida de nuevo antes de promover."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Promover version" }),
  ).toBeDisabled();
  await page.getByRole("link", { name: scenarioName }).click();
  await page.getByRole("button", { name: "Descartar cambios" }).click();

  await page.locator("#system_case_json").fill("{bad");
  await page.getByRole("button", { name: "Crear version" }).click();
  await expect(page.getByRole("alert")).toContainText("Malformed JSON");
  await page.locator("#system_case_json").fill(sampleCase);
  await page.getByRole("button", { name: "Crear version" }).click();
  await expect(page.locator("a", { hasText: "Versión 2" })).toBeVisible();

  await page.getByLabel("Subir system_case JSON").setInputFiles(sampleCasePath);
  const uploadResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/scenarios/") &&
      response.url().endsWith("/versions/upload") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Subir version" }).click();
  const uploadedVersion = (await (await uploadResponse).json()) as {
    id: number;
    version_number: number;
  };
  await expect(
    page.locator("a", {
      hasText: `Version ${uploadedVersion.version_number}`,
    }),
  ).toBeVisible();

  const runResponse = await postWithCsrf(
    page.context().request,
    `/api/scenario-versions/${uploadedVersion.id}/runs`,
  );
  expect(runResponse.status()).toBe(201);

  await page
    .getByRole("button", {
      name: `Eliminar version ${uploadedVersion.version_number}`,
    })
    .click();
  await page
    .getByRole("button", {
      name: `Confirmar eliminar version ${uploadedVersion.version_number}`,
    })
    .click();
  await expect(page.getByRole("alert")).toContainText("referenced by runs");

  await page.getByRole("button", { name: "Eliminar version 2" }).click();
  await page
    .getByRole("button", { name: "Confirmar eliminar version 2" })
    .click();
  await expect(page.locator("a", { hasText: "Versión 2" })).toHaveCount(0);
});

test("React manual run lifecycle launches, polls success, and exposes failure logs", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const suffix = Date.now();
  const api = page.context().request;
  const sampleCase = readFileSync(
    resolve("..", "data/cases/hybrid_system/system_case.json"),
    "utf-8",
  );

  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: `Run PMGD ${suffix}`,
    description: "Manual run browser acceptance",
  });
  expect(projectResponse.ok()).toBeTruthy();
  const project = (await projectResponse.json()) as { id: number };
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    {
      name: `Run lifecycle ${suffix}`,
      description: "Success and failure run states",
    },
  );
  expect(scenarioResponse.ok()).toBeTruthy();
  const scenario = (await scenarioResponse.json()) as { id: number };

  const successVersionResponse = await postWithCsrf(
    api,
    `/api/scenarios/${scenario.id}/versions`,
    { system_case_json: sampleCase },
  );
  expect(successVersionResponse.status()).toBe(201);
  const successVersion = (await successVersionResponse.json()) as {
    id: number;
    version_number: number;
  };

  await page.goto(`/react/scenario-versions/${successVersion.id}`);
  await expect(
    page.getByRole("heading", {
      name: `Version ${successVersion.version_number}`,
    }),
  ).toBeVisible();
  const successLaunch = page.waitForResponse(
    (response) =>
      response
        .url()
        .endsWith(`/api/scenario-versions/${successVersion.id}/runs`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Iniciar ejecución" }).click();
  const successRun = (await (await successLaunch).json()) as {
    id: number;
    scenario_version_id: number;
    created_at: string;
  };
  let successPollCount = 0;
  await page.route(`**/api/runs/${successRun.id}`, async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    successPollCount += 1;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        run: {
          ...successRun,
          status: successPollCount < 2 ? "running" : "succeeded",
          started_at: "2026-06-23T12:15:01Z",
          finished_at: successPollCount < 2 ? null : "2026-06-23T12:15:03Z",
          duration_seconds: successPollCount < 2 ? null : 2,
          exit_code: successPollCount < 2 ? null : 0,
          error_message: "",
          stdout: "",
          stderr: "",
          trigger_type: "manual",
          triggered_by: "internal_analyst",
        },
      }),
    });
  });
  await expect(page).toHaveURL(new RegExp(`/react/runs/${successRun.id}$`));
  await expect(
    page.getByRole("heading", { name: `Ejecución ${successRun.id}` }),
  ).toBeVisible();
  await expect(page.getByText("Finalizada", { exact: true })).toBeVisible({
    timeout: 5000,
  });
  await page.getByText("Detalle técnico y auditoría", { exact: true }).click();
  await expect(page.getByText("2026-06-23T12:15:01Z")).toBeVisible();
  await expect(page.getByText("2026-06-23T12:15:03Z")).toBeVisible();
  await expect(page.getByText("2.00 s")).toBeVisible();
  await expect(
    page.getByLabel("Registro de ejecución").getByText("0", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("link", {
        name: `Version ${successVersion.version_number}`,
      })
      .first(),
  ).toBeVisible();

  const failureVersionResponse = await postWithCsrf(
    api,
    `/api/scenarios/${scenario.id}/versions`,
    { system_case_json: sampleCase },
  );
  expect(failureVersionResponse.status()).toBe(201);
  const failureVersion = (await failureVersionResponse.json()) as {
    id: number;
    version_number: number;
  };

  await page.goto(`/react/scenario-versions/${failureVersion.id}`);
  const failureLaunch = page.waitForResponse(
    (response) =>
      response
        .url()
        .endsWith(`/api/scenario-versions/${failureVersion.id}/runs`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Iniciar ejecución" }).click();
  const failureRun = (await (await failureLaunch).json()) as {
    id: number;
    scenario_version_id: number;
    created_at: string;
  };
  let failurePollCount = 0;
  await page.route(`**/api/runs/${failureRun.id}`, async (route) => {
    if (route.request().method() !== "GET") {
      await route.continue();
      return;
    }
    failurePollCount += 1;
    if (failurePollCount === 1) {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ detail: "temporary polling outage" }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        run: {
          ...failureRun,
          status: failurePollCount === 2 ? "running" : "failed",
          started_at: "2026-06-23T12:16:01Z",
          finished_at: failurePollCount === 2 ? null : "2026-06-23T12:16:03Z",
          duration_seconds: failurePollCount === 2 ? null : 2,
          exit_code: failurePollCount === 2 ? null : 23,
          error_message: "optimization failed before solve",
          error_payload: {
            status: "error",
            message: "optimization failed before solve",
          },
          stdout: "solver stdout\nsecond line\n",
          stderr:
            '{"status":"error","message":"optimization failed before solve"}\n',
          trigger_type: "manual",
          triggered_by: "internal_analyst",
        },
      }),
    });
  });
  await expect(page).toHaveURL(new RegExp(`/react/runs/${failureRun.id}$`));
  await expect(
    page.getByText("Reintentando consulta de la ejecución."),
  ).toBeVisible({ timeout: 5000 });
  await expect(page.getByText("Fallida", { exact: true })).toBeVisible({
    timeout: 6000,
  });
  await expect(
    page.getByText("optimization failed before solve").first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ver diagnóstico" }).click();
  await expect(page.getByText(/solver stdout/)).toBeVisible();
  await expect(page.getByText(/second line/)).toBeVisible();
  await expect(page.getByText(/"status":"error"/)).toBeVisible();
});

test("React run results renders Plotly charts, tables, missing legacy columns, and artifact downloads", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const suffix = Date.now();
  const api = page.context().request;
  const sampleCase = readFileSync(
    resolve("..", "data/cases/hybrid_system/system_case.json"),
    "utf-8",
  );

  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: `Results PMGD ${suffix}`,
    description: "Run results browser acceptance",
  });
  expect(projectResponse.ok()).toBeTruthy();
  const project = (await projectResponse.json()) as { id: number };
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    {
      name: `Results review ${suffix}`,
      description: "Charts tables artifacts",
    },
  );
  expect(scenarioResponse.ok()).toBeTruthy();
  const scenario = (await scenarioResponse.json()) as { id: number };
  const versionResponse = await postWithCsrf(
    api,
    `/api/scenarios/${scenario.id}/versions`,
    { system_case_json: sampleCase },
  );
  expect(versionResponse.status()).toBe(201);
  const version = (await versionResponse.json()) as {
    id: number;
    version_number: number;
  };
  const runResponse = await postWithCsrf(
    api,
    `/api/scenario-versions/${version.id}/runs`,
  );
  expect(runResponse.status()).toBe(201);
  const run = (await runResponse.json()) as {
    id: number;
    scenario_version_id: number;
    created_at: string;
  };

  const succeededRun = {
    ...run,
    status: "succeeded",
    started_at: "2026-06-24T10:00:01Z",
    finished_at: "2026-06-24T10:00:03Z",
    duration_seconds: 2,
    exit_code: 0,
    error_message: "",
    stdout: "",
    stderr: "",
    trigger_type: "manual",
    triggered_by: "internal_analyst",
  };
  const labels = ["2026-01-01T00:00:00", "2026-01-01T01:00:00"];
  const modernResults = {
    summary: {
      case_name: "hydro_system",
      schema_version: "bess_system_dispatch.v2",
      solver_name: "HiGHS",
      solver_status: "OPTIMAL",
      termination_status: "OPTIMAL",
      objective_value_usd: 900,
      hydro_totals: {
        total_hydro_generation_mwh: 5,
        terminal_water_value_usd: 550,
      },
    },
    dispatch_table: {
      columns: [
        "timestamp",
        "export_price_usd_per_mwh",
        "grid_import_mw",
        "grid_export_mw",
        "renewable_used_mw",
        "battery_charge_mw",
        "battery_discharge_mw",
        "battery_energy_mwh",
        "total_hydro_power_mw",
        "total_hydro_storage_hm3",
        "period_profit_usd",
      ],
      rows: [
        {
          timestamp: labels[0],
          export_price_usd_per_mwh: "80.0",
          grid_import_mw: "0.0",
          grid_export_mw: "2.0",
          renewable_used_mw: "1.0",
          battery_charge_mw: "0.0",
          battery_discharge_mw: "0.5",
          battery_energy_mwh: "10.0",
          total_hydro_power_mw: "2.0",
          total_hydro_storage_hm3: "3.0",
          period_profit_usd: "160.0",
        },
        {
          timestamp: labels[1],
          export_price_usd_per_mwh: "100.0",
          grid_import_mw: "0.0",
          grid_export_mw: "3.0",
          renewable_used_mw: "1.5",
          battery_charge_mw: "0.0",
          battery_discharge_mw: "0.25",
          battery_energy_mwh: "9.5",
          total_hydro_power_mw: "3.0",
          total_hydro_storage_hm3: "3.2",
          period_profit_usd: "849.0",
        },
      ],
    },
    asset_dispatch_table: {
      columns: [
        "timestamp",
        "asset_id",
        "asset_type",
        "hydro_power_mw",
        "hydro_reservoir_elevation_masl",
      ],
      rows: [
        {
          timestamp: labels[0],
          asset_id: "hydro_1",
          asset_type: "hydro",
          hydro_power_mw: "2.0",
          hydro_reservoir_elevation_masl: "710.0",
        },
      ],
    },
    charts: {
      price: chart("price", "Energy Price", labels, [
        [
          "export_price_usd_per_mwh",
          "Export Price USD/MWh",
          "USD/MWh",
          [80, 100],
        ],
      ]),
      grid_import_export: chart(
        "grid-import-export",
        "Grid Import / Export",
        labels,
        [
          ["grid_import_mw", "Grid Import MW", "MW", [0, 0]],
          ["grid_export_mw", "Grid Export MW", "MW", [2, 3]],
        ],
      ),
      renewable_used_curtailed: chart(
        "renewable-used-curtailed",
        "Renewable Used / Curtailed",
        labels,
        [["renewable_used_mw", "Renewable Used MW", "MW", [1, 1.5]]],
      ),
      bess_charge_discharge_soc: chart(
        "bess-charge-discharge-soc",
        "BESS Charge / Discharge / SOC",
        labels,
        [
          ["battery_discharge_mw", "BESS Discharge MW", "MW", [0.5, 0.25]],
          ["battery_energy_mwh", "BESS SOC MWh", "MWh", [10, 9.5]],
        ],
      ),
      hydro_power: chart("hydro-power", "Hydro Power", labels, [
        ["total_hydro_power_mw", "Hydro Power MW", "MW", [2, 3]],
      ]),
      hydro_storage: chart("hydro-storage", "Hydro Storage", labels, [
        ["total_hydro_storage_hm3", "Hydro Storage hm3", "hm3", [3, 3.2]],
      ]),
      period_profit: chart("period-profit", "Period Profit", labels, [
        ["period_profit_usd", "Period Profit USD", "USD", [160, 849]],
      ]),
    },
    plot_series: [],
  };
  const artifact = {
    id: 901,
    run_id: run.id,
    artifact_type: "summary_json",
    path: "safe/artifacts/runs/results/summary.json",
    display_name: "summary.json",
    media_type: "application/json",
    byte_size: 42,
    created_at: "2026-06-24T10:00:03Z",
    download_url: "/api/run-artifacts/901/download",
  };

  await page.route(`**/api/runs/${run.id}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ run: succeededRun }),
    });
  });
  await page.route(`**/api/runs/${run.id}/results`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ results: modernResults }),
    });
  });
  await page.route(`**/api/runs/${run.id}/artifacts`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ artifacts: [artifact] }),
    });
  });
  await page.route("**/api/run-artifacts/901/download", async (route) => {
    await route.fulfill({
      status: 200,
      headers: {
        "content-type": "application/json",
        "content-disposition": 'attachment; filename="summary.json"',
      },
      body: JSON.stringify({ termination_status: "OPTIMAL" }),
    });
  });

  await page.goto(`/react/runs/${run.id}`);
  await expect(
    page.getByRole("heading", { name: `Ejecución ${run.id}` }),
  ).toBeVisible();
  await page.getByText("Ver resumen completo", { exact: true }).click();
  await expect(page.getByText("hydro_system")).toBeVisible();
  await expect(page.getByText("total_hydro_generation_mwh")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Energy Price" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Hydro Power" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Period Profit" }),
  ).toBeVisible();
  await expect(page.locator(".js-plotly-plot").first()).toBeVisible({
    timeout: 10_000,
  });
  await page.getByText("Ver tablas de resultados", { exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Despacho del sistema" }),
  ).toBeVisible();
  await expect(page.getByText("total_hydro_power_mw")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Despacho por componente" }),
  ).toBeVisible();
  await expect(page.getByText("hydro_1")).toBeVisible();
  await page.getByText("Detalle técnico y auditoría", { exact: true }).click();
  await expect(page.getByText("application/json")).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "summary.json" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("summary.json");

  const legacyRunResponse = await postWithCsrf(
    api,
    `/api/scenario-versions/${version.id}/runs`,
  );
  expect(legacyRunResponse.status()).toBe(201);
  const legacyRun = (await legacyRunResponse.json()) as {
    id: number;
    scenario_version_id: number;
    created_at: string;
  };
  await page.route(`**/api/runs/${legacyRun.id}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        run: {
          ...succeededRun,
          id: legacyRun.id,
          scenario_version_id: legacyRun.scenario_version_id,
          created_at: legacyRun.created_at,
        },
      }),
    });
  });
  await page.route(`**/api/runs/${legacyRun.id}/results`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        results: {
          ...modernResults,
          summary: {
            case_name: "legacy_system",
            schema_version: "bess_system_dispatch.v1",
            price_mode: "single_price",
          },
          charts: {
            ...modernResults.charts,
            hydro_power: {
              id: "hydro-power",
              title: "Hydro Power",
              available: false,
              labels: [],
              series: [],
              missing_columns: ["total_hydro_power_mw"],
              message: "Missing columns: total_hydro_power_mw",
            },
          },
        },
      }),
    });
  });
  await page.route(`**/api/runs/${legacyRun.id}/artifacts`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ artifacts: [] }),
    });
  });

  await page.goto(`/react/runs/${legacyRun.id}`);
  await page.getByText("Ver resumen completo", { exact: true }).click();
  await expect(page.getByText("legacy_system")).toBeVisible();
  await expect(page.getByText("Gráficos no disponibles")).toBeVisible();
  await expect(
    page.getByText("Missing columns: total_hydro_power_mw"),
  ).toBeVisible();
  await page.reload();
  await page.getByText("Ver resumen completo", { exact: true }).click();
  await expect(page.getByText("legacy_system")).toBeVisible();
  await expect(
    page.getByText("Missing columns: total_hydro_power_mw"),
  ).toBeVisible();
});

test("UX-007 preserves report configuration and explicitly publishes the chosen result to an authorized client", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  await ensureAdminSession(page);
  const api = page.context().request;
  const suffix = Date.now();
  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: `Informes UX-007 ${suffix}`,
  });
  expect(projectResponse.ok()).toBeTruthy();
  const project = (await projectResponse.json()) as { id: number };
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    { name: "Invierno" },
  );
  expect(scenarioResponse.ok()).toBeTruthy();
  const scenario = (await scenarioResponse.json()) as { id: number };
  const versionResponse = await postWithCsrf(
    api,
    `/api/scenarios/${scenario.id}/versions`,
    {
      system_case_json: readFileSync(
        resolve("..", "data/cases/hybrid_system/system_case.json"),
        "utf-8",
      ),
    },
  );
  expect(versionResponse.status()).toBe(201);
  const version = (await versionResponse.json()) as { id: number };
  const runResponse = await postWithCsrf(
    api,
    `/api/scenario-versions/${version.id}/runs`,
  );
  expect(runResponse.status()).toBe(201);
  const run = (await runResponse.json()) as { id: number };
  const saved = await putWithCsrf(
    api,
    `/api/projects/${project.id}/portal-configuration`,
    {
      document: portalKpiDocument("Marca inicial"),
      status: "active",
      expected_revision: 0,
    },
  );
  expect(saved.ok()).toBeTruthy();
  const userResponse = await postWithCsrf(api, "/api/admin/users", {
    email: `ux007-${suffix}@example.local`,
    display_name: "Cliente UX",
    role: "external",
    password: "client-pass",
  });
  expect(userResponse.status()).toBe(201);
  const clientUser = (await userResponse.json()).user as { id: number };
  expect(
    (
      await putWithCsrf(
        api,
        `/api/admin/projects/${project.id}/external-access/${clientUser.id}`,
        { portal_view: true, operate: false },
      )
    ).ok(),
  ).toBeTruthy();
  const clientContext = await browser.newContext({
    baseURL: "http://127.0.0.1:8123",
  });
  const client = await clientContext.newPage();
  try {
    await client.goto("/react");
    await client.getByLabel("Email").fill(`ux007-${suffix}@example.local`);
    await client.getByLabel("Contraseña").fill("client-pass");
    await client.getByRole("button", { name: "Entrar" }).click();
    await expect(client).toHaveURL(/\/react\/client$/);
    await page.goto(`/react/runs/${run.id}`);
    await expect(page.getByText("Finalizada", { exact: true })).toBeVisible();
    await page
      .getByRole("link", { name: "Preparar informe", exact: true })
      .click();
    await page
      .getByRole("link", { name: "Configurar informe", exact: true })
      .click();
    await page.getByLabel("Nombre publico").fill("Planta Norte");
    await page
      .getByRole("button", { name: "Indicadores", exact: true })
      .click();
    await expect(page.getByLabel("Etiqueta publica")).toHaveValue(
      "Objective Value",
    );
    await page.getByRole("button", { name: "Descargas", exact: true }).click();
    await expect(page.getByLabel("Mostrar descargas")).toBeChecked();
    await page
      .getByRole("button", { name: "Guardar portal", exact: true })
      .click();
    await expect(
      page.getByText("Configuración guardada", { exact: true }),
    ).toBeVisible();
    await page
      .getByLabel("Nombre de la nueva plantilla")
      .fill("Informe mensual");
    await page
      .getByRole("button", { name: "Crear plantilla", exact: true })
      .click();
    await expect(
      page.getByText("Informe mensual", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Nombre publico")).toHaveValue("Planta Norte");
    await page.setViewportSize({ width: 320, height: 900 });
    await page.getByRole("button", { name: "Tablas", exact: true }).click();
    await page
      .getByRole("button", { name: "Agregar tabla", exact: true })
      .click();
    await page.getByLabel("Filas visibles").fill("0");
    await page
      .getByRole("button", { name: "Identidad y logo", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Guardar portal", exact: true })
      .click();
    await expect(page.getByLabel("Filas visibles")).toBeFocused();
    await expect(page.getByRole("alert")).toContainText("Filas visibles");
    await page.screenshot({
      path: testInfo.outputPath("informe-error-320.png"),
      fullPage: true,
    });
    await page.getByLabel("Filas visibles").fill("24");
    await page
      .getByRole("button", { name: "Quitar tabla", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Identidad y logo", exact: true })
      .click();
    await page.getByLabel("Nombre publico").fill("Nombre pendiente");
    await page.getByRole("link", { name: "Escenarios", exact: true }).click();
    await page
      .getByRole("navigation", { name: "Navegación principal" })
      .getByRole("link", { name: "Proyectos", exact: true })
      .click();
    const leaveDialog = page.getByRole("dialog", {
      name: "Configuración sin guardar",
    });
    await expect(leaveDialog).toBeVisible();
    await expect(
      leaveDialog.getByRole("button", { name: "Seguir editando" }),
    ).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(
      leaveDialog.getByRole("button", { name: "Descartar y salir" }),
    ).toBeFocused();
    await page.screenshot({
      path: testInfo.outputPath("informe-cambios-320.png"),
      fullPage: true,
    });
    const dialogAxe = await new AxeBuilder({ page }).analyze();
    expect(
      dialogAxe.violations.filter((entry) =>
        ["serious", "critical"].includes(entry.impact ?? ""),
      ),
    ).toEqual([]);
    await page.keyboard.press("Escape");
    await page.getByRole("link", { name: "Informes", exact: true }).click();
    await expect(page.getByLabel("Nombre publico")).toHaveValue(
      "Nombre pendiente",
    );
    await page.getByLabel("Nombre publico").fill("Planta Norte");
    await verifyCatalogLayout(page, testInfo, "informe-configuracion");
    await page
      .getByRole("link", {
        name: `Volver a preparar el informe de la ejecución ${run.id}`,
      })
      .click();
    await page
      .getByLabel("Título del informe", { exact: true })
      .fill("Informe de invierno UX-007");
    await page
      .getByLabel("Comentario para el cliente", { exact: true })
      .fill("Resultados revisados para el cliente.");
    const created = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/runs/${run.id}/publications`) &&
        response.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Guardar borrador", exact: true })
      .click();
    const publication = (await (await created).json()).publication as {
      id: number;
    };
    await expect(
      page.getByText("Borrador guardado. Todavía no es visible en el portal."),
    ).toBeVisible();
    await client.reload();
    await client
      .getByRole("link", { name: "Planta Norte", exact: true })
      .click();
    await expect(
      client.getByText("No hay publicaciones activas."),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Vista previa de Informe de invierno UX-007" })
      .click();
    await expect(
      page.getByRole("heading", {
        name: "Informe de invierno UX-007",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByText("1250.5", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Volver al resultado" }),
    ).toHaveAttribute("href", `/react/runs/${run.id}#publications`);
    await verifyCatalogLayout(page, testInfo, "informe-preview");
    await page
      .getByRole("button", { name: "Publicar informe", exact: true })
      .focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("button", { name: "Despublicar informe", exact: true }),
    ).toBeVisible();
    const portalPath = `/react/client/projects/${project.id}/publications/${publication.id}`;
    await client.goto(portalPath);
    await expect(
      client.getByRole("heading", {
        name: "Informe de invierno UX-007",
        exact: true,
      }),
    ).toBeVisible();
    await expect(client.getByText("1250.5", { exact: true })).toBeVisible();
    await expect(
      client.getByText("Planta Norte", { exact: true }).last(),
    ).toBeVisible();
    await expect(
      client.getByText("Contexto interno", { exact: true }),
    ).toHaveCount(0);
    const download = client.waitForEvent("download");
    await client
      .getByRole("link", { name: "summary.json", exact: true })
      .click();
    expect((await download).suggestedFilename()).toBe("summary.json");
    await verifyCatalogLayout(client, testInfo, "informe-portal");
    // Changing the shared project configuration updates this exact report on re-entry.
    await page
      .getByRole("link", { name: "Configurar informe", exact: true })
      .click();
    await page.getByLabel("Nombre publico").fill("Planta Norte revisada");
    await page
      .getByRole("button", { name: "Guardar portal", exact: true })
      .click();
    await expect(
      page.getByText("Configuración guardada", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", {
        name: `Volver a preparar el informe de la ejecución ${run.id}`,
      })
      .click();
    await page
      .getByRole("link", { name: "Vista previa de Informe de invierno UX-007" })
      .click();
    await expect(
      page.getByText("Planta Norte revisada", { exact: true }).last(),
    ).toBeVisible();
    await client.reload();
    await expect(
      client.getByText("Planta Norte revisada", { exact: true }).last(),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Despublicar informe", exact: true })
      .click();
    await expect(page.getByText("Despublicado", { exact: true })).toBeVisible();
    await client.reload();
    await expect(
      client.getByRole("heading", { name: "No encontrado" }),
    ).toBeVisible();
    await expect(client.getByText("1250.5", { exact: true })).toHaveCount(0);
    await page
      .getByRole("button", { name: "Publicar informe", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Despublicar informe", exact: true }),
    ).toBeVisible();
    await client.goto(portalPath);
    await expect(client.getByText("1250.5", { exact: true })).toBeVisible();
    expect(
      (
        await deleteWithCsrf(
          api,
          `/api/admin/projects/${project.id}/external-access/${clientUser.id}`,
        )
      ).ok(),
    ).toBeTruthy();
    await client.reload();
    await expect(
      client.getByRole("heading", { name: "No encontrado" }),
    ).toBeVisible();
    await expect(
      client.getByRole("link", { name: "summary.json" }),
    ).toHaveCount(0);
  } finally {
    await clientContext.close();
  }
});

test("React dashboard templates and publications cover draft preview publish and unpublish", async ({
  page,
}) => {
  await ensureAdminSession(page);
  const suffix = Date.now();
  const api = page.context().request;
  const sampleCase = readFileSync(
    resolve("..", "data/cases/hybrid_system/system_case.json"),
    "utf-8",
  );

  const projectResponse = await postWithCsrf(api, "/api/projects", {
    name: `Publication PMGD ${suffix}`,
    description: "Publication curation browser acceptance",
  });
  expect(projectResponse.ok()).toBeTruthy();
  const project = (await projectResponse.json()) as { id: number };
  const scenarioResponse = await postWithCsrf(
    api,
    `/api/projects/${project.id}/scenarios`,
    {
      name: `Publication case ${suffix}`,
      description: "Dashboard template and publication branch",
    },
  );
  expect(scenarioResponse.ok()).toBeTruthy();
  const scenario = (await scenarioResponse.json()) as { id: number };
  const versionResponse = await postWithCsrf(
    api,
    `/api/scenarios/${scenario.id}/versions`,
    { system_case_json: sampleCase },
  );
  expect(versionResponse.status()).toBe(201);
  const version = (await versionResponse.json()) as {
    id: number;
    version_number: number;
  };
  const runResponse = await postWithCsrf(
    api,
    `/api/scenario-versions/${version.id}/runs`,
  );
  expect(runResponse.status()).toBe(201);
  const run = (await runResponse.json()) as { id: number };
  const portalConfiguration = await putWithCsrf(
    api,
    `/api/projects/${project.id}/portal-configuration`,
    {
      document: portalKpiDocument("Client Board"),
      status: "active",
      expected_revision: 0,
    },
  );
  expect(portalConfiguration.status()).toBe(200);

  await page.goto(`/react/projects/${project.id}`);
  await page.getByRole("link", { name: "Informes", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Plantillas de informe" }),
  ).toBeVisible();

  const templateName = `Client Summary ${suffix}`;
  const updatedTemplateName = `Client Board ${suffix}`;
  await page.getByRole("link", { name: "Informes", exact: true }).click();
  await page.getByLabel("Nombre de la nueva plantilla").fill(templateName);
  await page.getByLabel("Gráfico renovable").uncheck();
  await page.getByLabel("Tabla de despacho por componente").uncheck();
  await page.getByLabel("Límite de filas de las tablas").fill("1");
  await page.getByRole("button", { name: "Crear plantilla" }).click();
  await expect(page.getByText(templateName, { exact: true })).toBeVisible();

  await page.getByRole("button", { name: `Editar ${templateName}` }).click();
  await page
    .getByLabel("Nombre de la plantilla editada")
    .fill(updatedTemplateName);
  await page.getByRole("button", { name: "Actualizar plantilla" }).click();
  await expect(
    page.getByText(updatedTemplateName, { exact: true }),
  ).toBeVisible();

  await page.goto(`/react/runs/${run.id}`);
  await expect(page.getByText("Finalizada", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Informes de esta ejecución" }),
  ).toBeVisible();
  await page.getByLabel("Plantilla del informe").selectOption({
    label: updatedTemplateName,
  });
  await page.getByLabel("Título del informe").fill("Board Dispatch Review");
  await page
    .getByLabel("Comentario para el cliente")
    .fill("Approved assumptions for preview.");
  await page.getByLabel("model_metadata_json").check();
  const createPublication = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/runs/${run.id}/publications`) &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Guardar borrador" }).click();
  const publication = (await (await createPublication).json()) as {
    publication: { id: number };
  };
  await expect(
    page.getByText("Board Dispatch Review", { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator(".role-badge", { hasText: "Borrador" }),
  ).toBeVisible();

  let failNextPublicationUpdate = true;
  await page.route("**/api/publications/*", async (route) => {
    if (route.request().method() === "PUT" && failNextPublicationUpdate) {
      failNextPublicationUpdate = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ detail: "synthetic publication save failure" }),
      });
      return;
    }
    await route.continue();
  });

  await page
    .getByRole("button", { name: "Editar borrador Board Dispatch Review" })
    .click();
  await page
    .getByLabel("Título del informe editado")
    .fill("Board Dispatch Final");
  await page
    .getByLabel("Comentario para el cliente editado")
    .fill("Final preview notes.");
  await page
    .getByRole("button", { name: "Guardar cambios del borrador" })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "synthetic publication save failure",
  );
  await expect(page.getByLabel("Título del informe editado")).toHaveValue(
    "Board Dispatch Final",
  );
  await page
    .getByRole("button", { name: "Guardar cambios del borrador" })
    .click();
  await expect(
    page.getByText("Board Dispatch Final", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Final preview notes.", { exact: true }),
  ).toBeVisible();

  await page
    .getByRole("link", { name: "Vista previa de Board Dispatch Final" })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/react/publications/${publication.publication.id}/preview$`),
  );
  await expect(
    page.getByRole("heading", { name: "Board Dispatch Final" }),
  ).toBeVisible();
  await expect(page.getByText("Final preview notes.")).toBeVisible();
  await expect(page.getByText("Objective Value")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "System Dispatch" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Asset Dispatch" }),
  ).toHaveCount(0);
  await expect(page.getByText("Informes de esta ejecución")).toHaveCount(0);

  await page.goto(`/react/runs/${run.id}`);
  await page
    .getByRole("button", { name: "Publicar Board Dispatch Final" })
    .click();
  await expect(
    page.locator(".role-badge", { hasText: "Publicado" }),
  ).toBeVisible();
  await page.getByText("Historial de publicación", { exact: true }).click();
  await expect(page.getByText("Publicado por")).toBeVisible();
  await expect(page.getByText("admin@example.local").first()).toBeVisible();
  await page
    .getByRole("button", { name: "Despublicar Board Dispatch Final" })
    .click();
  await expect(
    page.locator(".role-badge", { hasText: "Despublicado" }),
  ).toBeVisible();
  await expect(page.getByText("Fecha de despublicación")).toBeVisible();
});

function chart(
  id: string,
  title: string,
  labels: string[],
  series: Array<[string, string, string, number[]]>,
) {
  return {
    id,
    title,
    available: true,
    labels,
    series: series.map(([key, label, unit, values]) => ({
      key,
      label,
      unit,
      values,
    })),
    missing_columns: [],
    message: "",
  };
}

test("UX-006 reads results, audits the snapshot and compares the chosen execution through the real API", async ({
  page,
}, testInfo) => {
  await ensureAdminSession(page);
  const api = page.context().request;
  const projects = (await (await api.get("/api/projects")).json())
    .projects as Array<{ id: number; name: string }>;
  const project = projects.find(
    (item) => item.name === "UX-006 Resultados de referencia",
  )!;
  const scenario = (
    await (await api.get(`/api/projects/${project.id}/scenarios`)).json()
  ).scenarios[0] as { id: number };
  const runs = (
    await (await api.get(`/api/scenarios/${scenario.id}/runs`)).json()
  ).runs as Array<{ id: number; status: string }>;
  const succeeded = runs
    .filter((item) => item.status === "succeeded")
    .sort((left, right) => left.id - right.id);
  const baseline = succeeded[0];
  const candidate = succeeded[1];
  const failed = runs.find((item) => item.status === "failed")!;
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/react/runs/${baseline.id}?origin=ux006&section=runs`);
  await expect(page.getByText("Finalizada", { exact: true })).toBeVisible();
  await expect(page.getByText("1.000 USD", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Contexto de la ejecución" }),
  ).toContainText("[2026-01-01T00:00:00-03:00, 2026-01-01T02:00:00-03:00)");
  await page.screenshot({ path: testInfo.outputPath("resultado-1280.png") });
  await page.getByText("Detalle técnico y auditoría", { exact: true }).click();
  await page.getByText("Ver instantánea técnica", { exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Instantánea técnica" }),
  ).toContainText('"case_name": "hybrid_system"');
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "summary.json", exact: true }).click();
  const download = await downloadPromise;
  expect(
    JSON.parse(readFileSync((await download.path())!, "utf8"))
      .objective_value_usd,
  ).toBe(1000);
  await page.getByText("Detalle técnico y auditoría", { exact: true }).click();
  await page.getByRole("link", { name: "Comparar esta ejecución" }).click();
  await expect(page.getByLabel("Corrida base")).toHaveValue(
    String(baseline.id),
  );
  await expect(page.getByLabel("Corrida candidata")).toHaveValue(
    String(candidate.id),
  );
  await expect(
    page.getByRole("row", {
      name: "Valor objetivo USD 1.000 1.500 500",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Contexto de las corridas" }),
  ).toContainText("Alternativa de invierno");
  await page.reload();
  await expect(page.getByLabel("Corrida base")).toHaveValue(
    String(baseline.id),
  );
  await expect(
    page.getByRole("row", {
      name: "Valor objetivo USD 1.000 1.500 500",
      exact: true,
    }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("comparacion-1280.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 900 });
  await page.screenshot({
    path: testInfo.outputPath("comparacion-320.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  await page.setViewportSize({ width: 1280, height: 720 });
  const violations = (
    await new AxeBuilder({ page }).analyze()
  ).violations.filter(
    (item) => item.impact === "serious" || item.impact === "critical",
  );
  expect(violations).toEqual([]);
  await page.getByRole("link", { name: "Ver ejecución candidata" }).click();
  await expect(page.getByText("1.500 USD", { exact: true })).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: "Ver ejecución base" }).click();
  await expect(page.getByText("1.000 USD", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/origin=ux006/);
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 320, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.screenshot({
      path: testInfo.outputPath(`resultado-${viewport.width}.png`),
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    document.body.style.zoom = "200%";
  });
  await page.screenshot({
    path: testInfo.outputPath("resultado-zoom200.png"),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  expect(
    (await new AxeBuilder({ page }).analyze()).violations.filter(
      (item) => item.impact === "serious" || item.impact === "critical",
    ),
  ).toEqual([]);
  await page.evaluate(() => {
    document.body.style.zoom = "";
  });
  await page.goto(`/react/runs/${failed.id}`);
  await expect(page.getByText("Fallida", { exact: true })).toBeVisible();
  await expect(
    page.getByText("No existe una solución factible para el período.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("fallo-1280.png") });
  await page.getByRole("button", { name: "Ver diagnóstico" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Diagnóstico de la ejecución" }),
  ).toBeFocused();
  await expect(
    page.getByText("Diagnóstico de referencia: modelo inviable.", {
      exact: true,
    }),
  ).toBeVisible();
  expect(
    (await new AxeBuilder({ page }).analyze()).violations.filter(
      (item) => item.impact === "serious" || item.impact === "critical",
    ),
  ).toEqual([]);
});

test("UX-004 follows a model source through association, exact variant use and execution", async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await ensureAdminSession(page);
  const created = await postWithCsrf(page.request, "/api/admin/users", {
    email: "ux004@example.local",
    display_name: "Analista de fuentes",
    role: "analyst",
    password: "ux004-test-only",
  });
  expect(created.status()).toBe(201);
  await page.getByRole("button", { name: "Salir" }).click();
  await page.getByLabel("Email").fill("ux004@example.local");
  await page.getByLabel("Contraseña").fill("ux004-test-only");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/react\/projects$/);
  const fixture = await (
    await page.request.get("/api/auth/ux004-fixture")
  ).json();
  const scenarioPath = `/react/scenarios/${fixture.scenario_id}?section=data&variant=${fixture.variant_id}`;
  await page.goto(scenarioPath);
  await page
    .getByRole("link", { name: "Ver fuentes del componente grid_1" })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Red del modelo" }),
  ).toBeVisible();
  await verifyCatalogLayout(page, testInfo, "objeto");
  await page
    .getByRole("link", { name: "Asociar fuente al objeto", exact: true })
    .click();
  await page
    .getByLabel("Necesidad funcional")
    .selectOption("grid_import_price");
  await page
    .getByRole("radio", { name: "Reutilizar una fuente generica" })
    .check();
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await page.getByLabel("Buscar fuentes candidatas").fill("alternativo");
  await page
    .getByRole("button", { name: "Buscar fuentes", exact: true })
    .click();
  await verifyCatalogLayout(page, testInfo, "candidatos");
  await page
    .getByRole("radio", { name: "Elegir Precio alternativo", exact: true })
    .check();
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await expect(page.getByText("USD/MWh", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Datos o revision ejecutable" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Asociar fuente al objeto", exact: true }),
  ).toBeEnabled();
  await verifyCatalogLayout(page, testInfo, "confirmacion");
  await page.setViewportSize({ width: 320, height: 900 });
  await page
    .getByRole("heading", { name: "Impacto y confirmacion", exact: true })
    .focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Asociar fuente al objeto", exact: true }),
  ).toBeFocused();
  expect(
    await page
      .getByRole("button", { name: "Asociar fuente al objeto", exact: true })
      .evaluate((node) => {
        const box = node.getBoundingClientRect();
        return (
          document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          ) === node
        );
      }),
  ).toBeTruthy();
  await page
    .getByRole("button", { name: "Asociar fuente al objeto", exact: true })
    .click();
  await expect(
    page.getByText(/La fuente quedó asociada al objeto/),
  ).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("link", { name: "Volver al origen" }).click();
  await expect(
    page.getByRole("row", { name: /Precio alternativo/ }),
  ).toContainText("Aun no usada en una variante");
  await page.reload();
  await page
    .getByRole("link", { name: "Usar revision en una variante", exact: true })
    .click();
  await page
    .getByLabel("Necesidad funcional")
    .selectOption("grid_import_price");
  await expect(page.getByLabel("Variante", { exact: true })).toHaveValue(
    String(fixture.variant_id),
  );
  await page
    .getByRole("radio", { name: "Reutilizar una fuente generica" })
    .check();
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await page
    .getByRole("radio", { name: "Elegir Precio alternativo", exact: true })
    .check();
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await page
    .getByLabel("Motivo del reemplazo")
    .fill("Usar el precio revisado para enero");
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await page
    .getByRole("button", { name: "Usar revision en una variante", exact: true })
    .click();
  await expect(
    page.getByText(/La revisión quedó fijada en la variante/),
  ).toBeVisible();
  await page.getByRole("link", { name: "Volver al origen" }).click();
  await expect(
    page.getByRole("row", { name: /Precio alternativo/ }),
  ).toContainText("Usada en Default");
  await verifyCatalogLayout(page, testInfo, "objeto-con-fuente");
  await page.getByRole("link", { name: "Volver al escenario" }).click();
  await expect(page).toHaveURL(
    new RegExp(
      `/react/scenarios/${fixture.scenario_id}\\?section=data&variant=${fixture.variant_id}$`,
    ),
  );
  await page.getByRole("button", { name: "Usar cobertura disponible" }).click();
  await page.getByRole("button", { name: "Revisar preparación" }).click();
  await expect(
    page.getByText("Preparado para ejecutar este período", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Ejecutar variante", exact: true })
    .click();
  await expect(page).toHaveURL(/\/react\/runs\/\d+$/);
  await expect(page.getByText("Finalizada", { exact: true })).toBeVisible();
  await page.goto(
    `/react/time-series/catalog?q=alternativo&visibility_scope=project`,
  );
  await page.getByRole("button", { name: "Inspeccionar", exact: true }).click();
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Inspector de senal" }),
  ).toContainText("Precio alternativo");
  await page
    .getByRole("link", { name: "Abrir el recorrido protegido" })
    .click();
  await page.getByRole("link", { name: "Volver al origen" }).click();
  await expect(page.getByLabel("Buscar", { exact: true })).toHaveValue(
    "alternativo",
  );
  for (const width of [1440, 1280, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
    await page.screenshot({
      path: testInfo.outputPath(`catalogo-${width}.png`),
      fullPage: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
  }
  const accessibility = await new AxeBuilder({ page }).analyze();
  expect(
    accessibility.violations.filter((entry) =>
      ["serious", "critical"].includes(entry.impact ?? ""),
    ),
  ).toEqual([]);
});

test("UX-009 administers independent access, schedules and sensitive actions", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  await ensureAdminSession(page);
  const api = page.request;
  const fixture = (await (await api.get("/api/auth/ux008-fixture")).json()) as {
    project_id: number;
    scenario_id: number;
    variant_id: number;
    horizon: { start: string; end: string };
  };
  const email = `ux009-${Date.now()}@example.local`;
  await page.goto("/react/admin/users");
  await page.getByLabel("Email").fill(email);
  await page
    .getByLabel("Nombre", { exact: true })
    .fill("Persona externa UX-009");
  await page.getByLabel("Contraseña").fill("ux009-test-only");
  await page
    .getByLabel("Rol", { exact: true })
    .selectOption({ label: "Usuario externo" });
  const creation = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/admin/users") &&
      response.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Crear usuario" }).click();
  const createdUser = (await (await creation).json()).user as {
    id: number;
    role: string;
  };
  expect(createdUser.role).toBe("external");
  await expect(page.getByText(`${email} creado.`)).toBeVisible();
  await page.reload();
  await expect(
    page.getByText("Persona externa UX-009 | Usuario externo | Activo", {
      exact: true,
    }),
  ).toBeVisible();
  await verifyCatalogLayout(page, testInfo, "ux009-usuarios");

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = "2";
  });
  const accounts = await page
    .getByRole("region", { name: "Cuentas locales" })
    .boundingBox();
  const newUser = await page
    .getByRole("heading", { name: "Nuevo usuario" })
    .boundingBox();
  expect(accounts).not.toBeNull();
  expect(newUser!.y).toBeGreaterThanOrEqual(accounts!.y + accounts!.height);
  await page.evaluate(() => {
    document.documentElement.style.zoom = "1";
  });
  await page.setViewportSize({ width: 1440, height: 900 });

  const consoleResponse = await postWithCsrf(
    api,
    `/api/scenarios/${fixture.scenario_id}/consoles`,
    {
      source_variant_id: fixture.variant_id,
      document: {
        schema_version: "operator_console_config.v1",
        public_identity: {
          name: "Consola de acceso UX-009",
          description: "Verificación de permisos",
        },
        parameters: [],
        groups: [],
        results: { kpis: [], charts: [], tables: [] },
      },
    },
  );
  expect(consoleResponse.status()).toBe(201);
  const consoleConfig = (await consoleResponse.json())
    .operator_console as OperatorConsole;
  expect(
    (
      await putWithCsrf(
        api,
        `/api/scenarios/${fixture.scenario_id}/consoles/${consoleConfig.id}`,
        {
          document: consoleConfig.document,
          status: "active",
          expected_revision: consoleConfig.revision,
        },
      )
    ).ok(),
  ).toBeTruthy();

  const accessUrl = `/react/projects/${fixture.project_id}?section=access`;
  await page.goto(accessUrl);
  await page
    .getByLabel("Usuario externo", { exact: true })
    .selectOption({ label: email });
  await expect(
    page.getByRole("checkbox", { name: "Ver informes", exact: true }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Operar consolas", exact: true }),
  ).not.toBeChecked();
  await page
    .getByRole("checkbox", { name: "Ver informes", exact: true })
    .check();
  await page.getByRole("button", { name: "Revisar acceso" }).focus();
  await page.keyboard.press("Enter");
  const grantReview = page.getByRole("region", {
    name: "Revisar acceso",
    exact: true,
  });
  await expect(grantReview).toContainText(email);
  await expect(grantReview).toContainText("Ver informes: Permitido");
  await expect(grantReview).toContainText("Operar consolas: Sin acceso");
  await expect(
    page.getByRole("heading", { name: "Revisar acceso" }),
  ).toBeFocused();
  await verifyCatalogLayout(page, testInfo, "ux009-revision-acceso");
  await grantReview
    .getByRole("button", { name: "Otorgar capacidades" })
    .click();
  await expect(
    page.getByText(new RegExp(`Capacidades de ${email} otorgadas`)),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByLabel(`Ver informes para ${email}`, { exact: true }),
  ).toBeChecked();
  await expect(
    page.getByLabel(`Operar consolas para ${email}`, { exact: true }),
  ).not.toBeChecked();

  const externalContext = await browser.newContext({
    baseURL: "http://127.0.0.1:8123",
  });
  try {
    await apiLogin(externalContext.request, email, "ux009-test-only");
    const externalPage = await externalContext.newPage();
    await externalPage.goto(`/react/client/projects/${fixture.project_id}`);
    await expect(
      externalPage.getByText("No hay publicaciones activas."),
    ).toBeVisible();
    await externalPage.goto(`/react/console/${consoleConfig.id}`);
    await expect(
      externalPage.getByRole("heading", { name: "No encontrado" }),
    ).toBeVisible();

    await page
      .getByLabel(`Operar consolas para ${email}`, { exact: true })
      .check();
    await page
      .getByRole("button", {
        name: `Guardar capacidades de ${email}`,
        exact: true,
      })
      .click();
    const review = page.getByRole("region", {
      name: `Revisar cambios de ${email}`,
      exact: true,
    });
    await expect(review).toContainText("Ver informes: Permitido → Permitido");
    await review.getByRole("button", { name: "Confirmar cambios" }).click();
    await expect(
      page.getByText(`Capacidades de ${email} actualizadas.`),
    ).toBeVisible();
    await externalPage.goto(`/react/console/${consoleConfig.id}`);
    await expect(
      externalPage.getByRole("heading", {
        level: 1,
        name: "Consola de acceso UX-009",
      }),
    ).toBeVisible();
    expect(
      (
        await externalContext.request.get(
          `/api/client/projects/${fixture.project_id}/publications`,
        )
      ).status(),
    ).toBe(200);

    await page
      .getByLabel(`Ver informes para ${email}`, { exact: true })
      .uncheck();
    await page
      .getByRole("button", {
        name: `Guardar capacidades de ${email}`,
        exact: true,
      })
      .click();
    await expect(review).toContainText("Ver informes: Permitido → Sin acceso");
    await expect(review).toContainText(
      "Operar consolas: Permitido → Permitido",
    );
    await expect(review).toContainText("no cancela ejecuciones ya iniciadas");
    await review.getByRole("button", { name: "Confirmar cambios" }).click();
    await expect(
      page.getByLabel(`Ver informes para ${email}`, { exact: true }),
    ).not.toBeChecked();
    await expect(
      page.getByRole("region", {
        name: `Revisar cambios de ${email}`,
        exact: true,
      }),
    ).toBeHidden();
    expect(
      (
        await externalContext.request.get(
          `/api/client/projects/${fixture.project_id}/publications`,
        )
      ).status(),
    ).toBe(404);
    await externalPage.reload();
    await expect(
      externalPage.getByRole("heading", {
        level: 1,
        name: "Consola de acceso UX-009",
      }),
    ).toBeVisible();
    await externalPage.goto(`/react/client/projects/${fixture.project_id}`);
    await expect(
      externalPage.getByRole("heading", { name: "No encontrado" }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: `Revocar ${email}`, exact: true })
      .click();
    await expect(
      page.getByText(/La revocación se aplica en la siguiente solicitud/),
    ).toBeVisible();
    await page
      .getByRole("button", { name: `Confirmar revocar ${email}`, exact: true })
      .click();
    await expect(
      page.getByText(new RegExp(`Capacidades de ${email} revocadas`)),
    ).toBeVisible();
    expect(
      (
        await externalContext.request.get(`/api/console/${consoleConfig.id}`)
      ).status(),
    ).toBe(404);
    await externalPage.goto(`/react/console/${consoleConfig.id}`);
    await expect(
      externalPage.getByRole("heading", { name: "No encontrado" }),
    ).toBeVisible();

    await page.goto("/react/admin/users");
    await page
      .getByRole("button", { name: `Desactivar ${email}`, exact: true })
      .click();
    await expect(
      page.getByText(
        /Desactivar la cuenta no cancela ejecuciones ya iniciadas/,
      ),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("ux009-desactivacion.png"),
      fullPage: true,
    });
    await page
      .getByRole("button", {
        name: `Confirmar desactivar ${email}`,
        exact: true,
      })
      .click();
    await expect(page.getByText(`${email} desactivado.`)).toBeFocused();
    await externalPage.reload();
    await expect(
      externalPage.getByRole("heading", { name: "Iniciar sesión" }),
    ).toBeVisible();
  } finally {
    await externalContext.close();
  }

  await page.getByRole("link", { name: "Programación", exact: true }).click();
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Programación", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const scheduleName = `Plan UX-009 ${Date.now()}`;
  await page.getByLabel("Nombre de la programación").fill(scheduleName);
  await page.getByLabel("Escenario (ID)").fill(String(fixture.scenario_id));
  await page.getByLabel("Variante (ID)").fill(String(fixture.variant_id));
  await page.getByLabel("Inicio del período").fill(fixture.horizon.start);
  await page.getByLabel("Fin del período").fill(fixture.horizon.end);
  await page.getByLabel("Próxima ejecución").fill("2099-01-01T00:00:00-03:00");
  await page.getByRole("button", { name: "Crear programación" }).click();
  await expect(page.getByText(`${scheduleName} creado.`)).toBeVisible();
  await page.reload();
  await expect(page.getByText(scheduleName, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ejecutar vencidos" }).click();
  await expect(page.getByText("0 programación(es) evaluadas.")).toBeVisible();
  await verifyCatalogLayout(page, testInfo, "ux009-programacion");
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "Usuarios y accesos", exact: true }),
  ).toBeVisible();
  await page.goForward();
  await expect(
    page.getByRole("heading", { name: "Programación de ejecuciones" }),
  ).toBeVisible();

  const projectName = `Proyecto desechable UX-009 ${Date.now()}`;
  const project = (await (
    await postWithCsrf(api, "/api/projects", { name: projectName })
  ).json()) as { id: number };
  expect(
    (
      await postWithCsrf(api, `/api/projects/${project.id}/scenarios`, {
        name: "Escenario a eliminar",
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto("/react/projects");
  await page
    .getByRole("button", { name: `Acciones del proyecto ${projectName}` })
    .click();
  await page
    .getByRole("menuitem", { name: `Eliminar proyecto ${projectName}` })
    .click();
  await expect(
    page.getByText(new RegExp(`Eliminar el proyecto ${projectName} borra`)),
  ).toContainText("versiones, corridas, series de tiempo y publicaciones");
  await page.screenshot({
    path: testInfo.outputPath("ux009-eliminar-proyecto.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Mantener", exact: true }).click();
  await expect(
    page.getByRole("link", { name: projectName, exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: `Acciones del proyecto ${projectName}` })
    .click();
  await page
    .getByRole("menuitem", { name: `Eliminar proyecto ${projectName}` })
    .click();
  await page
    .getByRole("button", { name: `Confirmar eliminar proyecto ${projectName}` })
    .click();
  await expect(
    page.getByRole("link", { name: projectName, exact: true }),
  ).toHaveCount(0);
  expect((await api.get(`/api/projects/${project.id}`)).status()).toBe(404);
});

test("UX-008 configures a console and prepares an authorized external execution", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  await ensureAdminSession(page);
  const api = page.context().request;
  const fixture = (await (await api.get("/api/auth/ux008-fixture")).json()) as {
    project_id: number;
    scenario_id: number;
    variant_id: number;
    horizon: { start: string; end: string };
  };
  const response = await postWithCsrf(
    api,
    `/api/scenarios/${fixture.scenario_id}/consoles`,
    {
      source_variant_id: fixture.variant_id,
      document: {
        schema_version: "operator_console_config.v1",
        public_identity: {
          name: "Plan Norte UX-008",
          description: "Preparación diaria",
        },
        parameters: [],
        groups: [],
        results: { kpis: [], charts: [], tables: [] },
      },
    },
  );
  expect(response.status()).toBe(201);
  const created = (await response.json()).operator_console as OperatorConsole;
  const configUrl = `/react/scenarios/${fixture.scenario_id}/consoles/${created.id}`;
  await page.goto(configUrl);
  await page.getByLabel("Componente del parámetro").selectOption("battery_1");
  await page.getByLabel("Campo del modelo").selectOption("charge_power_max_mw");
  await page
    .getByRole("button", { name: "Agregar parámetro", exact: true })
    .click();
  const parameter = page.getByRole("group", {
    name: "Parámetro 1",
    exact: true,
  });
  await parameter.getByLabel("Etiqueta", { exact: true }).fill("Carga máxima");
  await parameter.getByLabel("Unidad", { exact: true }).fill("MW");
  await parameter
    .getByRole("spinbutton", { name: "Máximo de Carga máxima" })
    .fill("6");
  await page.getByRole("button", { name: "Resultados", exact: true }).click();
  await page.getByRole("button", { name: "Agregar indicador" }).click();
  await page.getByRole("button", { name: "Agregar gráfico" }).click();
  await page.getByRole("button", { name: "Agregar tabla" }).click();
  const table = page.getByRole("group", { name: "Tabla 1", exact: true });
  await table.getByRole("checkbox").first().check();
  await expect(
    page.getByRole("button", { name: "Activar", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Guardar configuracion" }).click();
  await expect(page.getByText("Revision 2", { exact: true })).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("spinbutton", { name: "Máximo de Carga máxima" }),
  ).toHaveValue("6");
  await page.getByRole("button", { name: "Resultados", exact: true }).click();
  await expect(
    page
      .getByRole("group", { name: "Indicador 1", exact: true })
      .getByLabel("Etiqueta", { exact: true }),
  ).toHaveValue("Beneficio total");
  await verifyCatalogLayout(page, testInfo, "ux008-configuracion");
  await page.getByRole("button", { name: "Activar", exact: true }).click();
  await expect(page.getByText("Activa", { exact: true })).toBeVisible();
  const validation = await postWithCsrf(
    api,
    `/api/scenarios/${fixture.scenario_id}/case/variants/${created.owned_variant.id}/validate`,
    { range_start: fixture.horizon.start, range_end: fixture.horizon.end },
  );
  expect(validation.ok(), await validation.text()).toBeTruthy();
  await page.getByRole("link", { name: "Probar consola", exact: true }).click();
  await expect(
    page.getByRole("status", { name: "Prueba interna" }),
  ).toContainText("admin@example.local");
  await expect(page.getByLabel("Carga máxima (MW)")).toHaveAttribute(
    "max",
    "6",
  );
  const userResponse = await postWithCsrf(api, "/api/admin/users", {
    email: `ux008-${Date.now()}@example.local`,
    display_name: "Operadora Norte",
    role: "external",
    password: "operator-pass",
  });
  expect(userResponse.status()).toBe(201);
  const operator = (await userResponse.json()).user as {
    id: number;
    email: string;
  };
  expect(
    (
      await putWithCsrf(
        api,
        `/api/admin/projects/${fixture.project_id}/external-access/${operator.id}`,
        { portal_view: false, operate: true },
      )
    ).ok(),
  ).toBeTruthy();
  const external = await browser.newContext({
    baseURL: "http://127.0.0.1:8123",
  });
  try {
    await apiLogin(external.request, operator.email, "operator-pass");
    const operatorPage = await external.newPage();
    await operatorPage.goto(`/react/console/${created.id}`);
    await expect(operatorPage.getByLabel("Carga máxima (MW)")).toHaveValue("4");
    await expect(
      operatorPage.getByRole("status", { name: "Prueba interna" }),
    ).toHaveCount(0);
    await operatorPage.getByLabel("Carga máxima (MW)").fill("5");
    const preparation = operatorPage.getByRole("region", {
      name: "Preparación de la ejecución",
    });
    await preparation
      .getByRole("link", { name: "Guardar cambios de Carga máxima" })
      .focus();
    await operatorPage.keyboard.press("Enter");
    await expect(operatorPage.getByLabel("Carga máxima (MW)")).toBeFocused();
    await expect(
      operatorPage.getByRole("button", { name: "Ejecutar", exact: true }),
    ).toBeDisabled();
    await verifyCatalogLayout(operatorPage, testInfo, "ux008-preparacion");
    await operatorPage
      .getByRole("button", { name: "Guardar parametros" })
      .click();
    await expect(preparation).toContainText("Preparado para ejecutar");
    await operatorPage.reload();
    await expect(operatorPage.getByLabel("Carga máxima (MW)")).toHaveValue("5");
    await operatorPage
      .getByRole("button", { name: "Ejecutar", exact: true })
      .click();
    await expect(
      operatorPage.getByText("Beneficio total", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      operatorPage.getByText("1250.50", { exact: true }),
    ).toBeVisible();
    await expect(
      operatorPage.getByRole("region", { name: "Historial reciente" }),
    ).toContainText("Lista");
    await expect(operatorPage.locator(".js-plotly-plot").first()).toBeVisible();
    await operatorPage.screenshot({
      path: testInfo.outputPath("ux008-resultado-1440.png"),
      fullPage: true,
    });
    const shellResponse = await external.request.get(
      `/api/console/${created.id}`,
    );
    const publicPayload = await shellResponse.text();
    expect(publicPayload).not.toMatch(
      /"(?:draft|bindings|content_hash|stdout|stderr|owned_variant|pointer)"/,
    );
    await expect(
      operatorPage.getByText(/battery_1|charge_power_max_mw|expected_revision/),
    ).toHaveCount(0);
    const denied = await external.request.get(
      `/api/scenarios/${fixture.scenario_id}/consoles/${created.id}`,
    );
    expect([403, 404]).toContain(denied.status());
    expect(
      (
        await deleteWithCsrf(
          api,
          `/api/admin/projects/${fixture.project_id}/external-access/${operator.id}`,
        )
      ).ok(),
    ).toBeTruthy();
    await operatorPage.reload();
    await expect(
      operatorPage.getByRole("heading", { name: "No encontrado" }),
    ).toBeVisible();
    await expect(operatorPage.getByLabel("Carga máxima (MW)")).toHaveCount(0);
  } finally {
    await external.close();
  }
});
