import { APPROVAL_TTL_MS, AUTH_OTP_TTL_MS, AUTH_OTP_UNLOCK_TTL_MS } from "@y-core/forge/auth";
import { defineSecrets } from "@y-core/forge/config";
import { CSRF_MAX_AGE_MS_DEFAULT } from "@y-core/forge/form";
import { ANONYMOUS_SESSION_MAX_AGE_SECONDS_DEFAULT } from "@y-core/forge/session";
import { v } from "@y-core/forge/validation";

const OPENSSL_HEX = "generate one with `openssl rand -hex 32`";

// The `ttl` list is every lifetime a value signed under the root carries; a rotation waits out the longest.
export const secrets = defineSecrets({
  APP_KEY: {
    kind: "root",
    domain: "app",
    guards: [
      { kind: "ttl", ttlMs: [CSRF_MAX_AGE_MS_DEFAULT, ANONYMOUS_SESSION_MAX_AGE_SECONDS_DEFAULT * 1000, APPROVAL_TTL_MS] },
      { kind: "at-rest" },
    ],
  },
  AUTH_KEY: { kind: "root", domain: "auth", guards: [{ kind: "ttl", ttlMs: [AUTH_OTP_TTL_MS, AUTH_OTP_UNLOCK_TTL_MS] }, { kind: "at-rest" }] },
  ADMIN_APPROVAL_CODE: {
    kind: "provided",
    source: `the code an account presents to claim the first administrator role — ${OPENSSL_HEX}`,
    schema: v.pipe(v.string(), v.minLength(32)),
    optional: true,
  },
  DEV_MAILBOX_TOKEN: {
    kind: "provided",
    source: `the bearer token a test sends to read the armed dev build's mailbox — ${OPENSSL_HEX}`,
    schema: v.pipe(v.string(), v.minLength(32)),
    optional: true,
  },
  EMAIL_API_KEY: { kind: "provided", source: "an API key from the MailChannels console", schema: v.string(), host: "api.mailchannels.net" },
  TURNSTILE_SECRET_KEY: {
    kind: "provided",
    source: "the Turnstile widget's settings in the Cloudflare dashboard",
    schema: v.string(),
    host: "challenges.cloudflare.com",
  },
  TURNSTILE_SITE_KEY: { kind: "provided", source: "the Turnstile widget's settings in the Cloudflare dashboard", schema: v.string() },
  HEALTH_SECRET: {
    kind: "provided",
    source: `the header value an uptime monitor sends to the deep health check — ${OPENSSL_HEX}`,
    schema: v.pipe(v.string(), v.minLength(32)),
  },
});

export const { secret } = secrets;
