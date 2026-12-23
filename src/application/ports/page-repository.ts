import type { WriteError } from "@/application/ports/link-repository";
import type {
  Accent,
  ColorMode,
  LinkShape,
  NameFont,
  PageDraft,
  PageSettings,
  Theme,
} from "@/domain/page";
import type { Result } from "@/domain/result";

// Puertos de las páginas de una cuenta (SPEC-pages). Como en los links, el
// dueño nunca es un parámetro: sale de la sesión y la base lo exige con RLS.

export interface Page {
  readonly id: string;
  readonly handle: string;
  readonly displayName: string;
  readonly bio: string | null;
  readonly theme: Theme;
  readonly colorMode: ColorMode;
  readonly accent: Accent;
  readonly linkShape: LinkShape;
  readonly nameFont: NameFont;
  /** El estilo propio que usa (SPEC-custom-styles), o `null` si usa una variante. */
  readonly customStyleId: string | null;
  readonly showHandle: boolean;
  /** Ruta del avatar en el bucket (`{owner_id}/{uuid}.webp`), o `null` si no tiene. */
  readonly avatarPath: string | null;
}

/** La presentación de una página, con el estilo propio elegido (o `null`: una variante). */
export interface PageUpdate extends Omit<PageSettings, "theme"> {
  /** La variante, o `null` para dejar la que tiene (un estilo propio desde cero no trae una). */
  readonly theme: Theme | null;
  readonly customStyleId: string | null;
}

/** Además de los de escritura, el handle puede estar usado por otra página. */
export type PageWriteError = WriteError | "handle_taken";

export interface PageReader {
  /** Las páginas del usuario de la sesión, de la más vieja a la más nueva. */
  listOwn(): Promise<readonly Page[]>;
  /** La última página que usó, o `null` si nunca eligió una. */
  lastUsedPageId(): Promise<string | null>;
}

export interface PageWriter {
  /** Con `id`, el alta va con ese id (el caso de uso devuelve la existente si se repite). */
  createPage(draft: PageDraft, id?: string): Promise<Result<Page, PageWriteError>>;
  /** Cambia la presentación de una página propia. Un estilo ajeno o borrado da `not_found`. */
  updatePageSettings(pageId: string, settings: PageUpdate): Promise<Result<Page, WriteError>>;
  /** Cambia (o saca, con `null`) el avatar de una página propia. */
  setAvatar(pageId: string, avatarPath: string | null): Promise<Result<Page, WriteError>>;
  /** Recuerda la página elegida para abrirla al volver al panel. */
  rememberLastPage(pageId: string): Promise<Result<void, WriteError>>;
}
