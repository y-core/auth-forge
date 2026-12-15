import { applyMiddlewareChain, Forge } from "@y-core/forge/app";
import type { MiddlewareContribution } from "@y-core/forge/app";
import { authGrantCtx, createAuthRelying, defineAuthRelyingRoutes } from "@y-core/forge/auth/relying";
import type { AuthBackChannelBinding, AuthRelyingKit } from "@y-core/forge/auth/relying";
import { AuthSignout, authCtx } from "@y-core/forge/auth/web";
import { createConfig } from "@y-core/forge/config";
import { importKeyRing } from "@y-core/forge/crypto/keyring";
import type { KeyRingResolver } from "@y-core/forge/crypto/keyring";
import { issueCsrfToken } from "@y-core/forge/form";
import { renderPage } from "@y-core/forge/render/jsx";
import { get, route } from "@y-core/forge/router";
import type { RateLimit } from "@y-core/forge/security";
import { createAnonymousSession } from "@y-core/forge/session";
import { createD1Client } from "@y-core/forge/storage/db";
import type { D1DatabaseLike } from "@y-core/forge/storage/db";
import { v } from "@y-core/forge/validation";

import { secrets } from "./secrets";

/** The bindings `wrangler.jsonc` declares; `AUTH` is the service binding to auth-forge's `AuthBackChannel`, not the generated `Fetcher`. */
export interface RelyingEnv extends Record<string, unknown> {
  readonly DB: D1DatabaseLike;
  readonly AUTH: AuthBackChannelBinding;
  readonly LIMITER: RateLimit;
  readonly APP_KEY_A: string;
  readonly APP_KEY_B: string;
  readonly APP_KEY_ACTIVE: "A" | "B";
  readonly AUTH_CLIENT_SECRET: string;
  readonly AUTH_CLIENT_ID: string;
  /** Auth-forge's public origin, where a sign-in is sent and the `iss` every callback carries. */
  readonly AUTH_ISSUER: string;
}

const RATELIMITS = { LIMITER: { limit: 1000, period: 60 } } as const;
const limiterContribution: MiddlewareContribution<RelyingEnv> = {
  bindings: [{ name: "LIMITER", methods: ["limit"], label: "a rate-limit binding" }],
};

const appKey = secrets.secret("APP_KEY");
const clientSecret = secrets.secret("AUTH_CLIENT_SECRET");
const config = createConfig({ appKey, clientSecret }, v.object({ appKey: appKey.schema, clientSecret: clientSecret.schema }));
const appRing: KeyRingResolver<RelyingEnv> = (env) => importKeyRing(config.get(env).appKey);

const authRoutes = defineAuthRelyingRoutes("/auth");

/** The fixture's own pages: a public landing, which a sign-out returns to, one page that owes sign-in, and the sign-out form behind it. */
export const pages = route("/", { home: get("/"), private: get("/private"), account: get("/account") });

function createRelyingKit(env: RelyingEnv): AuthRelyingKit<RelyingEnv> {
  return createAuthRelying<RelyingEnv>({
    issuer: env.AUTH_ISSUER,
    clientId: env.AUTH_CLIENT_ID,
    binding: (bindings) => bindings.AUTH,
    clientSecret: (bindings) => config.get(bindings).clientSecret,
    routes: authRoutes,
    origin: { allowedOrigins: (c) => [c.url.origin] },
    rateLimit: { binding: "LIMITER" },
    deletions: {
      db: (bindings) => createD1Client(bindings.DB),
      // The fixture keeps no rows of its own per user, so a deleted account leaves nothing here to remove.
      onDeletions: () => undefined,
    },
  });
}

/** Pulls auth-forge's deletion feed once, as a relying app's cron does. */
export function syncRelyingDeletions(env: RelyingEnv) {
  return createRelyingKit(env).scheduled(env);
}

/** A minimal relying app on `createAuthRelying`: the sign-in routes under `/auth`, `/` for anyone, and `/private` and `/account` for a user auth-forge granted. */
export function createRelyingApp(env: RelyingEnv): Forge<RelyingEnv> {
  const relying = createRelyingKit(env);
  const app = new Forge<RelyingEnv>();
  applyMiddlewareChain<RelyingEnv>(app, {
    securityHeaders: {},
    trustCfHeaders: true,
    rateLimits: RATELIMITS,
    // Auth-forge holds what can be revoked, so the fixture's session cookie carries only its own token.
    session: createAnonymousSession<RelyingEnv>({ ring: appRing, storage: "cookie" }),
    csrf: { ring: appRing, subject: "session" },
    contributions: [limiterContribution, relying.contribution],
  });
  relying.register(app);

  app.map(pages.home, () => new Response("Signed out."));
  app.map(pages.private, {
    middleware: [relying.requireSignedIn()],
    handler: (context) => Response.json({ userId: authCtx.get(context).userId, role: authGrantCtx.get(context).role }),
  });
  app.map(pages.account, {
    middleware: [relying.requireSignedIn()],
    handler: async (context) => {
      const signout = authRoutes.signout.href();
      return renderPage(AuthSignout({ action: signout, csrfToken: await issueCsrfToken(context, signout), label: "Sign out everywhere" }));
    },
  });
  return app;
}
