import { importAuthKeyRing } from "@y-core/forge/auth";
import { createConfig, createEnvRef } from "@y-core/forge/config";
import { importKeyRing } from "@y-core/forge/crypto/keyring";
import type { KeyRingResolver } from "@y-core/forge/crypto/keyring";
import type { OriginProtectionOptions, RateLimitOptions, SecurityHeadersOptions } from "@y-core/forge/security";
import { BaseUrlConfigSchema, createSharedSecretCheck, deriveRouteKeySuffix, NONCE, TURNSTILE_CSP } from "@y-core/forge/security";
import { v } from "@y-core/forge/validation";

import type { RATELIMITS } from "./env.schema";
import secrets, { secret } from "./secrets";
import type { AppEnv } from "./types";

/** The canonical production origin, and the fallback when the environment's `SITE_ORIGIN` is unset. */
export const SITE_ORIGIN = "https://auth-forge.com";

// Adding a key here is a regression rather than hardening: `styleSrc`, `fontSrc`, COOP, CORP and
// HSTS are forge's defaults already, and naming a `permissionsPolicy` feature *enables* it.
/** The production CSP, layered by `#app/relax` alone and never widened here. */
export const securityHeaders: SecurityHeadersOptions = {
  scriptSrc: ["'self'", NONCE, TURNSTILE_CSP],
  connectSrc: ["'self'", TURNSTILE_CSP],
  frameSrc: ["'self'", TURNSTILE_CSP],
};

const appKey = secret("APP_KEY");
const authKey = secret("AUTH_KEY");
const healthSecret = secret("HEALTH_SECRET");
const emailApiKey = secret("EMAIL_API_KEY");

// `docs/AUTH_HOST.md` §4: an unset or empty code closes only the claim, so it is read as a plain env var rather than a `secret()`, whose
// resolution refuses `""` and would fail every config read. A present code is still held to its declared schema.
const approvalCodeSchema = v.optional(v.union([v.literal(""), secrets.definitions.ADMIN_APPROVAL_CODE.schema]));

export const AppConfigSchema = v.object({
  site: v.object({
    // Never default this to a placeholder host: `allowedOrigins` derives from it, so the wrong one
    // 403s every mutation with the misconfiguration invisible.
    url: v.pipe(v.optional(v.string(), SITE_ORIGIN), BaseUrlConfigSchema),
    indexable: v.pipe(
      v.unknown(),
      v.transform((flag): boolean => flag === "true"),
    ),
    name: v.pipe(v.string(), v.minLength(1)),
  }),
  security: v.object({ appKey: appKey.schema, authKey: authKey.schema, healthSecret: healthSecret.schema, approvalCode: approvalCodeSchema }),
  mail: v.object({
    apiKey: emailApiKey.schema,
    apiUrl: v.pipe(v.string(), v.url()),
    from: v.pipe(v.string(), v.email()),
    senderName: v.pipe(v.string(), v.minLength(1)),
  }),
});

export const appConfig = {
  site: { url: createEnvRef("SITE_ORIGIN"), indexable: createEnvRef("SITE_INDEXABLE"), name: "Fleet sign-in" },
  security: { appKey, authKey, healthSecret, approvalCode: createEnvRef("ADMIN_APPROVAL_CODE") },
  mail: { apiKey: emailApiKey, apiUrl: "https://api.mailchannels.net/tx/v1/send", from: createEnvRef("EMAIL_FROM"), senderName: "Fleet sign-in" },
};

// `AppConfigSchema` stays on `v.object` rather than `strictObject`: it parses the Worker's environment bindings, not untrusted
// request input, and an extra binding is not an attack surface the way an extra form field is.
export const configStore = createConfig(appConfig, AppConfigSchema);

/** The one origin allowlist — every origin guard and auth guard group check against it. */
export const originPolicy: OriginProtectionOptions<AppEnv> = { allowedOrigins: (c) => configStore.get(c.env).site.url.allowedOrigins };

/** Admits an uptime monitor to the deep health route: its `x-health-secret` header must equal `HEALTH_SECRET`. */
export const monitorAccess = createSharedSecretCheck<AppEnv>("x-health-secret", (env) => configStore.get(env).security.healthSecret);

/** The `APP_KEY` ring every CSRF guard and minter here verifies and signs with. */
export const resolveCsrfRing: KeyRingResolver<AppEnv> = (bindings) => importKeyRing(configStore.get(bindings).security.appKey);

/** The `AUTH_KEY` ring every auth token, session and back-channel credential is signed and verified with. */
export const resolveAuthRing: KeyRingResolver<AppEnv> = (env) => importAuthKeyRing(configStore.get(env).security.authKey);

/** How long an authenticator-app secret sealed under a retired `AUTH_KEY` goes unverified before the scheduled purge may drop it — 90 days. */
export const TOTP_SECRET_IDLE_MS = 90 * 86_400_000;

/** The sign-in, verify and enroll pages' limit, keyed per client IP and route. */
export const authLimit: RateLimitOptions<AppEnv> = { binding: "AUTH_LIMITER" satisfies keyof typeof RATELIMITS, keySuffix: deriveRouteKeySuffix };

/** The account pages' and the issuer front channel's limit, keyed per client IP and route. */
export const frontLimit: RateLimitOptions<AppEnv> = { binding: "FRONT_LIMITER" satisfies keyof typeof RATELIMITS, keySuffix: deriveRouteKeySuffix };

/** The admin pages' and the issuer admin pages' limit, keyed per client IP and route. */
export const adminLimit: RateLimitOptions<AppEnv> = { binding: "ADMIN_LIMITER" satisfies keyof typeof RATELIMITS, keySuffix: deriveRouteKeySuffix };
