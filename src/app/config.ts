import { createConfig, createEnvRef } from "@y-core/forge/config";
import { importKeyRing } from "@y-core/forge/crypto/keyring";
import type { KeyRingResolver } from "@y-core/forge/crypto/keyring";
import type { OriginProtectionOptions, SecurityHeadersOptions } from "@y-core/forge/security";
import { BaseUrlConfigSchema, createSharedSecretCheck, NONCE, TURNSTILE_CSP } from "@y-core/forge/security";
import { v } from "@y-core/forge/validation";

import { secret } from "./secrets";
import type { AppEnv } from "./types";

// The devbox origin until `docs/AUTH_HOST.md` decides the production hostname.
/** The canonical production origin, and the fallback when the environment's `SITE_ORIGIN` is unset. */
export const SITE_ORIGIN = "https://auth-forge.devbox.test:8443";

// Adding a key here is a regression rather than hardening: `styleSrc`, `fontSrc`, COOP, CORP and
// HSTS are forge's defaults already, and naming a `permissionsPolicy` feature *enables* it.
/** The production CSP, layered by `#app/relax` alone and never widened here. */
export const securityHeaders: SecurityHeadersOptions = {
  scriptSrc: ["'self'", NONCE, TURNSTILE_CSP],
  connectSrc: ["'self'", TURNSTILE_CSP],
  frameSrc: ["'self'", TURNSTILE_CSP],
};

const appKey = secret("APP_KEY");
const healthSecret = secret("HEALTH_SECRET");
const emailApiKey = secret("EMAIL_API_KEY");

export const AppConfigSchema = v.object({
  site: v.object({
    // Never default this to a placeholder host: `allowedOrigins` derives from it, so the wrong one
    // 403s every mutation with the misconfiguration invisible.
    url: v.pipe(v.optional(v.string(), SITE_ORIGIN), BaseUrlConfigSchema),
    indexable: v.pipe(
      v.unknown(),
      v.transform((flag): boolean => flag === "true"),
    ),
  }),
  security: v.object({ appKey: appKey.schema, healthSecret: healthSecret.schema }),
  mail: v.object({
    apiKey: emailApiKey.schema,
    apiUrl: v.pipe(v.string(), v.url()),
    from: v.pipe(v.string(), v.email()),
    senderName: v.pipe(v.string(), v.minLength(1)),
  }),
});

export const appConfig = {
  site: { url: createEnvRef("SITE_ORIGIN"), indexable: createEnvRef("SITE_INDEXABLE") },
  security: { appKey, healthSecret },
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
