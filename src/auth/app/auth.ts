import { CoreIcon } from "@assets";
import type { Forge, MiddlewareContribution } from "@y-core/forge/app";
import { AUTH_SECOND_FACTORS, purgeAuthEphemera, purgeStaleTotpSecrets } from "@y-core/forge/auth";
import type { AuthSecondFactorRequirement, TotpSecretPurgeOptions } from "@y-core/forge/auth";
import {
  createAuthBackChannelService,
  createAuthClientGrantStore,
  createAuthClientStore,
  createAuthCodeStore,
  createAuthIssuerAdminGuards,
  createAuthIssuerGuards,
  defineAuthIssuerAdminRoutes,
  defineAuthIssuerRoutes,
  registerAuthIssuer,
  registerAuthIssuerAdmin,
} from "@y-core/forge/auth/issuer";
import type { AuthBackChannelService, AuthIssuerAdminStores, AuthIssuerStores } from "@y-core/forge/auth/issuer";
import {
  createAuthGuards,
  createAuthPaths,
  createAuthRequestServices,
  defineAccountRoutes,
  defineAdminRoutes,
  defineAuthRoutes,
  listAuthEnrollmentPaths,
  registerAccount,
  registerAdmin,
  registerAuth,
  resolveAuth,
} from "@y-core/forge/auth/web";
import type { AuthRequestServicesResolver, AuthSecondFactorOffers, AuthWebOptions } from "@y-core/forge/auth/web";
import type { AppContext } from "@y-core/forge/context";
import { createLogger } from "@y-core/forge/logging";
import { createAnonymousSession } from "@y-core/forge/session";
import { createD1Client } from "@y-core/forge/storage/db";

import {
  adminLimit,
  authLimit,
  configStore,
  frontLimit,
  originPolicy,
  resolveAuthRing,
  resolveCsrfRing,
  TOTP_SECRET_IDLE_MS,
} from "../../app/config";
import type { AppEnv, AppLogChannels, DevWiring } from "../../app/types";
import { createAuthNotifier } from "../../notify/services/auth-notifier";

/** The auth host as the composition root mounts it: its chain contributions, its routes, the back channel's service and the scheduled purge. */
export interface AuthHost {
  /** The session, `resolveAuth` and every guard group, passed to `registerMiddleware` in this order. */
  readonly contributions: readonly MiddlewareContribution<AppEnv>[];
  /** Mounts the auth, account, admin, issuer and issuer-admin routes, after the app's own. */
  readonly register: (app: Forge<AppEnv>) => void;
  readonly backChannel: AuthBackChannelService<AppEnv>;
  readonly services: AuthRequestServicesResolver<AppEnv>;
  /** Purges the auth rows lapsed at `at` and the stale authenticator-app secrets, throwing on any store failure. */
  readonly purge: (env: AppEnv, at: number) => Promise<void>;
}

const authMap = defineAuthRoutes("/auth");
const accountMap = defineAccountRoutes("/account");
const adminMap = defineAdminRoutes("/admin");
const issuerMap = defineAuthIssuerRoutes("/");
const issuerAdminMap = defineAuthIssuerAdminRoutes("/admin");
const paths = { auth: createAuthPaths(authMap), account: createAuthPaths(accountMap), admin: createAuthPaths(adminMap) };

// The authenticator app comes first: forge owes the offers in the order they are written.
function secondFactorOffers(passkey: AuthSecondFactorRequirement | null): AuthSecondFactorOffers<AppEnv> {
  return {
    "totp-app": { issuer: (c) => configStore.get(c.env).site.name, requirement: "mandatory" },
    ...(passkey === null
      ? {}
      : {
          passkey: {
            rpId: (c) => configStore.get(c.env).site.url.hostname,
            rpName: (c) => configStore.get(c.env).site.name,
            origin: (c) => configStore.get(c.env).site.url.origin,
            requirement: passkey,
          },
        }),
  };
}

// The scheduled handler has no request to build factor services from, so the purge reads the kinds off the request-time offers.
function listOfferedFactors(offers: AuthSecondFactorOffers<AppEnv>): TotpSecretPurgeOptions["factors"] {
  const offered = AUTH_SECOND_FACTORS.filter((kind) => offers[kind] !== undefined);
  return { offered, mandatory: offered.filter((kind) => offers[kind]?.requirement === "mandatory") };
}

