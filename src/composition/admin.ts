import { SupabaseImageStorage } from "@/infrastructure/supabase/supabase-image-storage";
import { previewImageContentType } from "@/domain/link-preview-image";
import { parseStyleImagePath } from "@/domain/style-image";
import type { AccountPreferences } from "@/application/ports/account-preferences";
import type { AvatarStorage } from "@/application/ports/avatar-storage";
import type {
  CustomStyleReader,
  CustomStyleWriter,
} from "@/application/ports/custom-style-repository";
import type { ImageStorage } from "@/application/ports/image-storage";
import type { LinkMediaRepository } from "@/application/ports/link-media-repository";
import type { McpConnections } from "@/application/ports/mcp-connections";
import type { LinkReader, LinkWriter, SectionWriter } from "@/application/ports/link-repository";
import type { PageReader, PageWriter } from "@/application/ports/page-repository";
import type { StyleImageRepository } from "@/application/ports/style-image-repository";
import type { StatsReader } from "@/application/ports/stats-reader";
import type { UserDirectory } from "@/application/ports/user-directory";
import {
  type CookieWriter,
  createSupabaseServerClient,
  type SupabaseConfig,
} from "@/infrastructure/supabase/server-client";
import { SupabaseAccountPreferences } from "@/infrastructure/supabase/supabase-account-preferences";
import { SupabaseAvatarStorage } from "@/infrastructure/supabase/supabase-avatar-storage";
import { SupabaseCustomStyleRepository } from "@/infrastructure/supabase/supabase-custom-style-repository";
import { SupabaseLinkMediaRepository } from "@/infrastructure/supabase/supabase-link-media-repository";
import { SupabaseLinkRepository } from "@/infrastructure/supabase/supabase-link-repository";
import { SupabaseMcpConnections } from "@/infrastructure/supabase/supabase-mcp-connections";
import { SupabasePageRepository } from "@/infrastructure/supabase/supabase-page-repository";
import { SupabaseStatsReader } from "@/infrastructure/supabase/supabase-stats-reader";
import { SupabaseStyleImageRepository } from "@/infrastructure/supabase/supabase-style-image-repository";
import { SupabaseUserDirectory } from "@/infrastructure/supabase/supabase-user-directory";

export interface AdminRepositories {
  /** La cuenta de la sesión (su carpeta del bucket de avatares). */
  readonly ownerId: string;
  readonly pages: PageReader & PageWriter;
  /** Los estilos propios de la cuenta ("Mis estilos"). */
  readonly styles: CustomStyleReader & CustomStyleWriter;
  /** Los avatares de la cuenta (su carpeta del bucket). */
  readonly avatars: AvatarStorage;
  /** Las imágenes de las vistas previas de sus artículos (bucket `link-previews`). */
  readonly previewImages: ImageStorage;
  /** Las imágenes de fondo de sus estilos, y sus archivos (bucket `style-backgrounds`). */
  readonly styleImages: StyleImageRepository;
  readonly styleImageFiles: ImageStorage;
  /** Secciones y links de una página de la cuenta. */
  linksOf(pageId: string): LinkReader & LinkWriter & SectionWriter;
  /** "Transmito en este canal" y el contenido destacado de los links de una página. */
  mediaOf(pageId: string): LinkMediaRepository;
  /** La cuenta de la sesión y, si es owner, los usuarios habilitados. */
  readonly users: UserDirectory;
  /** Visitas y clics de las páginas de la cuenta (la RLS deja ver solo las propias). */
  readonly stats: StatsReader;
  /** Las apps de IA conectadas por MCP (consentimiento y permisos). */
  readonly connections: McpConnections;
  /** Preferencias de la cuenta (el modo del panel). */
  readonly preferences: AccountPreferences;
}

/**
 * Repositorios del panel para un pedido, con el cliente de la sesión del
 * usuario: la RLS decide qué puede leer y escribir (nunca la `service_role`).
 */
export function createAdminRepositories(
  config: SupabaseConfig,
  request: Request,
  cookies: CookieWriter,
  ownerId: string,
): AdminRepositories {
  const client = createSupabaseServerClient(config, request.headers.get("cookie"), cookies);
  return {
    ownerId,
    pages: new SupabasePageRepository(client, ownerId),
    styles: new SupabaseCustomStyleRepository(client, ownerId),
    avatars: new SupabaseAvatarStorage(client),
    previewImages: new SupabaseImageStorage(client, "link-previews", previewImageContentType),
    styleImages: new SupabaseStyleImageRepository(client, ownerId),
    styleImageFiles: new SupabaseImageStorage(
      client,
      "style-backgrounds",
      (path) => parseStyleImagePath(path)?.contentType ?? null,
    ),
    linksOf: (pageId) => new SupabaseLinkRepository(client, pageId),
    mediaOf: (pageId) => new SupabaseLinkMediaRepository(client, pageId),
    users: new SupabaseUserDirectory(client, ownerId),
    stats: new SupabaseStatsReader(client),
    connections: new SupabaseMcpConnections(client),
    preferences: new SupabaseAccountPreferences(client),
  };
}
