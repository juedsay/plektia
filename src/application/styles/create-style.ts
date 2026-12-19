import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import { requestIdOf } from "@/application/shared/request-id";
import type { UseCaseResult } from "@/application/shared/use-case";
import { CUSTOM_STYLE_LIMIT, parseNewStyle } from "@/domain/custom-style";
import { err, ok } from "@/domain/result";

/**
 * Crea un estilo con los valores de su base. Con el id del pedido es idempotente,
 * como `createPage`. No purga nada: recién creado, ninguna página lo usa.
 */
export function createStyle(deps: { styles: CustomStyleReader & CustomStyleWriter }) {
  return async (raw: unknown): UseCaseResult<CustomStyle> => {
    const style = parseNewStyle(raw);
    if (!style.ok) return style;
    const id = requestIdOf(raw);
    if (!id.ok) return id;

    const withId = (styles: readonly CustomStyle[]) =>
      id.value === undefined ? undefined : styles.find((candidate) => candidate.id === id.value);

    // El mismo pedido otra vez (doble clic): el estilo ya está. Va antes del
    // límite, que el estilo recién creado pudo haber completado.
    const styles = await deps.styles.listOwn();
    const existing = withId(styles);
    if (existing) return ok(existing);

    // Aviso rápido; el límite real lo aplica la base (también con altas simultáneas).
    if (styles.length >= CUSTOM_STYLE_LIMIT) return err("limit_reached");

    const created = await deps.styles.createStyle(style.value, id.value);
    if (created.ok || id.value === undefined) return created;
    // Dos envíos simultáneos: el otro lo creó primero con este mismo id.
    const createdMeanwhile = withId(await deps.styles.listOwn());
    return createdMeanwhile ? ok(createdMeanwhile) : created;
  };
}
