import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { renderSitemapXml, resolveSiteConfig } from "@y-core/forge/site";

// warden-allow apps-testing-no-config-test — the cases read the built files, and the config is only their input
import { siteConfig } from "../../config/site.config";

function readBuilt(file: string): string {
  return readFileSync(fileURLToPath(new URL(`../../public/${file}`, import.meta.url)), "utf8");
}

describe("the sitemap.xml the asset build writes", () => {
  it("lists the sign-in and sign-up pages and nothing else", () => {
    const xml = readBuilt("sitemap.xml");

    expect([...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => new URL(m[1] ?? "").pathname)).toEqual(["/auth/signin", "/auth/signup"]);
  });

  it("is the current site config's sitemap, not a stale build", () => {
    expect(readBuilt("sitemap.xml")).toBe(renderSitemapXml(resolveSiteConfig(siteConfig)));
  });
});

describe("the robots.txt the asset build writes", () => {
  it("turns every crawler away at the root and advertises no sitemap", () => {
    expect(readBuilt("robots.txt")).toBe("User-agent: *\nDisallow: /\n");
  });
});
