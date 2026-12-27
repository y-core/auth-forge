import { describe, expect, it } from "bun:test";

import { SITE_ORIGIN } from "../../src/app/config";
// warden-allow apps-testing-no-config-test — the cases hold the route to `SITE_ORIGIN` and every other address closed, which no code reads
import config from "../../wrangler.jsonc";

describe("the addresses the deployed Worker answers on", () => {
  it("are the SITE_ORIGIN host alone, as a custom domain", () => {
    expect(config.routes).toEqual([{ pattern: new URL(SITE_ORIGIN).host, custom_domain: true }]);
    expect(config.route).toBeUndefined();
  });

  it("include no workers.dev subdomain and no preview URL", () => {
    expect({ workers_dev: config.workers_dev, preview_urls: config.preview_urls }).toEqual({ workers_dev: false, preview_urls: false });
  });
});

describe("the local environments", () => {
  it.each(["dev", "test"] as const)("env.%s has no route, no workers.dev subdomain and no preview URL", (name) => {
    const { route, routes, workers_dev, preview_urls } = config.env[name];

    expect({ routes, route, workers_dev, preview_urls }).toEqual({ routes: [], route: undefined, workers_dev: false, preview_urls: false });
  });
});
