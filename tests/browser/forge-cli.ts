import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { SEEDED_CLIENT } from "./seeded";

const authForgeRoot = fileURLToPath(new URL("../../", import.meta.url));

/** Runs the installed `forge` CLI from auth-forge's root, piping `input` to it, and throws on a non-zero exit. */
export function runForge(args: readonly string[], input = ""): void {
  const run = spawnSync(join(authForgeRoot, "node_modules", ".bin", "forge"), args, { cwd: authForgeRoot, input, encoding: "utf8" });
  if (run.error !== undefined) throw run.error;
  if (run.status !== 0) throw new Error(`forge ${args.join(" ")} exited ${String(run.status)}: ${run.stderr.trim()}`);
}

/** Grants the account `email` holds `role` on the relying fixture's client, which admits invitees only. */
export function grantOnFixture(email: string, role: string): void {
  runForge(["auth", "client", "grant", SEEDED_CLIENT.slug, email, "--role", role, "--tests"]);
}
