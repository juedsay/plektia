import type { AvatarError, AvatarFormat, InspectedAvatar } from "@/domain/avatar";
import { AVATAR_MAX_BYTES, avatarContentType, inspectAvatar } from "@/domain/avatar";
import {
  inspectPreviewImage,
  PREVIEW_IMAGE_MAX_BYTES,
  previewImageContentType,
} from "@/domain/link-preview-image";
import type { Result } from "@/domain/result";
import {
  inspectStyleImage,
  parseStyleImagePath,
  STYLE_IMAGE_MAX_BYTES,
  type StyleImageSize,
} from "@/domain/style-image";

type Fetch = (input: string) => Promise<Response>;

export interface AvatarImage {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly contentType: string;
}

interface BucketRules {
  readonly bucket: string;
  readonly contentTypeOf: (path: string) => string | null;
  readonly maxBytesOf: (path: string) => number;
  readonly inspect: (bytes: Uint8Array, path: string) => Result<InspectedAvatar, AvatarError>;
}

/**
 * Trae una imagen de un bucket público para servirla desde el propio sitio: la
 * página no pide nada a otro dominio y el tipo lo fija el Worker. Solo rutas con
 * la forma esperada llegan a Storage, y lo que vuelve se valida otra vez antes de
 * servirlo (si algo raro quedara en el bucket, no sale).
 */
function bucketImages(rules: BucketRules, supabaseUrl: string, fetcher: Fetch) {
  return async (path: string): Promise<AvatarImage | null> => {
    const contentType = rules.contentTypeOf(path);
    if (!contentType) return null;
    const response = await fetcher(
      new URL(`/storage/v1/object/public/${rules.bucket}/${path}`, supabaseUrl).href,
    );
    if (!response.ok) return null;
    // Se corta antes de leer algo más grande de lo que puede ser.
    const declared = Number(response.headers.get("content-length") ?? "0");
    if (declared > rules.maxBytesOf(path)) return null;

    const bytes = new Uint8Array(await response.arrayBuffer());
    const inspected = rules.inspect(bytes, path);
    // Tiene que ser lo que dice su extensión: un `.jpg` con un WebP adentro no sale.
    if (!inspected.ok || contentType !== typeFor(inspected.value.format)) return null;
    return { bytes, contentType };
  };
}

/** Los avatares, para `/avatars/...`. */
export function avatarImages(supabaseUrl: string, fetcher: Fetch = (input) => fetch(input)) {
  return bucketImages(
    {
      bucket: "avatars",
      contentTypeOf: avatarContentType,
      maxBytesOf: () => AVATAR_MAX_BYTES,
      inspect: inspectAvatar,
    },
    supabaseUrl,
    fetcher,
  );
}

/** Las imágenes de las vistas previas, para `/link-previews/...` (SPEC-link-form, 7c-2). */
export function linkPreviewImages(supabaseUrl: string, fetcher: Fetch = (input) => fetch(input)) {
  return bucketImages(
    {
      bucket: "link-previews",
      contentTypeOf: previewImageContentType,
      maxBytesOf: () => PREVIEW_IMAGE_MAX_BYTES,
      inspect: inspectPreviewImage,
    },
    supabaseUrl,
    fetcher,
  );
}

/** Los fondos de los estilos propios, para `/style-backgrounds/...` (SPEC-style-backgrounds). */
export function styleImages(supabaseUrl: string, fetcher: Fetch = (input) => fetch(input)) {
  // Cada tamaño tiene su límite. Una ruta que no es de un fondo ya la cortó
  // `contentTypeOf`: el más chico es solo para que el tipo quede cubierto.
  const sizeOf = (path: string): StyleImageSize => parseStyleImagePath(path)?.size ?? 800;
  return bucketImages(
    {
      bucket: "style-backgrounds",
      contentTypeOf: (path) => parseStyleImagePath(path)?.contentType ?? null,
      maxBytesOf: (path) => STYLE_IMAGE_MAX_BYTES[sizeOf(path)],
      inspect: (bytes, path) => inspectStyleImage(bytes, sizeOf(path)),
    },
    supabaseUrl,
    fetcher,
  );
}

const typeFor = (format: AvatarFormat) => (format === "webp" ? "image/webp" : "image/jpeg");
