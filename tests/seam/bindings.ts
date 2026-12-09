import type { RateLimit } from "@y-core/forge/security";
import { createFakeAssetsFetcher, createFakeAuthD1 } from "@y-core/forge/testing";

import { RATELIMITS } from "../../src/app/env.schema";
import type { AppEnv } from "../../src/app/types";
import { CONFIG_ENV } from "../env";

/** The origin the minimum env names, which the specs drive and send as `Origin`. */
export const SITE_ORIGIN = "https://example.com";

/** The client address every auth spec sends as `CF-Connecting-IP`, from the documentation range. */
export const CLIENT_IP = "203.0.113.7";

/** The smallest env the app boots on, fresh per call so no spec reads another's store, with assets that serve no path. */
export function createMinimumEnv(): AppEnv {
  return { ASSETS: createFakeAssetsFetcher({}), SITE_ORIGIN, ...CONFIG_ENV } as unknown as AppEnv;
}

type LimiterName = keyof typeof RATELIMITS;

// Counts per key across the whole spec, standing for one window that never rolls over.
function createCountingLimiter(name: LimiterName): RateLimit {
  const counts = new Map<string, number>();
  return {
    limit({ key }) {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return Promise.resolve({ success: count <= RATELIMITS[name].limit });
    },
  };
}

/** One fresh counting limiter per declared rate-limit binding, each allowing its `wrangler.jsonc` window's limit per key. */
export function createLimiters(): Record<LimiterName, RateLimit> {
  return {
    AUTH_LIMITER: createCountingLimiter("AUTH_LIMITER"),
    FRONT_LIMITER: createCountingLimiter("FRONT_LIMITER"),
    ADMIN_LIMITER: createCountingLimiter("ADMIN_LIMITER"),
  };
}

/** The minimum env with every limiter bound and an auth database holding no account, which the auth host's routes need. */
export function createAuthEnv(): AppEnv {
  return { ...createMinimumEnv(), ...createLimiters(), DB: createFakeAuthD1([]) } as unknown as AppEnv;
}
