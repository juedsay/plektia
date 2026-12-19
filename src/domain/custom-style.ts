import { z } from "zod";

import { invalidInput, type InvalidInput } from "@/domain/errors";
import { LINK_SHAPES, NAME_FONTS, type Accent, type LinkShape, type NameFont } from "@/domain/page";
import { err, ok, type Result } from "@/domain/result";
import { safeLine, toSafeLine, validate } from "@/domain/text";
import { effectiveAppearance, isAvailableTheme, THEME_RULES, type Theme } from "@/domain/theme";

// Un estilo propio (SPEC-custom-styles): una base (una de las diez variantes,
// que aporta la estructura y su pieza firma) más tokens. No hay CSS escrito por
// el usuario ni por una IA: el CSS lo arma `customStyleCss` con valores ya
// validados. Este formato es el que después producen la IA (`ai-styles`) y la
// copia de un estilo compartido (`style-sharing`), así que no se cambia a la ligera.

/** Los cinco colores que elige el dueño en cada modo; el resto se deriva. */
export const STYLE_COLOR_NAMES = ["bg", "surface", "fg", "accent", "live"] as const;
export type StyleColorName = (typeof STYLE_COLOR_NAMES)[number];
export type StyleColors = Readonly<Record<StyleColorName, string>>;
export type StyleMode = "dark" | "light";

export const NAME_MAX_LENGTH = 40;
/** Cuántos estilos propios puede tener una cuenta (lo garantiza un trigger de la base). */
export const CUSTOM_STYLE_LIMIT = 20;
export const MAX_RADIUS = 24;
/** Contraste mínimo de AAA para texto (WCAG 2.2, 1.4.6). */
export const AAA_RATIO = 7;
/** Cuánto acento lleva el fondo de un link destacado (`--highlight-tint` en tokens.css). */
export const HIGHLIGHT_TINT = 0.06;

