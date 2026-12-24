import { randomBytes } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";

import { realPng } from "../support/png";
import {
  createPageAs,
  deletePage,
  insertCustomStylesAs,
  removeCustomStylesAs,
  signIn,
  useOnlyCustomStyleAs,
} from "./support/session";

// "Mis estilos" en el panel (SPEC-custom-styles): ver, crear, mantener y editar.
const ACCOUNT = "estilos@plektia.test";

test.describe.configure({ mode: "serial" });
test.use({
  extraHTTPHeaders: { "cf-connecting-ip": `2001:db8:39::${randomBytes(2).toString("hex")}` },
});

async function violations(page: Page) {
  // La vista previa se mide aparte (es la página pública): sus landmarks
  // repetirían los del panel, y acá puede tener poco contraste a propósito.
  // "Guardado" entra y se va con un fundido: a la mitad, su contraste no es el real.
  // Lo que está entrando se termina, y lo que todavía no empezó a irse se queda.
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      const { delay = 0, endTime } = animation.effect?.getComputedTiming() ?? {};
      if (endTime === Infinity) continue;
      if (Number(animation.currentTime ?? 0) < delay) animation.pause();
      else animation.finish();
    }
  });
  const results = await new AxeBuilder({ page })
    .exclude("[data-preview-frame]")
    .withTags(["wcag2a", "wcag2aa", "wcag2aaa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  return results.violations.map((violation) => ({
    id: violation.id,
    nodes: violation.nodes.map((node) => node.target.join(" ")),
  }));
}

