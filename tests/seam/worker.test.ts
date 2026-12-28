import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { Forge } from "@y-core/forge/app";
import { AUTH_SECURITY_EVENT_TTL_MS, AUTH_UNVERIFIED_USER_TTL_MS } from "@y-core/forge/auth";
import {
  AUTH_CLIENT_INVITATION_TTL_MS,
  createAuthClientInvitationStore,
  createAuthClientStore,
  createAuthCodeStore,
} from "@y-core/forge/auth/issuer";
import type { LogChannel } from "@y-core/forge/logging";
import { createRouter, Route } from "@y-core/forge/router";
import { createD1Client } from "@y-core/forge/storage/db";
import type { D1DatabaseLike, D1PreparedStatement } from "@y-core/forge/storage/db";
import { captureLogs, createFakeAuthD1, createFakeExecutionContext } from "@y-core/forge/testing";
import { openBunD1 } from "@y-core/forge/testing/d1/bun";
import type { TestD1 } from "@y-core/forge/testing/d1/bun";
import { matchesAllowExpression } from "@y-core/forge/testing/zone";

import { resolveAuthRing, securityHeaders } from "../../src/app/config";
import { fixtures } from "../../src/app/secrets.fixtures";
import type { AppEnv, AppLogChannels } from "../../src/app/types";
import workerModule, { AuthBackChannel, createWorker, createWorkerModule } from "../../src/worker";
import { quietChannels } from "./app";
import { createFakeFailingD1, createMinimumEnv } from "./bindings";
import { findLeakedSecrets } from "./logs";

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
    const entrypoint = new AuthBackChannel(createFakeExecutionContext() as never, createMinimumEnv());

    expect(await entrypoint.userExists(undefined)).toEqual({ ok: false, error: "invalid_client" });
  });
});

const CREDENTIALS = { clientId: "01890a5d-ac96-774b-bcce-b302099a8060", clientSecret: "s".repeat(43) };

function callUserExists(DB: D1DatabaseLike) {
  const capture = captureLogs();
  const { backChannel } = createWorker(securityHeaders, () => [capture.channel]);
  const call = { env: createMinimumEnv({ DB }), waitUntil: () => {} };
  return { records: capture.records, answer: backChannel.userExists(CREDENTIALS, call) };
}

describe("the back channel's log", () => {
  it("takes a failed client read through the app's channels, and the call answers unavailable", async () => {
    const { records, answer } = callUserExists(createFakeFailingD1("auth_clients"));

    expect(await answer).toEqual({ ok: false, error: "unavailable" });
    expect(records).toMatchObject([
      { level: "error", prefix: "auth", message: "auth back channel failure", data: { code: "unavailable", operation: "clients.findById" } },
    ]);
  });
});

function createFakeTimedD1(durationMs: number) {
  const prepared: string[] = [];
  const time = (statement: D1PreparedStatement): D1PreparedStatement => ({
    bind: (...values) => time(statement.bind(...values)),
    run: async () => withDuration(await statement.run()),
    all: async <T>() => withDuration(await statement.all<T>()),
  });
  const withDuration = <R extends { meta: object }>(result: R): R => ({ ...result, meta: { ...result.meta, duration: durationMs } });
  const inner = createFakeAuthD1([]);
  const DB: D1DatabaseLike = {
    prepare: (sql) => {
      prepared.push(sql);
      return time(inner.prepare(sql));
    },
    batch: async <T>(statements: D1PreparedStatement[]) => (await inner.batch<T>(statements)).map(withDuration),
  };
  return { DB, prepared };
}

describe("a slow D1 query", () => {
  it("logs one d1.query warning holding the SQL text and no bound value, once D1 reports it over 100 ms", async () => {
    const { DB, prepared } = createFakeTimedD1(101);
    const { records, answer } = callUserExists(DB);

    expect(await answer).toEqual({ ok: false, error: "invalid_client" });
    expect(prepared).toHaveLength(1);
    expect(records).toMatchObject([{ level: "warn", prefix: "auth", message: "d1.query" }]);
    expect(records[0]?.data).toEqual({ op: "queryOne", sql: prepared[0], attempts: 1, rowsRead: 0, rowsWritten: 0, durationMs: 101 });
  });

  it("logs nothing for a query D1 reports at 100 ms", async () => {
    const { DB, prepared } = createFakeTimedD1(100);
    const { records, answer } = callUserExists(DB);

    expect(await answer).toEqual({ ok: false, error: "invalid_client" });
    expect(prepared).toHaveLength(1);
    expect(records).toEqual([]);
  });
});

