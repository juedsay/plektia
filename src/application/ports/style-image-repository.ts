import type { WriteError } from "@/application/ports/link-repository";
import type { Result } from "@/domain/result";
import type { StyleImageFiles, StyleImageFormat } from "@/domain/style-image";

/** Una imagen de fondo de la cuenta de la sesión. Los archivos van aparte (`ImageStorage`). */
export interface StyleImage {
  readonly id: string;
  /** La cuenta de la sesión: la carpeta de sus archivos. */
  readonly ownerId: string;
  readonly format: StyleImageFormat;
  readonly createdAt: Date;
  /** Si algún estilo de la cuenta la usa. */
  readonly inUse: boolean;
  /** Se empezó a borrar: ya no se puede usar, y falta sacar lo que haya quedado. */
  readonly discarded: boolean;
}

/** Los archivos de estas imágenes, por su id: lo que hace falta para mostrarlas. */
export function filesOf(images: readonly StyleImage[]): StyleImageFiles {
  return Object.fromEntries(images.map(({ id, ownerId, format }) => [id, { ownerId, format }]));
}

/** Qué imágenes de fondo tiene la cuenta. El dueño sale de la sesión, como en los estilos. */
export interface StyleImageRepository {
  listOwn(): Promise<readonly StyleImage[]>;
  /** Anota una imagen nueva. Va antes de subir los archivos: sin ella, Storage no los acepta. */
  register(id: string, format: StyleImageFormat): Promise<Result<StyleImage, WriteError>>;
  /**
   * La marca para borrar: desde acá ningún estilo la puede empezar a usar.
   * `false` si algún estilo la usa, y entonces no se toca.
   */
  discard(id: string): Promise<boolean>;
  /**
   * La saca de la cuenta, después de borrar sus archivos. Si un estilo la usa o
   * queda algún archivo, la base no lo permite y no pasa nada.
   */
  unregister(id: string): Promise<void>;
}
