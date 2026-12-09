import type { Forge, MiddlewareCsrfPolicy } from "@y-core/forge/app";
import type { AuthSecondFactorRequirement } from "@y-core/forge/auth";
import type { AppContext as ForgeAppContext } from "@y-core/forge/context";
import type { LogChannel } from "@y-core/forge/logging";
import type { SecurityHeadersOptions } from "@y-core/forge/security";
import type { NavContribution, NavState, PrimaryNav } from "@y-core/forge/ui/chrome";
import type { v } from "@y-core/forge/validation";

import type { MailTransportFactory } from "../notify/services/mail";
import type { AppConfigSchema } from "./config";
import type { Env } from "./env.schema";

/** This deployment's validated configuration, as every handler and guard reads it. @public */
export type AppConfig = v.InferOutput<typeof AppConfigSchema>;

/** This app's primary navbar, whose contributions resolve their viewer state against the request. @public */
export type AppPrimaryNav = PrimaryNav<ForgeAppContext<AppEnv>, NavState>;

/** One slice's entries on this app's navbar, naming each link by a key of `K`. @public */
export type AppNavContribution<K extends string> = NavContribution<K, ForgeAppContext<AppEnv>, NavState>;

/** The per-request presentation values a view is rendered against. @public */
export interface RenderContext {
  baseUrl?: string | undefined;
  nonce: string;
  /** What the shared navbar shows this request's viewer. */
  nav: NavState;
}

/** What one slice adds to the app's CSRF policy: targets whose tokens bind no session, and paths it neither mints nor verifies on. @public */
export type AppCsrfScope = Pick<MiddlewareCsrfPolicy, "unboundPaths" | "exclude">;

/** This Worker's bindings, as declared in `wrangler.jsonc`. @public */
export type AppEnv = Env;

/** The channels every logger this app builds writes to, chosen per env. @public */
export type AppLogChannels = (env: AppEnv) => LogChannel[];

/** The request context every controller, guard and view of this app receives. @public */
export type AppContext = ForgeAppContext<AppEnv, Record<string, string>, AppConfig>;

/** What `#app/relax` supplies the app, which every build but `forge cf dev` resolves to the strict wiring. @public */
export interface DevWiring {
  csp: Partial<SecurityHeadersOptions>;
  /** Builds the transport every mail this app sends goes through. */
  mail: MailTransportFactory;
  /** What the passkey second factor is offered at, or `null` to offer the authenticator app alone. */
  passkey: AuthSecondFactorRequirement | null;
  /** Registers dev-only routes, ahead of the asset catch-all. */
  mount?: ((app: Forge<AppEnv>) => void) | undefined;
  /** The bar links to the routes `mount` registers. */
  nav?: AppNavContribution<string> | undefined;
}