/** El panel pasa a trabajar con esa página (la cuenta de prueba tiene además la suya). */
async function workOn(context: BrowserContext, baseURL: string, pageId: string) {
  const selected = await context.request.post("/_actions/pages.select", {
    multipart: { pageId },
    headers: { origin: baseURL },
  });
  expect(selected.status()).toBe(200);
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
  await expect(page.getByText("Podés tener hasta 20.")).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.getByLabel("Nombre", { exact: true }).fill("Mi lana");
  await page.getByText("Partir de una plantilla de Plektia").click();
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
  await page.getByText("Partir de una plantilla de Plektia").click();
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

test("duplicar y renombrar un estilo", async ({ page }) => {
  await insertCustomStylesAs(ACCOUNT, 1);
  await page.goto("/admin/estilos");
  await page.getByRole("button", { name: "Duplicar De prueba" }).click();
  await expect(page).toHaveURL(/\?duplicado$/);
  await expect(page.locator(".style-card")).toHaveCount(2);

  const copy = page.locator(".style-card").filter({
    has: page.getByRole("heading", { name: "Copia de De prueba" }),
  });
  await copy.locator("summary", { hasText: "Renombrar" }).click();
  expect(await violations(page)).toEqual([]);
  await copy.getByLabel("Nombre nuevo").fill("");
  await copy.getByRole("button", { name: "Guardar nombre" }).click();
  // El error queda junto al campo, con el formulario abierto.
  await expect(page.getByText("El nombre no puede estar vacío.")).toBeVisible();
  await expect(copy.getByLabel("Nombre nuevo")).toHaveAttribute("aria-invalid", "true");

  await copy.getByLabel("Nombre nuevo").fill("Otro nombre");
  await copy.getByRole("button", { name: "Guardar nombre" }).click();
  await expect(page).toHaveURL(/\?renombrado$/);
  await expect(page.getByRole("heading", { name: "Otro nombre" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "De prueba", exact: true })).toBeVisible();
});

test("editar un estilo: avisa el contraste, se ve antes de guardar y cambia la página que lo usa", async ({
  page,
  request,
}) => {
  const pageId = "5a7a0000-0000-4000-8000-0000000000e6";
  const handle = "e2e-estilo-editado";
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) blocked.push(message.text());
  });
  await deletePage(pageId);
  try {
    await createPageAs(ACCOUNT, pageId, handle);
    await insertCustomStylesAs(ACCOUNT, 1);
    await useOnlyCustomStyleAs(ACCOUNT, pageId);

    await page.goto("/admin/estilos");
    await page.getByRole("link", { name: "Editar De prueba" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("De prueba");
    await expect(page.getByText(`Al guardar cambia en /${handle}.`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Guardar cambios" })).toBeHidden();

    const dark = page.getByRole("tabpanel", { name: "Oscuro" });
    const preview = page.frameLocator("iframe[data-preview-frame]").locator("body");
    await dark.getByLabel("Texto", { exact: true }).fill("#777777");
    await expect(dark.getByText(/para leerse bien pide 7:1/)).toBeVisible();
    await expect(preview).toHaveCSS("color", "rgb(119, 119, 119)");
    expect(await violations(page)).toEqual([]);
    await dark.getByRole("button", { name: /^Usar el más cercano que cumple/ }).click();
    await expect(dark.getByText(/para leerse bien pide 7:1/)).toBeHidden();

    await dark.getByLabel("Fondo", { exact: true }).fill("#102030");
    await expect(preview).toHaveCSS("background-color", "rgb(16, 32, 48)");
    await page.getByRole("tab", { name: "Claro" }).click();
    const light = page.getByRole("tabpanel", { name: "Claro" });
    // Un contraste bajo avisa, pero se puede guardar.
    await light.getByLabel("Acento", { exact: true }).fill("#999999");
    await expect(preview).toHaveAttribute("data-mode", "light");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\?guardado$/);
    expect(blocked).toEqual([]);
    expect(await violations(page)).toEqual([]);

    const publicPage = await (await request.get(`/${handle}`)).text();
    expect(publicPage).toContain("--color-bg:#102030;");
    expect(publicPage).toContain("--color-accent:#999999;");
    await page.goto("/admin/estilos");
    await expect(page.locator(".style-card")).toContainText("Contraste bajo");
  } finally {
    await deletePage(pageId);
  }
});

test("editar: un color mal escrito se marca en su pestaña, y Descartar vuelve a lo guardado", async ({
  page,
}) => {
  await insertCustomStylesAs(ACCOUNT, 1);
  await page.goto("/admin/estilos");
  await page.getByRole("link", { name: "Editar De prueba" }).click();
  // La barra entra entera también en el celular más angosto.
  await page.setViewportSize({ width: 320, height: 740 });
  await page.locator("[name='colors.dark.bg']").fill("#101010");
  const overflowing = await page.locator("[data-save-bar]").evaluate((bar) => {
    const edges = bar.getBoundingClientRect();
    return [...bar.children]
      .map((child) => child.getBoundingClientRect())
      .filter((box) => box.width > 1 && (box.left < edges.left || box.right > edges.right)).length;
  });
  expect(overflowing).toBe(0);
  await page.getByRole("tab", { name: "Claro" }).click();
  const background = page
    .getByRole("tabpanel", { name: "Claro" })
    .getByLabel("Fondo", { exact: true });
  await background.fill("rojo");
  await page.getByRole("radio", { name: "Pastillas" }).check({ force: true });
  await page.getByRole("button", { name: /^Guardar/ }).click();
  await expect(page.getByText("Tiene que ser un color como #1f1813.")).toBeVisible();
  await expect(background).toHaveValue("rojo");
  await expect(background).toHaveAttribute("aria-invalid", "true");
  // El error de un color no pierde los demás cambios.
  await expect(page.getByRole("radio", { name: "Pastillas" })).toBeChecked();
  expect(await violations(page)).toEqual([]);

  await page.getByRole("button", { name: "Descartar" }).click();
  await expect(page.getByText("Tiene que ser un color como #1f1813.")).toHaveCount(0);
  await page.getByRole("tab", { name: "Claro" }).click();
  await expect(background).toHaveValue("#f5f4ef");
  await expect(page.getByRole("radio", { name: "Pastillas" })).not.toBeChecked();
});

test("editar el mismo estilo en dos pestañas: avisa antes de pisar lo otro", async ({
  page,
  context,
}) => {
  await insertCustomStylesAs(ACCOUNT, 1);
  await page.goto("/admin/estilos");
  await page.getByRole("link", { name: "Editar De prueba" }).click();
  const other = await context.newPage();
  await other.goto(page.url());
  for (const [tab, color] of [
    [other, "#101010"],
    [page, "#202020"],
  ] as const) {
    await tab.getByRole("tabpanel", { name: "Oscuro" }).getByLabel("Fondo").first().fill(color);
    await tab.getByRole("button", { name: "Guardar cambios" }).click();
  }
  await expect(page.getByRole("alert")).toContainText("cambió en otra pestaña");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page).toHaveURL(/\?guardado$/);
  await expect(page.locator("[name='colors.dark.bg']")).toHaveValue("#202020");
});

