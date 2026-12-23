import type { SupabaseClient } from "@supabase/supabase-js";

import type { WriteError } from "@/application/ports/link-repository";
import type { StyleImage, StyleImageRepository } from "@/application/ports/style-image-repository";
import { ok, type Result } from "@/domain/result";
import type { StyleImageFormat } from "@/domain/style-image";
import type { Database, Tables } from "@/infrastructure/supabase/database.types";
import { unexpectedDatabaseError, writeFailure } from "@/infrastructure/supabase/write-errors";

type ImageRow = Pick<
  Tables<"style_images">,
  "id" | "owner_id" | "format" | "created_at" | "discarded"
> & {
  readonly custom_style_images: readonly Pick<Tables<"custom_style_images">, "style_id">[];
};

const IMAGE_COLUMNS = "id, owner_id, format, created_at, discarded, custom_style_images(style_id)";

/** Sigue en uso (la clave foránea de `custom_style_images`). */
const STILL_IN_USE = "23503";

/**
 * Imágenes de fondo de la cuenta de la sesión, con su cliente: la RLS y los
 * triggers deciden (dueño, cuenta activa, tope de 30, y que no se borre una en uso).
 */
export class SupabaseStyleImageRepository implements StyleImageRepository {
  constructor(
    private readonly client: SupabaseClient<Database>,
    private readonly ownerId: string,
  ) {}

  async listOwn(): Promise<readonly StyleImage[]> {
    const { data, error } = await this.client
      .from("style_images")
      .select(IMAGE_COLUMNS)
      .eq("owner_id", this.ownerId)
      .order("created_at", { ascending: false })
      .order("id");
    if (error) throw unexpectedDatabaseError("style-images", error);
    return data.map(toStyleImage);
  }

  async register(id: string, format: StyleImageFormat): Promise<Result<StyleImage, WriteError>> {
    const { data, error } = await this.client
      .from("style_images")
      .insert({ id, format })
      .select(IMAGE_COLUMNS)
      .single();
    return error ? writeFailure("style-images", error) : ok(toStyleImage(data));
  }

  async discard(id: string): Promise<boolean> {
    const { data, error } = await this.client
      .from("style_images")
      .update({ discarded: true })
      .eq("id", id)
      .eq("owner_id", this.ownerId)
      .select("id");
    if (error) throw unexpectedDatabaseError("style-images", error);
    return data.length > 0;
  }

  async unregister(id: string): Promise<void> {
    const { error } = await this.client
      .from("style_images")
      .delete()
      .eq("id", id)
      .eq("owner_id", this.ownerId);
    // Un estilo la empezó a usar en el medio: se queda.
    if (error && error.code !== STILL_IN_USE) throw unexpectedDatabaseError("style-images", error);
  }
}

function toStyleImage(row: ImageRow): StyleImage {
  return {
    id: row.id,
    ownerId: row.owner_id,
    // El check de la tabla no deja otro valor.
    format: row.format === "webp" ? "webp" : "jpeg",
    createdAt: new Date(row.created_at),
    discarded: row.discarded,
    inUse: row.custom_style_images.length > 0,
  };
}
