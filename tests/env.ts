import { fixtures } from "../src/app/secrets.fixtures";

// `SITE_ORIGIN` is deliberately absent: every suite points it at the origin it actually drives, and
// a shared default would silently outrank the one a spec meant to set.
/** Every configured scalar `AppConfigSchema` demands — the committed secret fixtures and each root's selector — so a new one is one edit here. */
export const CONFIG_ENV: Record<string, string> = { ...fixtures, APP_KEY_ACTIVE: "A", AUTH_KEY_ACTIVE: "A", EMAIL_FROM: "auth@example.com" };
