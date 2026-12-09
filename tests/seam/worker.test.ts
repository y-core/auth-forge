import { describe, expect, it } from "bun:test";

import { createMockExecutionContext } from "@y-core/forge/testing";

import { AuthBackChannel } from "../../src/worker";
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