const HEX = /^#[0-9a-f]{6}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const HexColor = z
  .string({ error: "Tiene que ser un color." })
  .regex(/^#[0-9a-fA-F]{6}$/, { error: "Tiene que ser un color como #1f1813." })
  .transform((value) => value.toLowerCase());

const ModeColors = z.strictObject(
  { bg: HexColor, surface: HexColor, fg: HexColor, accent: HexColor, live: HexColor },
  { error: "Faltan colores." },
);

const Radius = z
  .number({ error: "El redondeo tiene que ser un número." })
  .int({ error: "El redondeo tiene que ser un número entero." })
  .min(0, { error: "El redondeo va de 0 a 24." })
  .max(MAX_RADIUS, { error: "El redondeo va de 0 a 24." });

const Colors = z.strictObject(
  { dark: ModeColors, light: ModeColors },
  { error: "Faltan colores." },
);

const StyleName = safeLine("El nombre", NAME_MAX_LENGTH);
const StyleBase = z
  .string({ error: "Elegí un estilo de base." })
  .refine(isAvailableTheme, { error: "Ese estilo de base no está disponible." });

const CustomStyleSchema = z
  .strictObject(
    {
      name: StyleName,
      base: StyleBase,
      colors: Colors,
      nameFont: z.enum(NAME_FONTS, { error: "Elegí una de las tipografías de la lista." }),
      linkShape: z.enum(LINK_SHAPES, { error: "Elegí filas, tarjetas o pastillas." }),
      radius: Radius,
    },
    { error: "El estilo no es válido." },
  )
  // La tipografía y la forma tienen que ser de las que admite la base.
  .superRefine((style, context) => {
    // Con una base inválida ya hay un error en `base`: no hay reglas que mirar.
    if (!isAvailableTheme(style.base)) return;
    const rules = THEME_RULES[style.base];
    if (!rules.fonts.includes(style.nameFont)) {
      context.addIssue({
        code: "custom",
        path: ["nameFont"],
        message: "Esa tipografía no va con este estilo de base.",
      });
    }
    if (!rules.shapes.includes(style.linkShape)) {
      context.addIssue({
        code: "custom",
        path: ["linkShape"],
        message: "Esa forma no va con este estilo de base.",
      });
    }
  });

const CssInputSchema = z.strictObject({ colors: Colors, radius: Radius });

export interface CustomStyleTokens {
  readonly name: string;
  readonly base: Theme;
  readonly colors: Readonly<Record<StyleMode, StyleColors>>;
  readonly nameFont: (typeof NAME_FONTS)[number];
  readonly linkShape: (typeof LINK_SHAPES)[number];
  readonly radius: number;
}

/** Lo que se ve de un estilo propio: todo menos el nombre (la página pública no lo recibe). */
export type CustomStyleLook = Omit<CustomStyleTokens, "name">;

/** El id del selector del estilo en la página pública: hay uno solo por página. */
export const PAGE_CUSTOM_STYLE_ID = "00000000-0000-4000-8000-000000000000";

/**
 * Lo que la página usa de verdad: sin estilo propio, su variante y lo que eligió
 * el dueño (`effectiveAppearance`); con uno, la base del estilo, con su
 * tipografía y su forma. Si algo no va con la base, se usa lo de la base.
 */
export function appearanceWithStyle(
  page: {
    readonly theme: Theme;
    readonly accent: Accent;
    readonly linkShape: LinkShape;
    readonly nameFont: NameFont;
  },
  style: CustomStyleLook | null,
): { theme: Theme; accent: Accent; linkShape: LinkShape; nameFont: NameFont } {
  if (!style) return { theme: page.theme, ...effectiveAppearance(page.theme, page) };
  return {
    theme: style.base,
    ...effectiveAppearance(style.base, {
      accent: page.accent,
      linkShape: style.linkShape,
      nameFont: style.nameFont,
    }),
  };
}

/** Un estilo propio válido, o el error de cada campo. */
export function parseCustomStyle(raw: unknown): Result<CustomStyleTokens, InvalidInput> {
  const parsed = CustomStyleSchema.safeParse(raw);
  if (parsed.success) return ok(parsed.data);
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path.join(".") || "style";
    fields[field] ??= issue.message;
  }
  return err(invalidInput(fields));
}

/**
 * Los cinco colores de cada variante, en sus dos modos (los mismos de su hoja:
 * lo verifica tests/unit/domain/custom-style.test.ts). Un estilo nuevo arranca
 * con los de su base.
 */
