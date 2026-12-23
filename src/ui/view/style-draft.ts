// El formulario del editor de estilos (/admin/estilos/{id}): cómo se llaman sus
// campos, qué estilo forman y la URL de la vista previa con los cambios sin
// guardar. Lo usan el servidor y el navegador; validar es del dominio.
import {
  areaOf,
  MAX_VEIL,
  type BackgroundArea,
  type BackgroundImage,
  type Backgrounds,
  type BackgroundZone,
  type ImageFit,
} from "@/domain/style-backgrounds";
import {
  readHex,
  STYLE_MODES,
  type StyleColorName,
  type StyleColors,
  type StyleMode,
} from "@/domain/style-colors";

/** Campo de la URL de la vista previa con un estilo sin guardar, como JSON. */
export const STYLE_DRAFT_PARAM = "customStyle";

const STYLE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * En Página, "Estilo" es un solo grupo de opciones (funciona sin JavaScript): el
 * valor es una variante o el id de un estilo propio. Devuelve ese id, o `null`.
 */
export function customStyleIdOf(chosen: string | null | undefined): string | null {
  return chosen && STYLE_ID.test(chosen) ? chosen : null;
}

/** El mismo nombre que usa la validación para su error. */
export function colorField(mode: StyleMode, color: StyleColorName): string {
  return `colors.${mode}.${color}`;
}

/** Dónde van los fondos: `style` es sin fondos propios, solo el color del estilo. */
export const BACKGROUND_SCOPES = ["style", "page", "zones"] as const;
export const SCOPE_FIELD = "backgrounds.scope";
/** Lo que se puede pintar, en el orden del editor. */
export const BACKGROUND_AREAS = [
  "page",
  "header",
  "body",
  "footer",
] as const satisfies readonly BackgroundArea[];

/** El mismo nombre que usa la validación para su error. */
export function backgroundField(area: BackgroundArea, mode: StyleMode): string {
  return `backgrounds.${area}.color.${mode}`;
}

/** Las dos imágenes de una zona: la de siempre y la opcional para el modo oscuro. */
export const IMAGE_SLOTS = ["id", "darkId"] as const;
export type ImageSlot = (typeof IMAGE_SLOTS)[number];

/** El mismo nombre que usa la validación para su error. */
export function imageField(area: BackgroundArea, part: ImageSlot | "fit" | "veil"): string {
  return `backgrounds.${area}.image.${part}`;
}

/** La casilla de una zona: sin marcar, usa el fondo del estilo. */
export function ownColorField(area: BackgroundArea): string {
  return `backgrounds.${area}.own`;
}

/** Cómo se muestran unos fondos en el formulario; sin color propio, se propone el del estilo. */
export function backgroundFields(settings: {
  readonly colors: Readonly<Record<StyleMode, StyleColors>>;
  readonly backgrounds?: Backgrounds;
}): Record<string, string> {
  const fields: Record<string, string> = {
    [SCOPE_FIELD]: settings.backgrounds?.scope ?? "style",
  };
  for (const area of BACKGROUND_AREAS) {
    const zone = areaOf(settings.backgrounds, area);
    const color = zone?.color;
    const image = zone?.image;
    if (color || image) fields[ownColorField(area)] = "on";
    fields[imageField(area, "id")] = image?.id ?? "";
    fields[imageField(area, "darkId")] = image?.darkId ?? "";
    fields[imageField(area, "fit")] = image?.fit ?? "cover";
    fields[imageField(area, "veil")] = String(image?.veil ?? MAX_VEIL);
    for (const mode of STYLE_MODES) {
      fields[backgroundField(area, mode)] = color?.[mode] ?? settings.colors[mode].bg;
    }
  }
  return fields;
}

/** Si el formulario usa esa zona: las otras viajan igual, pero no cuentan. */
export function isAreaInUse(
  area: BackgroundArea,
  fields: Readonly<Record<string, string>>,
): boolean {
  if (area === "page") return fields[SCOPE_FIELD] === "page";
  return fields[SCOPE_FIELD] === "zones" && fields[ownColorField(area)] !== undefined;
}

/** Los fondos del formulario, sin validar: `null` los saca; `undefined`, no los trae. */
export function backgroundsFromFields(
  fields: Readonly<Record<string, string>>,
): Backgrounds | null | undefined {
  const written = (area: BackgroundArea, mode: StyleMode) => {
    const text = fields[backgroundField(area, mode)] ?? "";
    return readHex(text) ?? text;
  };
  const imageOf = (area: BackgroundArea): BackgroundImage | null => {
    const id = fields[imageField(area, "id")] ?? "";
    const darkId = fields[imageField(area, "darkId")] ?? "";
    if (id === "") return null;
    const veil = fields[imageField(area, "veil")]?.trim();
    return {
      id,
      darkId: darkId === "" ? null : darkId,
      // Sin validar: el dominio rechaza cualquier otro valor.
      fit: (fields[imageField(area, "fit")] ?? "cover") as ImageFit,
      veil: veil ? Number(veil) : MAX_VEIL,
    };
  };
  const zoneOf = (area: BackgroundArea): BackgroundZone => ({
    color: isAreaInUse(area, fields)
      ? { dark: written(area, "dark"), light: written(area, "light") }
      : null,
    image: isAreaInUse(area, fields) ? imageOf(area) : null,
  });
  switch (fields[SCOPE_FIELD]) {
    case "style":
      return null;
    case "page":
      return { scope: "page", page: zoneOf("page") };
    case "zones":
      return {
        scope: "zones",
        header: zoneOf("header"),
        body: zoneOf("body"),
        footer: zoneOf("footer"),
      };
    default:
      return undefined;
  }
}

/** Los ajustes que manda el formulario, con la forma del estilo y sin validar. */
export function settingsFromFields(fields: Readonly<Record<string, string>>) {
  const colorOf = (mode: StyleMode, color: StyleColorName) => {
    const written = fields[colorField(mode, color)];
    return written === undefined ? undefined : (readHex(written) ?? written);
  };
  const colorsOf = (mode: StyleMode) => ({
    bg: colorOf(mode, "bg"),
    surface: colorOf(mode, "surface"),
    fg: colorOf(mode, "fg"),
    accent: colorOf(mode, "accent"),
    live: colorOf(mode, "live"),
  });
  const radius = fields["radius"]?.trim();
  const backgrounds = backgroundsFromFields(fields);
  return {
    colors: { dark: colorsOf("dark"), light: colorsOf("light") },
    nameFont: fields["nameFont"],
    linkShape: fields["linkShape"],
    radius: radius ? Number(radius) : undefined,
    // Sin la clave, al guardar quedan los que había.
    ...(backgrounds === undefined ? {} : { backgrounds }),
  };
}

/** La vista previa con un estilo sin guardar, en el modo que se está editando. */
export function stylePreviewUrl(base: string, settings: object, mode: StyleMode): string {
  const search = new URLSearchParams({
    colorMode: mode,
    [STYLE_DRAFT_PARAM]: JSON.stringify({ base, ...settings }),
  });
  return `/admin/vista-previa?${search.toString()}`;
}