test("el estilo de otra cuenta, o uno que no existe, responde 404", async ({ page }) => {
  // El estilo del seed, de member@plektia.test.
  for (const id of ["c5000000-0000-4000-8000-0000000000d1", "cualquiera"]) {
    const response = await page.goto(`/admin/estilos/${id}`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("No encontramos ese estilo");
  }
});

test("borrar un estilo en uso: avisa en qué página y la página vuelve a su variante", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const pageId = "5a7a0000-0000-4000-8000-0000000000e5";
  const handle = "e2e-estilo-propio";
  await deletePage(pageId);
  try {
    await createPageAs(ACCOUNT, pageId, handle);
    await insertCustomStylesAs(ACCOUNT, 1);
    await useOnlyCustomStyleAs(ACCOUNT, pageId);

    await page.goto("/admin/estilos");
    const card = page.locator(".style-card");
    await expect(card).toContainText(`Lo usa /${handle}`);
    const id = await card.locator("input[name='sourceId']").inputValue();
    const version = await card.locator("input[name='version']").first().inputValue();
    await card.locator("summary", { hasText: "Borrar" }).click();
    await expect(card.getByRole("listitem")).toContainText(`(/${handle})`);
    expect(await violations(page)).toEqual([]);
    await card.getByRole("button", { name: "Sí, borrar De prueba" }).click();
    await expect(page).toHaveURL(/\?borrado$/);
    await expect(page.locator(".style-card")).toHaveCount(0);

    const publicPage = await (await request.get(`/${handle}`)).text();
    expect(publicPage).toContain('data-theme="tecnico"');
    expect(publicPage).not.toContain("data-custom-style");

    // El mismo borrado otra vez (doble clic): ya está hecho, no es un error.
    const again = await context.request.post("/_actions/styles.delete", {
      multipart: { id, version },
      headers: { origin: baseURL ?? "" },
    });
    expect(again.status()).toBe(200);
    expect(await again.text()).not.toContain("No encontramos");
  } finally {
    await deletePage(pageId);
  }
});

test("usar un estilo propio: se elige en Página, se ve antes de guardar y en la página pública", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const pageId = "5a7a0000-0000-4000-8000-0000000000e7";
  const handle = "e2e-estilo-elegido";
  const blocked: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) blocked.push(message.text());
  });
  await deletePage(pageId);
  try {
    await createPageAs(ACCOUNT, pageId, handle);
    await insertCustomStylesAs(ACCOUNT, 1, { bg: "#102030" });
    await workOn(context, baseURL ?? "", pageId);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/admin/page");
    const own = page.getByRole("radio", { name: /^De prueba/ });
    const preview = page.frameLocator("iframe[data-preview-frame]").locator("body");
    await expect(own).not.toBeChecked();
    await expect(page.locator("#forma")).toBeVisible();

    await own.check();
    await expect(preview).toHaveCSS("background-color", "rgb(16, 32, 48)");
    await expect(page.locator("#forma")).toBeHidden();
    await expect(page.locator(".section-shortcuts").getByText("Forma")).toBeHidden();
    await expect(page.getByRole("link", { name: "Editar este estilo" })).toBeVisible();
    expect(await violations(page)).toEqual([]);

    await page.getByRole("button", { name: "Descartar" }).click();
    await expect(own).not.toBeChecked();
    await expect(page.locator("#forma")).toBeVisible();

    await own.check();
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\?guardado$/);
    await expect(own).toBeChecked();
    await expect(page.locator("#forma")).toBeHidden();
    expect(blocked).toEqual([]);
    expect(await (await request.get(`/${handle}`)).text()).toContain("--color-bg:#102030;");

    // En el celular, otra variante lo saca y vuelve a mostrar las opciones.
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/admin/page");
    expect(await violations(page)).toEqual([]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.getByRole("radio", { name: /^Punto/ }).check();
    await expect(page.locator("#forma")).toBeVisible();
    await page.getByRole("button", { name: /^Guardar/ }).click();
    await expect(page).toHaveURL(/\?guardado$/);
    const publicPage = await (await request.get(`/${handle}`)).text();
    expect(publicPage).toContain('data-theme="punto"');
    expect(publicPage).not.toContain("data-custom-style");
  } finally {
    await deletePage(pageId);
  }
});

