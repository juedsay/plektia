// Subir una imagen de fondo (SPEC-style-backgrounds): se valida antes de
// decodificarla, se re-codifica en el navegador en dos tamaños (lo que borra los
// datos de la cámara y la ubicación) y se guarda. El servidor la vuelve a validar.
import { actions } from "astro:actions";

import {
  STYLE_IMAGE_MAX_BYTES,
  STYLE_IMAGE_SIZES,
  type StyleImageSize,
} from "@/domain/style-image";
import type { SavedImage } from "@/ui/scripts/style-images";
import {
  checkSource,
  saveFailureMessage,
  SOURCE_MAX_BYTES,
  sourceErrorMessage,
} from "@/ui/view/avatar-source";
import { encodeCanvas } from "@/ui/view/encode-canvas";

/** Detrás del velo se nota poco: se baja más la calidad antes de rechazarla. */
const QUALITIES = [0.85, 0.75, 0.65, 0.5, 0.35, 0.2] as const;

const UNPREPARED = "No pudimos preparar la imagen en este navegador. Probá con otra.";

const failed = (message: string): SavedImage => ({ ok: false, message });

/** La imagen con su lado mayor en `size`, sin recortarla ni agrandarla. */
async function encodeAt(image: ImageBitmap, size: StyleImageSize): Promise<File | null> {
  const scale = Math.min(1, size / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const encoded = await encodeCanvas(canvas, STYLE_IMAGE_MAX_BYTES[size], QUALITIES);
  return encoded && new File([encoded.blob], `fondo-${String(size)}`, { type: encoded.type });
}

/**
 * El id del pedido de cada archivo elegido: reintentar con el mismo (o elegirlo en
 * otra zona) no guarda otra copia.
 */
const requestIds = new Map<string, string>();
function requestIdOf(file: File): string {
  const key = [file.name, file.size, file.lastModified].join("/");
  const id = requestIds.get(key) ?? crypto.randomUUID();
  requestIds.set(key, id);
  return id;
}

/** `keep`: las imágenes elegidas en el editor, que no se borran para hacer lugar. */
export async function saveStyleImage(file: File, keep: readonly string[]): Promise<SavedImage> {
  // Un archivo enorme se rechaza sin leerlo.
  if (file.size > SOURCE_MAX_BYTES) return failed(sourceErrorMessage("too_heavy"));
  const check = checkSource(file.size, new Uint8Array(await file.arrayBuffer()));
  if (!check.ok) return failed(sourceErrorMessage(check.error));

  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    return failed(sourceErrorMessage("not_an_image"));
  }
  const files: File[] = [];
  try {
    for (const size of STYLE_IMAGE_SIZES) {
      const encoded = await encodeAt(image, size);
      if (!encoded) return failed(UNPREPARED);
      files.push(encoded);
    }
  } finally {
    image.close();
  }
  const [small, large] = files;
  if (!small || !large) return failed(UNPREPARED);

  const form = new FormData();
  form.set("id", requestIdOf(file));
  form.set("keep", keep.join(","));
  form.set("small", small);
  form.set("large", large);
  const { data, error } = await actions.styles.uploadImage(form);
  if (!data) return failed(saveFailureMessage(error.status));
  return data.ok ? { ok: true, ...data.value } : failed(data.fields["image"] ?? data.message);
}
