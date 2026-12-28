import { applyMiddlewareChain } from "@y-core/forge/app";
import type { Forge, MiddlewareContribution } from "@y-core/forge/app";
import { requestIdCtx } from "@y-core/forge/security";
import type { SecurityHeadersOptions } from "@y-core/forge/security";

import { routes } from "../routes";
import { requestLogRedaction, resolveCsrfRing } from "./config";
import { RATELIMITS } from "./env.schema";
import type { AppEnv, AppLogChannels } from "./types";

const LIMITER_BINDINGS: MiddlewareContribution<AppEnv> = {
  bindings: Object.keys(RATELIMITS).map((name) => ({ name, methods: ["limit"], label: "a rate-limit binding", optional: true })),
};

/** Merges `contributions` in array order; one must supply the session every CSRF token binds to. */
export function registerMiddleware(
  app: Forge<AppEnv>,
  security: SecurityHeadersOptions,
  logChannels: AppLogChannels,
  contributions: readonly MiddlewareContribution<AppEnv>[],
): void {
  applyMiddlewareChain<AppEnv>(app, {
    // Safe on Workers alone, where the edge rewrites `CF-*`; behind a bare proxy a caller could forge them.
    trustCfHeaders: true,
    rateLimits: RATELIMITS,
    logging: { channels: (c) => logChannels(c.env), bindings: (c) => ({ requestId: requestIdCtx.getOptional(c) }), redact: requestLogRedaction },
    securityHeaders: security,
    csrf: { ring: resolveCsrfRing, subject: "session" },
    // `healthDeep` closes, because it reads the tables an upgrade may have broken.
    maintenance: { open: [routes.health.href()] },
    contributions: [LIMITER_BINDINGS, ...contributions],
  });
}
