import { createMailChannelsTransport } from "@y-core/forge/services/mail";

import type { DevWiring } from "./types";

export const devWiring = (): DevWiring => ({
  csp: {},
  mail: (config, logger) => createMailChannelsTransport(config, { logger }),
  passkeyRpId: () => "auth-forge.com",
});
