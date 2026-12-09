import { listRoutePaths } from "@y-core/forge/router";
import { defineSiteConfig } from "@y-core/forge/site";

import { SITE_ORIGIN } from "../src/app/config";
import { routes } from "../src/routes";
import { ASSET_PUBLIC_PREFIX } from "./paths";

const served = listRoutePaths(routes);

export default defineSiteConfig({
  origin: SITE_ORIGIN,
  pages: served,
  // An auth host has no page a search engine should list, so every crawler is turned away at the root.
  robots: { rules: [{ userAgent: "*", disallow: ["/"] }] },
  zone: { allow: { action: "managed_challenge", paths: served, prefixes: [`${ASSET_PUBLIC_PREFIX}/`], files: [] } },
});
