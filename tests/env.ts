import { fixtures } from "../src/app/secrets.fixtures";
import type { AppEnv } from "../src/app/types";

/** Every scalar `AppConfigSchema` demands but `SITE_ORIGIN`, which each suite sets to the origin it drives. */
export const CONFIG_ENV: Record<string, string> = { ...fixtures, APP_KEY_ACTIVE: "A", AUTH_KEY_ACTIVE: "A", EMAIL_FROM: "auth@example.com" };

/** Lets a suite bind only what it drives. */
export function createConfigEnv(overrides: Partial<Record<keyof AppEnv, unknown>> = {}): AppEnv {
  // warden-allow forge-consumption-upgrade-cast — a partial test env standing in for the bound one
  return { ...CONFIG_ENV, ...overrides } as unknown as AppEnv;
}
