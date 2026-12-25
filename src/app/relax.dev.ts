import { isDevBuildArmed, whenArmed } from "@y-core/forge/relax";
import { createDevMailbox, createLoggingMailTransport, registerDevMailbox } from "@y-core/forge/services/mail/dev";

import { configStore } from "./config";
// warden-allow code-rules-import-alias — this module exports its own `devWiring`
import { devWiring as strictDevWiring } from "./relax.strict";
import type { DevWiring } from "./types";

// Deterministic per Wrangler version, so it drifts only on a major upgrade: regenerate it from the
// browser console's CSP violation report, which suggests the `sha256-…` to paste here.
const WRANGLER_LIVE_RELOAD_HASH = "'sha256-g5a3SrOYIecCloZ8S7M4xdT1pbYi6e7mjHrmwphRxfE='";

export function createDevWiring(): DevWiring {
  const mailbox = createDevMailbox();
  return {
    csp: { scriptSrc: [WRANGLER_LIVE_RELOAD_HASH] },
    mail: (_config, logger) => mailbox.transport(createLoggingMailTransport({ logger })),
    passkeyRpId: (c) => configStore.get(c.env).site.url.hostname,
    mount: (app) => registerDevMailbox(app, mailbox, { token: (c) => configStore.get(c.env).security.devMailboxToken }),
  };
}

export const devWiring: typeof strictDevWiring = whenArmed(isDevBuildArmed, createDevWiring, strictDevWiring);
