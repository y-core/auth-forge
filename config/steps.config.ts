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

const CLIENT_DIRS = ["src/client"];
const SERVER_DIRS = ["src/app", "src/views", "src/auth/app"];

export const stepsConfig = defineStepsConfig({
  tiers: mergeTiers(
    mergeTiers(
      createCloudflareWorkerSteps({
        // Pinned rather than left at `process.cwd()`, so every row addresses this repository whatever
        // directory the gate was started from.
        root: ROOT,
        // No `playwright.config.ts`, so lint, lint:types and format skip it: `validate-app-barrels` refuses a
        // file entry (`docs/AUTH_HOST.md` §10).
        sources: ["src/", "tests/", "config/"],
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
        // it is opened on its hostname (`docs/AUTH_HOST.md` §7); opening a route relaxes this in the same commit.
        exposure: { require: "unroutable" },
        ssrBoundary: { clientDirs: CLIENT_DIRS, serverDirs: SERVER_DIRS, sources: ["src"], entryPoints: ["main.ts"] },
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