function createAuthPurge(offers: AuthSecondFactorOffers<AppEnv>, logChannels: AppLogChannels): AuthHost["purge"] {
  const factors = listOfferedFactors(offers);
  return async (env, at) => {
    const db = createD1Client(env.DB);
    const logger = createLogger("auth", { channels: logChannels(env) });
    const ephemera = await purgeAuthEphemera(db, at);
    if (!ephemera.ok) throw ephemera.error;
    logger.info("auth.purge.ephemera", { ...ephemera.data });
    const secrets = await purgeStaleTotpSecrets(db, at, { keys: await resolveAuthRing(env), idleForMs: TOTP_SECRET_IDLE_MS, factors });
    if (!secrets.ok) throw secrets.error;
    logger.info("auth.purge.totp", { ...secrets.data });
    await logger.flush();
  };
}

function issuerStores(c: AppContext<AppEnv>): AuthIssuerStores & AuthIssuerAdminStores {
  const db = createD1Client(c.env.DB);
  return { clients: createAuthClientStore(db), grants: createAuthClientGrantStore(db), codes: createAuthCodeStore(db) };
}

/** Builds the auth host over the build's mail transport and passkey offer, logging to `logChannels` and mailing links to `confirmPath`. */
export function createAuthHost(wiring: Pick<DevWiring, "mail" | "passkey">, logChannels: AppLogChannels, confirmPath: string): AuthHost {
  const offers = secondFactorOffers(wiring.passkey);
  const resolveServices = createAuthRequestServices<AppEnv>({
    auth: { ring: resolveAuthRing },
    db: (c) => createD1Client(c.env.DB),
    notifier: (c) => {
      const channels = logChannels(c.env);
      return createAuthNotifier(wiring.mail(channels, configStore.get(c.env).mail), channels);
    },
    defer: (c) => (work) => c.executionCtx.waitUntil(work),
    confirmUrl: (c, token) => `${configStore.get(c.env).site.url.origin}${confirmPath}?token=${encodeURIComponent(token)}`,
    unlockUrl: (c, token) => `${configStore.get(c.env).site.url.origin}${paths.auth.unlock({ token })}`,
    secondFactors: offers,
  });
  const options: AuthWebOptions<AppEnv> = { resolveServices, paths, icon: CoreIcon, settledPath: paths.account.factors(), turnstile: {} };
  const identity = { services: resolveServices, signinPath: paths.auth.signin() };
  const enrollment = {
    factors: async (c: AppContext<AppEnv>) => (await resolveServices(c)).factors,
    enrollmentPaths: listAuthEnrollmentPaths(paths.auth),
    stepUpPath: paths.auth.verify.show(),
    settledPath: paths.account.factors(),
  };
  const contributions: readonly MiddlewareContribution<AppEnv>[] = [
    {
      session: createAnonymousSession<AppEnv>({ ring: resolveCsrfRing, storage: "cookie" }),
      globals: [resolveAuth<AppEnv>({ services: resolveServices })],
    },
    createAuthGuards<AppEnv>({
      routes: { auth: authMap, account: accountMap, admin: adminMap },
      auth: identity,
      enrollment,
      web: options,
      origin: originPolicy,
      rateLimit: { auth: authLimit, account: frontLimit, admin: adminLimit },
    }),
    createAuthIssuerGuards<AppEnv>({ routes: issuerMap, auth: identity, enrollment, web: options, origin: originPolicy, rateLimit: frontLimit }),
    createAuthIssuerAdminGuards<AppEnv>({
      routes: issuerAdminMap,
      auth: identity,
      enrollment,
      web: options,
      origin: originPolicy,
      rateLimit: adminLimit,
    }),
  ];
  return {
    contributions,
    register: (app) => {
      registerAuth(app, authMap, options);
      registerAccount(app, accountMap, options);
      registerAdmin(app, adminMap, options);
      registerAuthIssuer(app, issuerMap, { auth: options, stores: issuerStores });
      registerAuthIssuerAdmin(app, issuerAdminMap, { auth: options, stores: issuerStores });
    },
    backChannel: createAuthBackChannelService<AppEnv>({ db: (env) => createD1Client(env.DB), services: resolveServices }),
    services: resolveServices,
    purge: createAuthPurge(offers, logChannels),
  };
}
