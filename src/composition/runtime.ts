// Lo único que lee la configuración del Worker. Páginas y middlewares piden
// sus dependencias acá, ya armadas.
import { fetchLinkPreview, fetchPreviewImage } from "@/application/links/fetch-link-preview";
import { HttpLinkPreviewer } from "@/infrastructure/http/http-link-previewer";
import { createOpenWebFetch } from "@/infrastructure/http/open-web-fetch";
import type { AstroCookies } from "astro";
import { cache, env } from "cloudflare:workers";

import { checkNow } from "@/application/live/check-now";
import { recordEvent } from "@/application/stats/record-event";
import type { AuthGateway } from "@/application/ports/auth-gateway";
import type { McpCaller, McpTokenVerifier } from "@/application/ports/mcp-auth";
import { createMcpWorkspace } from "@/composition/mcp";
import { ok } from "@/domain/result";
import type { McpWorkspace } from "@/infrastructure/mcp/workspace";
import type { PageCache } from "@/application/ports/page-cache";
import type {
  PublicPageReader,
  PublicProfileDirectory,
} from "@/application/ports/public-page-reader";
import type { RateLimiter } from "@/application/ports/rate-limiter";
import type { SessionReader } from "@/application/ports/session-reader";
import { type AdminRepositories, createAdminRepositories } from "@/composition/admin";
import { createAuthGateway } from "@/composition/auth";
import { createContactSender } from "@/composition/contact";
import { createFeaturedRefresh, createLiveRefresh } from "@/composition/live";
import { createPublicPageReader } from "@/composition/public-page";
import { createSessionReader } from "@/composition/session";
import { WorkerPageCache } from "@/infrastructure/cache/purge";
import { CloudflareRateLimiter } from "@/infrastructure/cloudflare/cloudflare-rate-limiter";
import { createSafeFetch } from "@/infrastructure/http/safe-fetch";
import { SupabaseMcpTokenVerifier } from "@/infrastructure/mcp/token-verifier";
import {
  binaryFetchFrom,
  THUMBNAIL_HOST,
  youtubeThumbnails,
} from "@/infrastructure/providers/youtube/youtube-thumbnails";
import {
  avatarImages,
  linkPreviewImages,
  styleImages,
} from "@/infrastructure/supabase/avatar-images";
import { SupabaseStatsRecorder } from "@/infrastructure/supabase/supabase-stats-recorder";
import { createIngestClient } from "@/infrastructure/supabase/ingest-client";

const supabase = () => ({ url: env.SUPABASE_URL, publishableKey: env.SUPABASE_PUBLISHABLE_KEY });

export const sessionReaderFor = (request: Request, cookies: AstroCookies): SessionReader =>
  createSessionReader(supabase(), request, cookies);

export const authGatewayFor = (request: Request, cookies: AstroCookies): AuthGateway =>
  createAuthGateway(supabase(), request, cookies);

/** El proyecto de Supabase: su Auth es el servidor de autorización de `/mcp`. */
export const mcpAuthorizationServerUrl = (): string => env.SUPABASE_URL;

export const mcpTokenVerifier = (): McpTokenVerifier => new SupabaseMcpTokenVerifier(supabase());

/** 60 llamadas por minuto por usuario y app conectada. */
export const mcpRateLimiter = (): RateLimiter => new CloudflareRateLimiter(env.MCP_RATE_LIMITER);

export const mcpWorkspaceFor = (caller: McpCaller, origin: string): McpWorkspace =>
  createMcpWorkspace(supabase(), caller, {
    origin,
    cache: pageCache(),
    checkLive: async (ownerId) => {
      const checked = await liveCheckNow()(ownerId);
      return checked.ok ? ok(checked.value.checked) : checked;
    },
  });

/** Repositorios del panel con la sesión del usuario que hace el pedido. */
export const adminRepositoriesFor = (
  request: Request,
  cookies: AstroCookies,
  ownerId: string,
): AdminRepositories => createAdminRepositories(supabase(), request, cookies, ownerId);

export const authRateLimiter = (): RateLimiter => new CloudflareRateLimiter(env.AUTH_RATE_LIMITER);

/** Límite de las Actions del panel, por usuario. */
export const actionsRateLimiter = (): RateLimiter =>
  new CloudflareRateLimiter(env.ACTIONS_RATE_LIMITER);

