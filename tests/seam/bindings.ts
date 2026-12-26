import type { RateLimit } from "@y-core/forge/security";
import { createFakeAssetsFetcher, createFakeAuthD1, createFakeRateLimit } from "@y-core/forge/testing";

import { RATELIMITS } from "../../src/app/env.schema";
import type { AppEnv } from "../../src/app/types";
import { createConfigEnv } from "../env";

export const SITE_ORIGIN = "https://example.com";

export const CLIENT_IP = "203.0.113.7";

/** Fresh per call, so no spec reads another's store. */
export function createMinimumEnv(overrides: Parameters<typeof createConfigEnv>[0] = {}): AppEnv {
  return createConfigEnv({ ASSETS: createFakeAssetsFetcher({}), SITE_ORIGIN, ...overrides });
}

type LimiterName = keyof typeof RATELIMITS;

function createLimiter(name: LimiterName): RateLimit {
  // A fixed clock, so no test straddles a window's end.
  return createFakeRateLimit({ ...RATELIMITS[name], now: () => 0 });
}

/** Fresh per call, each allowing its `wrangler.jsonc` limit per key. */
export function createLimiters(): Record<LimiterName, RateLimit> {
  return {
    AUTH_LIMITER: createLimiter("AUTH_LIMITER"),
    FRONT_LIMITER: createLimiter("FRONT_LIMITER"),
    ADMIN_LIMITER: createLimiter("ADMIN_LIMITER"),
  };
}

/** Its auth database holds no account. */
export function createAuthEnv(): AppEnv {
  return createMinimumEnv({ ...createLimiters(), DB: createFakeAuthD1([]) });
}

/** Fails every statement that names `table`, and answers the rest with no rows. */
export function createFakeFailingD1(table: string) {
  return createFakeAuthD1([], { failOn: (sql) => (sql.includes(table) ? new Error("D1 is unreachable") : null) });
}
