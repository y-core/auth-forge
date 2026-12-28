import { assets } from "@assets";
import type { Forge } from "@y-core/forge/app";
import { applyAssets, createApp, createErrorPage, createHealthChecks, isUnderMaintenance, serveLiveness } from "@y-core/forge/app";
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
import { accountMap } from "./auth/app/routes";
import { routes } from "./routes";
import { createDocumentShell } from "./views/shell";

const productionChannels: AppLogChannels = () => [createConsoleChannel()];

/** The CSP served is `security`, widened by whatever `#app/relax` resolves to. */
export function createWorker(security: SecurityHeadersOptions, logChannels: AppLogChannels = productionChannels) {
  const wiring = devWiring();
  const authHost = createAuthHost(wiring, logChannels);
  const health = createHealthChecks<AppEnv>([
    {
      // Resolving the ring is the check: it proves both `APP_KEY` slots are set, distinct and importable.
      csrf: async (c) => {
        await resolveCsrfRing(c.env);
        return true;
      },
    },
    authHost.healthChecks,
  ]);
  const app = createApp<AppEnv>({
    config: configStore,
    shell: createDocumentShell({ stylesheet: assets.path("css/main.css"), script: assets.path("js/main.js") }),
    onError: createErrorPage<AppEnv>({ stylesheetHref: assets.path("css/main.css"), homeHref: accountMap.home.href() }),
  });
  registerMiddleware(app, mergeSecurityHeaders(security, wiring.csp), logChannels, authHost.contributions);
  app.map(routes, createController(routes, { actions: { health: serveLiveness, healthDeep: health.handler({ access: monitorAccess }) } }));
  authHost.register(app);
  wiring.mount?.(app);
  applyAssets(app);
  return { app, backChannel: authHost.backChannel, purge: authHost.purge };
}

const worker = createWorker(securityHeaders);

export function createWorkerModule(forge: Forge<AppEnv>, purge: AuthHost["purge"]) {
  return {
    fetch: (request: Request, env: AppEnv, ctx: ExecutionContext) => forge.fetch(request, env, ctx),
    scheduled: async (controller: ScheduledController, env: AppEnv) => {
      // Skipped, not postponed (`docs/AUTH_HOST.md` §6, §10).
      if (isUnderMaintenance(env)) return;
      await purge(env, controller.scheduledTime);
    },
  };
}

const workerModule = createWorkerModule(worker.app, worker.purge) satisfies ExportedHandler<AppEnv>;

// warden-allow code-rules-named-exports — the Worker entry, which the runtime reads by its default export
export default workerModule;

/** The entrypoint a relying app's `AUTH` service binding names. */
export const AuthBackChannel = createAuthBackChannelEntrypoint(WorkerEntrypoint<AppEnv>, worker.backChannel);