test("el recorrido completo: crear, editar, usar, verlo en público en claro y oscuro, y borrar", async ({
  page,
  context,
  browser,
  baseURL,
}) => {
  const pageId = "5a7a0000-0000-4000-8000-0000000000e9";
  const handle = "e2e-estilo-completo";
  await deletePage(pageId);
  // Quien visita la página: sin sesión.
  const visitor = await browser.newContext({
    baseURL: baseURL ?? "",
    extraHTTPHeaders: { "cf-connecting-ip": `2001:db8:39::${randomBytes(2).toString("hex")}` },
  });
  try {
    await createPageAs(ACCOUNT, pageId, handle);
    await workOn(context, baseURL ?? "", pageId);

    await page.goto("/admin/estilos/nuevo");
    await page.getByLabel("Nombre", { exact: true }).fill("De punta a punta");
    await page.getByText("Partir de una plantilla de Plektia").click();
    await page.getByRole("radio", { name: /^Punto/ }).check();
    await page.getByRole("button", { name: "Crear estilo" }).click();
    await expect(page).toHaveURL(/\?creado$/);

    await page.getByRole("link", { name: "Editar De punta a punta" }).click();
    for (const [tab, color] of [
      ["Oscuro", "#101820"],
      ["Claro", "#f4f8ff"],
    ] as const) {
      await page.getByRole("tab", { name: tab }).click();
      await page
        .getByRole("tabpanel", { name: tab })
        .getByLabel("Fondo", { exact: true })
        .fill(color);
    }
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\?guardado$/);

    await page.goto("/admin/page");
    await page.getByRole("radio", { name: /^De punta a punta/ }).check();
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\?guardado$/);

    const publicPage = await visitor.newPage();
    for (const [colorScheme, background] of [
      ["dark", "rgb(16, 24, 32)"],
      ["light", "rgb(244, 248, 255)"],
    ] as const) {
      await publicPage.emulateMedia({ colorScheme });
      await publicPage.goto(`/${handle}`);
      await expect(publicPage.locator("body")).toHaveAttribute("data-theme", "punto");
      await expect(publicPage.locator("body")).toHaveCSS("background-color", background);
      // Un estilo que cumple AAA deja la página pública sin violaciones.
      expect(await violations(publicPage)).toEqual([]);
    }
    expect(await publicPage.content()).not.toContain("De punta a punta");

    await page.goto("/admin/estilos");
    const card = page.locator(".style-card");
    await expect(card).not.toContainText("Contraste bajo");
    await card.locator("summary", { hasText: "Borrar" }).click();
    await card.getByRole("button", { name: "Sí, borrar De punta a punta" }).click();
    await expect(page).toHaveURL(/\?borrado$/);
    await publicPage.reload();
    await expect(publicPage.locator("body")).toHaveAttribute("data-theme", "punto");
    await expect(publicPage.locator("[data-custom-style]")).toHaveCount(0);
  } finally {
    await visitor.close();
    await deletePage(pageId);
  }
});