export const publicPages = (): PublicPageReader => createPublicPageReader(supabase());

export const publicProfiles = (): PublicProfileDirectory => createPublicPageReader(supabase());

export const contactSender = () =>
  createContactSender({
    ingest: createIngestClient(env),
    turnstileSecret: env.TURNSTILE_SECRET_KEY,
    limiter: new CloudflareRateLimiter(env.CONTACT_RATE_LIMITER),
  });

/** Clave pública del widget de Turnstile (va en el HTML). */
export const turnstileSiteKey = (): string => env.TURNSTILE_SITE_KEY;

/** Los avatares del bucket público, para servirlos desde `/avatars/...`. */
export const avatarImage = (path: string) => avatarImages(env.SUPABASE_URL)(path);

/** Las imágenes de las vistas previas, para servirlas desde `/link-previews/...`. */
export const linkPreviewImage = (path: string) => linkPreviewImages(env.SUPABASE_URL)(path);

/** Las imágenes de fondo de los estilos, para servirlas desde `/style-backgrounds/...`. */
export const styleImage = (path: string) => styleImages(env.SUPABASE_URL)(path);

/** Purga de la caché de páginas. En local `cache` no existe: purgar no hace nada. */
export const pageCache = (): PageCache =>
  new WorkerPageCache(typeof cache === "undefined" ? undefined : (options) => cache.purge(options));

/** Refresco horario del contenido destacado (cron); `null` sin API key de YouTube. */
export const featuredRefresh = () => createFeaturedRefresh(env, pageCache());

/** Refresco del estado en vivo (cron); `null` sin credenciales de ningún proveedor. */
export const liveRefresh = () => createLiveRefresh(env, pageCache());

/**
 * "Comprobar ahora": una vez por minuto por cuenta, solo sus canales, y con la
 * cuota de YouTube de su propio fondo (la de los crons no se toca).
 */
export const liveCheckNow = () =>
  checkNow({
    limiter: new CloudflareRateLimiter(env.LIVE_CHECK_RATE_LIMITER),
    refresh: liveRefresh()
      ? (ownerId) => {
          const refresh = createLiveRefresh(env, pageCache(), { job: "check-now", ownerId });
          if (!refresh) throw new Error("live: sin proveedores");
          return refresh(ownerId);
        }
      : null,
  });

/**
 * "Traer vista previa" de un artículo (SPEC-link-form, 7c): 20 por minuto por
 * cuenta, y nunca contra el propio sitio (`ownHost`) ni `workers.dev`.
 */
const previewDeps = (ownHost: string) => ({
  previewer: new HttpLinkPreviewer(
    createOpenWebFetch({
      blockedHosts: [ownHost],
      blockedDomains: ["workers.dev"],
      userAgent: "PlektiaPreview/1.0 (+https://app.plektia.workers.dev)",
    }),
  ),
  limiter: new CloudflareRateLimiter(env.PREVIEW_RATE_LIMITER),
});

export const linkPreview = (ownHost: string) => fetchLinkPreview(previewDeps(ownHost));

/** La imagen de la vista previa, con las mismas salvaguardas y el mismo límite. */
export const linkPreviewSourceImage = (ownHost: string) => fetchPreviewImage(previewDeps(ownHost));

/** Miniaturas de YouTube servidas desde `/thumbs/{id}.jpg`. */
export const youtubeThumbnail = youtubeThumbnails(
  binaryFetchFrom(createSafeFetch({ allowedHosts: [THUMBNAIL_HOST], maxBytes: 256 * 1024 })),
);

/** Visitas y clics del beacon: 30 por minuto por IP, sumados por `ingest_event`. */
export const statsEvents = () =>
  recordEvent({
    recorder: new SupabaseStatsRecorder(createIngestClient(env)),
    limiter: new CloudflareRateLimiter(env.STATS_RATE_LIMITER),
  });

/** Retención de las estadísticas (cron mensual): borra lo de hace más de 400 días. */
export const statsPurge = () => async () => {
  const { error } = await createIngestClient(env).call("ingest_purge_stats", {});
  if (error) throw new Error(`ingest_purge_stats (${error.code}): ${error.message}`);
  return { purged: true };
};
