import { createFakeAssetsFetcher } from "@y-core/forge/testing";

import type { AppEnv } from "../../src/app/types";
import { CONFIG_ENV } from "../env";

/** The origin the minimum env names, which the specs drive and send as `Origin`. */
export const SITE_ORIGIN = "https://example.com";

/** The smallest env the app boots on, fresh per call so no spec reads another's store, with assets that serve no path. */
export function createMinimumEnv(): AppEnv {
  return { ASSETS: createFakeAssetsFetcher({}), SITE_ORIGIN, ...CONFIG_ENV } as unknown as AppEnv;
}
