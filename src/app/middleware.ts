import { applyMiddlewareChain } from "@y-core/forge/app";
import type { Forge, MiddlewareContribution } from "@y-core/forge/app";
import { defineLogRedaction } from "@y-core/forge/logging";
import { createCors, requestIdCtx } from "@y-core/forge/security";
import type { SecurityHeadersOptions } from "@y-core/forge/security";

import { configStore, resolveCsrfRing } from "./config";
import { RATELIMITS } from "./env.schema";
import type { AppCsrfScope, AppEnv, AppLogChannels } from "./types";

const LOG_REDACTION = defineLogRedaction({ also: ["name", "phone", "message", "code", "sentto", "recipient", "connectingip"] });

const LIMITER_BINDINGS: MiddlewareContribution<AppEnv> = {
  bindings: Object.keys(RATELIMITS).map((name) => ({ name, methods: ["limit"], label: "a rate-limit binding", optional: true })),
};

/** Merges `contributions` in array order, under one CSRF policy spanning every scope. */
export function registerMiddleware(
  app: Forge<AppEnv>,
  security: SecurityHeadersOptions,
  logChannels: AppLogChannels,
  contributions: readonly MiddlewareContribution<AppEnv>[],
  csrfScopes: readonly AppCsrfScope[] = [],
): void {
  const hasSession = contributions.some((contribution) => contribution.session !== undefined);
  applyMiddlewareChain<AppEnv>(app, {
    // Safe on Workers alone, where the edge rewrites `CF-*`; behind a bare proxy a caller could forge them.
    trustCfHeaders: true,
    rateLimits: RATELIMITS,
    logging: { channels: (c) => logChannels(c.env), bindings: (c) => ({ requestId: requestIdCtx.getOptional(c) }), redact: LOG_REDACTION },
    securityHeaders: security,
    csrf: {
      ring: resolveCsrfRing,
      subject: hasSession ? "session" : false,
      unboundPaths: csrfScopes.flatMap((scope) => scope.unboundPaths ?? []),
      exclude: csrfScopes.flatMap((scope) => scope.exclude ?? []),
    },
    contributions: [LIMITER_BINDINGS, ...contributions],
  });
  // `createCors` answers a preflight itself, so ahead of the chain it would skip every guard (`SECURITY_HARDENING.md` §3a).
  app.use("/api/*", createCors<AppEnv>({ origins: (env) => configStore.get(env).site.url.allowedOrigins }));
}
