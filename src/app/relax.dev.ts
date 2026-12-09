import { isDevBuildArmed, whenArmed } from "@y-core/forge/relax";

import { devWiring as strictDevWiring } from "./relax.strict";
import type { DevWiring } from "./types";

// Deterministic per Wrangler version, so it drifts only on a major upgrade: regenerate it from the
// browser console's CSP violation report, which suggests the `sha256-…` to paste here.
const WRANGLER_LIVE_RELOAD_HASH = "'sha256-g5a3SrOYIecCloZ8S7M4xdT1pbYi6e7mjHrmwphRxfE='";

/** The wiring an armed build answers with: the live-reload hash. */
export function createDevWiring(): DevWiring {
  return { csp: { scriptSrc: [WRANGLER_LIVE_RELOAD_HASH] } };
}

/** The wiring `forge cf dev` resolves `#app/relax` to, relaxed only in a build `isDevBuildArmed` accepts. */
export const devWiring: typeof strictDevWiring = whenArmed(isDevBuildArmed, createDevWiring, strictDevWiring);
