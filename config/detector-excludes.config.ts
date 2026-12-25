import { defineDetectorExcludes } from "@y-core/forge/warden";

export const detectorExcludes = defineDetectorExcludes({
  rules: {
    "code-rules-named-exports": {
      globs: ["tests/browser/global.teardown.ts", "tests/fixtures/relying/worker.ts", "tests/workerd/entry.ts"],
      reason: "Playwright loads the teardown by its default export, and workerd loads each test Worker by its own.",
    },
  },
});
