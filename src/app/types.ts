import type { Forge, MiddlewareCsrfPolicy } from "@y-core/forge/app";
import type { AppContext } from "@y-core/forge/context";
import type { LogChannel, Logger } from "@y-core/forge/logging";
import type { SecurityHeadersOptions } from "@y-core/forge/security";
import type { MailTransport, SendEmailBinding } from "@y-core/forge/services/mail";
import type { NavContribution, NavState } from "@y-core/forge/ui/chrome";

import type { Env } from "./env.schema";

/** Names each link by a key of `K`. @public */
export type AppNavContribution<K extends string> = NavContribution<K, AppContext<AppEnv>, NavState>;

/** Targets whose tokens bind no session, and paths the slice neither mints nor verifies on. @public */
export type AppCsrfScope = Pick<MiddlewareCsrfPolicy, "unboundPaths" | "exclude">;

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
  /** Links to the routes `mount` registers. */
  nav?: AppNavContribution<string> | undefined;
}
