import { describe, expect, it } from "bun:test";

import { configStore, SITE_ORIGIN } from "../../src/app/config";
import { CONFIG_ENV } from "../env";

describe("configStore — SITE_ORIGIN falls through to the literal", () => {
  it("derives allowedOrigins from the devbox origin alone when the environment carries none", () => {
    const config = configStore.get(CONFIG_ENV);

    expect(config.site.url.allowedOrigins).toEqual([SITE_ORIGIN]);
  });
});
