import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { checkSchemaHealth } from "@y-core/forge/storage/db";
import { openBunD1 } from "@y-core/forge/testing/d1/bun";
import type { TestD1 } from "@y-core/forge/testing/d1/bun";

import { fixtures } from "../../src/app/secrets.fixtures";
import { app } from "./app";
import { createFakeFailingD1, createMinimumEnv, SITE_ORIGIN } from "./bindings";

describe("GET /api/health", () => {
  it("answers liveness alone, naming no check", async () => {
    const response = await app.request("/api/health", {}, createMinimumEnv());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe("GET /api/health/deep", () => {
  let db: TestD1;

  beforeEach(async () => {
    db = await openBunD1();
  });

  afterEach(() => db.dispose());

  const deep = (headers: Record<string, string>, DB: unknown = db.binding) =>
    app.request("/api/health/deep", { headers }, createMinimumEnv({ DB }));
  const monitor = { "x-health-secret": fixtures.HEALTH_SECRET };

  // `openBunD1` applies the migrations without the record `forge db migrate` keeps of them.
  async function recordFingerprint(): Promise<void> {
    await db.binding.exec("CREATE TABLE _forge_migrations (id INTEGER PRIMARY KEY, fingerprint TEXT) STRICT");
    const { actual } = await checkSchemaHealth(db.binding);
    await db.binding.prepare("INSERT INTO _forge_migrations (fingerprint) VALUES (?)").bind(actual).run();
    expect((await checkSchemaHealth(db.binding)).state).toBe("match");
  }

  it("answers 200 with every check true over a migrated database whose schema matches its fingerprint", async () => {
    await recordFingerprint();

    const response = await deep(monitor);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, checks: { csrf: true, db: true, schema: true } });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 503 when D1 fails every statement", async () => {
    const response = await deep(monitor, createFakeFailingD1(""));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, checks: { csrf: true, db: false, schema: false } });
  });

  it("answers 503 naming the schema alone when it drifted from its fingerprint", async () => {
    await recordFingerprint();
    await db.binding.exec("CREATE TABLE drifted (id INTEGER PRIMARY KEY) STRICT");

    const response = await deep(monitor);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ok: false, checks: { csrf: true, db: true, schema: false } });
  });

  it("answers 503 over a database no migration has reached, which the schema check alone passes", async () => {
    const migrations = mkdtempSync(join(tmpdir(), "auth-forge-no-migrations-"));
    const unmigrated = await openBunD1({ migrations });
    try {
      const response = await deep(monitor, unmigrated.binding);

      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false, checks: { csrf: true, db: false, schema: true } });
    } finally {
      await unmigrated.dispose();
      rmSync(migrations, { recursive: true, force: true });
    }
  });

  it("refuses a request with no health secret with 403", async () => {
    const response = await deep({});

    expect(response.status).toBe(403);
    expect(await response.text()).toBe("Forbidden");
  });

  it("refuses a request carrying the wrong health secret with 403", async () => {
    const response = await deep({ "x-health-secret": "f".repeat(64) });

    expect(response.status).toBe(403);
    expect(await response.text()).toBe("Forbidden");
  });
});

describe("OPTIONS /api/health, a cross-origin preflight", () => {
  const preflight = (origin: string) =>
    app.request("/api/health", { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "GET" } }, createMinimumEnv());

  it("grants the site's own origin by name, varying on Origin", async () => {
    const response = await preflight(SITE_ORIGIN);

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://example.com");
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("grants a foreign origin nothing, still varying on Origin", async () => {
    const response = await preflight("https://evil.example");

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("answers from behind the global chain, carrying its security headers", async () => {
    const response = await preflight(SITE_ORIGIN);

    expect(response.status).toBe(204);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });
});
