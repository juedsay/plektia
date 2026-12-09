import type { LiveRefreshSummary } from "@/application/live/refresh-live";
import type { RateLimiter } from "@/application/ports/rate-limiter";
import { err, ok, type Result } from "@/domain/result";

// "Comprobar ahora" (SPEC-live-status, historia 3): el dueño fuerza una
// revisión de sus canales vigilados. Primero el límite (una vez por minuto por
// cuenta, para no gastar la cuota), y recién después el refresco de sus canales.

/**
 * `provider_failed`: YouTube o Twitch no respondió y sus canales quedaron sin
 * revisar (no se informa como revisado; probar de nuevo en un rato).
 */
export type CheckNowError = "rate_limited" | "unavailable" | "provider_failed";

export function checkNow(deps: {
  readonly limiter: RateLimiter;
  /** El refresco de una cuenta; `null` si no hay credenciales de ningún proveedor. */
  readonly refresh: ((ownerId: string) => Promise<LiveRefreshSummary>) | null;
}) {
  return async (ownerId: string): Promise<Result<LiveRefreshSummary, CheckNowError>> => {
    if (!deps.refresh) return err("unavailable");
    if (!(await deps.limiter.allow(`check-now:${ownerId}`))) return err("rate_limited");
    const summary = await deps.refresh(ownerId);
    if (Object.keys(summary.failed).length > 0) return err("provider_failed");
    return ok(summary);
  };
}
