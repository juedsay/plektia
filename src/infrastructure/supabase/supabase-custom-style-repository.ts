import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  CustomStyle,
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import type { WriteError } from "@/application/ports/link-repository";
import { settingsOf, type CustomStyleTokens, type StyleSettings } from "@/domain/custom-style";
import { err, ok, type Result } from "@/domain/result";
import { StyleTokensSchema } from "@/infrastructure/supabase/custom-style-tokens";
import type {
  Database,
  Json,
  Tables,
  TablesUpdate,
} from "@/infrastructure/supabase/database.types";
import { unexpectedDatabaseError, writeFailure } from "@/infrastructure/supabase/write-errors";

type StyleRow = Pick<
  Tables<"custom_styles">,
  "id" | "name" | "base" | "tokens" | "meets_aaa" | "version"
> & { readonly pages: readonly Pick<Tables<"pages">, "handle" | "display_name">[] };

const STYLE_COLUMNS =
  "id, name, base, tokens, meets_aaa, version, pages!pages_custom_style_id_fkey(handle, display_name)";

/**
 * Estilos propios de la cuenta de la sesión (SPEC-custom-styles), con el cliente
 * de la sesión: la RLS y los triggers deciden (dueño, cuenta activa, límite de
 * 20, contraste). El dueño lo pone la base (`default auth.uid()`).
 */
export class SupabaseCustomStyleRepository implements CustomStyleReader, CustomStyleWriter {
  constructor(
    private readonly client: SupabaseClient<Database>,
    private readonly ownerId: string,
  ) {}

  async listOwn(): Promise<readonly CustomStyle[]> {
    const { data, error } = await this.client
      .from("custom_styles")
      .select(STYLE_COLUMNS)
      .eq("owner_id", this.ownerId)
      .order("created_at", { ascending: false })
      .order("id");
    if (error) throw unexpectedDatabaseError("custom-styles", error);
    return data.map(toCustomStyle);
  }

  async createStyle(
    style: CustomStyleTokens,
    id?: string,
  ): Promise<Result<CustomStyle, WriteError>> {
    const { data, error } = await this.client
      .from("custom_styles")
      .insert({
        ...(id === undefined ? {} : { id }),
        name: style.name,
        base: style.base,
        tokens: tokensOf(style),
      })
      .select(STYLE_COLUMNS)
      .single();
    return error ? writeFailure("custom-styles", error) : ok(toCustomStyle(data));
  }

  renameStyle(id: string, version: number, name: string): Promise<Result<CustomStyle, WriteError>> {
    return this.update(id, version, { name });
  }

  updateSettings(
    id: string,
    version: number,
    settings: StyleSettings,
  ): Promise<Result<CustomStyle, WriteError>> {
    return this.update(id, version, { tokens: tokensOf(settings) });
  }

  async deleteStyle(id: string, version: number): Promise<Result<void, WriteError>> {
    const { data, error } = await this.client
      .from("custom_styles")
      .delete()
      .eq("id", id)
      .eq("owner_id", this.ownerId)
      .eq("version", version)
      .select("id");
    if (error) return writeFailure("custom-styles", error);
    return data.length > 0 ? ok(undefined) : err(await this.missing(id));
  }

  private async update(
    id: string,
    version: number,
    changes: Pick<TablesUpdate<"custom_styles">, "name" | "tokens">,
  ): Promise<Result<CustomStyle, WriteError>> {
    const { data, error } = await this.client
      .from("custom_styles")
      .update(changes)
      .eq("id", id)
      .eq("owner_id", this.ownerId)
      .eq("version", version)
      .select(STYLE_COLUMNS);
    if (error) return writeFailure("custom-styles", error);
    const [row] = data;
    return row ? ok(toCustomStyle(row)) : err(await this.missing(id));
  }

  /** Si no cambió ninguna fila: existe → conflicto de versión; si no, no existe. */
  private async missing(id: string): Promise<WriteError> {
    const { data, error } = await this.client
      .from("custom_styles")
      .select("id")
      .eq("id", id)
      .eq("owner_id", this.ownerId)
      .maybeSingle();
    if (error) throw unexpectedDatabaseError("custom-styles", error);
    return data ? "conflict" : "not_found";
  }
}

/** Los ajustes, como los pide el tipo de una columna `jsonb`. */
function tokensOf(settings: StyleSettings): NonNullable<Json> {
  return settingsOf(settings) as unknown as NonNullable<Json>;
}

function toCustomStyle(row: StyleRow): CustomStyle {
  return {
    id: row.id,
    name: row.name,
    base: row.base,
    ...StyleTokensSchema.parse(row.tokens),
    meetsAaa: row.meets_aaa,
    version: row.version,
    pages: row.pages
      .map((page) => ({ handle: page.handle, displayName: page.display_name }))
      .sort((first, second) => first.handle.localeCompare(second.handle)),
  };
}
