import type { AppContext } from "@y-core/forge/context";
import { getNonce } from "@y-core/forge/security";
import { resolveNavState } from "@y-core/forge/ui/chrome";

import type { AppConfig, AppEnv, AppPrimaryNav, RenderContext } from "./types";

/** Materializes per-request values into a typed `ctx`, taking config explicitly rather than off the context. */
export async function renderContext(c: AppContext<AppEnv>, config: AppConfig, primaryNav: AppPrimaryNav): Promise<RenderContext> {
  return { nav: await resolveNavState(primaryNav, c), baseUrl: config.site.url.origin, nonce: getNonce(c) };
}
