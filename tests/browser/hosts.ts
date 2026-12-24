import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** Auth-forge's origin in the browser set, which the relying fixture's `env.test` names as its issuer; origin.browser.ts fails if they differ. */
export const AUTH_ORIGIN = "https://auth.localhost:8790";

/** The relying fixture's origin in the browser set: a host of its own, since each Worker sets a `__Host-` session cookie and cookies ignore ports. */
export const RELYING_ORIGIN = "https://relying.localhost:8791";

/** The relying fixture's directory, where `forge cf dev --tests` serves it from. */
export const RELYING_DIR = fileURLToPath(new URL("../fixtures/relying/", import.meta.url));

/** The client id the relying fixture's `env.test` presents, which the global setup registers it under; origin.browser.ts fails if they differ. */
export const RELYING_CLIENT_ID = "0193c1d2-7a4e-7000-8000-0000000000f1";

// The global registry keeps a killed run's `auth-forge-test` entry, naming a dead port, for 90 seconds, so the fixture's `AUTH` would dial it.
/** The run's own dev registry, under the container's tmp rather than the synced checkout; `global.teardown.ts` removes it. */
export const DEV_REGISTRY = join(tmpdir(), "auth-forge-browser-registry", String(process.pid));
