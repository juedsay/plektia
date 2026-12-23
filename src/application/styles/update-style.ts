import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import type { ImageStorage } from "@/application/ports/image-storage";
import type { PageCache } from "@/application/ports/page-cache";
import type { StyleImageRepository } from "@/application/ports/style-image-repository";
import { parseTarget } from "@/application/shared/target";
import type { UseCaseResult } from "@/application/shared/use-case";
import { removeUnusedImages } from "@/application/styles/remove-unused-images";
import { parseStyleSettings, sameSettings } from "@/domain/custom-style";
import { err, ok } from "@/domain/result";
import { imageIdsOf } from "@/domain/style-backgrounds";

/**
 * `{ id, version, colors, nameFont, linkShape, radius, backgrounds? }`: guarda los
 * ajustes y purga las páginas que usan el estilo. Sin `backgrounds` quedan los
 * guardados, así un formulario que no los muestra no los borra; `null` los saca.
 * Una imagen de fondo que ya no usa ningún estilo se borra. Un contraste bajo no
 * bloquea: la base lo marca. Un doble clic llega con la versión vieja: si ya
 * tiene esos ajustes, está hecho.
 */
export function updateStyle(deps: {
  styles: CustomStyleReader & CustomStyleWriter;
  images: StyleImageRepository;
  files: ImageStorage;
  cache: PageCache;
}) {
  return async (raw: unknown): UseCaseResult<CustomStyle> => {
    const target = parseTarget(raw);
    if (!target.ok) return target;
    const { id, version } = target.value;
    const findStyle = async () => (await deps.styles.listOwn()).find((style) => style.id === id);

    // La base (que decide las tipografías y formas posibles) sale de lo guardado.
    const current = await findStyle();
    if (!current) return err("not_found");
    const settings = parseStyleSettings(current.base, {
      backgrounds: current.backgrounds,
      ...(raw as object),
    });
    if (!settings.ok) return settings;

    let updated = await deps.styles.updateSettings(id, version, settings.value);
    if (!updated.ok && updated.error === "conflict") {
      const latest = await findStyle();
      if (latest && sameSettings(latest, settings.value)) updated = ok(latest);
    }
    if (updated.ok) {
      const { pages } = updated.value;
      await Promise.all(pages.map((page) => deps.cache.purgeProfile(page.handle)));
      const inUse = new Set(imageIdsOf(updated.value.backgrounds));
      const dropped = imageIdsOf(current.backgrounds).filter((imageId) => !inUse.has(imageId));
      await removeUnusedImages(deps)(dropped);
    }
    return updated;
  };
}
