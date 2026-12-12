import { assets } from "@assets";
import type { Forge } from "@y-core/forge/app";
import { applyAssets, createApp, createErrorPage, createHealthChecks, serveLiveness } from "@y-core/forge/app";
import { createAuthBackChannelEntrypoint } from "@y-core/forge/auth/issuer";
import { createConsoleChannel } from "@y-core/forge/logging";
import { createController } from "@y-core/forge/router";
import { mergeSecurityHeaders } from "@y-core/forge/security";
import type { SecurityHeadersOptions } from "@y-core/forge/security";
import { WorkerEntrypoint } from "cloudflare:workers";

import { devWiring } from "#app/relax";

import { configStore, monitorAccess, resolveCsrfRing, securityHeaders } from "./app/config";
import { registerMiddleware } from "./app/middleware";
import type { AppEnv, AppLogChannels } from "./app/types";
import { createAuthHost } from "./auth/app/auth";
import type { AuthHost } from "./auth/app/auth";
import { routes } from "./routes";
import { createDocumentShell } from "./views/shell";

const productionChannels: AppLogChannels = () => [createConsoleChannel()];

/** Builds the Forge app, the back channel's service and the scheduled purge against the given CSP, widened by whatever `#app/relax` resolves to, logging to `logChannels`. */
export function createWorker(security: SecurityHeadersOptions, logChannels: AppLogChannels = productionChannels) {
  const wiring = devWiring();
  const authHost = createAuthHost(wiring, logChannels);
  const health = createHealthChecks<AppEnv>([
    {
      // Resolving the `APP_KEY` ring proves both slots are set, distinct and importable, which every form post needs.
      csrf: async (c) => {
        await resolveCsrfRing(c.env);
        return true;
      },
    },
  ]);
  const app = createApp<AppEnv>({
    config: configStore,
    shell: createDocumentShell({ stylesheet: assets.path("css/main.css"), script: assets.path("js/main.js") }),
    onError: createErrorPage<AppEnv>({ stylesheetHref: assets.path("css/main.css"), homeHref: routes.health.href() }),
  });
  registerMiddleware(app, mergeSecurityHeaders(security, wiring.csp), logChannels, authHost.contributions);
  app.map(routes, createController(routes, { actions: { health: serveLiveness, healthDeep: health.handler({ access: monitorAccess }) } }));
  authHost.register(app);
  wiring.mount?.(app);
  applyAssets(app);
  return { app, backChannel: authHost.backChannel, purge: authHost.purge };
}

const worker = createWorker(securityHeaders);

/** The production app, exported by name so tests can reach `app.request` without the module wrapper. */
export const app = worker.app;

/** Wraps an app and the auth purge as the module a Wrangler entry point exports, the purge running on each cron trigger. */
export function createWorkerModule(forge: Forge<AppEnv>, purge: AuthHost["purge"]) {
  return {
    // A module object rather than the app itself: `fetch` is a method on the Forge instance, so it is
    // bound here.
    fetch: (request: Request, env: AppEnv, ctx: ExecutionContext) => forge.fetch(request, env, ctx),
    scheduled: (controller: ScheduledController, env: AppEnv) => purge(env, controller.scheduledTime),
  };
}

const workerModule: ExportedHandler<AppEnv> = createWorkerModule(app, worker.purge);

export default workerModule;

/** The RPC entrypoint a relying app's `AUTH` service binding names, built by forge. */
export const AuthBackChannel = createAuthBackChannelEntrypoint(WorkerEntrypoint<AppEnv>, worker.backChannel);
