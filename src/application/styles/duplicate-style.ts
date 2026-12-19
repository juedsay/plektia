import { z } from "zod";

import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import { requestIdOf } from "@/application/shared/request-id";
import type { UseCaseResult } from "@/application/shared/use-case";
import { insertStyleOnce } from "@/application/styles/insert-style-once";
import { copyOfStyle } from "@/domain/custom-style";
import { err } from "@/domain/result";
import { validate } from "@/domain/text";

const SourceSchema = z.object({
  sourceId: z.uuid({ error: "El identificador no es válido." }),
});

/** `{ id, sourceId }`: una copia de un estilo propio, sin las páginas que lo usan. */
export function duplicateStyle(deps: { styles: CustomStyleReader & CustomStyleWriter }) {
  return async (raw: unknown): UseCaseResult<CustomStyle> => {
    const source = validate(SourceSchema, raw);
    if (!source.ok) return source;
    const id = requestIdOf(raw);
    if (!id.ok) return id;
    const original = (await deps.styles.listOwn()).find(
      (style) => style.id === source.value.sourceId,
    );
    if (!original) return err("not_found");
    return insertStyleOnce(deps.styles, copyOfStyle(original), id.value);
  };
}
