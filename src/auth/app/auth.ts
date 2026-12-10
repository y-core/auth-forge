import { CoreIcon } from "@assets";
import type { Forge, MiddlewareContribution } from "@y-core/forge/app";
import { AUTH_SECOND_FACTORS, createMailAuthNotifier, purgeAuthEphemera, purgeStaleTotpSecrets } from "@y-core/forge/auth";
import type { TotpSecretPurgeOptions } from "@y-core/forge/auth";
import {
  createAuthBackChannelService,
  createAuthClientGrantStore,
  createAuthClientStore,
  createAuthCodeStore,
  createAuthIssuerAdminGuards,
  createAuthIssuerGuards,
  createAuthIssuerJourney,
  registerAuthIssuer,
  registerAuthIssuerAdmin,
} from "@y-core/forge/auth/issuer";
import type { AuthBackChannelService, AuthIssuerAdminStores, AuthIssuerStores } from "@y-core/forge/auth/issuer";
import {
  createAuthGuards,
  createAuthPaths,
  createAuthRequestServices,
  defineApproval,
  listAuthEnrollmentPaths,
  registerAccount,
  registerAdmin,
  registerApproval,
  registerAuth,
  resolveAuth,
} from "@y-core/forge/auth/web";
import type { AuthRequestServicesResolver, AuthSecondFactorOffers, AuthTurnstileOptions, AuthWebOptions } from "@y-core/forge/auth/web";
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
import { accountMap, adminMap, APPROVAL_PATH, authMap, issuerAdminMap, issuerMap } from "./routes";

/** The auth host as the composition root mounts it: its chain contributions, its routes, the back channel's service and the scheduled purge. */
export interface AuthHost {
  /** The session, `resolveAuth` and every guard group, passed to `registerMiddleware` in this order. */
  readonly contributions: readonly MiddlewareContribution<AppEnv>[];
  /** Mounts the auth routes, the approval prompt, and the account, admin, issuer and issuer-admin routes, after the app's own. */
  readonly register: (app: Forge<AppEnv>) => void;
  readonly backChannel: AuthBackChannelService<AppEnv>;
  readonly services: AuthRequestServicesResolver<AppEnv>;
  /** Purges the auth rows lapsed at `at` and the stale authenticator-app secrets, throwing on any store failure. */
  readonly purge: (env: AppEnv, at: number) => Promise<void>;
}

const paths = { auth: createAuthPaths(authMap), account: createAuthPaths(accountMap), admin: createAuthPaths(adminMap) };
const turnstile: AuthTurnstileOptions<AppEnv> = {};

function secondFactorOffers(rpId: DevWiring["passkeyRpId"]): AuthSecondFactorOffers<AppEnv> {
  return {
    // Forge owes the offers in the order they are written, so the mandatory authenticator app comes first.
    "totp-app": { issuer: (c) => configStore.get(c.env).site.name, requirement: "mandatory" },
    passkey: {
      rpId,
      rpName: (c) => configStore.get(c.env).site.name,
      origin: (c) => configStore.get(c.env).site.url.origin,
      requirement: "optional",
    },
  };
}

function listOfferedFactors(offers: AuthSecondFactorOffers<AppEnv>): TotpSecretPurgeOptions["factors"] {
  // The scheduled handler has no request to build factor services from, so the purge reads the kinds off these offers.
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

/** Builds the auth host over the build's mail transport and passkey RP ID, logging to `logChannels` and mailing links to `confirmPath`. */
export function createAuthHost(wiring: Pick<DevWiring, "mail" | "passkeyRpId">, logChannels: AppLogChannels, confirmPath: string): AuthHost {
  const offers = secondFactorOffers(wiring.passkeyRpId);
  const resolveServices = createAuthRequestServices<AppEnv>({
    auth: { ring: resolveAuthRing },
    db: (c) => createD1Client(c.env.DB),
    notifier: (c) => {
      const config = configStore.get(c.env);
      const logger = createLogger("auth", { channels: logChannels(c.env) });
      return createMailAuthNotifier(wiring.mail({ ...config.mail, senderName: config.site.name }, logger), { logger });
    },
    defer: (c) => (work) => c.executionCtx.waitUntil(work),
    confirmUrl: (c, token) => `${configStore.get(c.env).site.url.origin}${confirmPath}?token=${encodeURIComponent(token)}`,
    unlockUrl: (c, token) => `${configStore.get(c.env).site.url.origin}${paths.auth.unlock({ token })}`,
    secondFactors: offers,
  });
  const options: AuthWebOptions<AppEnv> = {
    resolveServices,
    paths,
    icon: CoreIcon,
    settledPath: paths.account.factors(),
    turnstile,
    journey: createAuthIssuerJourney<AppEnv>({ routes: issuerMap, stores: issuerStores }),
  };
  const identity = { services: resolveServices, signinPath: paths.auth.signin() };
  const enrollment = {
    factors: async (c: AppContext<AppEnv>) => (await resolveServices(c)).factors,
    enrollmentPaths: listAuthEnrollmentPaths(paths.auth),
    stepUpPath: paths.auth.verify.show(),
    settledPath: paths.account.factors(),
  };
  const approval = defineApproval<AppEnv>({
    path: APPROVAL_PATH,
    code: (c) => configStore.get(c.env).security.approvalCode,
    origin: originPolicy,
    rateLimit: authLimit,
    ring: resolveCsrfRing,
    turnstile,
    icon: CoreIcon,
  });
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
      approval,
    }),
    approval.contribution,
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
      registerApproval(app, approval);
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
