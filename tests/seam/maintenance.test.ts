import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from "bun:test";

import { createApp } from "@y-core/forge/app";
import { getAppContext } from "@y-core/forge/context";
import { createAnonymousSession, sessionCtx } from "@y-core/forge/session";
import { captureLogs, createFakeAssetsFetcher, createFakeAuthD1, createFakeExecutionContext, mapHandler } from "@y-core/forge/testing";
import { openBunD1 } from "@y-core/forge/testing/d1/bun";
import type { TestD1 } from "@y-core/forge/testing/d1/bun";

import { resolveCsrfRing, securityHeaders } from "../../src/app/config";
import { fixtures } from "../../src/app/secrets.fixtures";
import type { AppEnv } from "../../src/app/types";
import { AuthBackChannel, createWorker, createWorkerModule } from "../../src/worker";
import { app } from "./app";
import { createMinimumEnv } from "./bindings";

const NOW = "2027-01-31T12:00:00Z";
const CLOSED = { status: 503, retryAfter: "600", cacheControl: "no-store" };

const envUnder = (mode: string): AppEnv => createMinimumEnv({ MAINTENANCE_MODE: mode });

const answered = (res: Response) => ({
  status: res.status,
  retryAfter: res.headers.get("retry-after"),
  cacheControl: res.headers.get("cache-control"),
});

async function mintSignedInCookie(): Promise<string> {
  const minting = createApp<AppEnv>({});
  minting.use("*", createAnonymousSession<AppEnv>({ ring: resolveCsrfRing, storage: "cookie" }));
  mapHandler(minting, "GET", "/mint", (context) => {
    sessionCtx.get(getAppContext(context)).set("auth.sessionToken", "a".repeat(43));
    return new Response(null, { status: 204 });
  });
  const minted = await minting.request("/mint", {}, createMinimumEnv());
  return minted.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

afterEach(() => {
  setSystemTime();
});

describe("the maintenance gate while MAINTENANCE_MODE is on", () => {
  it("keeps GET /api/health open", async () => {
    const res = await app.request("/api/health", {}, envUnder("on"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("keeps a static asset open", async () => {
    const env = createMinimumEnv({ MAINTENANCE_MODE: "on", ASSETS: createFakeAssetsFetcher({ "/assets/logo.svg": "<svg></svg>" }) });
    const res = await app.request("/assets/logo.svg", {}, env);

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("<svg></svg>");
  });

  for (const path of ["/api/health", "/logo.svg"]) {
    it(`answers GET ${path} to a signed-in browser without a statement reaching D1`, async () => {
      const statements: string[] = [];
      const DB = createFakeAuthD1([], {
        failOn: (sql) => {
          statements.push(sql);
          return new Error("D1 is down");
        },
      });
      const cookie = await mintSignedInCookie();
      const ASSETS = createFakeAssetsFetcher({ "/logo.svg": "<svg></svg>" });

      const open = await app.request(path, { headers: { cookie } }, createMinimumEnv({ DB, ASSETS, MAINTENANCE_MODE: "on" }));
      expect([open.status, statements]).toEqual([200, []]);

      // The same cookie reads D1 with the switch off, so it does carry a sign-in.
      await app.request(path, { headers: { cookie } }, createMinimumEnv({ DB, ASSETS }));
      expect(statements).toHaveLength(1);
    });
  }

  for (const path of ["/auth/signin", "/account", "/admin", "/authorize", "/signout"]) {
    it(`closes GET ${path} with a 503 that is not stored and says when to retry`, async () => {
      expect(answered(await app.request(path, {}, envUnder("on")))).toEqual(CLOSED);
    });
  }

  it("closes the sign-in form's POST", async () => {
    expect(answered(await app.request("/auth/signin", { method: "POST" }, envUnder("on")))).toEqual(CLOSED);
  });

  it("closes the deep health check to a monitor carrying the health secret", async () => {
    const res = await app.request("/api/health/deep", { headers: { "x-health-secret": fixtures.HEALTH_SECRET } }, envUnder("on"));

    expect(answered(res)).toEqual(CLOSED);
  });
});

describe("the maintenance gate while MAINTENANCE_MODE holds an instant", () => {
  it("counts Retry-After down to a future one", async () => {
    setSystemTime(new Date(NOW));

    expect(answered(await app.request("/auth/signin", {}, envUnder("2027-01-31T13:00:00Z")))).toEqual({ ...CLOSED, retryAfter: "3600" });
  });

  it("stays closed past it", async () => {
    setSystemTime(new Date(NOW));

    expect(answered(await app.request("/auth/signin", {}, envUnder("2027-01-31T11:00:00Z")))).toEqual(CLOSED);
  });
});

describe("AuthBackChannel while MAINTENANCE_MODE is on", () => {
  const METHODS = ["token", "resolve", "revoke", "deletions", "userExists"] as const;
  const CREDENTIALS = { clientId: "01890a5d-ac96-774b-bcce-b302099a8060", clientSecret: "s".repeat(43) };

  function openChannel(overrides: Parameters<typeof createMinimumEnv>[0]) {
    const statements: string[] = [];
    const DB = createFakeAuthD1([], {
      failOn: (sql) => {
        statements.push(sql);
        return null;
      },
    });
    return { channel: new AuthBackChannel(createFakeExecutionContext() as never, createMinimumEnv({ DB, ...overrides })), statements };
  }

  for (const method of METHODS) {
    it(`answers ${method} unavailable without a statement reaching D1`, async () => {
      const { channel, statements } = openChannel({ MAINTENANCE_MODE: "on" });

      expect(await channel[method](CREDENTIALS)).toEqual({ ok: false, error: "unavailable" });
      expect(await channel[method](undefined)).toEqual({ ok: false, error: "unavailable" });
      expect(statements).toEqual([]);
    });

    it(`hands ${method} to the service once the switch is off`, async () => {
      const { channel } = openChannel({});

      expect(await channel[method](undefined)).toEqual({ ok: false, error: "invalid_client" });
    });
  }
});

describe("scheduled while MAINTENANCE_MODE is on", () => {
  let db: TestD1;

  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(() => db.reset());

  async function runWith(overrides: Parameters<typeof createMinimumEnv>[0]) {
    const at = Date.now();
    await db.binding.exec(`INSERT INTO auth_challenges (key, value, expires_at) VALUES ('auth:challenge||lapsed', '{}', ${at - 1})`);
    const capture = captureLogs();
    const built = createWorker(securityHeaders, () => [capture.channel]);
    const controller = { scheduledTime: at, cron: "0 * * * *", noRetry: () => {} };
    await createWorkerModule(built.app, built.purge).scheduled(controller, createMinimumEnv({ DB: db.binding, ...overrides }));
    return { kept: await db.rows("SELECT key FROM auth_challenges"), logged: capture.records.length };
  }

  it("purges nothing and logs nothing", async () => {
    expect(await runWith({ MAINTENANCE_MODE: "on" })).toEqual({ kept: [{ key: "auth:challenge||lapsed" }], logged: 0 });
  });

  it("purges the same row once the switch is off", async () => {
    expect(await runWith({})).toEqual({ kept: [], logged: 4 });
  });
});
