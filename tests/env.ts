import { fixtures } from "../src/app/secrets.fixtures";

/** Every scalar `AppConfigSchema` demands but `SITE_ORIGIN`, which each suite sets to the origin it drives. */
export const CONFIG_ENV: Record<string, string> = { ...fixtures, APP_KEY_ACTIVE: "A", AUTH_KEY_ACTIVE: "A", EMAIL_FROM: "auth@example.com" };
