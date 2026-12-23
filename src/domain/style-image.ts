import {
  type AvatarError,
  type AvatarFormat,
  type InspectedAvatar,
  inspectAnyStillImage,
} from "@/domain/avatar";
import { err, ok, type Result } from "@/domain/result";

// Imagen de fondo de un estilo propio (SPEC-style-backgrounds). El navegador la
// re-codifica (WebP, o JPEG en Safari) en dos tamaños, sin recortarla; acá se
// valida otra vez con la misma inspección estricta del avatar.

export type StyleImageFormat = AvatarFormat;

/** Hasta cuántas guarda una cuenta según su rol. Lo aplica la base; acá, para decirlo. */
export const STYLE_IMAGE_LIMITS = { member: 5, owner: 30 } as const;

/** Los dos tamaños, por su lado mayor en píxeles: el del celular y el de escritorio. */
export const STYLE_IMAGE_SIZES = [800, 1600] as const;
export type StyleImageSize = (typeof STYLE_IMAGE_SIZES)[number];

/** Peso máximo de cada tamaño (el bucket corta en el más grande). */
export const STYLE_IMAGE_MAX_BYTES: Readonly<Record<StyleImageSize, number>> = {
  800: 100 * 1024,
  1600: 300 * 1024,
};

const MESSAGES: Readonly<Record<AvatarError, string>> = {
  too_large: "La imagen pesa demasiado. Probá con otra.",
  not_an_image: "No pudimos leer la imagen. Probá con un JPEG, PNG o WebP.",
  wrong_dimensions: "La imagen no tiene el tamaño esperado. Probá elegirla de nuevo.",
  animated: "El fondo no puede ser una imagen animada.",
  has_metadata: "La imagen trae datos de la cámara o la ubicación: elegila de nuevo.",
};

export function styleImageErrorMessage(error: AvatarError): string {
  return MESSAGES[error];
}

/**
 * Valida uno de los dos tamaños: peso, WebP o JPEG de verdad, quieta, sin
 * metadatos ni bytes de más, y con su lado mayor dentro del límite. Una imagen
 * más chica que el tamaño queda como está: no se agranda.
 */
export function inspectStyleImage(
  bytes: Uint8Array,
  size: StyleImageSize,
): Result<InspectedAvatar, AvatarError> {
  const image = inspectAnyStillImage(bytes, STYLE_IMAGE_MAX_BYTES[size]);
  if (!image.ok) return image;
  const { width, height } = image.value;
  return Math.min(width, height) >= 1 && Math.max(width, height) <= size
    ? image
    : err("wrong_dimensions");
}

/** Si las dos son la misma imagen a distinto tamaño: igual proporción, con un píxel de redondeo. */
function sameProportions(small: InspectedAvatar, large: InspectedAvatar): boolean {
  if (small.width > large.width || small.height > large.height) return false;
  const scale = Math.max(small.width, small.height) / Math.max(large.width, large.height);
  return (
    Math.abs(large.width * scale - small.width) <= 1 &&
    Math.abs(large.height * scale - small.height) <= 1
  );
}

/** Valida los dos tamaños juntos: mismo formato y misma proporción. Devuelve el formato. */
export function inspectStyleImagePair(
  files: Readonly<Record<StyleImageSize, Uint8Array>>,
): Result<StyleImageFormat, AvatarError> {
  const small = inspectStyleImage(files[800], 800);
  if (!small.ok) return small;
  const large = inspectStyleImage(files[1600], 1600);
  if (!large.ok) return large;
  return small.value.format === large.value.format && sameProportions(small.value, large.value)
    ? ok(small.value.format)
    : err("wrong_dimensions");
}

// ── Rutas y tipos ───────────────────────────────────────────────────────────

const EXTENSIONS: Readonly<Record<StyleImageFormat, string>> = { webp: "webp", jpeg: "jpg" };
const CONTENT_TYPES: Readonly<Record<string, string>> = { webp: "image/webp", jpg: "image/jpeg" };
const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const STYLE_IMAGE_PATH = new RegExp(`^${UUID}/(${UUID})-(800|1600)\\.(webp|jpg)$`);

/** Ruta en el bucket: la carpeta de su dueño, el id de la imagen y el tamaño. */
export function styleImagePath(
  ownerId: string,
  image: { readonly id: string; readonly format: StyleImageFormat },
  size: StyleImageSize,
): string {
  return `${ownerId}/${image.id}-${String(size)}.${EXTENSIONS[image.format]}`;
}

/** Dónde está el archivo de una imagen: con esto y su id se arma la ruta. */
export interface StyleImageFile {
  readonly ownerId: string;
  readonly format: StyleImageFormat;
}

/** Los archivos de unas imágenes, por su id. */
export type StyleImageFiles = Readonly<Record<string, StyleImageFile>>;

/**
 * La dirección de una imagen en el propio sitio. Vuelve a mirar el formato: si algo
 * no es lo esperado, lanza en vez de armar una dirección (termina en el CSS).
 */
export function styleImageUrl(id: string, file: StyleImageFile, size: StyleImageSize): string {
  const path = styleImagePath(file.ownerId, { id, format: file.format }, size);
  if (!parseStyleImagePath(path)) throw new Error("imagen de fondo: ruta inválida");
  return `/style-backgrounds/${path}`;
}

/** Lo que dice una ruta del bucket (`null` si no es la de una imagen de fondo). */
export function parseStyleImagePath(
  path: string,
): { readonly id: string; readonly size: StyleImageSize; readonly contentType: string } | null {
  const [, id, size, extension] = STYLE_IMAGE_PATH.exec(path) ?? [];
  const contentType = extension ? CONTENT_TYPES[extension] : undefined;
  return id && contentType ? { id, size: size === "800" ? 800 : 1600, contentType } : null;
}
