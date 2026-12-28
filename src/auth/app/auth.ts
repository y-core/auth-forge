import { CoreIcon } from "@assets";
import { isUnderMaintenance } from "@y-core/forge/app";
import type { Forge, HealthCheckFn, MiddlewareContribution } from "@y-core/forge/app";
import { AuthStoreError, createMailAuthNotifier, purgeAuthEphemera, purgeStaleTotpSecrets } from "@y-core/forge/auth";
import type { AuthBackChannelResult } from "@y-core/forge/auth";
import {
  createAuthBackChannelService,
  createAuthClientEventStore,
  createAuthClientGrantStore,
  createAuthClientInvitationStore,
  createAuthClientStore,
  createAuthCodeStore,
  createAuthIssuerAdminGuards,
  createAuthIssuerConsole,
  createAuthIssuerConsoleStore,
  createAuthIssuerGuards,
  createAuthIssuerJourney,
  createAuthUserTombstoneStore,
  purgeAuthClientEvents,
  purgeAuthClientInvitations,
  registerAuthIssuer,
  registerAuthIssuerAdmin,
} from "@y-core/forge/auth/issuer";
import type { AuthBackChannelCall, AuthBackChannelService, AuthIssuerAdminStores, AuthIssuerStores } from "@y-core/forge/auth/issuer";
import {
  createAuthGuards,
  createAuthPaths,
  createAuthRequestServices,
  defineApproval,
  listAuthEnrollmentPaths,
  listAuthSecondFactorKinds,
  registerAccount,
  registerAdmin,
  registerApproval,
  registerAuth,
  resolveAuth,
} from "@y-core/forge/auth/web";
import type { AuthBrand, AuthSecondFactorOffers, AuthWebOptions } from "@y-core/forge/auth/web";
import { getAppContext } from "@y-core/forge/context";
import type { AppContext } from "@y-core/forge/context";
import { err } from "@y-core/forge/result";
import { createAnonymousSession } from "@y-core/forge/session";
import { createD1Client, createSchemaHealthCheck, sql } from "@y-core/forge/storage/db";
import type { D1Client } from "@y-core/forge/storage/db";

import {
  adminLimit,
  appConfig,
  authLimit,
  configStore,
  frontLimit,
  originPolicy,
  resolveAuthRing,
  resolveCsrfRing,
  SLOW_QUERY_MS,
  TOTP_SECRET_IDLE_MS,
} from "../../app/config";
import type { AppEnv, AppLogChannels, DevWiring } from "../../app/types";
import { createAuthLogger } from "./logger";
import { accountMap, adminMap, APPROVAL_PATH, authMap, issuerAdminMap, issuerMap } from "./routes";

export interface AuthHost {
  /** Passed to `registerMiddleware` in this order. */
  readonly contributions: readonly MiddlewareContribution<AppEnv>[];
  /** Runs after the app's own routes are mapped. */
  readonly register: (app: Forge<AppEnv>) => void;
  readonly backChannel: AuthBackChannelService<AppEnv>;
  readonly healthChecks: Readonly<Record<"db" | "schema", HealthCheckFn<AppEnv>>>;
  /** Runs every stage whichever fails, then throws what failed. `at` is epoch milliseconds. */
  readonly purge: (env: AppEnv, at: number) => Promise<void>;
}

const paths = { auth: createAuthPaths(authMap), account: createAuthPaths(accountMap), admin: createAuthPaths(adminMap) };
const brand: AuthBrand = { name: appConfig.site.name };

type OpenDb = (env: AppEnv) => D1Client;

function createDbOpener(logChannels: AppLogChannels): OpenDb {
  return (env) =>
    // warden-allow apps-code-review-raw-env — `DB` is a binding, not a secret or a scalar setting
    createD1Client(env.DB, {
      slowQueryMs: SLOW_QUERY_MS,
      // Below `warn` the client logs every query it runs.
      logger: createAuthLogger(logChannels, env, { minLevel: "warn" }),
    });
}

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

function createAuthPurge(offers: AuthSecondFactorOffers<AppEnv>, openDb: OpenDb, logChannels: AppLogChannels): AuthHost["purge"] {
  const factors = listAuthSecondFactorKinds(offers);
  return async (env, at) => {
    const db = openDb(env);
    const logger = createAuthLogger(logChannels, env);
    const stages = {
      "auth.purge.ephemera": () => purgeAuthEphemera(db, at),
      "auth.purge.totp": async () => purgeStaleTotpSecrets(db, at, { keys: await resolveAuthRing(env), idleForMs: TOTP_SECRET_IDLE_MS, factors }),
      "auth.purge.clientEvents": () => purgeAuthClientEvents(db, at),
      "auth.purge.invitations": () => purgeAuthClientInvitations(db, at),
    };
    const failures: { stage: string; error: unknown }[] = [];
    try {
      for (const [stage, run] of Object.entries(stages)) {
        try {
          const outcome = await run();
          if (!outcome.ok) throw outcome.error;
          logger.info(stage, { ...outcome.data });
        } catch (error) {
          failures.push({ stage, error });
          // Never the error itself: its cause may quote a row.
          const store = error instanceof AuthStoreError ? { operation: error.operation, reason: error.code } : {};
          logger.error("auth.purge.failed", { stage, type: error instanceof Error ? error.name : typeof error, ...store });
        }
      }
    } finally {
      await logger.flush();
    }
    if (failures.length > 1) {
      throw new AggregateError(
        failures.map(({ error }) => error),
        `failed: ${failures.map(({ stage }) => stage).join(", ")}`,
      );
    }
    for (const { error } of failures) throw error;
  };
}

