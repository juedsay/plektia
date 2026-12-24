import { createHash } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, test } from "@playwright/test";

// Estilo propio en la página pública (SPEC-custom-styles, 39c). El seed le pone
// a /miembro-demo "Mar de noche": base Punto, Nunito, pastillas y sus colores.
const DARK_BACKGROUND = "rgb(15, 31, 38)"; // #0f1f26
const LIGHT_BACKGROUND = "rgb(243, 247, 244)"; // #f3f7f4

const TAGS = ["wcag2a", "wcag2aa", "wcag2aaa", "wcag21aa", "wcag21aaa", "wcag22aa"];

/** Un visitante nuevo con el modo de su dispositivo (la página se cachea en el navegador). */
async function visit(browser: Browser, baseURL: string, colorScheme: "light" | "dark") {
  const context = await browser.newContext({ baseURL, colorScheme });
  const visitor = await context.newPage();
  const response = await visitor.goto("/miembro-demo");
  return { visitor, response, close: () => context.close() };
}

// /fondos-demo del seed: una imagen en el encabezado, con otra para oscuro; otra en
// el cuerpo, y un color en el pie (SPEC-style-backgrounds, criterio 2).
test.describe("fondos con imagen en la página pública", () => {
  const HILLS = "1a9e0000-0000-4000-8000-0000000000d1";
  const FIELD = "1a9e0000-0000-4000-8000-0000000000d2";

  for (const { colorScheme, header, footer } of [
    { colorScheme: "dark", header: HILLS, footer: "rgb(29, 24, 56)" },
    { colorScheme: "light", header: FIELD, footer: "rgb(230, 236, 223)" },
  ] as const) {
    for (const { width, size } of [
      { width: 360, size: 800 },
      { width: 1280, size: 1600 },
    ]) {
      test(`cada zona con el suyo, en ${colorScheme} a ${String(width)} px`, async ({
        browser,
        baseURL,
      }) => {
        const context = await browser.newContext({
          ...(baseURL ? { baseURL } : {}),
          colorScheme,
          viewport: { width, height: 800 },
        });
        const visitor = await context.newPage();
        const served: string[] = [];
        visitor.on("response", (response) => {
          if (response.url().includes("/style-backgrounds/") && response.ok()) {
            served.push(response.url().split("/").at(-1) ?? "");
          }
        });
        await visitor.goto("/fondos-demo", { waitUntil: "networkidle" });
        const zone = (name: string) => visitor.locator(`.zone-fill[data-zone="${name}"]`);
        await expect(zone("header")).toHaveCSS(
          "background-image",
          new RegExp(`${header}-${String(size)}\\.webp`),
        );
        await expect(zone("body")).toHaveCSS(
          "background-image",
          new RegExp(`${HILLS}-${String(size)}\\.webp`),
        );
        await expect(zone("footer")).toHaveCSS("background-color", footer);
        // Solo se bajan las de este modo y este ancho.
        const expected = [...new Set([header, HILLS])].map((id) => `${id}-${String(size)}.webp`);
        expect([...new Set(served)].sort()).toEqual(expected.sort());
        const results = await new AxeBuilder({ page: visitor }).withTags(TAGS).analyze();
        expect(results.violations.map((violation) => violation.id)).toEqual([]);
        await context.close();
      });
    }
  }
});

test.describe("estilo propio en la página pública", () => {
  test("en oscuro: sus colores, con la base, su tipografía y su forma", async ({
    browser,
    baseURL,
  }) => {
    const { visitor, close } = await visit(browser, baseURL ?? "", "dark");
    const body = visitor.locator("body");
    await expect(body).toHaveAttribute("data-theme", "punto");
    await expect(body).toHaveAttribute("data-custom-style", /^[0-9a-f-]{36}$/);
    await expect(body).toHaveAttribute("data-name-font", "nunito");
    await expect(visitor.locator("[data-patchbay]")).toHaveAttribute("data-shape", "pills");
    // El color de fondo solo cambia si la CSP dejó aplicar el bloque en línea.
    expect(await visitor.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
      DARK_BACKGROUND,
    );
    await expect(visitor.locator('meta[name="theme-color"][media*="dark"]')).toHaveAttribute(
      "content",
      "#0f1f26",
    );
    const results = await new AxeBuilder({ page: visitor }).withTags(TAGS).analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
    await close();
  });

  test("en claro: sus colores claros", async ({ browser, baseURL }) => {
    const { visitor, close } = await visit(browser, baseURL ?? "", "light");
    expect(await visitor.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
      LIGHT_BACKGROUND,
    );
    const results = await new AxeBuilder({ page: visitor }).withTags(TAGS).analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
    await close();
  });

  test("el bloque en línea va con su hash en la CSP y sin texto del dueño", async ({
    browser,
    baseURL,
  }) => {
    const { visitor, response, close } = await visit(browser, baseURL ?? "", "dark");
    const blocks = await visitor
      .locator("style")
      .evaluateAll((styles) =>
        styles
          .map((style) => style.textContent)
          .filter((text) => text.includes("data-custom-style")),
      );
    expect(blocks).toHaveLength(1);
    const block = blocks[0] ?? "";
    const hash = createHash("sha256").update(block, "utf8").digest("base64");
    // En el Worker va como cabecera; si la página se prerenderizara, como <meta>.
    const metaCsp = await visitor.evaluate(
      () =>
        document
          .querySelector('meta[http-equiv="content-security-policy"]')
          ?.getAttribute("content") ?? "",
    );
    const csp = `${response?.headers()["content-security-policy"] ?? ""} ${metaCsp}`;
    expect(csp).toContain(`sha256-${hash}`);
    // El nombre del estilo nunca llega a la página.
    expect(await visitor.content()).not.toContain("Mar de noche");
    await close();
  });

  test("una página sin estilo propio se ve como siempre", async ({ page }) => {
    await page.goto("/juedsay");
    await expect(page.locator("body")).not.toHaveAttribute("data-custom-style", /.*/);
    expect(
      await page
        .locator("style")
        .evaluateAll(
          (styles) =>
            styles.filter((style) => style.textContent.includes("data-custom-style")).length,
        ),
    ).toBe(0);
  });
});
