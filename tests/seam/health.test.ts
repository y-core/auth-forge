import { describe, expect, it } from "bun:test";

import { fixtures } from "../../src/app/secrets.fixtures";
import { app } from "./app";
import { createMinimumEnv } from "./bindings";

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