export const BASE_STYLE_COLORS: Readonly<Record<Theme, Readonly<Record<StyleMode, StyleColors>>>> =
  {
    tecnico: {
      dark: {
        bg: "#121315",
        surface: "#1b1d20",
        fg: "#f2f2ee",
        accent: "#f2f2ee",
        live: "#c6f432",
      },
      light: {
        bg: "#f5f4ef",
        surface: "#eceae3",
        fg: "#16171a",
        accent: "#16171a",
        live: "#2e5200",
      },
    },
    punto: {
      dark: {
        bg: "#1f1813",
        surface: "#3a2e24",
        fg: "#f6ecdc",
        accent: "#ffb294",
        live: "#b3cdff",
      },
      light: {
        bg: "#efe3cc",
        surface: "#fffaf1",
        fg: "#2b2118",
        accent: "#7a2c12",
        live: "#1e3a78",
      },
    },
    cassette: {
      dark: {
        bg: "#16171b",
        surface: "#1f2026",
        fg: "#ecebe4",
        accent: "#9cc2ff",
        live: "#ffa49b",
      },
      light: {
        bg: "#fbfbf7",
        surface: "#ffffff",
        fg: "#1d2c6b",
        accent: "#0b4f99",
        live: "#8c1116",
      },
    },
    corcho: {
      dark: {
        bg: "#241a12",
        surface: "#33291f",
        fg: "#f4ead6",
        accent: "#a9c8ff",
        live: "#ffd84d",
      },
      light: {
        bg: "#e6cba3",
        surface: "#fffaee",
        fg: "#24180e",
        accent: "#0d2a5c",
        live: "#3e2a00",
      },
    },
    subte: {
      dark: {
        bg: "#0d1b3d",
        surface: "#14254f",
        fg: "#f2efe6",
        accent: "#ffa39a",
        live: "#ffd34d",
      },
      light: {
        bg: "#f4f2ec",
        surface: "#ffffff",
        fg: "#0d1b3d",
        accent: "#911f17",
        live: "#6b3600",
      },
    },
    pedalera: {
      dark: {
        bg: "#121316",
        surface: "#24262b",
        fg: "#eef0f3",
        accent: "#7fd6c4",
        live: "#ff9a8c",
      },
      light: {
        bg: "#e8e6e1",
        surface: "#fbfaf7",
        fg: "#17181b",
        accent: "#0b4a40",
        live: "#7a1007",
      },
    },
    bitmap: {
      dark: {
        bg: "#0e0f13",
        surface: "#1a1c22",
        fg: "#f2f3f7",
        accent: "#8fc1ff",
        live: "#ff9ecf",
      },
      light: {
        bg: "#f3f3ee",
        surface: "#ffffff",
        fg: "#111216",
        accent: "#0f3f86",
        live: "#8a0f4f",
      },
    },
    lomo: {
      dark: {
        bg: "#17140f",
        surface: "#211d17",
        fg: "#efe8da",
        accent: "#9fc1ec",
        live: "#ff9d8c",
      },
      light: {
        bg: "#f3efe4",
        surface: "#faf7ef",
        fg: "#1f1b16",
        accent: "#1f3d6b",
        live: "#8a1f14",
      },
    },
    manual: {
      dark: {
        bg: "#16181c",
        surface: "#20232a",
        fg: "#eceae4",
        accent: "#8fb8ff",
        live: "#ff9a8f",
      },
      light: {
        bg: "#f6f3ea",
        surface: "#ffffff",
        fg: "#1a1c20",
        accent: "#123f86",
        live: "#850f08",
      },
    },
    sumario: {
      dark: {
        bg: "#141311",
        surface: "#1f1d1a",
        fg: "#f1ede4",
        accent: "#8fb8ff",
        live: "#ff8d80",
      },
      light: {
        bg: "#fbfaf6",
        surface: "#ffffff",
        fg: "#141311",
        accent: "#123f86",
        live: "#8a0d07",
      },
    },
  };

/** Un estilo nuevo: los colores, la tipografía y la forma de su base. */
export function startingStyle(base: Theme, name: string): CustomStyleTokens {
  const rules = THEME_RULES[base];
  return {
    name,
    base,
    colors: BASE_STYLE_COLORS[base],
    nameFont: rules.defaultFont,
    linkShape: rules.defaultShape,
    radius: 12,
  };
}

const NewStyleSchema = z.object({ name: StyleName, base: StyleBase });

/** "Crear estilo": con el nombre y la base alcanza; lo demás sale de la base. */
export function parseNewStyle(raw: unknown): Result<CustomStyleTokens, InvalidInput> {
  const parsed = validate(NewStyleSchema, raw);
  return parsed.ok ? ok(startingStyle(parsed.value.base, parsed.value.name)) : parsed;
}

const StyleNameSchema = z.object({ name: StyleName });

/** "Renombrar": solo el nombre nuevo. */
export function parseStyleName(raw: unknown): Result<{ readonly name: string }, InvalidInput> {
  return validate(StyleNameSchema, raw);
}

/** "Duplicar": todo igual, con un nombre que entra en el máximo. */
export function copyOfStyle(style: CustomStyleTokens): CustomStyleTokens {
  const { base, colors, nameFont, linkShape, radius } = style;
  const name = toSafeLine(`Copia de ${style.name}`, NAME_MAX_LENGTH) ?? "Copia";
  return { name, base, colors, nameFont, linkShape, radius };
}

// ── Colores ─────────────────────────────────────────────────────────────────

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ];
}