// Forge keeps an authorization code redeemable for sixty seconds.
const PAST_A_CODE_MS = 61_000;

const NINETY_DAYS_MS = 90 * 86_400_000;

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
  const DB = createFakeFailingD1(table);
  return { env: createMinimumEnv({ DB }) };
}

describe("GET /__dev/mail on the strict wiring", () => {
  const flags = globalThis as { __FORGE_DEV__?: unknown };

  afterEach(() => {
    delete flags.__FORGE_DEV__;
  });

  it("answers 404 to a GET bearing DEV_MAILBOX_TOKEN, even in a build that defines the dev flag true", async () => {
    flags.__FORGE_DEV__ = true;
    const { app } = createWorker(securityHeaders, quietChannels);

    const res = await app.request(
      "/__dev/mail?to=visitor%40example.test",
      { headers: { authorization: `Bearer ${fixtures.DEV_MAILBOX_TOKEN}` } },
      createMinimumEnv(),
    );

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
  });
});

describe("scheduled", () => {
  let db: TestD1;

  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(() => db.reset());

  function sqliteEnv(): AppEnv {
    return createMinimumEnv({ DB: db.binding });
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

  async function registerClient(): Promise<string> {
    const created = await createAuthClientStore(createD1Client(db.binding)).create(
      {
        slug: "notes",
        name: "Notes",
        redirectUris: ["https://notes.example.test/auth/callback"],
        postLogoutUris: [],
        secretHash: new Uint8Array(32),
        access: { policy: "invite" },
      },
      { at: Date.now(), adminId: null },
    );
    if (!created.ok) throw created.error;
    return created.data.id;
  }

  async function invite(clientId: string, email: string, at: number): Promise<void> {
    const invited = await createAuthClientInvitationStore(createD1Client(db.binding)).invite({ clientId, email }, "member", { at, adminId: null });
    if (!invited.ok) throw invited.error;
  }

  it("deletes an authorization code lapsed by the trigger's scheduled time, keeping a challenge still live then", async () => {
    const at = Date.now() + PAST_A_CODE_MS;
    await issueCode();
    await db.binding.exec(`INSERT INTO auth_challenges (key, value, expires_at) VALUES ('auth:challenge||live', '{}', ${at + 60_000})`);
    expect((await db.rows("SELECT key FROM auth_challenges")).length).toBe(2);

    await workerModule.scheduled(triggerAt(at), sqliteEnv());

    expect(await db.rows("SELECT key FROM auth_challenges")).toEqual([{ key: "auth:challenge||live" }]);
  });

  it("deletes a client event once the trigger's scheduled time is past its retention, keeping the client", async () => {
    await registerClient();
    expect(await db.rows("SELECT action FROM auth_client_events")).toEqual([{ action: "client-created" }]);

    await moduleLoggingTo(quietChannels).scheduled(triggerAt(Date.now() + AUTH_SECURITY_EVENT_TTL_MS + PAST_A_CODE_MS), sqliteEnv());

    expect(await db.rows("SELECT action FROM auth_client_events")).toEqual([]);
    expect(await db.rows("SELECT slug FROM auth_clients")).toEqual([{ slug: "notes" }]);
  });

  it("keeps a client event still inside its retention at the trigger's scheduled time", async () => {
    await registerClient();

    await moduleLoggingTo(quietChannels).scheduled(triggerAt(Date.now() + AUTH_SECURITY_EVENT_TTL_MS - PAST_A_CODE_MS), sqliteEnv());

    expect(await db.rows("SELECT action FROM auth_client_events")).toEqual([{ action: "client-created" }]);
  });

  it("logs all four purges carrying neither the address nor the code of what it deleted (BOUNDARIES §4a)", async () => {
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
    expect(capture.records.map((record) => record.message)).toEqual([
      "auth.purge.ephemera",
      "auth.purge.totp",
      "auth.purge.clientEvents",
      "auth.purge.invitations",
    ]);
    expect(findLeakedSecrets(capture.records, [STALE_EMAIL, CODE])).toEqual([]);
  });

  it("throws when the store fails the expired-row purge, after running and logging the three later purges", async () => {
    const { env } = failingEnv("auth_challenges");
    const capture = captureLogs();

    await expect(moduleLoggingTo(() => [capture.channel]).scheduled(triggerAt(Date.now()), env)).rejects.toMatchObject({
      name: "AuthStoreError",
      code: "unavailable",
      message: 'auth store unavailable during "ephemera.purge.challenges"',
    });
    expect(capture.records.map((record) => record.message)).toEqual([
      "auth.purge.failed",
      "auth.purge.totp",
      "auth.purge.clientEvents",
      "auth.purge.invitations",
    ]);
  });

  it("throws when the store fails the authenticator-secret purge, after running and logging the other three", async () => {
    const { env } = failingEnv("auth_factors");
    const capture = captureLogs();

    await expect(moduleLoggingTo(() => [capture.channel]).scheduled(triggerAt(Date.now()), env)).rejects.toMatchObject({
      name: "AuthStoreError",
      code: "unavailable",
      message: 'auth store unavailable during "factors.purgeStaleTotpSecrets"',
    });
    expect(capture.records.map((record) => record.message)).toEqual([
      "auth.purge.ephemera",
      "auth.purge.failed",
      "auth.purge.clientEvents",
      "auth.purge.invitations",
    ]);
  });

  it("runs the client-event and invitation purges when the auth key ring cannot be resolved, then throws", async () => {
    const env = createMinimumEnv({ DB: db.binding, AUTH_KEY_A: "not-a-key" });
    const capture = captureLogs();

    await expect(moduleLoggingTo(() => [capture.channel]).scheduled(triggerAt(Date.now()), env)).rejects.toThrow();
    expect(capture.records.map((record) => record.message)).toEqual([
      "auth.purge.ephemera",
      "auth.purge.failed",
      "auth.purge.clientEvents",
      "auth.purge.invitations",
    ]);
  });

  it("throws one AggregateError naming each failed purge, and logs each failure by its operation and reason, when the store fails all four", async () => {
    const { env } = failingEnv("");
    const capture = captureLogs();

    const thrown = await moduleLoggingTo(() => [capture.channel])
      .scheduled(triggerAt(Date.now()), env)
      .catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(AggregateError);
    expect(thrown).toMatchObject({ message: "failed: auth.purge.ephemera, auth.purge.totp, auth.purge.clientEvents, auth.purge.invitations" });
    expect((thrown as AggregateError).errors.map((error: Error) => error.name)).toEqual([
      "AuthStoreError",
      "AuthStoreError",
      "AuthStoreError",
      "AuthStoreError",
    ]);
    expect(capture.records).toMatchObject([
      {
        level: "error",
        message: "auth.purge.failed",
        data: { stage: "auth.purge.ephemera", type: "AuthStoreError", operation: "ephemera.purge.challenges", reason: "unavailable" },
      },
      {
        level: "error",
        message: "auth.purge.failed",
        data: { stage: "auth.purge.totp", type: "AuthStoreError", operation: "factors.purgeStaleTotpSecrets", reason: "unavailable" },
      },
      {
        level: "error",
        message: "auth.purge.failed",
        data: { stage: "auth.purge.clientEvents", type: "AuthStoreError", operation: "clientEvents.purge", reason: "unavailable" },
      },
      {
        level: "error",
        message: "auth.purge.failed",
        data: { stage: "auth.purge.invitations", type: "AuthStoreError", operation: "clientInvitations.purge", reason: "unavailable" },
      },
    ]);
  });

  it("waits for the log's pending writes before it throws", async () => {
    const { env } = failingEnv("auth_challenges");
    const landed: string[] = [];
    const lateChannel: LogChannel = {
      write: async (record) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        landed.push(record.message);
      },
    };

    await expect(moduleLoggingTo(() => [lateChannel]).scheduled(triggerAt(Date.now()), env)).rejects.toThrow();
    expect(landed).toEqual(["auth.purge.failed", "auth.purge.totp", "auth.purge.clientEvents", "auth.purge.invitations"]);
  });

  it("deletes an authenticator secret sealed under a retired key and idle for 90 days, keeping one idle for less", async () => {
    const at = Date.now();
    const env = sqliteEnv();
    const retired = await resolveAuthRing(createMinimumEnv({ AUTH_KEY_ACTIVE: "B" }));
    const secret = `${Uint8Array.fromBase64(retired.activeKeyId, { alphabet: "base64url" }).toHex()}${"01".repeat(32)}`;
    const enroll = async (id: string, email: string, verifiedAt: number) => {
      await db.binding.exec(
        `INSERT INTO auth_users (id, email, email_key, email_verified_at, is_admin, created_at, updated_at)
         VALUES (x'${id}', '${email}', '${email}', ${verifiedAt}, 0, ${verifiedAt}, ${verifiedAt});
         INSERT INTO auth_recovery_codes (id, user_id, code_hash, staged, used_at, created_at)
         VALUES (x'${id}', x'${id}', x'${id}${id}', 0, NULL, ${verifiedAt});
         INSERT INTO auth_factors (id, user_id, kind, secret, last_verified_at, confirmed_at, created_at, updated_at)
         VALUES (x'${id}', x'${id}', 'totp-app', x'${secret}', ${verifiedAt}, ${verifiedAt}, ${verifiedAt}, ${verifiedAt})`,
      );
    };
    const [idle, recent] = ["0a".repeat(16), "0b".repeat(16)];
    await enroll(idle, "idle@example.com", at - NINETY_DAYS_MS - 1);
    await enroll(recent, "recent@example.com", at - NINETY_DAYS_MS + 1);

    await moduleLoggingTo(quietChannels).scheduled(triggerAt(at), env);

    expect(await db.rows("SELECT lower(hex(id)) AS id FROM auth_factors")).toEqual([{ id: recent }]);
  });

  it("throws when the store fails the client-event purge, after running and logging the other three", async () => {
    const { env } = failingEnv("auth_client_events");
    const capture = captureLogs();

    await expect(moduleLoggingTo(() => [capture.channel]).scheduled(triggerAt(Date.now()), env)).rejects.toMatchObject({
      name: "AuthStoreError",
      code: "unavailable",
      message: 'auth store unavailable during "clientEvents.purge"',
    });
    expect(capture.records.map((record) => record.message)).toEqual([
      "auth.purge.ephemera",
      "auth.purge.totp",
      "auth.purge.failed",
      "auth.purge.invitations",
    ]);
  });

  it("deletes an invitation expired by the trigger's scheduled time, keeping one still live then", async () => {
    const at = Date.now();
    const clientId = await registerClient();
    await invite(clientId, "expired@example.com", at - AUTH_CLIENT_INVITATION_TTL_MS);
    await invite(clientId, "live@example.com", at - AUTH_CLIENT_INVITATION_TTL_MS + 1);

    await moduleLoggingTo(quietChannels).scheduled(triggerAt(at), sqliteEnv());

    expect(await db.rows("SELECT email_key FROM auth_client_invitations")).toEqual([{ email_key: "live@example.com" }]);
  });

  it("deletes an expired invitation when the authenticator-secret purge before it fails", async () => {
    const at = Date.now();
    await invite(await registerClient(), "expired@example.com", at - AUTH_CLIENT_INVITATION_TTL_MS);

    const run = moduleLoggingTo(quietChannels).scheduled(triggerAt(at), createMinimumEnv({ DB: db.binding, AUTH_KEY_A: "not-a-key" }));

    await expect(run).rejects.toThrow();
    expect(await db.rows("SELECT email_key FROM auth_client_invitations")).toEqual([]);
  });

  it("throws when the store fails the invitation purge, after running and logging the three purges before it", async () => {
    const { env } = failingEnv("auth_client_invitations");
    const capture = captureLogs();

    await expect(moduleLoggingTo(() => [capture.channel]).scheduled(triggerAt(Date.now()), env)).rejects.toMatchObject({
      name: "AuthStoreError",
      code: "unavailable",
      message: 'auth store unavailable during "clientInvitations.purge"',
    });
    expect(capture.records.map((record) => record.message)).toEqual([
      "auth.purge.ephemera",
      "auth.purge.totp",
      "auth.purge.clientEvents",
      "auth.purge.failed",
    ]);
  });
});

