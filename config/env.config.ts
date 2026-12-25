import { defineEnvConfig } from "@y-core/forge/tooling/cf";

// An auth host is never indexed, so `SITE_INDEXABLE` stays unset; `SITE_ORIGIN` falls back to the literal in `src/app/config.ts`.
export const envConfig = defineEnvConfig({ optional: new Set(["SITE_INDEXABLE", "SITE_ORIGIN"]) });
