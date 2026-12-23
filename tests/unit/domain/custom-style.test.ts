import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  appearanceWithStyle,
  BASE_STYLE_COLORS,
  contrast,
  contrastReport,
  type CustomStyleLook,
  type CustomStyleTokens,
  customStyleCss,
  deriveTokens,
  HIGHLIGHT_TINT,
  MAX_RADIUS,
  PAGE_CUSTOM_STYLE_ID,
  parseCustomStyle,
  startingStyle,
  type StyleColors,
} from "@/domain/custom-style";
import { LINK_SHAPES, NAME_FONTS } from "@/domain/page";
import { STYLE_BASE_RULES, STYLE_BASES, THEME_RULES } from "@/domain/theme";

const ID = "5e000000-0000-4000-8000-0000000000aa";

function valid(overrides: Record<string, unknown> = {}) {
  return {
    name: "Mi estilo",
    base: "punto",
    colors: BASE_STYLE_COLORS.punto,
    nameFont: "fraunces",
    linkShape: "cards",
    radius: 12,
    ...overrides,
  };
}

function tokensOf(raw: Record<string, unknown> = {}): CustomStyleTokens {
  const parsed = parseCustomStyle(valid(raw));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.error));
  return parsed.value;
}

/** Lo que recibe la página pública: el estilo sin su nombre. */
function lookOf(style: CustomStyleTokens): CustomStyleLook {
  const { base, colors, nameFont, linkShape, radius } = style;
  return { base, colors, nameFont, linkShape, radius };
}

describe("parseCustomStyle: el formato de un estilo propio", () => {
  it("acepta un estilo válido y pasa los colores a minúsculas", () => {
    const parsed = parseCustomStyle(
      valid({
        colors: {
          ...BASE_STYLE_COLORS.punto,
          dark: { ...BASE_STYLE_COLORS.punto.dark, bg: "#1F1813" },
        },
      }),
    );
    expect(parsed.ok && parsed.value.colors.dark.bg).toBe("#1f1813");
  });

  it.each([
    ["un color sin #", { bg: "1f1813" }],
    ["un color corto", { bg: "#fff" }],
    ["un color con alfa", { bg: "#1f181380" }],
    ["un nombre de color", { bg: "red" }],
    ["una función de CSS", { bg: "url(https://malo.example/x)" }],
    ["un intento de cerrar la regla", { bg: "#000000;}body{display:none" }],
  ])("rechaza %s", (_label, change) => {
    const colors = {
      ...BASE_STYLE_COLORS.punto,
      dark: { ...BASE_STYLE_COLORS.punto.dark, ...change },
    };
    expect(parseCustomStyle(valid({ colors })).ok).toBe(false);
  });

  it("rechaza claves de más (nada fuera del formato llega a guardarse)", () => {
    const colors = {
      ...BASE_STYLE_COLORS.punto,
      dark: { ...BASE_STYLE_COLORS.punto.dark, css: "x" },
    };
    expect(parseCustomStyle(valid({ colors })).ok).toBe(false);
    expect(parseCustomStyle(valid({ css: "body{}" })).ok).toBe(false);
  });

  it("el nombre es una línea segura de hasta 40 caracteres", () => {
    expect(parseCustomStyle(valid({ name: "" })).ok).toBe(false);
    expect(parseCustomStyle(valid({ name: "x".repeat(41) })).ok).toBe(false);
    expect(parseCustomStyle(valid({ name: "Línea\nnueva" })).ok).toBe(false);
  });

  it("la base tiene que ser una variante disponible", () => {
    expect(parseCustomStyle(valid({ base: "inventada" })).ok).toBe(false);
  });

  it("la tipografía y la forma tienen que ser de las que admite la base", () => {
    // Punto no admite filas ni Space Mono.
    expect(parseCustomStyle(valid({ linkShape: "rows" })).ok).toBe(false);
    expect(parseCustomStyle(valid({ nameFont: "space_mono" })).ok).toBe(false);
  });

  it(`el redondeo es un entero de 0 a ${String(MAX_RADIUS)}`, () => {
    expect(parseCustomStyle(valid({ radius: 0 })).ok).toBe(true);
    expect(parseCustomStyle(valid({ radius: MAX_RADIUS })).ok).toBe(true);
    expect(parseCustomStyle(valid({ radius: MAX_RADIUS + 1 })).ok).toBe(false);
    expect(parseCustomStyle(valid({ radius: -1 })).ok).toBe(false);
    expect(parseCustomStyle(valid({ radius: 4.5 })).ok).toBe(false);
  });
});

