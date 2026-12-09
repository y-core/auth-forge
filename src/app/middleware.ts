import { applyMiddlewareChain } from "@y-core/forge/app";
import type { Forge, MiddlewareContribution } from "@y-core/forge/app";
import { defineLogRedaction } from "@y-core/forge/logging";
import { createCors, requestIdCtx, requireFormContentType } from "@y-core/forge/security";
import type { SecurityHeadersOptions } from "@y-core/forge/security";

import { authLimit, configStore, originPolicy, resolveCsrfRing } from "./config";
import { RATELIMITS } from "./env.schema";
import type { AppCsrfScope, AppEnv, AppLogChannels } from "./types";

const LOG_REDACTION = defineLogRedaction({
  also: ["name", "phone", "message", "code", "sentto", "recipient", "ipaddress", "clientip", "connectingip", "forwardedfor"],
});

// Optional, so an absent limiter reaches its group's rate limit and answers 503 there, rather than
// failing every request's binding check (`WORKERS_PLATFORM.md` §3b).
const LIMITER_BINDINGS: MiddlewareContribution<AppEnv> = {
  bindings: Object.keys(RATELIMITS).map((name) => ({ name, methods: ["limit"], label: "a rate-limit binding", optional: true })),
};

/** Registers the one global chain, merging every contribution into it in array order, under one CSRF policy spanning every scope. */
export function registerMiddleware(
  app: Forge<AppEnv>,
  security: SecurityHeadersOptions,
  logChannels: AppLogChannels,
  contributions: readonly MiddlewareContribution<AppEnv>[],
  csrfScopes: readonly AppCsrfScope[] = [],
): void {
  // `"session"` throws at registration without a session slot, which only a contribution supplies.
  const hasSession = contributions.some((contribution) => contribution.session !== undefined);
  applyMiddlewareChain<AppEnv>(app, {
    // Cloudflare rewrites `CF-*` at the edge, so on Workers they are trustworthy; forge defaults to
    // distrust because the same code behind a bare proxy would let a caller forge them.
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
  // After the chain, so a preflight meets the groups' origin check and limit first (`UPGRADING.md` §6a).
  app.use("/api/*", createCors<AppEnv>({ origins: (env) => configStore.get(env).site.url.allowedOrigins }));
}

export function createEmailChangeConfirmGuards(path: string): MiddlewareContribution<AppEnv> {
  return { guards: [{ paths: [path], shape: [requireFormContentType()], origin: originPolicy, rateLimit: authLimit, csrfCovers: [path] }] };
}
