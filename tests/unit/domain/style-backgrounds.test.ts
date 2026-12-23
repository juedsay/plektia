import { describe, expect, it } from "vitest";

import {
  BASE_STYLE_COLORS,
  backdropsOf,
  type Backgrounds,
  type BackgroundZone,
  contrast,
  contrastReport,
  copyOfStyle,
  customStyleCss,
  deriveTokens,
  minimumVeil,
  PAGE_CUSTOM_STYLE_ID,
  parseCustomStyle,
  parseStyleSettings,
  sameBackgrounds,
  settingsOf,
  startingStyle,
  STYLE_MODES,
  topColorOf,
} from "@/domain/custom-style";
import type { BackgroundImage } from "@/domain/style-backgrounds";
import type { StyleImageFiles } from "@/domain/style-image";
import { STYLE_BASES } from "@/domain/theme";
import { StyleTokensSchema } from "@/infrastructure/supabase/custom-style-tokens";

const IMAGE_ID = "1a9e0000-0000-4000-8000-000000000001";
const DARK_IMAGE_ID = "1a9e0000-0000-4000-8000-000000000002";
const EMPTY: BackgroundZone = { color: null, image: null };
const COLORS = BASE_STYLE_COLORS.liso;

const image = (veil: number) => ({ id: IMAGE_ID, darkId: null, fit: "cover" as const, veil });
const wholePage = (page: BackgroundZone): Backgrounds => ({ scope: "page", page });
const styleWith = (backgrounds: unknown) => ({ ...startingStyle("liso", "Mío"), backgrounds });

const ZONES: Backgrounds = {
  scope: "zones",
  header: { color: { dark: "#101820", light: "#f0f4ff" }, image: null },
  body: { color: null, image: { id: IMAGE_ID, darkId: DARK_IMAGE_ID, fit: "tile", veil: 90 } },
  footer: EMPTY,
};

describe("el formato de los fondos", () => {
  it.each([wholePage(EMPTY), wholePage({ color: null, image: image(0) }), ZONES])(
    "acepta %o, y se relee igual de la base",
    (backgrounds) => {
      const parsed = parseCustomStyle(styleWith(backgrounds));
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
      expect(parsed.value.backgrounds).toEqual(backgrounds);
      const tokens = settingsOf(parsed.value);
      expect(StyleTokensSchema.parse(tokens)).toEqual(tokens);
    },
  );

  it("un estilo sin fondos sigue siendo válido y no gana la clave", () => {
    const parsed = parseCustomStyle(startingStyle("punto", "De antes"));
    expect(parsed.ok && "backgrounds" in parsed.value).toBe(false);
  });

  it("los colores quedan en minúsculas", () => {
    const color = { dark: "#ABCDEF", light: "#FFFFFF" };
    expect(parseCustomStyle(styleWith(wholePage({ color, image: null })))).toMatchObject({
      ok: true,
      value: { backgrounds: { page: { color: { dark: "#abcdef", light: "#ffffff" } } } },
    });
  });

  it.each<[string, unknown, string]>([
    ["otro alcance", { scope: "header", page: EMPTY }, "backgrounds.scope"],
    ["una zona de menos", { scope: "zones", header: EMPTY, body: EMPTY }, "backgrounds.footer"],
    ["claves de más", { scope: "page", page: EMPTY, css: "x" }, "backgrounds"],
    [
      "un color solo para un modo",
      wholePage({ color: { dark: "#000000" } as never, image: null }),
      "backgrounds.page.color.light",
    ],
    [
      "CSS en un color",
      wholePage({ color: { dark: "red;}", light: "#ffffff" }, image: null }),
      "backgrounds.page.color.dark",
    ],
    [
      "una URL en vez de un id",
      wholePage({ color: null, image: { ...image(50), id: "https://example.com/x.png" } }),
      "backgrounds.page.image.id",
    ],
    [
      "otro ajuste de la imagen",
      wholePage({ color: null, image: { ...image(50), fit: "stretch" as "cover" } }),
      "backgrounds.page.image.fit",
    ],
    [
      "un velo de 101",
      wholePage({ color: null, image: image(101) }),
      "backgrounds.page.image.veil",
    ],
    [
      "un velo con coma",
      wholePage({ color: null, image: image(1.5) }),
      "backgrounds.page.image.veil",
    ],
  ])("rechaza %s", (_case, backgrounds, field) => {
    const parsed = parseCustomStyle(styleWith(backgrounds));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(Object.keys(parsed.error.fields)).toEqual([field]);
  });

  it("al editar, `null` los saca y duplicar los conserva", () => {
    const settings = settingsOf(startingStyle("liso", "Mío"));
    const removed = parseStyleSettings("liso", { ...settings, backgrounds: null });
    expect(removed.ok && "backgrounds" in removed.value).toBe(false);
    expect(
      copyOfStyle({ ...startingStyle("liso", "Mío"), backgrounds: ZONES }).backgrounds,
    ).toEqual(ZONES);
  });

  it("sameBackgrounds compara cada parte, sin importar el orden de las claves", () => {
    expect(sameBackgrounds(undefined, undefined)).toBe(true);
    expect(sameBackgrounds(ZONES, undefined)).toBe(false);
    const { header, body, footer } = ZONES;
    const reordered: Backgrounds = { footer, body, header, scope: "zones" };
    expect(sameBackgrounds(ZONES, reordered)).toBe(true);
    const changes: Backgrounds[] = [
      { ...ZONES, header: EMPTY },
      { ...ZONES, footer: { color: { dark: "#000000", light: "#ffffff" }, image: null } },
      ...[{ veil: 89 }, { fit: "cover" as const }, { darkId: null }, { id: DARK_IMAGE_ID }].map(
        (change): Backgrounds => ({
          ...ZONES,
          body: { ...body, image: { ...image(90), ...body.image, ...change } },
        }),
      ),
    ];
    for (const changed of changes) expect(sameBackgrounds(ZONES, changed)).toBe(false);
  });
});

