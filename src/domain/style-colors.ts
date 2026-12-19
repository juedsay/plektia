// Los colores de un estilo propio (SPEC-custom-styles): los que se eligen, los que
// se derivan y el contraste. Sin dependencias: el editor usa este mismo código en
// el navegador para avisar mientras se elige.

/** Los cinco colores que elige el dueño en cada modo; el resto se deriva. */
export const STYLE_COLOR_NAMES = ["bg", "surface", "fg", "accent", "live"] as const;
export type StyleColorName = (typeof STYLE_COLOR_NAMES)[number];
export type StyleColors = Readonly<Record<StyleColorName, string>>;
export type StyleMode = "dark" | "light";
/** Los modos, en el orden en que los muestra el editor. */
export const STYLE_MODES = ["dark", "light"] as const satisfies readonly StyleMode[];

/** Contraste mínimo de AAA para texto (WCAG 2.2, 1.4.6). */
export const AAA_RATIO = 7;
/** Cuánto acento lleva el fondo de un link destacado (`--highlight-tint` en tokens.css). */
export const HIGHLIGHT_TINT = 0.06;

/** Un color como se escribe a mano (con o sin #, en mayúsculas), o `null` si no es uno. */
export function readHex(text: string): string | null {
  const digits = /^#?([0-9a-f]{6})$/.exec(text.trim().toLowerCase())?.[1];
  return digits ? `#${digits}` : null;
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as [
    number,
    number,
    number,
  ];
}

export function luminance(hex: string): number {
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
