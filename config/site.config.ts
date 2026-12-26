import { listRoutePaths } from "@y-core/forge/router";
import { defineSiteConfig } from "@y-core/forge/site";

import { SITE_ORIGIN } from "../src/app/config";
import { accountMap, adminMap, APPROVAL_PATH, authMap, issuerAdminMap, issuerMap } from "../src/auth/app/routes";
import { routes } from "../src/routes";
import { ASSET_PUBLIC_PREFIX } from "./paths";

const served = [...[routes, authMap, accountMap, adminMap, issuerMap, issuerAdminMap].flatMap((map) => listRoutePaths(map)), APPROVAL_PATH];
// One prefix for the app pages: a clause per route puts the rule over Cloudflare's 4096-character limit.
const appPages = `${issuerAdminMap.clients.list.href()}/`;
const publicPages = [authMap.signin.pattern.source, authMap.signup.pattern.source];

export const siteConfig = defineSiteConfig({
  origin: SITE_ORIGIN,
  pages: publicPages,
  robots: { rules: [{ userAgent: "*", disallow: ["/"] }] },
  zone: {
    allow: {
      action: "managed_challenge",
      paths: served.filter((path) => !path.startsWith(appPages)),
      prefixes: [`${ASSET_PUBLIC_PREFIX}/`, appPages],
      files: [],
    },
  },
});
