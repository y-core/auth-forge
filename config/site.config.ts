import { listRoutePaths } from "@y-core/forge/router";
import { defineSiteConfig } from "@y-core/forge/site";

import { SITE_ORIGIN } from "../src/app/config";
import { accountMap, adminMap, APPROVAL_PATH, authMap, issuerAdminMap, issuerMap } from "../src/auth/app/routes";
import { routes } from "../src/routes";
import { ASSET_PUBLIC_PREFIX } from "./paths";

const served = [...[routes, authMap, accountMap, adminMap, issuerMap, issuerAdminMap].flatMap((map) => listRoutePaths(map)), APPROVAL_PATH];
const publicPages = [authMap.signin.pattern.source, authMap.signup.pattern.source];

export const siteConfig = defineSiteConfig({
  origin: SITE_ORIGIN,
  pages: publicPages,
  // An auth host has no page a search engine should list, so every crawler is turned away at the root.
  robots: { rules: [{ userAgent: "*", disallow: ["/"] }] },
  zone: { allow: { action: "managed_challenge", paths: served, prefixes: [`${ASSET_PUBLIC_PREFIX}/`], files: [] } },
});
