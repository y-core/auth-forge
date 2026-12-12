import { defineConfig } from "@playwright/test";
import {
  createChromiumProject,
  createCrossEngineProjects,
  readPlaywrightServers,
  readTestServer,
  isWorkerdOnlyRun,
  createWorkerdProject,
} from "@y-core/forge/tooling/playwright";

const { maxClients, compat } = readPlaywrightServers(process.env);

const { command, port, ...SERVED } = readTestServer();
const ORIGIN_SPEC = "origin.browser.ts";

const SITE_USE = { ...SERVED, serviceWorkers: "block" as const };

const AFTER_ORIGIN = { testIgnore: ORIGIN_SPEC, dependencies: ["origin"] };

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.browser.ts",
  fullyParallel: true,
  // A worker past the server's client limit queues at connect rather than running.
  workers: maxClients,
  reporter: "list",
  projects: [
    { ...createChromiumProject(SITE_USE, { testMatch: ORIGIN_SPEC }), name: "origin" },
    createChromiumProject(SITE_USE, AFTER_ORIGIN),
    ...createCrossEngineProjects(compat, SITE_USE, AFTER_ORIGIN),
    createWorkerdProject({ testDir: "./tests/workerd" }),
  ],
  // Each workerd spec serves its own Worker through `serveWorker`, so a run of that project alone has no use for the shared dev server.
  ...(isWorkerdOnlyRun(process.argv)
    ? {}
    : {
        // Runs after `webServer` starts, so it migrates and seeds the state the server just cleared; a workerd-only run has neither.
        globalSetup: "./tests/browser/global.setup.ts",
        webServer: {
          command: `bun run build:assets && ${command}`,
          stdout: "pipe",
          // A TCP probe, not `url`: playwright's readiness fetch ignores `NO_PROXY` and would go to the egress proxy.
          port,
          // `build:assets` runs Tailwind at boot, so a reused server serves the CSS the source had when it started.
          reuseExistingServer: false,
          timeout: 120_000,
        },
      }),
});
