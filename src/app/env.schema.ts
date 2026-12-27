// GENERATED — do not edit; run `forge cf gen env`.

import { createVouchedCheck, v } from "@y-core/forge/validation";

/** The Worker's binding/var surface as a type — inferred from `EnvSchema`. */
export type Env = v.InferOutput<typeof EnvSchema>;

/** The Worker's binding/var surface as a runtime valibot schema. */
export const EnvSchema = v.object({
  BACKUPS: v.pipe(
    v.custom<R2Bucket>(() => true),
    createVouchedCheck((x) => typeof x === "object" && x !== null, "must be an R2 bucket binding"),
  ),
  DB: v.pipe(
    v.custom<D1Database>(() => true),
    createVouchedCheck((x) => typeof x === "object" && x !== null, "must be a D1 database binding"),
  ),
  EMAIL: v.pipe(
    v.custom<SendEmail>(() => true),
    createVouchedCheck((x) => typeof x === "object" && x !== null, "must be a send-email binding"),
  ),
  AUTH_LIMITER: v.pipe(
    v.custom<RateLimit>(() => true),
    createVouchedCheck((x) => typeof x === "object" && x !== null, "must be a rate-limit binding"),
  ),
  FRONT_LIMITER: v.pipe(
    v.custom<RateLimit>(() => true),
    createVouchedCheck((x) => typeof x === "object" && x !== null, "must be a rate-limit binding"),
  ),
  ADMIN_LIMITER: v.pipe(
    v.custom<RateLimit>(() => true),
    createVouchedCheck((x) => typeof x === "object" && x !== null, "must be a rate-limit binding"),
  ),
  ASSETS: v.pipe(
    v.custom<Fetcher>(() => true),
    createVouchedCheck((x) => typeof x === "object" && x !== null, "must be a Fetcher binding"),
  ),
  APP_KEY_ACTIVE: v.string(),
  AUTH_KEY_ACTIVE: v.string(),
  EMAIL_FROM: v.string(),
  D1_DATABASE_ID: v.string(),
  APP_KEY_A: v.string(),
  APP_KEY_B: v.string(),
  AUTH_KEY_A: v.string(),
  AUTH_KEY_B: v.string(),
  TURNSTILE_SECRET_KEY: v.string(),
  TURNSTILE_SITE_KEY: v.string(),
  HEALTH_SECRET: v.string(),
  ADMIN_APPROVAL_CODE: v.optional(v.string()),
  DEV_MAILBOX_TOKEN: v.optional(v.string()),
  SITE_INDEXABLE: v.optional(v.string()),
  SITE_ORIGIN: v.optional(v.string()),
});

/** Each rate-limit binding's top-level window from `wrangler.jsonc`'s `ratelimits`; an environment may set its own `limit`, never its `period`. */
export const RATELIMITS = {
  AUTH_LIMITER: { limit: 10, period: 60 },
  FRONT_LIMITER: { limit: 60, period: 60 },
  ADMIN_LIMITER: { limit: 30, period: 60 },
} as const;

declare module "@y-core/forge/config" {
  interface DeclaredEnv extends Env {}
}
