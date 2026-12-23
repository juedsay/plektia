import { z } from "zod";

import type { CustomStyleReader } from "@/application/ports/custom-style-repository";
import type { PageCache } from "@/application/ports/page-cache";
import type { Page, PageWriter } from "@/application/ports/page-repository";
import type { UseCaseResult } from "@/application/shared/use-case";
import { invalidInput } from "@/domain/errors";
import { parsePageSettings } from "@/domain/page";
import { AVAILABLE_THEMES, isAvailableTheme } from "@/domain/theme";
import { err } from "@/domain/result";
import { validate } from "@/domain/text";

const TargetSchema = z.object(
  {
    pageId: z.uuid({ error: "El identificador no es válido." }),
    customStyleId: z.uuid({ error: "El estilo no es válido." }).nullish(),
  },
  { error: "Falta la página." },
);

/**
 * Guarda la presentación de una página y purga su página pública de la caché.
 * Con `customStyleId`, la página usa ese estilo propio y `theme` pasa a ser su
 * base (a la que vuelve si el estilo se borra); si el estilo salió desde cero, la
 * página conserva la variante que tenía. Sin él, usa la variante `theme`.
 */
export function updatePageSettings(deps: {
  pages: PageWriter;
  styles: CustomStyleReader;
  cache: PageCache;
}) {
  return async (raw: unknown): UseCaseResult<Page> => {
    const target = validate(TargetSchema, raw);
    if (!target.ok) return target;
    const { pageId, customStyleId = null } = target.value;

    let given = raw;
    let keepsTheme = false;
    if (customStyleId) {
      const style = (await deps.styles.listOwn()).find(({ id }) => id === customStyleId);
      if (!style) {
        return err(invalidInput({ theme: "Ese estilo ya no existe. Elegí otro." }));
      }
      // `liso` no es una variante: se valida con cualquiera y no se guarda.
      keepsTheme = !isAvailableTheme(style.base);
      const base = isAvailableTheme(style.base) ? style.base : AVAILABLE_THEMES[0];
      given = { ...(raw as Readonly<Record<string, unknown>>), theme: base };
    }
    const settings = parsePageSettings(given);
    if (!settings.ok) return settings;

    const updated = await deps.pages.updatePageSettings(pageId, {
      ...settings.value,
      theme: keepsTheme ? null : settings.value.theme,
      customStyleId,
    });
    if (updated.ok) await deps.cache.purgeProfile(updated.value.handle);
    return updated;
  };
}