type MapTarget = Parameters<Forge<AppEnv>["map"]>[0];

function recordMapTargets(): MapTarget[] {
  const targets: MapTarget[] = [];
  const map = Forge.prototype.map;
  Forge.prototype.map = function (this: Forge, ...args: Parameters<Forge["map"]>) {
    targets.push(args[0]);
    return map.apply(this, args);
  } as Forge["map"];
  try {
    createWorker(securityHeaders, quietChannels);
  } finally {
    Forge.prototype.map = map;
  }
  return targets;
}

function routePatterns(target: unknown): string[] {
  if (target instanceof Route) return [target.pattern.source];
  if (typeof target !== "object" || target === null) return [];
  return Object.values(target).flatMap(routePatterns);
}

function barePattern(target: MapTarget): string | undefined {
  if (typeof target === "string") return target;
  return "source" in target && typeof target.source === "string" ? target.source : undefined;
}

function requestPath(pattern: string): string {
  return pattern.replace(/:\w+/g, STALE_ID);
}

function answeredBy(patterns: readonly string[]): (path: string) => Promise<boolean> {
  const router = createRouter();
  for (const pattern of new Set(patterns)) router.map(new Route("ANY", pattern), () => new Response(null, { status: 204 }));
  return async (path) => (await router.fetch(`https://auth.example.test${path}`)).status === 204;
}