test("desde cero: alcanza con el nombre, la página se ve sin adornos y al borrarlo vuelve a su variante", async ({
  page,
  context,
  request,
  baseURL,
}) => {
  const pageId = "5a7a0000-0000-4000-8000-0000000000ea";
  const handle = "e2e-estilo-de-cero";
  await deletePage(pageId);
  try {
    await createPageAs(ACCOUNT, pageId, handle);
    await workOn(context, baseURL ?? "", pageId);
    await page.goto("/admin/estilos/nuevo");
    await expect(page.getByRole("radio", { name: /^Desde cero/ })).toBeChecked();
    await expect(page.getByRole("radio", { name: /^Punto/ })).toBeHidden();
    expect(await violations(page)).toEqual([]);
    await page.getByLabel("Nombre", { exact: true }).fill("Todo mío");
    await page.getByRole("button", { name: "Crear estilo" }).click();
    await expect(page).toHaveURL(/\?creado$/);
    const card = page.locator(".style-card");
    await expect(card).toContainText("Desde cero");
    await expect(card).not.toContainText("Contraste bajo");

    // El editor ofrece todas las formas y tipografías.
    await page.getByRole("link", { name: "Editar Todo mío" }).click();
    await expect(page.locator("[name='linkShape']")).toHaveCount(3);
    await expect(page.locator("[name='nameFont']")).toHaveCount(4);
    const preview = page.frameLocator("iframe[data-preview-frame]").locator("body");
    await expect(preview).toHaveAttribute("data-theme", "liso");

    await page.goto("/admin/page");
    await page.getByRole("radio", { name: /^Todo mío/ }).check();
    await expect(preview).toHaveAttribute("data-theme", "liso");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\?guardado$/);

    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(`/${handle}`);
      await expect(page.locator("body")).toHaveAttribute("data-theme", "liso");
      await expect(page.locator("svg.thread")).toHaveCount(0);
      expect(await violations(page)).toEqual([]);
    }

    await page.goto("/admin/estilos");
    await card.locator("summary", { hasText: "Borrar" }).click();
    await card.getByRole("button", { name: "Sí, borrar Todo mío" }).click();
    await expect(page).toHaveURL(/\?borrado$/);
    expect(await (await request.get(`/${handle}`)).text()).toContain('data-theme="tecnico"');
  } finally {
    await deletePage(pageId);
  }
});