function createAuthHealthChecks(openDb: OpenDb): AuthHost["healthChecks"] {
  return {
    // Reads a table, because `SELECT 1` and the schema check both pass on a database no migration has reached.
    db: async (c) => (await openDb(c.env).queryOne(sql`SELECT id FROM auth_users LIMIT 1`)).ok,
    // warden-allow apps-code-review-raw-env — `DB` is a binding, not a secret or a scalar setting
    schema: createSchemaHealthCheck<AppEnv>((c) => c.env.DB),
  };
}

function createIssuerStores(openDb: OpenDb) {
  return (c: AppContext<AppEnv>): AuthIssuerStores & Pick<AuthIssuerAdminStores, "clients" | "grants"> => {
    const db = openDb(c.env);
    return { clients: createAuthClientStore(db), grants: createAuthClientGrantStore(db), codes: createAuthCodeStore(db) };
  };
}

function closeUnderMaintenance(service: AuthBackChannelService<AppEnv>): AuthBackChannelService<AppEnv> {
  type Call<T> = (input: unknown, call: AuthBackChannelCall<AppEnv>) => Promise<AuthBackChannelResult<T>>;
  const gate =
    <T>(method: Call<T>): Call<T> =>
    async (input, call) =>
      isUnderMaintenance(call.env) ? err("unavailable") : method(input, call);
  return {
    token: gate((input, call) => service.token(input, call)),
    resolve: gate((input, call) => service.resolve(input, call)),
    revoke: gate((input, call) => service.revoke(input, call)),
    deletions: gate((input, call) => service.deletions(input, call)),
    userExists: gate((input, call) => service.userExists(input, call)),
  };
}

export function createAuthHost(wiring: Pick<DevWiring, "mail" | "passkeyRpId">, logChannels: AppLogChannels): AuthHost {
  const openDb = createDbOpener(logChannels);
  const issuerStores = createIssuerStores(openDb);
  const offers = secondFactorOffers(wiring.passkeyRpId);
  const resolveServices = createAuthRequestServices<AppEnv>({
    auth: { ring: resolveAuthRing },
    db: (c) => openDb(c.env),
    notifier: (c) => {
      const logger = createAuthLogger(logChannels, c.env);
      return createMailAuthNotifier(wiring.mail(c, logger), { logger });
    },
    defer: (c) => (work) => c.executionCtx.waitUntil(work),
    confirmUrl: (c, token) =>
      `${configStore.get(c.env).site.url.origin}${paths.account.emailChangeConfirm.show(null, { searchParams: { token } })}`,
    unlockUrl: (c, token) => `${configStore.get(c.env).site.url.origin}${paths.auth.unlock(null, { searchParams: { token } })}`,
    secondFactors: offers,
  });
  const consoleStore = (c: AppContext<AppEnv>) => createAuthIssuerConsoleStore(openDb(c.env), resolveServices);
  const issuerAdminStores = (c: AppContext<AppEnv>): AuthIssuerAdminStores => {
    const db = openDb(c.env);
    return {
      ...issuerStores(c),
      invitations: createAuthClientInvitationStore(db),
      events: createAuthClientEventStore(db),
      tombstones: createAuthUserTombstoneStore(db),
      console: consoleStore(c),
    };
  };
  const options: AuthWebOptions<AppEnv> = {
    resolveServices,
    paths,
    icon: CoreIcon,
    settledPath: paths.account.factors(),
    turnstile: {},
    journey: createAuthIssuerJourney<AppEnv>({ routes: issuerMap, stores: issuerStores, logger: (c) => createAuthLogger(logChannels, c.env) }),
    console: createAuthIssuerConsole<AppEnv>({ routes: issuerAdminMap, paths, store: consoleStore, icon: CoreIcon }),
    brand,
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
    turnstile: {},
    icon: CoreIcon,
    brand,
  });
  const resolveIdentity = resolveAuth<AppEnv>({ services: resolveServices });
  const contributions: readonly MiddlewareContribution<AppEnv>[] = [
    {
      session: createAnonymousSession<AppEnv>({ ring: resolveCsrfRing, storage: "cookie" }),
      // An open route runs the rest of the chain under maintenance, and resolving an identity reads D1.
      globals: [(context, next) => (isUnderMaintenance(getAppContext(context).env as AppEnv) ? next() : resolveIdentity(context, next))],
    },
    createAuthGuards<AppEnv>({
      routes: { auth: authMap, account: accountMap, admin: adminMap },
      auth: identity,
      enrollment,
      web: options,
      origin: originPolicy,
      rateLimit: { auth: authLimit, account: frontLimit, admin: adminLimit, "account.emailChangeConfirm": authLimit },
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
      registerAuthIssuer(app, issuerMap, { auth: options, stores: issuerStores, publicOrigin: (c) => configStore.get(c.env).site.url.origin });
      registerAuthIssuerAdmin(app, issuerAdminMap, { auth: options, stores: issuerAdminStores, icon: CoreIcon });
    },
    // The request gate never sees an RPC call, so the back channel closes here (`docs/AUTH_HOST.md` §10).
    backChannel: closeUnderMaintenance(
      createAuthBackChannelService<AppEnv>({ db: openDb, services: resolveServices, logger: (env) => createAuthLogger(logChannels, env) }),
    ),
    healthChecks: createAuthHealthChecks(openDb),
    purge: createAuthPurge(offers, openDb, logChannels),
  };
}
