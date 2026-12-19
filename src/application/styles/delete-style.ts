import type {
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import type { PageCache } from "@/application/ports/page-cache";
import { alreadyGone } from "@/application/shared/idempotent-delete";
import { parseTarget } from "@/application/shared/target";
import type { UseCaseResult } from "@/application/shared/use-case";

/**
 * `{ id, version }`: borra un estilo y purga las páginas que lo usaban, que
 * vuelven a su variante. Borrarlo dos veces no es un error.
 */
export function deleteStyle(deps: {
  styles: CustomStyleReader & CustomStyleWriter;
  cache: PageCache;
}) {
  return async (raw: unknown): UseCaseResult<void> => {
    const target = parseTarget(raw);
    if (!target.ok) return target;
    const { id, version } = target.value;
    // Antes de borrar: después ya no se sabe qué páginas lo usaban.
    const pages = (await deps.styles.listOwn()).find((style) => style.id === id)?.pages ?? [];
    const deleted = await deps.styles.deleteStyle(id, version);
    if (deleted.ok) await Promise.all(pages.map((page) => deps.cache.purgeProfile(page.handle)));
    return alreadyGone(deleted);
  };
}
