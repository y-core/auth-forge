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
