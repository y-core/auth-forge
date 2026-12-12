import { defineEnvConfig } from "@y-core/forge/tooling/cf";

// `SITE_INDEXABLE` stays unset, because an auth host is never indexed. `SITE_ORIGIN` falls through to the
// literal in `src/app/config.ts`, and `forge cf dev` sets it to the origin it serves.
export const envConfig = defineEnvConfig({ optional: new Set(["SITE_INDEXABLE", "SITE_ORIGIN"]) });
