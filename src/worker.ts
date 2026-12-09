import { assets } from "@assets";
import type { Forge } from "@y-core/forge/app";
import { applyAssets, createApp, createErrorPage, createHealthChecks, serveLiveness } from "@y-core/forge/app";
import type { AuthBackChannelCall } from "@y-core/forge/auth/issuer";
import { createConsoleChannel } from "@y-core/forge/logging";
import { createController } from "@y-core/forge/router";
import { mergeSecurityHeaders } from "@y-core/forge/security";
import type { SecurityHeadersOptions } from "@y-core/forge/security";
import { WorkerEntrypoint } from "cloudflare:workers";

import { devWiring } from "#app/relax";

import { configStore, monitorAccess, resolveCsrfRing, securityHeaders } from "./app/config";
import { createEmailChangeConfirmGuards, registerMiddleware } from "./app/middleware";
import type { AppEnv, AppLogChannels } from "./app/types";
import { createAuthHost } from "./auth/app/auth";
import type { AuthHost } from "./auth/app/auth";
import { createEmailChangeConfirmController } from "./controllers/email-change-confirm";
import { routes } from "./routes";
import { createDocumentShell } from "./views/shell";

const productionChannels: AppLogChannels = () => [createConsoleChannel()];

/** Builds the Forge app, the back channel's service and the scheduled purge against the given CSP, widened by whatever `#app/relax` resolves to, logging to `logChannels`. */
export function createWorker(security: SecurityHeadersOptions, logChannels: AppLogChannels = productionChannels) {
  const wiring = devWiring();
  const authHost = createAuthHost(wiring, logChannels, routes.emailChangeConfirm.href());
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
  registerMiddleware(app, mergeSecurityHeaders(security, wiring.csp), logChannels, [
    ...authHost.contributions,
    createEmailChangeConfirmGuards(routes.emailChangeConfirm.href()),
  ]);
  const emailChange = createEmailChangeConfirmController(authHost.services);
  app.map(
    routes,
    createController(routes, {
      actions: {
        health: serveLiveness,
        healthDeep: health.handler({ access: monitorAccess }),
        emailChangeConfirm: emailChange.show,
        emailChangeConfirmSubmit: emailChange.submit,
      },
    }),
  );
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

// It declares no `fetch`, so nothing reaches it over HTTP: only an app's `AUTH` service binding calls its methods.
/** The back channel's entrypoint, each RPC method delegating to the service with this call's `env` and `waitUntil`. */
export class AuthBackChannel extends WorkerEntrypoint<AppEnv> {
  token(input: unknown) {
    return worker.backChannel.token(input, this.#call());
  }

  resolve(input: unknown) {
    return worker.backChannel.resolve(input, this.#call());
  }

  revoke(input: unknown) {
    return worker.backChannel.revoke(input, this.#call());
  }

  deletions(input: unknown) {
    return worker.backChannel.deletions(input, this.#call());
  }

  userExists(input: unknown) {
    return worker.backChannel.userExists(input, this.#call());
  }

  #call(): AuthBackChannelCall<AppEnv> {
    return { env: this.env, waitUntil: (work: Promise<unknown>) => this.ctx.waitUntil(work) };
  }
}