describe("el contraste con fondos", () => {
  it("sin fondos, o con zonas vacías, todo da lo mismo que antes", () => {
    for (const base of STYLE_BASES) {
      const colors = BASE_STYLE_COLORS[base];
      expect(contrastReport(colors, wholePage(EMPTY))).toEqual(contrastReport(colors));
      for (const mode of STYLE_MODES) {
        expect(backdropsOf(mode, colors[mode], wholePage(EMPTY))).toEqual([]);
      }
    }
  });

  it("mide el texto sobre el color de cada zona, en su modo", () => {
    const footer = { color: { dark: "#808080", light: "#ffffff" }, image: null };
    const report = contrastReport(COLORS, { scope: "zones", header: EMPTY, body: EMPTY, footer });
    expect(report.meetsAaa).toBe(false);
    expect(new Set(report.issues.map((issue) => issue.mode))).toEqual(new Set(["dark"]));
  });

  it("con imagen, los extremos son un píxel blanco y uno negro detrás del velo", () => {
    const backdrops = (veil: number) =>
      backdropsOf("dark", COLORS.dark, wholePage({ color: null, image: image(veil) }));
    expect(backdrops(0)).toEqual(["#ffffff", "#000000"]);
    expect(backdrops(100)).toEqual([COLORS.dark.bg, COLORS.dark.bg]);
  });

  it("el texto apagado se ajusta para leerse también sobre las zonas", () => {
    const color = { dark: "#303030", light: "#ffffff" };
    const backdrops = backdropsOf("dark", COLORS.dark, wholePage({ color, image: null }));
    const muted = deriveTokens(COLORS.dark, backdrops)["fg-muted"];
    expect(contrast(muted, "#303030")).toBeGreaterThanOrEqual(7);
    expect(contrast(deriveTokens(COLORS.dark)["fg-muted"], "#303030")).toBeLessThan(7);
    const css = customStyleCss(PAGE_CUSTOM_STYLE_ID, {
      ...startingStyle("liso", "Mío"),
      backgrounds: wholePage({ color, image: null }),
    });
    expect(css).toContain(`--color-fg-muted:${muted};`);
  });

  it.each(STYLE_BASES)("el velo inicial de %s es el menor que cumple AAA", (base) => {
    const colors = BASE_STYLE_COLORS[base];
    const veil = minimumVeil(colors, null);
    expect(veil).toBeGreaterThan(0);
    expect(veil).toBeLessThan(100);
    const meets = (value: number) =>
      contrastReport(colors, wholePage({ color: null, image: image(value) })).meetsAaa;
    expect(meets(veil)).toBe(true);
    expect(meets(veil - 1)).toBe(false);
  });

  it("con el velo inicial se lee sobre cualquier color de la foto", () => {
    const amount = minimumVeil(COLORS, null) / 100;
    const levels = [0, 64, 128, 192, 255];
    const behind = (pixel: readonly number[]) =>
      `#${pixel
        .map((value, index) => {
          const veil = Number.parseInt(COLORS.dark.bg.slice(1 + index * 2, 3 + index * 2), 16);
          return Math.round(veil * amount + value * (1 - amount))
            .toString(16)
            .padStart(2, "0");
        })
        .join("")}`;
    for (const red of levels) {
      for (const green of levels) {
        for (const blue of levels) {
          expect(contrast(COLORS.dark.fg, behind([red, green, blue]))).toBeGreaterThanOrEqual(7);
        }
      }
    }
  });

  it("si ni el color solo alcanza, el velo inicial es 100", () => {
    expect(minimumVeil(COLORS, { dark: "#808080", light: "#808080" })).toBe(100);
  });
});

