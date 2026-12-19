import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import type { UseCaseResult } from "@/application/shared/use-case";
import { CUSTOM_STYLE_LIMIT, type CustomStyleTokens } from "@/domain/custom-style";
import { err, ok } from "@/domain/result";

/**
 * Guarda un estilo nuevo una sola vez por pedido (crear y duplicar): si el id ya
 * existe, por un doble clic o un reenvío, devuelve el que está. No purga nada:
 * recién creado, ninguna página lo usa.
 */
export async function insertStyleOnce(
  styles: CustomStyleReader & CustomStyleWriter,
  style: CustomStyleTokens,
  id: string | undefined,
): UseCaseResult<CustomStyle> {
  const withId = (candidates: readonly CustomStyle[]) =>
    id === undefined ? undefined : candidates.find((candidate) => candidate.id === id);

  // Va antes del límite, que el estilo recién creado pudo haber completado.
  const current = await styles.listOwn();
  const existing = withId(current);
  if (existing) return ok(existing);

  // Aviso rápido; el límite real lo aplica la base (también con altas simultáneas).
  if (current.length >= CUSTOM_STYLE_LIMIT) return err("limit_reached");

  const created = await styles.createStyle(style, id);
  if (created.ok || id === undefined) return created;
  // Dos envíos simultáneos: el otro lo creó primero con este mismo id.
  const createdMeanwhile = withId(await styles.listOwn());
  return createdMeanwhile ? ok(createdMeanwhile) : created;
}
