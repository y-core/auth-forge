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
        root: ROOT,
        sources: ["src/", "tests/", "config/", "playwright.config.ts"],
        testSets: [
          { label: "test:unit", sources: ["tests/unit/"] },
          { label: "test:seam", sources: ["tests/seam/"] },
        ],
        assetConfig: "config/assets.config.ts",
        workerConfig: "wrangler.jsonc",
        // Refuses any value that puts this Worker on the internet; opening its hostname relaxes this in the same commit
        // (`docs/AUTH_HOST.md` §7).
        exposure: { require: "unroutable" },
        ssrBoundary: { clientDirs: CLIENT_DIRS, serverDirs: SERVER_DIRS, sources: ["src"], entryPoints: ["main.ts"] },
        db: true,
        warden: true,
        browser: true,
        workerd: true,
        design: { stylesheet: "src/assets/tailwind.css", cssDir: "src/assets" },
      }),
      {
        static: [
          createCommentBudgetStep({ root: ROOT, sources: ["src", "config", "tests", "playwright.config.ts", ".types"], coverTracked: true }),
        ],
        scheduled: [createCrossEngineStep()],
      },
    ),
    createWardenAppSteps({ root: ROOT, packageName: pkg.name, decisionsDir: "docs" }),
  ),
});
