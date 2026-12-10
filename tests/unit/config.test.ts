import { describe, expect, it } from "bun:test";

import { configStore } from "../../src/app/config";
import { CONFIG_ENV } from "../env";

describe("configStore — SITE_ORIGIN falls through to the literal", () => {
  it("derives allowedOrigins from https://auth-forge.com alone when the environment carries none", () => {
    const config = configStore.get(CONFIG_ENV);

    expect(config.site.url.allowedOrigins).toEqual(["https://auth-forge.com"]);
  });

  it("derives allowedOrigins from the origin forge cf dev passes, so the devbox origin is still admitted", () => {
    const config = configStore.get({ ...CONFIG_ENV, SITE_ORIGIN: "https://auth-forge.devbox.test:8443" });

    expect(config.site.url.allowedOrigins).toEqual(["https://auth-forge.devbox.test:8443"]);
  });
});

describe("configStore — ADMIN_APPROVAL_CODE is optional, and a set one is at least 32 characters", () => {
  it("resolves approvalCode to undefined when the binding is absent, so the deleted secret closes the claim", () => {
    const { ADMIN_APPROVAL_CODE: _deleted, ...env } = CONFIG_ENV;

    expect(configStore.get(env).security.approvalCode).toBeUndefined();
  });

  it("resolves approvalCode to undefined when the binding is the empty string", () => {
    expect(configStore.get({ ...CONFIG_ENV, ADMIN_APPROVAL_CODE: "" }).security.approvalCode).toBeUndefined();
  });

  it("resolves approvalCode to a 32-character code unchanged", () => {
    const code = "b".repeat(32);

    expect(configStore.get({ ...CONFIG_ENV, ADMIN_APPROVAL_CODE: code }).security.approvalCode).toBe(code);
  });

  it("refuses a 31-character code, naming the binding and the failed length check but never the value", () => {
    const code = "c".repeat(31);

    expect(() => configStore.get({ ...CONFIG_ENV, ADMIN_APPROVAL_CODE: code })).toThrow(
      new Error("Invalid environment: ADMIN_APPROVAL_CODE: min_length"),
    );
  });
});
