import type {
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import type { ImageStorage } from "@/application/ports/image-storage";
import type { PageCache } from "@/application/ports/page-cache";
import type { StyleImageRepository } from "@/application/ports/style-image-repository";
import { alreadyGone } from "@/application/shared/idempotent-delete";
import { parseTarget } from "@/application/shared/target";
import type { UseCaseResult } from "@/application/shared/use-case";
import { removeUnusedImages } from "@/application/styles/remove-unused-images";
import { imageIdsOf } from "@/domain/style-backgrounds";

/**
 * `{ id, version }`: borra un estilo, purga las páginas que lo usaban (vuelven a
 * su variante) y borra sus imágenes de fondo si ningún otro las usa. Borrarlo dos
 * veces no es un error.
 */
export function deleteStyle(deps: {
  styles: CustomStyleReader & CustomStyleWriter;
  images: StyleImageRepository;
  files: ImageStorage;
  cache: PageCache;
}) {
  return async (raw: unknown): UseCaseResult<void> => {
    const target = parseTarget(raw);
    if (!target.ok) return target;
    const { id, version } = target.value;
    // Antes de borrar: después ya no se sabe qué páginas lo usaban.
    const style = (await deps.styles.listOwn()).find((candidate) => candidate.id === id);
    const deleted = await deps.styles.deleteStyle(id, version);
    if (deleted.ok) {
      const pages = style?.pages ?? [];
      await Promise.all(pages.map((page) => deps.cache.purgeProfile(page.handle)));
      await removeUnusedImages(deps)(imageIdsOf(style?.backgrounds));
    }
    return alreadyGone(deleted);
  };
}
