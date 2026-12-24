import { fileURLToPath } from "node:url";

import { defineConfig } from "@playwright/test";
import {
  createChromiumProject,
  createCrossEngineProjects,
  enableLocalOrigins,
  readPlaywrightServers,
  readTestServer,
  isWorkerdOnlyRun,
  createWorkerdProject,
} from "@y-core/forge/tooling/playwright";

import { AUTH_ORIGIN, DEV_REGISTRY, RELYING_DIR, RELYING_ORIGIN } from "./tests/browser/hosts";

const { maxClients } = readPlaywrightServers(process.env);

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const ORIGIN_SPEC = "origin.browser.ts";

// Both servers run the root install's `forge` (`docs/AUTH_HOST.md` §10).
function serveOn(origin: string) {
  return readTestServer(ROOT, { origin, port: Number(new URL(origin).port) });
}

const auth = serveOn(AUTH_ORIGIN);
const relying = serveOn(RELYING_ORIGIN);
const { ignoreHTTPSErrors, reuseExistingServer } = auth;

// Auth-forge first (`docs/INTEGRATION.md` §4).
const local = enableLocalOrigins(process.env, [
  { origin: AUTH_ORIGIN, command: `bun run build:assets && ${auth.command}`, cwd: ROOT },
  { origin: RELYING_ORIGIN, command: `${relying.command} --secrets secrets.ts`, cwd: RELYING_DIR },
]);

const SITE_USE = { baseURL: AUTH_ORIGIN, ignoreHTTPSErrors, serviceWorkers: "block" as const };
const CHROMIUM_USE = { ...SITE_USE, connectOptions: local.connectOptions };

const AFTER_ORIGIN = { testIgnore: ORIGIN_SPEC, dependencies: ["origin"] };

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.browser.ts",
  fullyParallel: true,
  // A worker past the server's client limit queues at connect rather than running.
  workers: maxClients,
  reporter: "list",
  projects: [
    { ...createChromiumProject(CHROMIUM_USE, { testMatch: ORIGIN_SPEC }), name: "origin" },
    createChromiumProject(CHROMIUM_USE, AFTER_ORIGIN),
    ...createCrossEngineProjects(local.compat, SITE_USE, AFTER_ORIGIN),
    createWorkerdProject({ testDir: "./tests/workerd" }),
  ],
  // Each workerd spec serves its own Worker through `serveWorker`, so a run of that project alone has no use for the shared dev servers.
  ...(isWorkerdOnlyRun(process.argv)
    ? {}
    : {
        // Runs after `webServer` starts, so it migrates and seeds the state the server just cleared; a workerd-only run has neither.
        globalSetup: "./tests/browser/global.setup.ts",
        globalTeardown: "./tests/browser/global.teardown.ts",
        // Each a TCP probe on its origin's port, not `url`: playwright's readiness fetch ignores `NO_PROXY` and would go to the egress proxy.
        webServer: local.webServer.map((server) => ({
          ...server,
          env: { WRANGLER_REGISTRY_PATH: DEV_REGISTRY },
          stdout: "pipe" as const,
          reuseExistingServer,
          timeout: 120_000,
        })),
      }),
});
