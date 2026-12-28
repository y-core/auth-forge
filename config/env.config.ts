import { defineEnvConfig } from "@y-core/forge/tooling/cf";

// `SITE_ORIGIN` falls back to the literal in `src/app/config.ts`.
export const envConfig = defineEnvConfig({ optional: new Set(["SITE_ORIGIN"]) });
