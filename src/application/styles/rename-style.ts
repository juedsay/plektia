import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import { parseTarget } from "@/application/shared/target";
import type { UseCaseResult } from "@/application/shared/use-case";
import { parseStyleName } from "@/domain/custom-style";
import { ok } from "@/domain/result";

/**
 * `{ id, version, name }`. No purga nada: el nombre no sale en la página pública.
 * Un doble clic llega con la versión vieja: si ya tiene ese nombre, está hecho.
 */
export function renameStyle(deps: { styles: CustomStyleReader & CustomStyleWriter }) {
  return async (raw: unknown): UseCaseResult<CustomStyle> => {
    const target = parseTarget(raw);
    if (!target.ok) return target;
    const parsed = parseStyleName(raw);
    if (!parsed.ok) return parsed;
    const { id, version } = target.value;
    const { name } = parsed.value;

    const renamed = await deps.styles.renameStyle(id, version, name);
    if (renamed.ok || renamed.error !== "conflict") return renamed;
    const current = (await deps.styles.listOwn()).find((style) => style.id === id);
    return current?.name === name ? ok(current) : renamed;
  };
}