test("fondos por zonas: se ven antes de guardar y en público, a todo el ancho, en claro y oscuro", async ({
  page,
  context,
  baseURL,
}) => {
  const pageId = "5a7a0000-0000-4000-8000-0000000000eb";
  const handle = "e2e-estilo-fondos";
  const ZONES = {
    header: { dark: "#10203a", light: "#dfe9ff" },
    footer: { dark: "#2a1020", light: "#ffe3ee" },
  } as const;
  const rgb = (hex: string) =>
    `rgb(${[1, 3, 5].map((start) => String(parseInt(hex.slice(start, start + 2), 16))).join(", ")})`;
  await deletePage(pageId);
  try {
    await createPageAs(ACCOUNT, pageId, handle);
    await insertCustomStylesAs(ACCOUNT, 1);
    await useOnlyCustomStyleAs(ACCOUNT, pageId);
    await workOn(context, baseURL ?? "", pageId);
    await page.goto("/admin/estilos");
    await page.getByRole("link", { name: "Editar De prueba" }).click();

    const backgrounds = page.getByRole("group", { name: "Fondos" });
    await expect(backgrounds.getByRole("checkbox", { name: /^Encabezado/ })).toBeHidden();
    await backgrounds.getByRole("radio", { name: "Por zonas" }).check();
    for (const [zone, name] of [
      ["header", "Encabezado"],
      ["footer", "Pie"],
    ] as const) {
      await backgrounds.getByRole("checkbox", { name: new RegExp(`^${name}`) }).check();
      for (const [mode, label] of [
        ["light", "claro"],
        ["dark", "oscuro"],
      ] as const) {
        await backgrounds
          .getByRole("textbox", { name: new RegExp(`^${name}, en modo ${label}$`, "i") })
          .fill(ZONES[zone][mode]);
      }
    }
    const preview = page.frameLocator("iframe[data-preview-frame]");
    await expect(preview.locator('.zone-fill[data-zone="header"]')).toHaveCSS(
      "background-color",
      rgb(ZONES.header.dark),
    );
    await expect(preview.locator('.zone-fill[data-zone="footer"]')).toHaveCSS(
      "background-color",
      rgb(ZONES.footer.dark),
    );
    expect(await violations(page)).toEqual([]);
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\?guardado$/);
    await expect(backgrounds.getByRole("radio", { name: "Por zonas" })).toBeChecked();
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await violations(page)).toEqual([]);

    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const colorScheme of ["dark", "light"] as const) {
        await page.emulateMedia({ colorScheme });
        await page.goto(`/${handle}`);
        const fills = await page.locator(".zone-fill").evaluateAll((elements) =>
          elements.map((element) => {
            const { left, right, top, bottom } = element.getBoundingClientRect();
            return { color: getComputedStyle(element).backgroundColor, left, right, top, bottom };
          }),
        );
        const [header, body, footer] = fills;
        if (!header || !body || !footer) throw new Error("faltan zonas");
        expect(header.color).toBe(rgb(ZONES.header[colorScheme]));
        expect(footer.color).toBe(rgb(ZONES.footer[colorScheme]));
        expect(new Set(fills.map(({ color }) => color)).size).toBe(3);
        // A todo el ancho y pegadas: de borde a borde, sin huecos.
        for (const fill of fills) expect([fill.left, fill.right]).toEqual([0, width]);
        expect(body.top).toBeCloseTo(header.bottom, 0);
        expect(footer.top).toBeCloseTo(body.bottom, 0);
        // La identidad cae sobre el encabezado, y el pie sobre el suyo.
        const identity = await page.locator(".identity").boundingBox();
        const footerText = await page.locator(".footer").boundingBox();
        expect((identity?.y ?? 0) + (identity?.height ?? 0)).toBeLessThanOrEqual(header.bottom + 1);
        expect(footerText?.y).toBeGreaterThanOrEqual(footer.top - 1);
        expect(identity?.width).toBeLessThanOrEqual(480);
        await expect(
          page.locator(`meta[name="theme-color"][media*="${colorScheme}"]`),
        ).toHaveAttribute("content", ZONES.header[colorScheme]);
        // El trenzado del hilo toma el fondo del cuerpo, no el del estilo.
        const threadTwist = await page.locator(".page-body").evaluate((element) => {
          document.body.style.setProperty("--zone-body", "#123456");
          const twist = getComputedStyle(element).getPropertyValue("--color-thread-twist");
          document.body.style.removeProperty("--zone-body");
          return twist.trim();
        });
        expect(threadTwist).toBe("#123456");
        expect(await violations(page)).toEqual([]);
      }
    }
  } finally {
    await deletePage(pageId);
  }
});

