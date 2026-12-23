import type { ImageStorage } from "@/application/ports/image-storage";
import type { PageCache } from "@/application/ports/page-cache";
import type { StyleImage, StyleImageRepository } from "@/application/ports/style-image-repository";
import { STYLE_IMAGE_SIZES, styleImagePath } from "@/domain/style-image";

export interface StyleImageDeps {
  readonly images: StyleImageRepository;
  readonly files: ImageStorage;
  readonly cache: PageCache;
}

/**
 * Borra una imagen que no usa ningún estilo. Primero la descarta, así ninguno la
 * empieza a usar mientras se borran sus archivos; la fila va al final (la base
 * exige ese orden).
 */
export async function removeImage(
  { images, files, cache }: StyleImageDeps,
  image: Pick<StyleImage, "id" | "ownerId" | "format">,
): Promise<void> {
  if (!(await images.discard(image.id))) return;
  await Promise.all(
    STYLE_IMAGE_SIZES.map((size) => files.remove(styleImagePath(image.ownerId, image, size))),
  );
  await images.unregister(image.id);
  await cache.purgeStyleImage(image.id);
}

/**
 * De estas imágenes, borra las que ya no usa ningún estilo (al guardar o borrar
 * uno). El estilo ya quedó guardado: si esto falla no se deshace, y la imagen se
 * limpia más adelante, cuando se suba otra.
 */
export function removeUnusedImages(deps: StyleImageDeps) {
  return async (candidateIds: readonly string[]): Promise<void> => {
    if (candidateIds.length === 0) return;
    try {
      const candidates = new Set(candidateIds);
      const unused = (await deps.images.listOwn()).filter(
        (image) => !image.inUse && candidates.has(image.id),
      );
      await Promise.all(unused.map((image) => removeImage(deps, image)));
    } catch (error) {
      console.warn("estilos: no se pudieron borrar las imágenes sin uso", error);
    }
  };
}
