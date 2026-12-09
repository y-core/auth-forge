import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { AUTH_UNVERIFIED_USER_TTL_MS } from "@y-core/forge/auth";
import { createAuthCodeStore } from "@y-core/forge/auth/issuer";
import { createD1Client } from "@y-core/forge/storage/db";
import { captureLogs, createFakeAuthD1, createMockExecutionContext } from "@y-core/forge/testing";
import { openBunD1 } from "@y-core/forge/testing/d1/bun";
import type { TestD1 } from "@y-core/forge/testing/d1/bun";

import { securityHeaders } from "../../src/app/config";
import type { AppEnv, AppLogChannels } from "../../src/app/types";
import workerModule, { AuthBackChannel, createWorker, createWorkerModule } from "../../src/worker";
import { quietChannels } from "./app";
import { createMinimumEnv } from "./bindings";

describe("AuthBackChannel", () => {
  it("exposes exactly the back-channel methods", () => {
    expect(Object.getOwnPropertyNames(AuthBackChannel.prototype).sort()).toEqual([
      "constructor",
      "deletions",
      "resolve",
      "revoke",
      "token",
      "userExists",
    ]);
  });

  it("declares no fetch, so nothing reaches it over HTTP", () => {
    expect("fetch" in AuthBackChannel.prototype).toBe(false);
  });

  it("delegates to the back-channel service, which refuses a call naming no client", async () => {
    const entrypoint = new AuthBackChannel(createMockExecutionContext() as never, createMinimumEnv());

    expect(await entrypoint.userExists(undefined)).toEqual({ ok: false, error: "invalid_client" });
  });
});

// Forge keeps an authorization code redeemable for sixty seconds, so one put now has lapsed a minute and a second later.
const PAST_A_CODE_MS = 61_000;

const STALE_ID = "01890a5d-ac96-774b-bcce-b302099a8059";
const STALE_EMAIL = "stale@example.com";
const CODE = "seam-authorization-code-0001";

function triggerAt(scheduledTime: number): ScheduledController {
  return { scheduledTime, cron: "0 * * * *", noRetry: () => {} };
}

function moduleLoggingTo(channels: AppLogChannels) {
  const built = createWorker(securityHeaders, channels);
  return createWorkerModule(built.app, built.purge);
}

function failingEnv(table: string) {
  const DB = createFakeAuthD1([], { failOn: (sql) => (sql.includes(table) ? new Error("D1 is unreachable") : null) });
  return { env: { ...createMinimumEnv(), DB } as unknown as AppEnv, DB };
}

describe("scheduled", () => {
  let db: TestD1;

  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(() => db.reset());

  function sqliteEnv(): AppEnv {
    return { ...createMinimumEnv(), DB: db.binding } as unknown as AppEnv;
  }

  async function issueCode(): Promise<void> {
    const put = await createAuthCodeStore(createD1Client(db.binding)).put(CODE, {
      clientId: "01890a5d-ac96-774b-bcce-b302099a8060",
      userId: STALE_ID,
      sessionId: "01890a5d-ac96-774b-bcce-b302099a8061",
      redirectUri: "https://notes.example.test/auth/callback",
      codeChallenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    });
    if (!put.ok) throw put.error;
  }

  it("deletes an authorization code lapsed by the trigger's scheduled time, keeping a challenge still live then", async () => {
    const at = Date.now() + PAST_A_CODE_MS;
    await issueCode();
    await db.binding.exec(`INSERT INTO auth_challenges (key, value, expires_at) VALUES ('auth:challenge||live', '{}', ${at + 60_000})`);
    expect((await db.rows("SELECT key FROM auth_challenges")).length).toBe(2);

    await workerModule.scheduled?.(triggerAt(at), sqliteEnv(), createMockExecutionContext() as never);

    expect(await db.rows("SELECT key FROM auth_challenges")).toEqual([{ key: "auth:challenge||live" }]);
  });

  it("logs both purges carrying neither the address nor the code of what it deleted (BOUNDARIES §4a)", async () => {
    const created = Date.now() - AUTH_UNVERIFIED_USER_TTL_MS - 1;
    await db.binding.exec(
      `INSERT INTO auth_users (id, email, email_key, email_verified_at, is_admin, created_at, updated_at)
       VALUES (unhex('${STALE_ID.replaceAll("-", "")}'), '${STALE_EMAIL}', '${STALE_EMAIL}', NULL, 0, ${created}, ${created})`,
    );
    await issueCode();
    const capture = captureLogs();

    await moduleLoggingTo(() => [capture.channel]).scheduled(triggerAt(Date.now() + PAST_A_CODE_MS), sqliteEnv());

    expect(await db.rows("SELECT email FROM auth_users")).toEqual([]);
    expect(await db.rows("SELECT key FROM auth_challenges")).toEqual([]);
    expect(capture.records.map((record) => record.message)).toEqual(["auth.purge.ephemera", "auth.purge.totp"]);
    const logged = JSON.stringify(capture.records);
    expect([STALE_EMAIL, CODE].filter((secret) => logged.includes(secret))).toEqual([]);
  });

  it("throws when the store fails the expired-row purge, never reaching the authenticator-secret purge", async () => {
    const { env, DB } = failingEnv("auth_challenges");

    await expect(moduleLoggingTo(quietChannels).scheduled(triggerAt(Date.now()), env)).rejects.toMatchObject({
      name: "AuthStoreError",
      code: "unavailable",
      message: 'auth store unavailable during "ephemera.purge.challenges"',
    });
    expect(DB.calls.filter((call) => call.sql.includes("auth_factors"))).toEqual([]);
  });

  it("throws when the store fails the authenticator-secret purge", async () => {
    const { env } = failingEnv("auth_factors");

    await expect(moduleLoggingTo(quietChannels).scheduled(triggerAt(Date.now()), env)).rejects.toMatchObject({
      name: "AuthStoreError",
      code: "unavailable",
      message: 'auth store unavailable during "factors.purgeStaleTotpSecrets"',
    });
  });
});
