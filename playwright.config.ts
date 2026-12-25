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

function serveOn(root: string, origin: string) {
  return readTestServer(root, { origin, port: Number(new URL(origin).port), forgeRoot: ROOT });
}

const auth = serveOn(ROOT, AUTH_ORIGIN);
const relying = serveOn(RELYING_DIR, RELYING_ORIGIN);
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
  workers: maxClients,
  reporter: "list",
  projects: [
    { ...createChromiumProject(CHROMIUM_USE, { testMatch: ORIGIN_SPEC }), name: "origin" },
    createChromiumProject(CHROMIUM_USE, AFTER_ORIGIN),
    ...createCrossEngineProjects(local.compat, SITE_USE, AFTER_ORIGIN),
    // warden-allow apps-testing-browser-dir-name — the Worker-runtime set's directory, not the browser set's
    createWorkerdProject({ testDir: "./tests/workerd" }),
  ],
  ...(isWorkerdOnlyRun(process.argv)
    ? {}
    : {
        globalSetup: "./tests/browser/global.setup.ts",
        globalTeardown: "./tests/browser/global.teardown.ts",
        // A TCP probe, not `url`: playwright's readiness fetch ignores `NO_PROXY` and would go to the egress proxy.
        webServer: local.webServer.map((server) => ({
          ...server,
          env: { WRANGLER_REGISTRY_PATH: DEV_REGISTRY },
          stdout: "pipe" as const,
          reuseExistingServer,
          timeout: 120_000,
        })),
      }),
});
