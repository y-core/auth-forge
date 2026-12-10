import { createMailChannelsTransport } from "@y-core/forge/services/mail";

import type { DevWiring } from "./types";

/** The wiring every build but `forge cf dev` resolves `#app/relax` to: the strict CSP, MailChannels delivery and the passkey RP ID `auth-forge.com`. */
export const devWiring = (): DevWiring => ({
  csp: {},
  mail: (config, logger) => createMailChannelsTransport(config, { logger }),
  passkeyRpId: () => "auth-forge.com",
});
