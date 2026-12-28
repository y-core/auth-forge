import { describe, expect, it } from "bun:test";

import { createApp } from "@y-core/forge/app";
import { findElements } from "@y-core/forge/testing";

import { configStore, securityHeaders } from "../../src/app/config";
import { registerMiddleware } from "../../src/app/middleware";
import type { AppEnv } from "../../src/app/types";
import { app, quietChannels } from "./app";
import { createMinimumEnv } from "./bindings";

describe("registerMiddleware", () => {
  it("refuses contributions that supply no session, so no CSRF token is ever minted unbound", () => {
    const bare = createApp<AppEnv>({ config: configStore });

    expect(() => registerMiddleware(bare, securityHeaders, quietChannels, [])).toThrow(/session/);
  });
});

describe("the 500 page", () => {
  it("links to the account home", async () => {
    const ASSETS = { fetch: () => Promise.reject(new Error("the assets binding is down")) };
    const res = await app.request("/no-such-asset", {}, createMinimumEnv({ ASSETS }));

    expect(res.status).toBe(500);
    expect(findElements(await res.text(), "a")).toEqual(['<a href="/account">Back to safety</a>']);
  });
});
