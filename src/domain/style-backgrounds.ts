// Los fondos de un estilo propio (SPEC-style-backgrounds): en toda la página o por
// zonas, con un color, una imagen o las dos cosas. Sin dependencias, como
// style-colors: el editor lo usa en el navegador. Nunca hay una URL ni CSS: una
// imagen es un id, y su ruta la arma Plektia.
import type { StyleMode } from "@/domain/style-colors";

/** Las zonas de "Por zonas", de arriba abajo. */
export const BACKGROUND_ZONES = ["header", "body", "footer"] as const;
export type BackgroundZoneName = (typeof BACKGROUND_ZONES)[number];

/** Una zona, o la página entera. */
export type BackgroundArea = "page" | BackgroundZoneName;

/** La imagen cubre la zona o se repite como mosaico. */
export const IMAGE_FITS = ["cover", "tile"] as const;
export type ImageFit = (typeof IMAGE_FITS)[number];

/** Cuánto tapa el velo, en %: 0 deja ver la imagen entera; 100, solo el color. */
export const MAX_VEIL = 100;

/**
 * El velo con el que arranca una imagen: la deja ver. Para que los textos se lean
 * sobre cualquiera suele hacer falta más (`minimumVeil`): el editor lo avisa.
 */
export const INITIAL_VEIL = 80;

export interface BackgroundImage {
  readonly id: string;
  /** Otra imagen para el modo oscuro; sin ella, va la misma en los dos. */
  readonly darkId: string | null;
  readonly fit: ImageFit;
  readonly veil: number;
}

/** Lo que es `null` usa el fondo del estilo (el color) o no va (la imagen). */
export interface BackgroundZone {
  readonly color: Readonly<Record<StyleMode, string>> | null;
  readonly image: BackgroundImage | null;
}

export type Backgrounds =
  | { readonly scope: "page"; readonly page: BackgroundZone }
  | ({ readonly scope: "zones" } & Readonly<Record<BackgroundZoneName, BackgroundZone>>);

/** Las zonas que define un estilo; sin fondos, ninguna. */
export function zonesOf(backgrounds: Backgrounds | undefined): readonly BackgroundZone[] {
  if (!backgrounds) return [];
  return backgrounds.scope === "page"
    ? [backgrounds.page]
    : BACKGROUND_ZONES.map((name) => backgrounds[name]);
}

/** Los ids de las imágenes que usan unos fondos, sin repetir. */
export function imageIdsOf(backgrounds: Backgrounds | undefined): readonly string[] {
  const ids = zonesOf(backgrounds).flatMap(({ image }) =>
    image ? [image.id, ...(image.darkId ? [image.darkId] : [])] : [],
  );
  return [...new Set(ids)];
}

/** Las zonas del estilo por su nombre: `page`, o las tres. */
export function areaOf(
  backgrounds: Backgrounds | undefined,
  area: BackgroundArea,
): BackgroundZone | null {
  if (area === "page") return backgrounds?.scope === "page" ? backgrounds.page : null;
  return backgrounds?.scope === "zones" ? backgrounds[area] : null;
}

/** El color de arriba de la página en un modo, el que sigue la barra del navegador. */
export function topColorOf(
  backgrounds: Backgrounds | undefined,
  mode: StyleMode,
  bg: string,
): string {
  const top = areaOf(backgrounds, "page") ?? areaOf(backgrounds, "header");
  return top?.color?.[mode] ?? bg;
}

function sameZone(first: BackgroundZone, second: BackgroundZone): boolean {
  return (
    first.color?.dark === second.color?.dark &&
    first.color?.light === second.color?.light &&
    first.image?.id === second.image?.id &&
    first.image?.darkId === second.image?.darkId &&
    first.image?.fit === second.image?.fit &&
    first.image?.veil === second.image?.veil
  );
}

/** Si dos estilos tienen los mismos fondos. */
export function sameBackgrounds(
  first: Backgrounds | undefined,
  second: Backgrounds | undefined,
): boolean {
  if (first?.scope !== second?.scope) return false;
  const others = zonesOf(second);
  return zonesOf(first).every((zone, index) => {
    const other = others[index];
    return other !== undefined && sameZone(zone, other);
  });
}
