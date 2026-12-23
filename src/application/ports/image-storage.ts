import type { Result } from "@/domain/result";

export type UploadError = "rejected" | "already_exists";

/** Archivos de imagen en un bucket de Supabase Storage, con la sesión de quien sube. */
export interface ImageStorage {
  /**
   * Sube una imagen ya validada; `rejected` si Storage no la aceptó (políticas,
   * tamaño, tipo) y `already_exists` si ya había un archivo en esa ruta: queda el
   * que estaba.
   */
  upload(path: string, bytes: Uint8Array): Promise<Result<void, UploadError>>;
  /** Borra un archivo; si ya no estaba, no es un error. */
  remove(path: string): Promise<void>;
}
