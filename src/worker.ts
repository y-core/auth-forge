import { assets } from "@assets";
import { applyAssets, createApp, createErrorPage, createHealthChecks, serveLiveness } from "@y-core/forge/app";
import { createConsoleChannel } from "@y-core/forge/logging";
import { createController } from "@y-core/forge/router";
import { mergeSecurityHeaders } from "@y-core/forge/security";
import type { SecurityHeadersOptions } from "@y-core/forge/security";

import { devWiring } from "#app/relax";

import { configStore, monitorAccess, resolveCsrfRing, securityHeaders } from "./app/config";
import { registerMiddleware } from "./app/middleware";
import type { AppEnv, AppLogChannels } from "./app/types";
import { routes } from "./routes";

const productionChannels: AppLogChannels = () => [createConsoleChannel()];

/** Builds the Forge app against the given CSP, widened by whatever `#app/relax` resolves to, logging to `logChannels`. */
export function createWorker(security: SecurityHeadersOptions, logChannels: AppLogChannels = productionChannels) {
  const wiring = devWiring();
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
    onError: createErrorPage<AppEnv>({ stylesheetHref: assets.path("css/main.css"), homeHref: routes.health.href() }),
  });
  registerMiddleware(app, mergeSecurityHeaders(security, wiring.csp), logChannels, []);
  app.map(routes, createController(routes, { actions: { health: serveLiveness, healthDeep: health.handler({ access: monitorAccess }) } }));
  wiring.mount?.(app);
  applyAssets(app);
  return app;
}

/** The production app, exported by name so tests can reach `app.request` without the module wrapper. */
export const app = createWorker(securityHeaders);

/** Wraps an app as the module a Wrangler entry point exports. */
export function createWorkerModule(forge: ReturnType<typeof createWorker>) {
  return {
    // A module object rather than the app itself: `fetch` is a method on the Forge instance, so it is
    // bound here.
    fetch: (request: Request, env: AppEnv, ctx: ExecutionContext) => forge.fetch(request, env, ctx),
  };
}

const workerModule: ExportedHandler<AppEnv> = createWorkerModule(app);

export default workerModule;
