import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** The relying fixture's `env.test` names it as the issuer; origin.browser.ts fails if they differ. */
export const AUTH_ORIGIN = "https://auth.localhost:8790";

/** A host of its own, because each Worker sets a `__Host-` session cookie and cookies ignore ports. */
export const RELYING_ORIGIN = "https://relying.localhost:8791";

export const RELYING_DIR = fileURLToPath(new URL("../fixtures/relying/", import.meta.url));

/** The relying fixture's `env.test` presents it; origin.browser.ts fails if they differ. */
export const RELYING_CLIENT_ID = "0193c1d2-7a4e-7000-8000-0000000000f1";

// Wrangler's shared registry keeps a killed run's entry for 90 seconds, so the fixture's `AUTH` would dial a dead port.
export const DEV_REGISTRY = join(tmpdir(), "auth-forge-browser-registry", String(process.pid));
