import type { Forge } from "@y-core/forge/app";
import type { AppContext } from "@y-core/forge/context";
import type { LogChannel, Logger } from "@y-core/forge/logging";
import type { SecurityHeadersOptions } from "@y-core/forge/security";
import type { MailTransport, SendEmailBinding } from "@y-core/forge/services/mail";

import type { Env } from "./env.schema";

/** `EMAIL` takes forge's structured message, which the generated `SendEmail` type's raw-MIME overload refuses. @public */
export type AppEnv = Omit<Env, "EMAIL"> & { EMAIL: SendEmailBinding };

/** @public */
export type AppLogChannels = (env: AppEnv) => LogChannel[];

/** What `#app/relax` supplies, which every build but `forge cf dev` resolves to the strict wiring. @public */
export interface DevWiring {
  csp: Partial<SecurityHeadersOptions>;
  mail: (c: AppContext<AppEnv>, logger: Logger) => MailTransport;
  passkeyRpId: (c: AppContext<AppEnv>) => string;
  /** Runs ahead of the asset catch-all. */
  mount?: ((app: Forge<AppEnv>) => void) | undefined;
}
