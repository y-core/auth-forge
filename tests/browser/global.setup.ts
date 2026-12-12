import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";

import type { FullConfig } from "@playwright/test";

import { SEEDED_ENGINES, SEEDED_TOTP_SECRET, seededAddress } from "./seeded";

function runForge(root: string, args: readonly string[], input = ""): void {
  const run = spawnSync(join(root, "node_modules", ".bin", "forge"), args, { cwd: root, input, encoding: "utf8" });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`forge ${args.join(" ")} exited ${String(run.status)}: ${run.stderr.trim()}`);
}

/** Migrates and seeds the state `forge cf dev --tests` serves, which that server cleared when `webServer` started it. */
export default function globalSetup(config: FullConfig): void {
  const root = config.configFile === undefined ? config.rootDir : dirname(config.configFile);
  runForge(root, ["db", "migrate", "--tests", "--yes"]);
  for (const engine of SEEDED_ENGINES) {
    runForge(root, ["auth", "user", "add", seededAddress(engine), "--tests", "--totp"], SEEDED_TOTP_SECRET);
  }
}