describe("el CSS de los fondos de color", () => {
  const color = { dark: "#101820", light: "#f0f4ff" };
  const cssOf = (backgrounds: Backgrounds) =>
    customStyleCss(PAGE_CUSTOM_STYLE_ID, { ...startingStyle("liso", "Mío"), backgrounds });

  it("en toda la página, el color pisa al del estilo en cada modo", () => {
    const css = cssOf(wholePage({ color, image: null }));
    for (const mode of STYLE_MODES) {
      expect(css.lastIndexOf(`--color-bg:${color[mode]};`)).toBeGreaterThan(
        css.indexOf(`--color-bg:${COLORS[mode].bg};`),
      );
    }
    for (const mode of ["dark", "light"] as const) {
      expect(css.lastIndexOf(`--color-thread-twist:${color[mode]};`)).toBeGreaterThan(
        css.indexOf(`--color-thread-twist:${COLORS[mode].bg};`),
      );
    }
    expect(css).not.toContain("--zone-");
  });

  it("por zonas, una sin color propio usa el del estilo", () => {
    const css = cssOf({
      scope: "zones",
      header: { color, image: null },
      body: EMPTY,
      footer: EMPTY,
    });
    expect(css).toContain(
      `--zone-header:#101820;--zone-body:${COLORS.dark.bg};--zone-footer:${COLORS.dark.bg};`,
    );
    expect(css).toContain("--zone-header:#f0f4ff;");
  });

  it("no emite un color sin validar", () => {
    const forged = { dark: "#000;}*{x:y", light: "#ffffff" };
    expect(() => cssOf(wholePage({ color: forged, image: null }))).toThrow();
  });

  it("la barra del navegador sigue lo de arriba: la página, el encabezado o el estilo", () => {
    expect(topColorOf(wholePage({ color, image: null }), "dark", "#000000")).toBe("#101820");
    expect(topColorOf(ZONES, "light", "#ffffff")).toBe("#f0f4ff");
    expect(topColorOf({ ...ZONES, header: EMPTY }, "light", "#ffffff")).toBe("#ffffff");
    expect(topColorOf(undefined, "light", "#ffffff")).toBe("#ffffff");
  });
});

describe("el CSS de las imágenes de fondo", () => {
  const ownerId = "22222222-2222-4222-8222-222222222222";
  const FILES = {
    [IMAGE_ID]: { ownerId, format: "webp" },
    [DARK_IMAGE_ID]: { ownerId, format: "jpeg" },
  } as const;
  const url = (id: string, file: string) => `url("/style-backgrounds/${ownerId}/${id}-${file}")`;
  const cssOf = (backgrounds: Backgrounds, files: StyleImageFiles = FILES) =>
    customStyleCss(PAGE_CUSTOM_STYLE_ID, { ...startingStyle("liso", "Mío"), backgrounds }, files);
  const withImage = (changes: Partial<BackgroundImage>) =>
    wholePage({ color: null, image: { ...image(90), ...changes } });

  it("la chica en el celular y la grande en escritorio, con su velo", () => {
    const css = cssOf(withImage({}));
    const [mobile, desktop] = css.split("@media (min-width:50rem)");
    expect(mobile).toContain(`--image-page:${url(IMAGE_ID, "800.webp")};`);
    expect(mobile).toContain("--veil-page:90%;--fit-page:cover;");
    expect(mobile).not.toContain("1600");
    expect(desktop).toContain(`--image-page:${url(IMAGE_ID, "1600.webp")};`);
  });

  it("la de oscuro va solo en ese modo; el claro usa la principal", () => {
    const css = cssOf(withImage({ darkId: DARK_IMAGE_ID }));
    const light = /\[data-mode="light"\]\{([^}]*)\}/.exec(css)?.[1];
    expect(css.slice(0, css.indexOf("}"))).toContain(url(DARK_IMAGE_ID, "800.jpg"));
    expect(light).toContain(url(IMAGE_ID, "800.webp"));
    expect(light).not.toContain(DARK_IMAGE_ID);
  });

  it("el mosaico usa siempre la chica, a su tamaño", () => {
    const css = cssOf(withImage({ fit: "tile" }));
    expect(css).toContain("--fit-page:auto;");
    expect(css).not.toContain("1600");
  });

  it("con el velo al 100 % no se baja, y sin su archivo tampoco se muestra", () => {
    expect(cssOf(withImage({ veil: 100 }))).not.toContain("url(");
    const unknown = cssOf(withImage({}), {});
    expect(unknown).not.toContain("url(");
    expect(unknown).toContain("--image-page:none;");
  });

  it("un archivo con datos forzados lanza en vez de llegar al CSS", () => {
    const forged = {
      [IMAGE_ID]: { ownerId: 'x"),url("https://malo.test/', format: "webp" },
    } as const;
    expect(() => cssOf(withImage({}), forged)).toThrow("ruta inválida");
  });
});
