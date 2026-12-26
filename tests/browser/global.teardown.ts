import { rmSync } from "node:fs";

import { devRegistry } from "./hosts";

export default function globalTeardown(): void {
  rmSync(devRegistry, { recursive: true, force: true });
}
