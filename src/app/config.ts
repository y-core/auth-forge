import { importAuthKeyRing } from "@y-core/forge/auth";
import { createConfig, createEnvRef } from "@y-core/forge/config";
import { importKeyRing } from "@y-core/forge/crypto/keyring";
import type { KeyRingResolver } from "@y-core/forge/crypto/keyring";
import type { OriginProtectionOptions, RateLimitOptions, SecurityHeadersOptions } from "@y-core/forge/security";
import { BaseUrlConfigSchema, createSharedSecretCheck, deriveRouteKeySuffix, nonceKey, TURNSTILE_CSP } from "@y-core/forge/security";
import { createMailChannelsConfigSchema } from "@y-core/forge/services/mail";
import { v } from "@y-core/forge/validation";

import type { RATELIMITS } from "./env.schema";
import { secret } from "./secrets";
import type { AppEnv } from "./types";

/** The fallback when the environment's `SITE_ORIGIN` is unset. */
export const SITE_ORIGIN = "https://auth-forge.com";

// Adding a key here is a regression rather than hardening: `styleSrc`, `fontSrc`, COOP, CORP and
// HSTS are forge's defaults already, and naming a `permissionsPolicy` feature *enables* it.
/** Widened by `#app/relax` alone, never here. */
export const securityHeaders: SecurityHeadersOptions = {
  scriptSrc: ["'self'", nonceKey, TURNSTILE_CSP],
  connectSrc: ["'self'", TURNSTILE_CSP],
  frameSrc: ["'self'", TURNSTILE_CSP],
};

const appKey = secret("APP_KEY");
const authKey = secret("AUTH_KEY");
const healthSecret = secret("HEALTH_SECRET");
const emailApiKey = secret("EMAIL_API_KEY");
const approvalCode = secret("ADMIN_APPROVAL_CODE");
const devMailboxToken = secret("DEV_MAILBOX_TOKEN");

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
  security: v.object({
    appKey: appKey.schema,
    authKey: authKey.schema,
    healthSecret: healthSecret.schema,
    approvalCode: approvalCode.schema,
    devMailboxToken: devMailboxToken.schema,
  }),
  mail: createMailChannelsConfigSchema({ apiKey: emailApiKey.schema }),
});

export const appConfig = {
  site: { url: createEnvRef("SITE_ORIGIN"), indexable: createEnvRef("SITE_INDEXABLE"), name: "Auth forge" },
  security: { appKey, authKey, healthSecret, approvalCode, devMailboxToken },
  mail: { apiKey: emailApiKey, from: createEnvRef("EMAIL_FROM") },
};

export const configStore = createConfig(appConfig, AppConfigSchema);

export const originPolicy: OriginProtectionOptions<AppEnv> = { allowedOrigins: (c) => configStore.get(c.env).site.url.allowedOrigins };

export const monitorAccess = createSharedSecretCheck<AppEnv>("x-health-secret", (env) => configStore.get(env).security.healthSecret);

export const resolveCsrfRing: KeyRingResolver<AppEnv> = (bindings) => importKeyRing(configStore.get(bindings).security.appKey);

export const resolveAuthRing: KeyRingResolver<AppEnv> = (env) => importAuthKeyRing(configStore.get(env).security.authKey);

/** 90 days: how long an authenticator-app secret sealed under a retired `AUTH_KEY` may go unverified before the purge drops it. */
export const TOTP_SECRET_IDLE_MS = 90 * 86_400_000;

export const authLimit: RateLimitOptions<AppEnv> = { binding: "AUTH_LIMITER" satisfies keyof typeof RATELIMITS, keySuffix: deriveRouteKeySuffix };

export const frontLimit: RateLimitOptions<AppEnv> = { binding: "FRONT_LIMITER" satisfies keyof typeof RATELIMITS, keySuffix: deriveRouteKeySuffix };

export const adminLimit: RateLimitOptions<AppEnv> = { binding: "ADMIN_LIMITER" satisfies keyof typeof RATELIMITS, keySuffix: deriveRouteKeySuffix };
