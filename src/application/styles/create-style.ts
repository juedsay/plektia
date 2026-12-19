import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import { requestIdOf } from "@/application/shared/request-id";
import type { UseCaseResult } from "@/application/shared/use-case";
import { insertStyleOnce } from "@/application/styles/insert-style-once";
import { parseNewStyle } from "@/domain/custom-style";

/** `{ id, name, base }`: crea un estilo con los valores de su base. */
export function createStyle(deps: { styles: CustomStyleReader & CustomStyleWriter }) {
  return async (raw: unknown): UseCaseResult<CustomStyle> => {
    const style = parseNewStyle(raw);
    if (!style.ok) return style;
    const id = requestIdOf(raw);
    if (!id.ok) return id;
    return insertStyleOnce(deps.styles, style.value, id.value);
  };
}