describe("startingStyle: un estilo nuevo arranca igual que su base", () => {
  it.each(STYLE_BASES)("%s", (base) => {
    const start = startingStyle(base, "Nuevo");
    const rules = STYLE_BASE_RULES[base];
    expect(start).toMatchObject({
      base,
      colors: BASE_STYLE_COLORS[base],
      nameFont: rules.defaultFont,
      linkShape: rules.defaultShape,
    });
    expect(parseCustomStyle(start).ok).toBe(true);
  });
});

describe("BASE_STYLE_COLORS coincide con las hojas de las variantes", () => {
  const hex = (block: string, name: string) =>
    new RegExp(String.raw`--color-${name}:\s*(#[0-9a-f]{6})`, "i").exec(block)?.[1]?.toLowerCase();
  const accent = (block: string) =>
    /--color-accent:\s*var\(--accent-on-\w+,\s*(#[0-9a-f]{6})\)/i.exec(block)?.[1]?.toLowerCase();
  const blockOf = (css: string, selector: string) => {
    const start = css.indexOf(`${selector} {`);
    return css.slice(start, css.indexOf("}", start));
  };

  it.each(STYLE_BASES)("%s", (theme) => {
    const file =
      theme === "tecnico" ? "src/ui/styles/tokens.css" : `src/ui/styles/themes/${theme}.css`;
    const css = readFileSync(join(process.cwd(), file), "utf8");
    const dark = blockOf(css, `[data-theme="${theme}"]`);
    const light = blockOf(css, `[data-theme="${theme}"][data-mode="light"]`);
    for (const [mode, block] of [
      ["dark", dark],
      ["light", light],
    ] as const) {
      const colors = BASE_STYLE_COLORS[theme][mode];
      expect(colors.bg).toBe(hex(block, "bg"));
      expect(colors.surface).toBe(hex(block, "surface"));
      expect(colors.fg).toBe(hex(block, "fg"));
      expect(colors.live).toBe(hex(block, "live"));
      expect(colors.accent).toBe(accent(block));
    }
  });

  it("HIGHLIGHT_TINT es el de tokens.css", () => {
    const css = readFileSync(join(process.cwd(), "src/ui/styles/tokens.css"), "utf8");
    const tint = Number(/--highlight-tint:\s*(\d+)%/.exec(css)?.[1]) / 100;
    expect(HIGHLIGHT_TINT).toBe(tint);
  });
});

describe("deriveTokens: los doce tokens de DESIGN.md salen de cinco colores", () => {
  const derived = deriveTokens(BASE_STYLE_COLORS.tecnico.dark);

  it("tiene el set completo", () => {
    expect(Object.keys(derived).sort()).toEqual(
      [
        "accent",
        "bg",
        "fg",
        "fg-muted",
        "focus",
        "line",
        "line-soft",
        "live",
        "live-ink",
        "selection-bg",
        "selection-fg",
        "surface",
        "thread",
        "thread-twist",
      ].sort(),
    );
    expect(Object.values(derived).every((value) => /^#[0-9a-f]{6}$/.test(value))).toBe(true);
  });

  it("el foco y la selección usan el texto y el fondo", () => {
    expect(derived.focus).toBe(derived.fg);
    expect(derived["selection-bg"]).toBe(derived.fg);
    expect(derived["selection-fg"]).toBe(derived.bg);
    expect(derived.thread).toBe(derived.accent);
  });

  it("la tinta del en vivo es la que más contrasta", () => {
    const colors: StyleColors = { ...BASE_STYLE_COLORS.tecnico.dark, live: "#ffffff" };
    expect(deriveTokens(colors)["live-ink"]).toBe(colors.bg);
  });

  it("el texto apagado queda entre el texto y el fondo", () => {
    expect(contrast(derived["fg-muted"], derived.bg)).toBeLessThan(
      contrast(derived.fg, derived.bg),
    );
    expect(contrast(derived["fg-muted"], derived.bg)).toBeGreaterThan(1);
  });
});

describe("contrastReport: AAA medido como en theme-tokens.test.ts", () => {
  it.each(STYLE_BASES)("los colores de %s cumplen AAA", (theme) => {
    const report = contrastReport(BASE_STYLE_COLORS[theme]);
    expect(report.issues, JSON.stringify(report.issues)).toEqual([]);
    expect(report.meetsAaa).toBe(true);
  });

  it("detecta un texto que no llega y dice cuánto da", () => {
    const colors = {
      ...BASE_STYLE_COLORS.tecnico,
      dark: { ...BASE_STYLE_COLORS.tecnico.dark, fg: "#555555" },
    };
    const report = contrastReport(colors);
    expect(report.meetsAaa).toBe(false);
    const issue = report.issues.find(
      (candidate) => candidate.mode === "dark" && candidate.color === "fg",
    );
    expect(issue?.ratio).toBeLessThan(7);
    const fgOverBg = issue?.failing.find((check) => check.pair === "fg/bg");
    expect(fgOverBg?.ratio).toBeCloseTo(contrast("#555555", colors.dark.bg), 5);
    // El contraste informado es el peor de los pares que fallan.
    expect(issue?.ratio).toBe(Math.min(...(issue?.failing ?? []).map((check) => check.ratio)));
  });

  it.each(["fg", "accent", "live"] as const)(
    "el tono sugerido para %s cumple de verdad, sin cambiar los demás",
    (color) => {
      const colors = {
        ...BASE_STYLE_COLORS.punto,
        light: { ...BASE_STYLE_COLORS.punto.light, [color]: "#b0a090" },
      };
      const issue = contrastReport(colors).issues.find(
        (candidate) => candidate.mode === "light" && candidate.color === color,
      );
      expect(issue?.suggestion).toMatch(/^#[0-9a-f]{6}$/);
      const fixed = {
        ...colors,
        light: { ...colors.light, [color]: issue?.suggestion ?? "" },
      };
      expect(
        contrastReport(fixed).issues.filter((candidate) => candidate.mode === "light"),
      ).toEqual([]);
    },
  );

  it("el fondo y la superficie no tienen sugerencia: se arregla moviendo el texto", () => {
    const colors = {
      ...BASE_STYLE_COLORS.tecnico,
      dark: { ...BASE_STYLE_COLORS.tecnico.dark, surface: "#d0d0d0" },
    };
    const report = contrastReport(colors);
    expect(report.meetsAaa).toBe(false);
    for (const issue of report.issues) expect(["fg", "accent", "live"]).toContain(issue.color);
  });

  it("si nada cumple, la sugerencia es null", () => {
    // Fondo gris medio: ni el blanco ni el negro llegan a 7:1 contra él.
    const gray = "#777777";
    const colors = {
      ...BASE_STYLE_COLORS.tecnico,
      dark: { bg: gray, surface: gray, fg: gray, accent: gray, live: gray },
    };
    const issue = contrastReport(colors).issues.find((candidate) => candidate.color === "fg");
    expect(issue?.suggestion).toBeNull();
  });
});

describe("customStyleCss: el CSS lo arma Plektia, nunca el usuario", () => {
  const css = customStyleCss(ID, tokensOf());

  it("redefine los tokens en los tres casos: oscuro, claro y automático en claro", () => {
    expect(css).toContain(`[data-theme][data-custom-style="${ID}"]{`);
    expect(css).toContain(`[data-theme][data-custom-style="${ID}"][data-mode="light"]{`);
    expect(css).toContain(
      `@media (prefers-color-scheme:light){[data-theme][data-custom-style="${ID}"][data-mode="auto"]{`,
    );
    expect(css).toContain("--radius-md:12px;");
    expect(css).toContain(`--color-bg:${BASE_STYLE_COLORS.punto.dark.bg};`);
    expect(css).toContain(`--color-bg:${BASE_STYLE_COLORS.punto.light.bg};`);
  });

  it("solo emite variables, colores #rrggbb, enteros y color-scheme", () => {
    const declarations = css.match(/[a-z-]+:[^;{}]+;/g) ?? [];
    for (const declaration of declarations) {
      expect(declaration).toMatch(
        /^(--color-[a-z-]+:#[0-9a-f]{6}|--radius-md:\d{1,2}px|color-scheme:(dark|light));$/,
      );
    }
    expect(css).not.toMatch(/url\(|@import|<|\\|expression|javascript/i);
  });

  it("el nombre del estilo nunca llega al CSS", () => {
    expect(
      customStyleCss(ID, tokensOf({ name: "}</style><script>alert(1)</script>" })),
    ).not.toContain("script");
  });

  it("rechaza un id que no es un uuid (va en el selector)", () => {
    expect(() => customStyleCss('x"]{}*{color:red}', tokensOf())).toThrow();
  });

  it("no acepta tokens sin validar", () => {
    const forged = {
      ...tokensOf(),
      colors: { ...tokensOf().colors, dark: { ...tokensOf().colors.dark, bg: "#000;}*{x:y" } },
    } as CustomStyleTokens;
    expect(() => customStyleCss(ID, forged)).toThrow();
  });

  it("arma el CSS sin el nombre: la página pública no lo recibe", () => {
    expect(customStyleCss(ID, lookOf(tokensOf()))).toBe(css);
  });

  it("acepta el id fijo de la página pública", () => {
    expect(customStyleCss(PAGE_CUSTOM_STYLE_ID, tokensOf())).toContain(
      `[data-custom-style="${PAGE_CUSTOM_STYLE_ID}"]`,
    );
  });

  it("es chico: el bloque en línea no pesa en la carga de la página", () => {
    expect(new TextEncoder().encode(css).byteLength).toBeLessThan(1600);
  });
});

describe("appearanceWithStyle: con un estilo propio, la variante es su base", () => {
  const page = {
    theme: "tecnico",
    accent: "hueso",
    linkShape: "rows",
    nameFont: "bricolage",
  } as const;

  it("sin estilo propio, la variante y lo elegido de la página", () => {
    expect(appearanceWithStyle(page, null)).toEqual({
      theme: "tecnico",
      accent: "hueso",
      linkShape: "rows",
      nameFont: "bricolage",
    });
  });

  it("con uno, su base, su tipografía y su forma", () => {
    const style = lookOf(startingStyle("punto", "Mío"));
    const appearance = appearanceWithStyle(page, {
      ...style,
      nameFont: "nunito",
      linkShape: "pills",
    });
    expect(appearance).toEqual({
      theme: "punto",
      // Hueso no va con Punto: el acento de la base.
      accent: THEME_RULES.punto.defaultAccent,
      linkShape: "pills",
      nameFont: "nunito",
    });
  });

  it("desde cero: sin variante, con cualquier forma y tipografía", () => {
    for (const linkShape of LINK_SHAPES) {
      for (const nameFont of NAME_FONTS) {
        const style = parseCustomStyle({ ...startingStyle("liso", "Mío"), linkShape, nameFont });
        if (!style.ok) throw new Error("tendría que ser válido");
        expect(appearanceWithStyle(page, style.value)).toMatchObject({
          theme: "liso",
          linkShape,
          nameFont,
        });
      }
    }
  });

  it("lo que no va con la base se cambia por lo de la base", () => {
    const style = lookOf(startingStyle("punto", "Mío"));
    const appearance = appearanceWithStyle(page, {
      ...style,
      nameFont: "space_mono",
      linkShape: "rows",
    });
    expect(appearance.nameFont).toBe(THEME_RULES.punto.defaultFont);
    expect(appearance.linkShape).toBe(THEME_RULES.punto.defaultShape);
  });
});
