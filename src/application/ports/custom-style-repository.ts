import type { WriteError } from "@/application/ports/link-repository";
import type { CustomStyleTokens, StyleSettings } from "@/domain/custom-style";
import type { Result } from "@/domain/result";

// Puertos de los estilos propios de una cuenta (SPEC-custom-styles). Como en las
// páginas, el dueño nunca es un parámetro: sale de la sesión y lo exige la RLS.

export interface CustomStyle extends CustomStyleTokens {
  readonly id: string;
  /** Si todos sus pares llegan a AAA. Lo calcula la base, nunca el cliente. */
  readonly meetsAaa: boolean;
  readonly version: number;
  /** Las páginas que lo usan, por handle. */
  readonly pages: readonly { readonly handle: string; readonly displayName: string }[];
}

export interface CustomStyleReader {
  /** Los estilos de la cuenta de la sesión, del más nuevo al más viejo. */
  listOwn(): Promise<readonly CustomStyle[]>;
}

export interface CustomStyleWriter {
  /** Con `id`, el alta va con ese id (el caso de uso devuelve el existente si se repite). */
  createStyle(style: CustomStyleTokens, id?: string): Promise<Result<CustomStyle, WriteError>>;
  /** Con la versión leída: si cambió en el medio, `conflict`. */
  renameStyle(id: string, version: number, name: string): Promise<Result<CustomStyle, WriteError>>;
  /** Los colores, la tipografía, la forma y el redondeo. La base y el nombre no cambian. */
  updateSettings(
    id: string,
    version: number,
    settings: StyleSettings,
  ): Promise<Result<CustomStyle, WriteError>>;
  /** Las páginas que lo usan quedan sin estilo propio: vuelven a su variante. */
  deleteStyle(id: string, version: number): Promise<Result<void, WriteError>>;
}
