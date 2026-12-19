import { randomBytes } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { insertCustomStylesAs, removeCustomStylesAs, signIn } from "./support/session";

// "Mis estilos" en el panel (tarea 39d, SPEC-custom-styles): ver y crear.
const ACCOUNT = "avatar@plektia.test";

test.describe.configure({ mode: "serial" });
test.use({
  extraHTTPHeaders: { "cf-connecting-ip": `2001:db8:39::${randomBytes(2).toString("hex")}` },
});

async function violations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag2aaa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  return results.violations.map((violation) => ({
    id: violation.id,
    nodes: violation.nodes.map((node) => node.target.join(" ")),
  }));
}

test.beforeEach(async ({ context, baseURL }) => {
  await removeCustomStylesAs(ACCOUNT);
  await signIn(context, baseURL ?? "", ACCOUNT);
});
test.afterAll(() => removeCustomStylesAs(ACCOUNT));

test("crear un estilo desde Punto: queda en la lista con los colores de su base", async ({
  page,
}) => {
  // La CSP no tiene que frenar las miniaturas: ninguna violación en la consola.
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) blocked.push(message.text());
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/admin");
  await page
    .getByRole("navigation", { name: "Panel" })
    .getByRole("link", { name: "Estilos" })
    .click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mis estilos");
  await expect(page.getByText("Todavía no creaste ningún estilo.")).toBeVisible();

  await page.getByRole("link", { name: "Crear estilo" }).click();
  expect(await violations(page)).toEqual([]);
  await page.getByLabel("Nombre", { exact: true }).fill("Mi lana");
  await page.getByRole("radio", { name: /^Punto/ }).check();
  await page.getByRole("button", { name: "Crear estilo" }).click();

  await expect(page).toHaveURL(/\/admin\/estilos\?creado$/);
  const card = page.locator(".style-card");
  await expect(card).toHaveCount(1);
  await expect(card.getByRole("heading", { name: "Mi lana" })).toBeVisible();
  await expect(card).toContainText("Base: Punto");
  await expect(card).toContainText("Ninguna página lo usa");
  await expect(card).not.toContainText("Contraste bajo");
  await expect(card.locator(".theme-sample")).toHaveCSS("background-color", "rgb(31, 24, 19)");
  // La hoja de la base también está: aporta el detalle propio de la miniatura.
  await expect(page.locator('link[rel="stylesheet"][href*="punto"]')).toHaveCount(1);
  expect(blocked).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test("un nombre vacío se marca junto al campo, sin perder la base elegida", async ({ page }) => {
  await page.goto("/admin/estilos/nuevo");
  await page.getByRole("radio", { name: /^Corcho/ }).check();
  await page.getByRole("button", { name: "Crear estilo" }).click();
  await expect(page.getByText("El nombre no puede estar vacío.")).toBeVisible();
  await expect(page.getByLabel("Nombre", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("radio", { name: /^Corcho/ })).toBeChecked();
  expect(await violations(page)).toEqual([]);
});

test("enviar dos veces el mismo formulario crea un solo estilo", async ({
  context,
  page,
  baseURL,
}) => {
  await page.goto("/admin/estilos/nuevo");
  const requestId = await page.locator("form input[name='id']").inputValue();
  const submit = () =>
    context.request.post("/_actions/styles.create", {
      multipart: { id: requestId, name: "Una vez", base: "punto" },
      headers: { origin: baseURL ?? "" },
    });
  for (const response of await Promise.all([submit(), submit()])) {
    expect(await response.text()).toContain(requestId);
  }
  await page.goto("/admin/estilos");
  await expect(page.locator(".style-card")).toHaveCount(1);
});

test("con 20 estilos, el 21 se rechaza con un mensaje claro", async ({ page }) => {
  await insertCustomStylesAs(ACCOUNT, 19);
  await page.goto("/admin/estilos/nuevo");
  await page.getByLabel("Nombre", { exact: true }).fill("Uno de más");
  // Mientras completaba el formulario, llegó a 20 desde otra pestaña.
  await insertCustomStylesAs(ACCOUNT, 1);
  await page.getByRole("button", { name: "Crear estilo" }).click();
  await expect(page.getByRole("alert")).toContainText("Llegaste al máximo de 20 estilos.");

  await page.goto("/admin/estilos");
  await expect(page.locator(".style-card")).toHaveCount(20);
  await expect(page.getByRole("link", { name: "Crear estilo" })).toHaveCount(0);
});

test("un estilo con poco contraste lleva la marca", async ({ page }) => {
  await insertCustomStylesAs(ACCOUNT, 1, { fg: "#777777" });
  await page.goto("/admin/estilos");
  await expect(page.locator(".style-card")).toContainText("Contraste bajo");
});

test("sin sesión, Estilos manda al login", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL: baseURL ?? "" });
  for (const path of ["/admin/estilos", "/admin/estilos/nuevo"]) {
    const response = await anonymous.get(path, { maxRedirects: 0 });
    expect([302, 303]).toContain(response.status());
    expect(response.headers()["location"]).toContain("/login");
  }
  await anonymous.dispose();
});

test.describe("como owner, con siete destinos en la barra", () => {
  for (const width of [320, 360]) {
    test(`a ${String(width)} px los nombres entran sin pisarse`, async ({
      page,
      context,
      baseURL,
    }) => {
      await context.clearCookies();
      await signIn(context, baseURL ?? "", "owner@plektia.test");
      await page.setViewportSize({ width, height: 740 });
      await page.goto("/admin/estilos");
      const links = page.getByRole("navigation", { name: "Panel" }).getByRole("link");
      await expect(links).toHaveCount(7);
      const clipped = await links.evaluateAll((elements) =>
        elements
          .filter((element) =>
            [element, ...element.querySelectorAll(".nav-label-short")].some(
              (box) => box.scrollWidth > box.clientWidth,
            ),
          )
          .map((element) => element.textContent.trim()),
      );
      expect(clipped).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