function luminance(hex: string): number {
  const [red, green, blue] = channels(hex).map((value) => {
    const unit = value / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Contraste WCAG entre dos colores `#rrggbb` (de 1 a 21). */
export function contrast(first: string, second: string): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a) as [
    number,
    number,
  ];
  return (lighter + 0.05) / (darker + 0.05);
}

/** `amount` de `top` sobre `bottom` (0: `bottom`, 1: `top`). */
function mix(top: string, bottom: string, amount: number): string {
  const upper = channels(top);
  const lower = channels(bottom);
  return `#${upper
    .map((value, index) =>
      Math.round(value * amount + (lower[index] ?? 0) * (1 - amount))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Los tokens de DESIGN.md de un modo, derivados de sus cinco colores. */
export type DerivedTokens = Readonly<
  Record<
    | "bg"
    | "surface"
    | "fg"
    | "fg-muted"
    | "line"
    | "line-soft"
    | "accent"
    | "thread"
    | "thread-twist"
    | "live"
    | "live-ink"
    | "focus"
    | "selection-bg"
    | "selection-fg",
    string
  >
>;

/**
 * El texto apagado: el más suave (el más mezclado con el fondo) que sigue
 * cumpliendo AAA contra el fondo, la superficie y un destacado. Si ni el texto
 * pleno cumple, va al 80 %: el aviso lo marca en el texto.
 */
function mutedOf(colors: StyleColors): string {
  const { bg, surface, fg, accent } = colors;
  const highlighted = mix(accent, bg, HIGHLIGHT_TINT);
  for (let step = 60; step <= 100; step++) {
    const candidate = mix(fg, bg, step / 100);
    if ([bg, surface, highlighted].every((under) => contrast(candidate, under) >= AAA_RATIO)) {
      return candidate;
    }
  }
  return mix(fg, bg, 0.8);
}

export function deriveTokens(colors: StyleColors): DerivedTokens {
  const { bg, surface, fg, accent, live } = colors;
  return {
    bg,
    surface,
    fg,
    "fg-muted": mutedOf(colors),
    line: mix(fg, bg, 0.28),
    "line-soft": mix(fg, bg, 0.12),
    accent,
    thread: accent,
    "thread-twist": bg,
    live,
    "live-ink": contrast(bg, live) >= contrast(fg, live) ? bg : fg,
    focus: fg,
    "selection-bg": fg,
    "selection-fg": bg,
  };
}

// ── Contraste AAA ───────────────────────────────────────────────────────────

/** Los colores que el editor puede mover para arreglar un contraste. */
export type FixableColor = "fg" | "accent" | "live";

interface Check {
  readonly pair: string;
  readonly ratio: number;
}

/**
 * Los pares de theme-tokens.test.ts que dependen de cada color movible: el texto
 * (y el texto apagado, que sale de él) y el en vivo, sobre el fondo, la
 * superficie y un destacado teñido con el acento; el en vivo con su tinta; y el
 * acento sobre el fondo y la superficie. Cada par es del color que se mueve para
 * arreglarlo.
 */
function checksOf(color: FixableColor, colors: StyleColors): readonly Check[] {
  const tokens = deriveTokens(colors);
  const highlighted = mix(tokens.accent, tokens.bg, HIGHLIGHT_TINT);
  const over = (top: keyof DerivedTokens, bottoms: readonly (keyof DerivedTokens)[]) => [
    ...bottoms.map((bottom) => ({
      pair: `${top}/${bottom}`,
      ratio: contrast(tokens[top], tokens[bottom]),
    })),
    // Un texto también se lee sobre un link destacado, teñido con el acento.
    ...(top === "accent"
      ? []
      : [{ pair: `${top}/highlight`, ratio: contrast(tokens[top], highlighted) }]),
  ];
  if (color === "fg")
    return [...over("fg", ["bg", "surface"]), ...over("fg-muted", ["bg", "surface"])];
  if (color === "accent") return over("accent", ["bg", "surface"]);
  return [
    ...over("live", ["bg", "surface"]),
    { pair: "live-ink/live", ratio: contrast(tokens["live-ink"], tokens.live) },
  ];
}

const meets = (checks: readonly Check[]) => checks.every((check) => check.ratio >= AAA_RATIO);

/**
 * El tono más cercano de `colors[color]` que cumple, moviéndolo hacia el negro o
 * hacia el blanco (el que pida el cambio más chico). `null` si ninguno alcanza.
 */
function nearestCompliant(color: FixableColor, colors: StyleColors): string | null {
  const original = colors[color];
  let best: { amount: number; hex: string } | null = null;
  for (const target of ["#000000", "#ffffff"]) {
    for (let step = 1; step <= 100; step++) {
      const amount = step / 100;
      if (best && amount >= best.amount) break;
      const candidate = mix(target, original, amount);
      if (meets(checksOf(color, { ...colors, [color]: candidate }))) {
        best = { amount, hex: candidate };
        break;
      }
    }
  }
  return best?.hex ?? null;
}

export interface ContrastIssue {
  readonly mode: StyleMode;
  /** El color a mover (el fondo y la superficie se arreglan moviendo lo de encima). */
  readonly color: FixableColor;
  /** Los pares que no llegan a AAA, con su contraste. */
  readonly failing: readonly Check[];
  /** El peor contraste de esos pares. */
  readonly ratio: number;
  /** El tono más cercano que cumple, o `null` si no hay ninguno. */
  readonly suggestion: string | null;
}

export interface ContrastReport {
  readonly meetsAaa: boolean;
  readonly issues: readonly ContrastIssue[];
}

/** Qué no llega a AAA en cada modo, y cómo arreglarlo. */
export function contrastReport(colors: Readonly<Record<StyleMode, StyleColors>>): ContrastReport {
  const issues: ContrastIssue[] = [];
  for (const mode of ["dark", "light"] as const) {
    for (const color of ["fg", "accent", "live"] as const) {
      const failing = checksOf(color, colors[mode]).filter((check) => check.ratio < AAA_RATIO);
      if (failing.length === 0) continue;
      issues.push({
        mode,
        color,
        failing,
        ratio: Math.min(...failing.map((check) => check.ratio)),
        suggestion: nearestCompliant(color, colors[mode]),
      });
    }
  }
  return { meetsAaa: issues.length === 0, issues };
}

// ── CSS ─────────────────────────────────────────────────────────────────────

function declarations(colors: StyleColors): string {
  const tokens = deriveTokens(colors);
  const scheme = luminance(tokens.bg) > 0.18 ? "light" : "dark";
  return (
    `color-scheme:${scheme};` +
    Object.entries(tokens)
      .map(([name, value]) => {
        // Segunda barrera: nada que no sea `#rrggbb` llega al CSS.
        if (!HEX.test(value)) throw new Error("estilo propio: color inválido");
        return `--color-${name}:${value};`;
      })
      .join("")
  );
}

/**
 * El CSS de un estilo propio, para ir en línea en la página después de la hoja
 * de su base (con su hash en la CSP). Pisa solo los tokens: la estructura y la
 * pieza firma son las de la base. Vuelve a validar todo: si algo no cumple el
 * formato, lanza en vez de emitir CSS.
 */
export function customStyleCss(id: string, style: CustomStyleLook): string {
  if (!UUID.test(id)) throw new Error("estilo propio: id inválido");
  // Solo lo que llega al CSS (la tipografía y la forma van en atributos, ya
  // resueltas por `appearanceWithStyle`).
  const checked = CssInputSchema.safeParse({ colors: style.colors, radius: style.radius });
  if (!checked.success) throw new Error("estilo propio: tokens inválidos");
  const { colors, radius } = checked.data;
  const selector = `[data-theme][data-custom-style="${id}"]`;
  const light = declarations(colors.light);
  return (
    `${selector}{${declarations(colors.dark)}--radius-md:${String(radius)}px;}` +
    `${selector}[data-mode="light"]{${light}}` +
    `@media (prefers-color-scheme:light){${selector}[data-mode="auto"]{${light}}}`
  );
}
