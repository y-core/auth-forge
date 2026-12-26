import { resolveAppRoot } from "@y-core/forge/tooling/cli";
import {
  createCloudflareWorkerSteps,
  createCommentBudgetStep,
  createCrossEngineStep,
  DEFAULT_STEPS_CONFIG,
  defineStepsConfig,
  mergeTiers,
} from "@y-core/forge/tooling/gate";
import { createWardenAppSteps } from "@y-core/forge/warden/steps";

import pkg from "../package.json" with { type: "json" };
import { assetsConfig } from "./assets.config";

const root = resolveAppRoot();

const SOURCES = ["src/", "tests/", "config/", "playwright.config.ts"];
const CLIENT_DIRS = ["src/client"];
const SERVER_DIRS = ["src/app", "src/views", "src/auth/app"];

export const stepsConfig = defineStepsConfig({
  tiers: mergeTiers(
    mergeTiers(
      createCloudflareWorkerSteps({
        root,
        sources: SOURCES,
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
        markdown: {
          sources: ["docs", "CLAUDE.md", "AGENTS.md"],
          // 148 is `.oxfmtrc.json`'s `printWidth`.
          rules: { lineLength: { limit: 148, level: "fail", exempt: ["link", "table", "heading", "fence"] } },
        },
        unusedExports: { packageName: pkg.name },
        reachableFiles: {
          // `forge db types` writes the tables module, so a marker in it would be overwritten.
          sources: [...SOURCES, "!config/db/tables.ts"],
          appModules: [DEFAULT_STEPS_CONFIG, "config/db.config.ts", "config/env.config.ts", "config/detector-excludes.config.ts"],
          listEntries: () => (assetsConfig.js?.bundles ?? []).map((bundle) => bundle.entry),
        },
        design: { stylesheet: "src/assets/tailwind.css", cssDir: "src/assets" },
      }),
      {
        static: [createCommentBudgetStep({ root, sources: ["src", "config", "tests", "playwright.config.ts", ".types"], coverTracked: true })],
        scheduled: [createCrossEngineStep()],
      },
    ),
    createWardenAppSteps({ root, packageName: pkg.name, decisionsDir: "docs" }),
  ),
});
