import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";

import type { FullConfig } from "@playwright/test";

import { fixtures } from "../fixtures/relying/secrets.fixtures";
import { journeyAddress, SEEDED_CLIENT, SEEDED_ENGINES, SEEDED_JOURNEYS, SEEDED_TOTP_SECRET, seededAddress } from "./seeded";
import type { SeededJourney } from "./seeded";

function runForge(root: string, args: readonly string[], input = ""): void {
  const run = spawnSync(join(root, "node_modules", ".bin", "forge"), args, { cwd: root, input, encoding: "utf8" });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`forge ${args.join(" ")} exited ${String(run.status)}: ${run.stderr.trim()}`);
}

function addAccount(root: string, email: string, admin: boolean): void {
  runForge(root, ["auth", "user", "add", email, "--tests", "--totp", ...(admin ? ["--admin"] : [])], SEEDED_TOTP_SECRET);
}

/** Migrates and seeds the state `forge cf dev --tests` serves, which that server cleared when `webServer` started it. */
export default function globalSetup(config: FullConfig): void {
  const root = config.configFile === undefined ? config.rootDir : dirname(config.configFile);
  runForge(root, ["db", "migrate", "--tests", "--yes"]);
  const { slug, id, name, redirectUri, postLogoutUri } = SEEDED_CLIENT;
  runForge(
    root,
    ["auth", "client", "add", slug, "--tests", "--id", id, "--name", name, "--redirect-uri", redirectUri, "--post-logout-uri", postLogoutUri],
    fixtures.AUTH_CLIENT_SECRET,
  );
  for (const engine of SEEDED_ENGINES) {
    addAccount(root, seededAddress(engine), false);
    for (const [journey, { role, admin }] of Object.entries(SEEDED_JOURNEYS) as [SeededJourney, (typeof SEEDED_JOURNEYS)[SeededJourney]][]) {
      const email = journeyAddress(engine, journey);
      addAccount(root, email, admin);
      if (role !== undefined) runForge(root, ["auth", "client", "grant", slug, email, "--role", role, "--tests"]);
    }
  }
}
