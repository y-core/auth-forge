import { describe, expect, it } from "bun:test";

import { fixtures } from "../../src/app/secrets.fixtures";
import { app } from "./app";
import { createMinimumEnv, SITE_ORIGIN } from "./bindings";

describe("GET /api/health", () => {
  it("answers liveness alone, naming no check", async () => {
    const response = await app.request("/api/health", {}, createMinimumEnv());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe("GET /api/health/deep", () => {
  const deep = (headers: Record<string, string>) => app.request("/api/health/deep", { headers }, createMinimumEnv());

  it("runs the checks for a monitor carrying the health secret", async () => {
    const response = await deep({ "x-health-secret": fixtures.HEALTH_SECRET });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, checks: { csrf: true } });
    expect(response.headers.get("cache-control")).toBe("no-store");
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
