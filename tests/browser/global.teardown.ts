import { rmSync } from "node:fs";

import { DEV_REGISTRY } from "./hosts";

/** Removes the run's dev registry, which the runner process named and its web servers wrote. */
export default function globalTeardown(): void {
  rmSync(DEV_REGISTRY, { recursive: true, force: true });
}
