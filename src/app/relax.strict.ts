import { createCloudflareEmailTransport } from "@y-core/forge/services/mail";

import { configStore } from "./config";
import type { DevWiring } from "./types";

export const devWiring = (): DevWiring => ({
  csp: {},
  mail: (c, logger) => {
    const { mail, site } = configStore.get(c.env);
    return createCloudflareEmailTransport(
      // warden-allow apps-code-review-raw-env — `EMAIL` is a binding, not a secret or a scalar setting
      c.env.EMAIL,
      { from: { email: mail.from, name: site.name } },
      { logger, waitUntil: (sending) => c.executionCtx.waitUntil(sending) },
    );
  },
  passkeyRpId: () => "auth-forge.com",
});