const ZONE_ID = "0123456789abcdef0123456789abcdef";

interface ZoneReport {
  zone: string;
  phases: { phase: string; desired: { expression: string }[]; error?: string }[];
}

interface ZonePlan {
  report: ZoneReport;
  requested: string[];
}

function planZone(): ZonePlan {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const forge = fileURLToPath(new URL("../../node_modules/.bin/forge", import.meta.url));
  const preload = fileURLToPath(new URL("./cloudflare-api.preload.ts", import.meta.url));
  const run = spawnSync(process.execPath, ["--preload", preload, forge, "cf", "sync", "zone", "--json", "--zone-id", ZONE_ID], {
    cwd: root,
    env: { ...process.env, CLOUDFLARE_API_TOKEN: "test-cloudflare-api-token", CLOUDFLARE_ZONE_ID: undefined },
    encoding: "utf8",
  });
  if (run.status !== 0) throw new Error(`forge cf sync zone exited ${String(run.status)}: ${run.stderr}`);
  const requested = run.stderr.split("\n").flatMap((line) => (line.startsWith("requested ") ? [line.slice("requested ".length)] : []));
  return { report: JSON.parse(run.stdout) as ZoneReport, requested };
}

function allowedPaths(report: ZoneReport): string {
  const firewall = report.phases.find((phase) => phase.phase === "http_request_firewall_custom");
  const expression = firewall?.desired[0]?.expression ?? "";
  // `matchesAllowExpression` evaluates path clauses only, so the rule's `http.host` envelope comes off first.
  const open = `(http.host eq ${JSON.stringify(report.zone)} and not (`;
  if (!expression.startsWith(open) || !expression.endsWith("))")) throw new Error(`not an allow-list rule: ${expression}`);
  return expression.slice(open.length, -2);
}

