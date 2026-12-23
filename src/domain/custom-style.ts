import { z } from "zod";

import { invalidInput, type InvalidInput } from "@/domain/errors";
import { LINK_SHAPES, NAME_FONTS, type Accent, type LinkShape, type NameFont } from "@/domain/page";
import { err, ok, type Result } from "@/domain/result";
import {
  areaOf,
  BACKGROUND_ZONES,
  IMAGE_FITS,
  MAX_VEIL,
  sameBackgrounds,
  type Backgrounds,
} from "@/domain/style-backgrounds";
import {
  backdropsOf,
  deriveTokens,
  luminance,
  STYLE_COLOR_NAMES,
  STYLE_MODES,
  type StyleColors,
  type StyleMode,
} from "@/domain/style-colors";
import { type StyleImageFiles, styleImageUrl, type StyleImageSize } from "@/domain/style-image";
import { safeLine, toSafeLine, validate } from "@/domain/text";
import {
  effectiveAppearance,
  isStyleBase,
  STYLE_BASE_RULES,
  type StyleBase,
  type Theme,
} from "@/domain/theme";

// Un estilo propio (SPEC-custom-styles): una base (una de las diez variantes,
// que aporta la estructura y su pieza firma, o `liso` si se crea desde cero) más
// tokens. No hay CSS escrito por
// el usuario ni por una IA: el CSS lo arma `customStyleCss` con valores ya
// validados. Este formato es el que después producen la IA (`ai-styles`) y la
// copia de un estilo compartido (`style-sharing`), así que no se cambia a la ligera.

export * from "@/domain/style-backgrounds";
export * from "@/domain/style-colors";

export const NAME_MAX_LENGTH = 40;
/** Cuántos estilos propios puede tener una cuenta (lo garantiza un trigger de la base). */
export const CUSTOM_STYLE_LIMIT = 20;
export const MAX_RADIUS = 24;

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

const ImageId = z
  .string({ error: "Elegí una imagen." })
  .regex(UUID, { error: "Esa imagen no es válida." });

const Veil = z
  .number({ error: "El velo tiene que ser un número." })
  .int({ error: "El velo tiene que ser un número entero." })
  .min(0, { error: "El velo va de 0 a 100." })
  .max(MAX_VEIL, { error: "El velo va de 0 a 100." });

const BackgroundZoneSchema = z.strictObject(
  {
    color: z.strictObject({ dark: HexColor, light: HexColor }).nullable(),
    image: z
      .strictObject({
        id: ImageId,
        darkId: ImageId.nullable(),
        fit: z.enum(IMAGE_FITS, { error: "Elegí cubrir o mosaico." }),
        veil: Veil,
      })
      .nullable(),
  },
  { error: "El fondo no es válido." },
);

/** Los fondos, también para releer los guardados. */
export const BackgroundsSchema = z.discriminatedUnion(
  "scope",
  [
    z.strictObject({ scope: z.literal("page"), page: BackgroundZoneSchema }),
    z.strictObject({
      scope: z.literal("zones"),
      header: BackgroundZoneSchema,
      body: BackgroundZoneSchema,
      footer: BackgroundZoneSchema,
    }),
  ],
  { error: "Elegí toda la página o por zonas." },
);

const StyleName = safeLine("El nombre", NAME_MAX_LENGTH);
const BaseSchema = z
  .string({ error: "Elegí un estilo de base." })
  .refine(isStyleBase, { error: "Ese estilo de base no está disponible." });

