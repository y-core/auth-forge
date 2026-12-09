import { CoreIcon } from "@assets";
import type { Forge, MiddlewareContribution } from "@y-core/forge/app";
import type { AuthSecondFactorRequirement } from "@y-core/forge/auth";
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
import { createAnonymousSession } from "@y-core/forge/session";
import { createD1Client } from "@y-core/forge/storage/db";

import { adminLimit, authLimit, configStore, frontLimit, originPolicy, resolveAuthRing, resolveCsrfRing } from "../../app/config";
import type { AppEnv, AppLogChannels, DevWiring } from "../../app/types";
import { createAuthNotifier } from "../../notify/services/auth-notifier";

/** The auth host as the composition root mounts it: its chain contributions, its routes and the back channel's service. */
export interface AuthHost {
  /** The session, `resolveAuth` and every guard group, passed to `registerMiddleware` in this order. */
  readonly contributions: readonly MiddlewareContribution<AppEnv>[];
  /** Mounts the auth, account, admin, issuer and issuer-admin routes, after the app's own. */
  readonly register: (app: Forge<AppEnv>) => void;
  readonly backChannel: AuthBackChannelService<AppEnv>;
  readonly services: AuthRequestServicesResolver<AppEnv>;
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

function issuerStores(c: AppContext<AppEnv>): AuthIssuerStores & AuthIssuerAdminStores {
  const db = createD1Client(c.env.DB);
  return { clients: createAuthClientStore(db), grants: createAuthClientGrantStore(db), codes: createAuthCodeStore(db) };
}

/** Builds the auth host over the build's mail transport and passkey offer, logging to `logChannels` and mailing links to `confirmPath`. */
export function createAuthHost(wiring: Pick<DevWiring, "mail" | "passkey">, logChannels: AppLogChannels, confirmPath: string): AuthHost {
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
    secondFactors: secondFactorOffers(wiring.passkey),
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
  };
}