async function asyncFilter<T>(items: readonly T[], keep: (item: T) => Promise<boolean>): Promise<T[]> {
  const kept = await Promise.all(items.map(keep));
  return items.filter((_, i) => kept[i]);
}

describe("the zone allow-list forge plans from the site config", () => {
  const targets = recordMapTargets();
  const routes = targets.filter((target) => barePattern(target) === undefined);
  const patterns = routes.flatMap(routePatterns);
  const paths = [...new Set(patterns.map(requestPath))];
  const answered = answeredBy(patterns);
  let planned: ZonePlan;

  beforeAll(() => {
    planned = planZone();
  });

  it("maps no route by bare pattern but forge's asset catch-all, which the zone admits by prefix", () => {
    expect(targets.map(barePattern).filter((pattern) => pattern !== undefined)).toEqual(["/*"]);
  });

  it("finds a route in every map the composition root mounts", () => {
    expect(routes.filter((target) => routePatterns(target).length === 0)).toEqual([]);
  });

  it("is planned by reading each phase of the zone, and writing nothing", () => {
    expect(planned.report.phases.map((phase) => phase.error)).toEqual([undefined, undefined]);
    expect(planned.requested).toEqual([
      `GET zones/${ZONE_ID}/rulesets/phases/http_request_firewall_custom/entrypoint`,
      `GET zones/${ZONE_ID}/rulesets/phases/http_request_dynamic_redirect/entrypoint`,
    ]);
  });

  it("admits a request path for every route the composition root maps", async () => {
    const expression = allowedPaths(planned.report);

    expect(await asyncFilter(paths, async (path) => !(await answered(path)))).toEqual([]);
    expect(paths.filter((path) => !matchesAllowExpression(expression, path))).toEqual([]);
  });

  it("refuses a path one segment below a mapped path that no route answers, except under the app pages' prefix", async () => {
    const expression = allowedPaths(planned.report);
    const unrouted = await asyncFilter(
      paths.map((path) => `${path}/unrouted`),
      async (path) => !(await answered(path)),
    );

    expect(unrouted).not.toEqual([]);
    const admitted = unrouted.filter((path) => matchesAllowExpression(expression, path));
    expect(admitted).toEqual(unrouted.filter((path) => path.startsWith("/admin/clients/")));
  });

  it("admits the robots.txt and sitemap.xml the site build writes, and no other root file", () => {
    const expression = allowedPaths(planned.report);

    expect(["/robots.txt", "/sitemap.xml"].filter((p) => !matchesAllowExpression(expression, p))).toEqual([]);
    expect(["/robots.txt/x", "/sitemap.xml.gz", "/humans.txt"].filter((p) => matchesAllowExpression(expression, p))).toEqual([]);
  });
});