const CustomStyleSchema = z
  .strictObject(
    {
      name: StyleName,
      base: BaseSchema,
      colors: Colors,
      nameFont: z.enum(NAME_FONTS, { error: "Elegí una de las tipografías de la lista." }),
      linkShape: z.enum(LINK_SHAPES, { error: "Elegí filas, tarjetas o pastillas." }),
      radius: Radius,
      backgrounds: BackgroundsSchema.exactOptional(),
    },
    { error: "El estilo no es válido." },
  )
  // La tipografía y la forma tienen que ser de las que admite la base.
  .superRefine((style, context) => {
    // Con una base inválida ya hay un error en `base`: no hay reglas que mirar.
    if (!isStyleBase(style.base)) return;
    const rules = STYLE_BASE_RULES[style.base];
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

const CssInputSchema = z.strictObject({
  colors: Colors,
  radius: Radius,
  backgrounds: BackgroundsSchema.optional(),
});

export interface CustomStyleTokens {
  readonly name: string;
  readonly base: StyleBase;
  readonly colors: Readonly<Record<StyleMode, StyleColors>>;
  readonly nameFont: (typeof NAME_FONTS)[number];
  readonly linkShape: (typeof LINK_SHAPES)[number];
  readonly radius: number;
  /** Sin la clave, el estilo no tiene fondos propios. */
  readonly backgrounds?: Backgrounds;
}

/** Lo que se ve de un estilo propio: todo menos el nombre (la página pública no lo recibe). */
export type CustomStyleLook = Omit<CustomStyleTokens, "name">;

/** Lo que cambia el editor: todo menos el nombre y la base. */
export type StyleSettings = Omit<CustomStyleLook, "base">;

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
): { theme: StyleBase; accent: Accent; linkShape: LinkShape; nameFont: NameFont } {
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
 * Los cinco colores de cada base, en sus dos modos (los mismos de su hoja:
 * lo verifica tests/unit/domain/custom-style.test.ts). Un estilo nuevo arranca
 * con los de su base.
 */
export const BASE_STYLE_COLORS: Readonly<
  Record<StyleBase, Readonly<Record<StyleMode, StyleColors>>>
> = {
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
  liso: {
    dark: {
      bg: "#161616",
      surface: "#222222",
      fg: "#f5f5f5",
      accent: "#f5f5f5",
      live: "#ffa79d",
    },
    light: {
      bg: "#ffffff",
      surface: "#f2f2f2",
      fg: "#1a1a1a",
      accent: "#1a1a1a",
      live: "#8a120b",
    },
  },
};

/** Un estilo nuevo: los colores, la tipografía y la forma de su base. */
export function startingStyle(base: StyleBase, name: string): CustomStyleTokens {
  const rules = STYLE_BASE_RULES[base];
  return {
    name,
    base,
    colors: BASE_STYLE_COLORS[base],
    nameFont: rules.defaultFont,
    linkShape: rules.defaultShape,
    radius: 12,
  };
}

/** "Editar": los ajustes nuevos de un estilo, con las reglas de su base. `backgrounds: null` los saca. */
export function parseStyleSettings(
  base: StyleBase,
  raw: unknown,
): Result<StyleSettings, InvalidInput> {
  const given = (typeof raw === "object" ? raw : null) ?? {};
  const read = (field: keyof StyleSettings): unknown =>
    field in given ? (given as Readonly<Record<string, unknown>>)[field] : undefined;
  const parsed = parseCustomStyle({
    name: "Estilo",
    base,
    colors: read("colors"),
    nameFont: read("nameFont"),
    linkShape: read("linkShape"),
    radius: read("radius"),
    ...withBackgrounds(read("backgrounds")),
  });
  return parsed.ok ? ok(settingsOf(parsed.value)) : parsed;
}

/** La clave `backgrounds` solo si hay fondos: así se guarda y se compara igual. */
function withBackgrounds<Value>(backgrounds: Value) {
  return backgrounds === undefined || backgrounds === null ? {} : { backgrounds };
}

/** Los ajustes de un estilo, sin su nombre ni su base: lo que se guarda como tokens. */
export function settingsOf(style: StyleSettings): StyleSettings {
  const { colors, nameFont, linkShape, radius, backgrounds } = style;
  return { colors, nameFont, linkShape, radius, ...withBackgrounds(backgrounds) };
}

/** Si dos estilos tienen los mismos ajustes. */
export function sameSettings(first: StyleSettings, second: StyleSettings): boolean {
  return (
    first.nameFont === second.nameFont &&
    first.linkShape === second.linkShape &&
    first.radius === second.radius &&
    sameBackgrounds(first.backgrounds, second.backgrounds) &&
    STYLE_MODES.every((mode) =>
      STYLE_COLOR_NAMES.every((name) => first.colors[mode][name] === second.colors[mode][name]),
    )
  );
}

const NewStyleSchema = z.object({ name: StyleName, base: BaseSchema });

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
  const name = toSafeLine(`Copia de ${style.name}`, NAME_MAX_LENGTH) ?? "Copia";
  return { name, base: style.base, ...settingsOf(style) };
}

// ── CSS ─────────────────────────────────────────────────────────────────────

function declarations(colors: StyleColors, backdrops: readonly string[]): string {
  const tokens = deriveTokens(colors, backdrops);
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
 * Los colores de los fondos. En toda la página, el color reemplaza a `--color-bg`.
 * Por zonas va uno por zona (sin color propio, el del estilo) y page.css lo pone
 * como `--color-bg` de esa zona: los anillos y los destacados lo siguen.
 */
function backgroundDeclarations(
  mode: StyleMode,
  bg: string,
  backgrounds: Backgrounds | undefined,
): string {
  if (!backgrounds) return "";
  const pageColor = backgrounds.scope === "page" ? (backgrounds.page.color?.[mode] ?? bg) : bg;
  const colors: [name: string, color: string][] =
    backgrounds.scope === "page"
      ? [
          ["--color-bg", pageColor],
          // El trenzado del hilo se pinta del color del fondo que tiene atrás.
          ["--color-thread-twist", pageColor],
        ]
      : BACKGROUND_ZONES.map((zone) => [
          `--zone-${zone}`,
          areaOf(backgrounds, zone)?.color?.[mode] ?? bg,
        ]);
  return colors
    .map(([name, color]) => {
      if (!HEX.test(color)) throw new Error("estilo propio: fondo inválido");
      return `${name}:${color};`;
    })
    .join("");
}

/** Las zonas con una imagen que se ve: con el velo al 100 % no hace falta bajarla. */
function visibleImages(backgrounds: Backgrounds | undefined) {
  return (["page", ...BACKGROUND_ZONES] as const).flatMap((area) => {
    const image = areaOf(backgrounds, area)?.image;
    return image && image.veil < MAX_VEIL ? [{ area, image }] : [];
  });
}

/** El velo y el ajuste de cada imagen: los mismos en los dos modos. */
function imageLayoutDeclarations(backgrounds: Backgrounds | undefined): string {
  return visibleImages(backgrounds)
    .map(
      ({ area, image }) =>
        `--veil-${area}:${String(image.veil)}%;` +
        `--fit-${area}:${image.fit === "cover" ? "cover" : "auto"};`,
    )
    .join("");
}

/**
 * La dirección de cada imagen en un modo (la arma Plektia; nunca sale de los
 * tokens). El mosaico usa siempre la chica: sus motivos miden lo mismo en el
 * celular y en escritorio. Una imagen sin archivo conocido no se muestra.
 */
function imageDeclarations(
  mode: StyleMode,
  size: StyleImageSize,
  backgrounds: Backgrounds | undefined,
  files: StyleImageFiles,
): string {
  return visibleImages(backgrounds)
    .map(({ area, image }) => {
      const id = mode === "dark" ? (image.darkId ?? image.id) : image.id;
      const file = files[id];
      const url = file && styleImageUrl(id, file, image.fit === "tile" ? 800 : size);
      return `--image-${area}:${url ? `url("${url}")` : "none"};`;
    })
    .join("");
}

/** Desde qué ancho se usa la imagen grande. */
const LARGE_IMAGE_FROM = "50rem";

/**
 * El CSS de un estilo propio, para ir en línea en la página después de la hoja
 * de su base (con su hash en la CSP). Pisa solo los tokens: la estructura y la
 * pieza firma son las de la base. Vuelve a validar todo: si algo no cumple el
 * formato, lanza en vez de emitir CSS. Sin `images` (las muestras del panel), los
 * fondos van solo con su color.
 */
export function customStyleCss(
  id: string,
  style: CustomStyleLook,
  images: StyleImageFiles = {},
): string {
  if (!UUID.test(id)) throw new Error("estilo propio: id inválido");
  // Solo lo que llega al CSS (la tipografía y la forma van en atributos, ya
  // resueltas por `appearanceWithStyle`).
  const checked = CssInputSchema.safeParse({
    colors: style.colors,
    radius: style.radius,
    backgrounds: style.backgrounds,
  });
  if (!checked.success) throw new Error("estilo propio: tokens inválidos");
  const { colors, radius, backgrounds } = checked.data;
  const declared = (mode: StyleMode) =>
    declarations(colors[mode], backdropsOf(mode, colors[mode], backgrounds)) +
    backgroundDeclarations(mode, colors[mode].bg, backgrounds) +
    imageDeclarations(mode, 800, backgrounds, images);
  const selector = `[data-theme][data-custom-style="${id}"]`;
  const light = declared("light");
  const css =
    `${selector}{${declared("dark")}${imageLayoutDeclarations(backgrounds)}` +
    `--radius-md:${String(radius)}px;}` +
    `${selector}[data-mode="light"]{${light}}` +
    `@media (prefers-color-scheme:light){${selector}[data-mode="auto"]{${light}}}`;
  if (!visibleImages(backgrounds).some(({ image }) => image.fit === "cover")) return css;
  const large = (mode: StyleMode) => imageDeclarations(mode, 1600, backgrounds, images);
  return (
    css +
    `@media (min-width:${LARGE_IMAGE_FROM}){${selector}{${large("dark")}}` +
    `${selector}[data-mode="light"]{${large("light")}}}` +
    `@media (min-width:${LARGE_IMAGE_FROM}) and (prefers-color-scheme:light){` +
    `${selector}[data-mode="auto"]{${large("light")}}}`
  );
}
