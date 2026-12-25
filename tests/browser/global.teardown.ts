import { rmSync } from "node:fs";

import { DEV_REGISTRY } from "./hosts";

export default function globalTeardown(): void {
  rmSync(DEV_REGISTRY, { recursive: true, force: true });
}
