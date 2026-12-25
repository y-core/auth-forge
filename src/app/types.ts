import type { Forge, MiddlewareCsrfPolicy } from "@y-core/forge/app";
// warden-allow code-rules-import-alias — this module exports its own `AppContext`
import type { AppContext as ForgeAppContext } from "@y-core/forge/context";
import type { LogChannel, Logger } from "@y-core/forge/logging";
import type { SecurityHeadersOptions } from "@y-core/forge/security";
import type { MailChannelsConfig, MailTransport } from "@y-core/forge/services/mail";
import type { NavContribution, NavState, PrimaryNav } from "@y-core/forge/ui/chrome";
import type { v } from "@y-core/forge/validation";

import type { AppConfigSchema } from "./config";
import type { Env } from "./env.schema";

/** @public */
export type AppConfig = v.InferOutput<typeof AppConfigSchema>;

/** @public */
export type AppPrimaryNav = PrimaryNav<ForgeAppContext<AppEnv>, NavState>;

/** Names each link by a key of `K`. @public */
export type AppNavContribution<K extends string> = NavContribution<K, ForgeAppContext<AppEnv>, NavState>;

/** @public */
export interface RenderContext {
  baseUrl?: string | undefined;
  nonce: string;
  nav: NavState;
}

/** Targets whose tokens bind no session, and paths the slice neither mints nor verifies on. @public */
export type AppCsrfScope = Pick<MiddlewareCsrfPolicy, "unboundPaths" | "exclude">;

/** @public */
export type AppEnv = Env;

/** @public */
export type AppLogChannels = (env: AppEnv) => LogChannel[];

/** @public */
export type AppContext = ForgeAppContext<AppEnv, Record<string, string>, AppConfig>;

/** What `#app/relax` supplies, which every build but `forge cf dev` resolves to the strict wiring. @public */
export interface DevWiring {
  csp: Partial<SecurityHeadersOptions>;
  mail: (config: MailChannelsConfig, logger: Logger) => MailTransport;
  passkeyRpId: (c: ForgeAppContext<AppEnv>) => string;
  /** Runs ahead of the asset catch-all. */
  mount?: ((app: Forge<AppEnv>) => void) | undefined;
  /** Links to the routes `mount` registers. */
  nav?: AppNavContribution<string> | undefined;
}
