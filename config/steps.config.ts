import { resolveAppRoot } from "@y-core/forge/tooling/cli";
import {
  createCloudflareWorkerSteps,
  createCommentBudgetStep,
  createCrossEngineStep,
  defineStepsConfig,
  mergeTiers,
} from "@y-core/forge/tooling/gate";
import { createWardenAppSteps } from "@y-core/forge/warden/steps";

import pkg from "../package.json" with { type: "json" };

const ROOT = resolveAppRoot();

const CLIENT_DIRS: string[] = [];
const SERVER_DIRS = ["src/app", "src/controllers", "src/views", "src/auth/app", "src/notify/services", "src/brand/views"];

export default defineStepsConfig({
  tiers: mergeTiers(
    mergeTiers(
      createCloudflareWorkerSteps({
        // Pinned rather than left at `process.cwd()`, so every row addresses this repository whatever
        // directory the gate was started from.
        root: ROOT,
        sources: ["src/", "tests/", "config/", "playwright.config.ts"],
        // `tests/workerd/` and `tests/browser/` are absent by design: each of their specs starts a real
        // process, so they belong to the `scheduled` tier's `test:workerd` and `test:browser` rows instead.
        testSets: [
          { label: "test:unit", sources: ["tests/unit/"] },
          // Driven through the composition root, which is the only way a guard chain can be observed.
          { label: "test:seam", sources: ["tests/seam/"] },
        ],
        assetConfig: "config/assets.config.ts",
        workerConfig: "wrangler.jsonc",
        // `"unroutable"` demands the values that keep this Worker off the public internet until
        // `docs/AUTH_HOST.md` decides the production hostname; opening a route relaxes this in the same commit.
        exposure: { require: "unroutable" },
        // The client-boundary row `serverDirs` adds scans `clientDirs` and refuses an empty scan, so it waits for the first client directory.
        ssrBoundary: {
          clientDirs: CLIENT_DIRS,
          ...(CLIENT_DIRS.length > 0 ? { serverDirs: SERVER_DIRS } : {}),
          sources: ["src"],
          entryPoints: ["main.ts"],
        },
        db: true,
        warden: true,
        browser: true,
        workerd: true,
        // `design.sources` stays defaulted to `["src/"]`, so a test's deliberately conflicting class literal is never scanned.
        design: { stylesheet: "src/assets/tailwind.css", cssDir: "src/assets" },
      }),
      {
        // `FORGE_CONSUMPTION.md` §1d assigns this row to the consuming app, which alone knows the directories it scans.
        static: [createCommentBudgetStep({ root: ROOT, sources: ["src", "config", "tests"] })],
        // `TESTING.md` §6e has an app merge this in itself: the preset's browser row is Chromium's alone.
        scheduled: [createCrossEngineStep()],
      },
    ),
    createWardenAppSteps({ root: ROOT, packageName: pkg.name, decisionsDir: "docs" }),
  ),
});
