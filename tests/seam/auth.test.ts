import { describe, expect, it } from "bun:test";

import { assets } from "@assets";
import { findElement, findElements, readAttribute, readAttributeValues } from "@y-core/forge/testing";

import type { AppEnv } from "../../src/app/types";
import { app } from "./app";
import { CLIENT_IP, SITE_ORIGIN, createAuthEnv, createLimiters, createMinimumEnv } from "./bindings";

// The PKCE challenge is RFC 7636 Appendix B's.
const AUTHORIZE =
  "/authorize?response_type=code&client_id=notes&redirect_uri=https%3A%2F%2Fnotes.example.test%2Fauth%2Fcallback&state=s-1" +
  "&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256";

function get(path: string, env: AppEnv) {
  return app.request(path, { headers: { "CF-Connecting-IP": CLIENT_IP } }, env);
}

function postSignin(env: AppEnv) {
  return app.request(
    "/auth/signin",
    {
      method: "POST",
      headers: { "CF-Connecting-IP": CLIENT_IP, Origin: SITE_ORIGIN, "Content-Type": "application/x-www-form-urlencoded" },
      body: "email=visitor%40example.test",
    },
    env,
  );
}

function readRedirect(response: Response) {
  const location = new URL(response.headers.get("location") ?? "", "https://location.invalid");
  return { status: response.status, origin: location.origin, pathname: location.pathname, query: Object.fromEntries(location.searchParams) };
}

function withoutLimiter(name: keyof ReturnType<typeof createLimiters>): AppEnv {
  const { [name]: _absent, ...bound } = createLimiters();
  return { ...createMinimumEnv(), ...bound, DB: createAuthEnv().DB };
}

describe("auth host mount", () => {
  it("serves the sign-in page at GET /auth/signin", async () => {
    const response = await get("/auth/signin", createAuthEnv());

    const html = await response.text();
    expect(response.status).toBe(200);
    expect(readAttribute(html, "action", 'data-slot="form"')).toBe("/auth/signin");
    expect(readAttribute(html, "method", 'data-slot="form"')).toBe("post");
    expect(readAttribute(html, "type", 'name="email"')).toBe("email");
  });

  it("renders the sign-in page in the document shell, linking the built stylesheet, script and sprite", async () => {
    const response = await get("/auth/signin", createAuthEnv());

    const html = await response.text();
    expect(response.status).toBe(200);
    expect(readAttributeValues(html, "href", 'rel="stylesheet"')).toEqual([assets.path("css/main.css")]);
    expect(readAttributeValues(html, "src", 'type="module"')).toEqual([assets.path("js/main.js")]);
    expect(findElements(html, "div", 'data-slot="announcer"')).toEqual([
      '<div data-slot="announcer" data-scope="announcer" class="sr-only"><div data-slot="announcer-polite" aria-live="polite"></div><div data-slot="announcer-assertive" aria-live="assertive"></div></div>',
    ]);
    expect(readAttribute(findElement(findElement(html, "div", 'data-slot="card-footer"'), "use"), "href")).toBe(
      `${assets.path("svg/sprite.svg")}#icon-mail`,
    );
  });

  it("redirects an unsigned GET /authorize to sign-in, carrying the whole authorize URL as next", async () => {
    const response = await get(AUTHORIZE, createAuthEnv());

    expect(readRedirect(response)).toEqual({
      status: 302,
      origin: "https://location.invalid",
      pathname: "/auth/signin",
      query: { next: AUTHORIZE },
    });
  });

  it.each([["/account/factors"], ["/admin/users"], ["/admin/clients"]])(
    "redirects an unsigned GET %s to sign-in with next naming it",
    async (path) => {
      const response = await get(path, createAuthEnv());

      expect(readRedirect(response)).toEqual({ status: 302, origin: "https://location.invalid", pathname: "/auth/signin", query: { next: path } });
    },
  );
});

describe("auth host rate limits", () => {
  it("answers the 11th sign-in POST from one client with 429, while /authorize from that client is still served", async () => {
    const env = createAuthEnv();
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      last = await postSignin(env);
      statuses.push(last.status);
    }

    expect(statuses).toEqual([403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 429]);
    expect(last?.headers.get("retry-after")).toBe("60");
    expect(await last?.text()).toBe("Too many requests. Please try again later.");
    expect(readRedirect(await get(AUTHORIZE, env))).toEqual({
      status: 302,
      origin: "https://location.invalid",
      pathname: "/auth/signin",
      query: { next: AUTHORIZE },
    });
  });

  it("keys the sign-in limit per route, so GET /auth/signup is served after ten sign-in POSTs", async () => {
    const env = createAuthEnv();
    for (let attempt = 0; attempt < 10; attempt += 1) await postSignin(env);

    expect((await get("/auth/signup", env)).status).toBe(200);
  });

  it.each([
    ["AUTH_LIMITER", "/auth/signin"],
    ["AUTH_LIMITER", "/auth/verify"],
    ["FRONT_LIMITER", "/account/factors"],
    ["FRONT_LIMITER", AUTHORIZE],
    ["ADMIN_LIMITER", "/admin/users"],
    ["ADMIN_LIMITER", "/admin/clients"],
  ] as const)("fails closed with 503 when %s is absent, at GET %s", async (limiter, path) => {
    const response = await get(path, withoutLimiter(limiter));

    expect(response.status).toBe(503);
    expect(await response.text()).toBe("Service Unavailable");
  });
});
