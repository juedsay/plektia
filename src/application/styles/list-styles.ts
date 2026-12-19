import type { CustomStyle, CustomStyleReader } from "@/application/ports/custom-style-repository";

/** "Mis estilos": los de la cuenta, del más nuevo al más viejo. */
export function listStyles(deps: { styles: CustomStyleReader }) {
  return (): Promise<readonly CustomStyle[]> => deps.styles.listOwn();
}