test("fondo con imagen: se sube, se ve antes de guardar y en público, y al sacarla se borra", async ({
  page,
  context,
  baseURL,
  request,
}) => {
  test.slow();
  const pageId = "5a7a0000-0000-4000-8000-0000000000ec";
  const handle = "e2e-estilo-imagen";
  await deletePage(pageId);
  try {
    await createPageAs(ACCOUNT, pageId, handle);
    await insertCustomStylesAs(ACCOUNT, 1);
    await useOnlyCustomStyleAs(ACCOUNT, pageId);
    await workOn(context, baseURL ?? "", pageId);
    await page.goto("/admin/estilos");
    await page.getByRole("link", { name: "Editar De prueba" }).click();

    const backgrounds = page.getByRole("group", { name: "Fondos" });
    await backgrounds.getByRole("radio", { name: "Página", exact: true }).check();
    const main = backgrounds.getByLabel(/Imagen de fondo: Toda la página/).first();
    const png = (name: string, buffer: Buffer) => ({ name, mimeType: "image/png", buffer });

    // Un SVG renombrado se rechaza junto al campo, sin subir nada.
    await main.setInputFiles(png("foto.png", Buffer.from("<svg onload='alert(1)'/>")));
    await expect(backgrounds.getByRole("alert").first()).toContainText("No pudimos leer la foto");

    await main.setInputFiles(png("foto.png", realPng(2000, 1200)));
    await expect(backgrounds.getByText(/^Imagen lista/)).toBeVisible();
    const veil = backgrounds.getByRole("slider", { name: /^Velo/ });
    // Arranca en 80: la imagen se nota, y el aviso dice con cuánto se lee sobre cualquiera.
    await expect(veil).toHaveValue("80");
    const warning = backgrounds.getByText(/puede costar leer los textos/);
    const recommendedVeil = /Con el velo en (\d+) %/.exec(await warning.innerText())?.[1] ?? "";
    const preview = page.frameLocator("iframe[data-preview-frame]");
    await expect(preview.locator('.zone-fill[data-zone="page"]')).toHaveCSS(
      "background-image",
      /style-backgrounds\/.+-(800|1600)\.webp/,
    );
    expect(await violations(page)).toEqual([]);

    // Con poco velo avisa, y deja guardar.
    await veil.fill("30");
    await expect(backgrounds.getByText(/puede costar leer los textos/)).toBeVisible();
    await veil.fill(recommendedVeil);
    await expect(backgrounds.getByText(/puede costar leer los textos/)).toBeHidden();
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await violations(page)).toEqual([]);
    await page.getByRole("button", { name: /^Guardar/ }).click();
    await expect(page).toHaveURL(/\?guardado$/);

    const shownImage = async (width: number) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/${handle}`);
      const css = await page
        .locator('.zone-fill[data-zone="page"]')
        .evaluate((element) => getComputedStyle(element).backgroundImage);
      return /url\("([^"]+)"\)/.exec(css)?.[1] ?? "";
    };
    const small = await shownImage(360);
    expect(small).toContain("-800.webp");
    expect(await violations(page)).toEqual([]);
    expect(await shownImage(1280)).toContain("-1600.webp");
    const served = await request.get(small);
    expect(served.status()).toBe(200);
    expect(served.headers()["content-type"]).toBe("image/webp");
    expect(served.headers()["x-content-type-options"]).toBe("nosniff");

    // Al sacarla y guardar, el archivo se borra.
    await page.goto("/admin/estilos");
    await page.getByRole("link", { name: "Editar De prueba" }).click();
    await backgrounds.getByRole("button", { name: /^Sacar.*Imagen de fondo/ }).click();
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\?guardado$/);
    expect((await request.get(small)).status()).toBe(404);
  } finally {
    await deletePage(pageId);
  }
});

test("sin JavaScript también se elige y se guarda; un estilo borrado en el medio se avisa", async ({
  browser,
  baseURL,
}) => {
  const pageId = "5a7a0000-0000-4000-8000-0000000000e8";
  await deletePage(pageId);
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL: baseURL ?? "",
    extraHTTPHeaders: { "cf-connecting-ip": `2001:db8:39::${randomBytes(2).toString("hex")}` },
  });
  try {
    await signIn(context, baseURL ?? "", ACCOUNT);
    await createPageAs(ACCOUNT, pageId, "e2e-estilo-sin-js");
    await insertCustomStylesAs(ACCOUNT, 1);
    await workOn(context, baseURL ?? "", pageId);
    const page = await context.newPage();
    await page.goto("/admin/page");
    const own = page.getByRole("radio", { name: /^De prueba/ });
    await own.check();
    await page.getByRole("button", { name: /^Guardar cambios/ }).click();
    await expect(page).toHaveURL(/\?guardado$/);
    await expect(own).toBeChecked();

    // De nuevo, sin el aviso "Guardado": espera mientras tiene el mouse encima.
    await page.goto("/admin/page");
    await removeCustomStylesAs(ACCOUNT);
    await page.getByRole("button", { name: /^Guardar cambios/ }).click();
    await expect(page.getByText("Ese estilo ya no existe. Elegí otro.")).toBeVisible();
  } finally {
    await context.close();
    await deletePage(pageId);
  }
});

test("sin sesión, Estilos manda al login", async ({ playwright, baseURL }) => {
  const anonymous = await playwright.request.newContext({ baseURL: baseURL ?? "" });
  for (const path of ["/admin/estilos", "/admin/estilos/nuevo", "/admin/estilos/cualquiera"]) {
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
