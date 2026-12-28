import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { assets } from "@assets";
import { AUTH_OTP_GUESS_CEILING } from "@y-core/forge/auth";
import { createAuthClientGrantStore, createAuthClientStore } from "@y-core/forge/auth/issuer";
import { FORM_MAX_BYTES_DEFAULT } from "@y-core/forge/form";
import type { CloudflareEmailAddress, SendEmailBinding } from "@y-core/forge/services/mail";
import { createD1Client } from "@y-core/forge/storage/db";
import { captureLogs, findElement, findElements, findTag, readAttribute, readAttributeValues, readInnerMarkup } from "@y-core/forge/testing";
import { openBunD1 } from "@y-core/forge/testing/d1/bun";
import type { TestD1 } from "@y-core/forge/testing/d1/bun";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";

import { securityHeaders } from "../../src/app/config";
import { fixtures } from "../../src/app/secrets.fixtures";
import type { AppEnv } from "../../src/app/types";
import { createWorker } from "../../src/worker";
import { CONFIG_ENV } from "../env";
import { app } from "./app";
import { CLIENT_IP, SITE_ORIGIN, createAuthEnv, createFakeFailingD1, createLimiters, createMinimumEnv } from "./bindings";
import { findLeakedSecrets } from "./logs";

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

const EMAIL_CHANGE_CONFIRM = "/account/email-change/confirm";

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

  it("renders the sign-in page in the document shell, linking the built stylesheet and script, under forge's top bar naming the host", async () => {
    const response = await get("/auth/signin", createAuthEnv());

    const html = await response.text();
    expect(response.status).toBe(200);
    expect(readAttributeValues(html, "href", 'rel="stylesheet"')).toEqual([assets.path("css/main.css")]);
    expect(readAttributeValues(html, "src", 'type="module"')).toEqual([assets.path("js/main.js")]);
    expect(findElements(html, "div", 'data-slot="announcer"')).toEqual([
      '<div data-slot="announcer" data-scope="announcer" class="sr-only"><div data-slot="announcer-polite" aria-live="polite"></div><div data-slot="announcer-assertive" aria-live="assertive"></div></div>',
    ]);
    expect(findElement(html, "span", 'data-ref="auth-brand"')).toBe(
      '<span data-ref="auth-brand" class="flex items-center gap-2"><span class="text-sm font-semibold text-foreground">Auth forge</span></span>',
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

describe("the sign-in page while the client store is down", () => {
  it("still renders for a visitor /authorize sent, and logs the failed client read through the app's channels", async () => {
    const capture = captureLogs();
    const next = AUTHORIZE.replace("client_id=notes", "client_id=01890a5d-ac96-774b-bcce-b302099a8060");
    const env = createMinimumEnv({ ...createLimiters(), DB: createFakeFailingD1("auth_clients") });

    const response = await createWorker(securityHeaders, () => [capture.channel]).app.request(
      `${SITE_ORIGIN}/auth/signin?${new URLSearchParams({ next }).toString()}`,
      { headers: { "CF-Connecting-IP": CLIENT_IP } },
      env,
    );

    expect(response.status).toBe(200);
    expect(readAttribute(await response.text(), "type", 'name="email"')).toBe("email");
    expect(capture.records.filter((record) => record.level === "error")).toMatchObject([
      { prefix: "auth", message: "auth issuer journey client read failed", data: { code: "unavailable", operation: "clients.findById" } },
    ]);
  });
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

  it("answers the 11th GET of the email-change link's page from one client with 429, on the sign-in limit rather than the account pages'", async () => {
    const env = createAuthEnv();
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      last = await get(EMAIL_CHANGE_CONFIRM, env);
      statuses.push(last.status);
    }

    expect(statuses).toEqual([422, 422, 422, 422, 422, 422, 422, 422, 422, 422, 429]);
    expect(last?.headers.get("retry-after")).toBe("60");
    expect(await last?.text()).toBe("Too many requests. Please try again later.");
  });

  it("keys the email-change link's limit per route, so its page is still served after ten sign-in POSTs", async () => {
    const env = createAuthEnv();
    for (let attempt = 0; attempt < 10; attempt += 1) await postSignin(env);

    expect((await get(EMAIL_CHANGE_CONFIRM, env)).status).toBe(422);
  });

  it.each([
    ["FRONT_LIMITER", 60, "/account/factors", "/account/totp"],
    ["FRONT_LIMITER", 60, "/account/factors", "/authorize"],
    ["ADMIN_LIMITER", 30, "/admin/clients", "/admin/clients/new"],
  ] as const)("keys %s per route, so a client that has spent its %i on GET %s is still served GET %s", async (_name, limit, spentPath, path) => {
    const env = createAuthEnv();

    const { statuses } = await spend(limit + 1, () => get(spentPath, env));

    expect(statuses).toEqual([...repeated(302, limit), 429]);
    expect((await get(path, env)).status).toBe(302);
  });

  it.each([
    ["AUTH_LIMITER", "/auth/signin"],
    ["AUTH_LIMITER", "/auth/verify"],
    ["AUTH_LIMITER", "/auth/approve"],
    ["AUTH_LIMITER", EMAIL_CHANGE_CONFIRM],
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

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

// A strict build throws on the fixtures' testing secret; siteverify is stubbed, so any other value serves.
const TURNSTILE_SECRET = "seam-turnstile-secret";

const ADA_ID = "01890a5d-ac96-774b-bcce-b302099a8057";
const ADA_EMAIL = "ada@example.com";
const CALLBACK = "https://notes.example.test/auth/callback";

const siteHostname = new URL(SITE_ORIGIN).hostname;

function solvedToken(action: string, hostname = siteHostname): string {
  return `stand-in:${action}@${hostname}`;
}

function shiftEveryDigit(code: string): string {
  return code.replace(/\d/g, (digit) => String((Number(digit) + 1) % 10));
}

const STAND_IN_TOKEN = /^stand-in:([A-Za-z0-9_-]{1,32})@(.+)$/;

interface Siteverified {
  readonly secret: string;
  readonly response: string;
  readonly remoteip?: string;
}

interface SentMail {
  readonly from: CloudflareEmailAddress;
  readonly to: CloudflareEmailAddress | undefined;
  readonly text: string;
}

let db: TestD1;
let siteverified: Siteverified[];
let sent: SentMail[];
let unexpected: string[];
const realFetch = globalThis.fetch;

function createFakeNetwork(): void {
  siteverified = [];
  sent = [];
  unexpected = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === SITEVERIFY_URL) {
      const asked = JSON.parse(String(init?.body)) as Siteverified;
      siteverified.push(asked);
      const solved = STAND_IN_TOKEN.exec(asked.response);
      return Response.json(solved === null ? { success: false } : { success: true, action: solved[1], hostname: solved[2] });
    }
    unexpected.push(url);
    return new Response(null, { status: 599 });
  }) as typeof fetch;
}

const fakeEmail: SendEmailBinding = {
  send: (message) => {
    sent.push({ from: message.from, to: message.to[0], text: message.text ?? "" });
    return Promise.resolve({ messageId: "seam-message" });
  },
};

function sqliteEnv(): AppEnv {
  return createMinimumEnv({ ...createLimiters(), DB: db.binding, EMAIL: fakeEmail, TURNSTILE_SECRET_KEY: TURNSTILE_SECRET });
}

async function seedUser(id: string, email: string): Promise<void> {
  const now = Date.now();
  await db.binding.exec(
    `INSERT INTO auth_users (id, email, email_key, email_verified_at, is_admin, created_at, updated_at)
     VALUES (unhex('${id.replaceAll("-", "")}'), '${email}', '${email}', ${now}, 0, ${now}, ${now})`,
  );
}

function seedAda(): Promise<void> {
  return seedUser(ADA_ID, ADA_EMAIL);
}

function formBody(html: string): URLSearchParams {
  const form = findElement(html, "form");
  const body = new URLSearchParams();
  for (const match of form.matchAll(/<input\b([^>]*)>/g)) {
    const tag = match[1] ?? "";
    const name = /\sname="([^"]*)"/.exec(tag)?.[1];
    if (name !== undefined) body.set(name, /\svalue="([^"]*)"/.exec(tag)?.[1] ?? "");
  }
  return body;
}

function openBrowser(env: AppEnv, target: typeof app = app, jar: { cookie: string } = { cookie: "" }) {
  async function send(path: string, init: RequestInit = {}, override: Record<string, string> = {}): Promise<Response> {
    const headers = {
      "CF-Connecting-IP": CLIENT_IP,
      Origin: SITE_ORIGIN,
      "Sec-Fetch-Site": "same-origin",
      ...(jar.cookie === "" ? {} : { cookie: jar.cookie }),
      ...override,
    };
    const res = await target.request(`${SITE_ORIGIN}${path}`, { ...init, headers }, env);
    const set = res.headers.getSetCookie().find((line) => line.startsWith("__Host-session="));
    if (set !== undefined) jar.cookie = set.split(";")[0] ?? jar.cookie;
    return res;
  }
  async function openForm(path: string): Promise<URLSearchParams> {
    const res = await send(path);
    expect(res.status).toBe(200);
    return formBody(await res.text());
  }
  return {
    jar,
    send,
    openForm,
    submit: (path: string, body: URLSearchParams, override: Record<string, string> = {}) => send(path, { method: "POST", body }, override),
  };
}

type Browser = ReturnType<typeof openBrowser>;

async function signinForm(browser: Browser, token: string | null): Promise<URLSearchParams> {
  const body = await browser.openForm("/auth/signin");
  body.set("email", ADA_EMAIL);
  if (token !== null) body.set("cf-turnstile-response", token);
  return body;
}

const CHALLENGE_REFUSED =
  `<p data-slot="field-error" class="text-sm font-normal text-destructive-text" id="field-email-error">` +
  `<svg data-slot="icon" viewBox="0 0 24 24" class="me-2 inline-block size-4" aria-hidden="true"><use href="${assets.path("svg/sprite.svg")}#icon-alert"></use></svg>` +
  "The security check did not pass. Try again.</p>";

function fieldErrorsOf(html: string): string[] {
  return findElements(html, "p", 'data-slot="field-error"');
}

describe("Turnstile on the sign-in form", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("passes a POST carrying a token solved for the sign-in action on this host, verifying it once and mailing the code", async () => {
    const browser = openBrowser(sqliteEnv());
    const token = solvedToken("auth-signin");

    const res = await browser.submit("/auth/signin", await signinForm(browser, token));

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/auth/verify");
    expect(siteverified).toEqual([{ secret: TURNSTILE_SECRET, response: token, remoteip: CLIENT_IP }]);
    expect(sent.map((mail) => mail.to)).toEqual([ADA_EMAIL]);
    expect(sent.map((mail) => mail.from)).toEqual([{ email: CONFIG_ENV.EMAIL_FROM ?? "", name: "Auth forge" }]);
  });

  it("refuses a POST with a valid CSRF token and origin but no Turnstile token with 422, never asking siteverify and mailing nothing", async () => {
    const browser = openBrowser(sqliteEnv());

    const res = await browser.submit("/auth/signin", await signinForm(browser, null));

    expect(res.status).toBe(422);
    expect(fieldErrorsOf(await res.text())).toEqual([CHALLENGE_REFUSED]);
    expect(siteverified).toEqual([]);
    expect(sent).toEqual([]);
  });

  it.each([
    ["siteverify rejects", "unsolved-token"],
    ["was solved for the sign-up action", solvedToken("auth-signup")],
    ["was solved on another hostname", solvedToken("auth-signin", "evil.example")],
  ])("refuses a POST whose token %s with 422, mailing nothing", async (_label, token) => {
    const browser = openBrowser(sqliteEnv());

    const res = await browser.submit("/auth/signin", await signinForm(browser, token));

    expect(res.status).toBe(422);
    expect(fieldErrorsOf(await res.text())).toEqual([CHALLENGE_REFUSED]);
    expect(siteverified.map((asked) => asked.response)).toEqual([token]);
    expect(sent).toEqual([]);
  });
});

const APPROVE = "/auth/approve?next=%2Fadmin%2Felevate";

// Shaped like the configured code, so only its value is wrong.
const WRONG_APPROVAL_CODE = "0".repeat(64);

const APPROVAL_REFUSED =
  `<p data-slot="field-error" class="text-sm font-normal text-destructive-text" id="field-code-error">` +
  `<svg data-slot="icon" viewBox="0 0 24 24" class="me-2 inline-block size-4" aria-hidden="true"><use href="${assets.path("svg/sprite.svg")}#icon-alert"></use></svg>` +
  "That approval did not go through. Try again.</p>";

async function approvalForm(browser: Browser, code: string, token: string | null): Promise<URLSearchParams> {
  const body = await browser.openForm(APPROVE);
  body.set("code", code);
  if (token !== null) body.set("cf-turnstile-response", token);
  return body;
}

describe("administrator approval prompt", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("serves GET /auth/approve with a form posting back to itself, carrying next", async () => {
    const res = await openBrowser(sqliteEnv()).send(APPROVE);

    expect(res.status).toBe(200);
    expect(readAttribute(findElement(await res.text(), "form"), "action")).toBe("/auth/approve?next=%2Fadmin%2Felevate");
  });

  it("redirects a POST carrying the configured code and a token solved for the approval action to next, verifying the token once", async () => {
    const browser = openBrowser(sqliteEnv());
    const token = solvedToken("approval");

    const res = await browser.submit(APPROVE, await approvalForm(browser, fixtures.ADMIN_APPROVAL_CODE, token));

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/admin/elevate");
    expect(siteverified).toEqual([{ secret: TURNSTILE_SECRET, response: token, remoteip: CLIENT_IP }]);
  });

  it("refuses a POST carrying a different 64-hex code with 422 and the approval refusal", async () => {
    const browser = openBrowser(sqliteEnv());
    const token = solvedToken("approval");

    const res = await browser.submit(APPROVE, await approvalForm(browser, WRONG_APPROVAL_CODE, token));

    expect(res.status).toBe(422);
    expect(fieldErrorsOf(await res.text())).toEqual([APPROVAL_REFUSED]);
    expect(siteverified.map((asked) => asked.response)).toEqual([token]);
  });

  it("refuses a POST carrying the configured code but no Turnstile token with 422, never asking siteverify", async () => {
    const browser = openBrowser(sqliteEnv());

    const res = await browser.submit(APPROVE, await approvalForm(browser, fixtures.ADMIN_APPROVAL_CODE, null));

    expect(res.status).toBe(422);
    expect(fieldErrorsOf(await res.text())).toEqual([APPROVAL_REFUSED]);
    expect(siteverified).toEqual([]);
  });

  it("refuses a POST carrying the configured code and a token solved for the sign-in action with 422", async () => {
    const browser = openBrowser(sqliteEnv());
    const token = solvedToken("auth-signin");

    const res = await browser.submit(APPROVE, await approvalForm(browser, fixtures.ADMIN_APPROVAL_CODE, token));

    expect(res.status).toBe(422);
    expect(fieldErrorsOf(await res.text())).toEqual([APPROVAL_REFUSED]);
    expect(siteverified.map((asked) => asked.response)).toEqual([token]);
  });

  it("refuses a cross-origin POST carrying the configured code with 403, never asking siteverify", async () => {
    const browser = openBrowser(sqliteEnv());
    const body = await approvalForm(browser, fixtures.ADMIN_APPROVAL_CODE, solvedToken("approval"));

    const res = await browser.submit(APPROVE, body, { Origin: "https://evil.example" });

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(siteverified).toEqual([]);
  });

  it("refuses a POST carrying the configured code but no CSRF token with 403, never asking siteverify", async () => {
    const browser = openBrowser(sqliteEnv());
    const body = await approvalForm(browser, fixtures.ADMIN_APPROVAL_CODE, solvedToken("approval"));
    body.delete("_csrf");

    const res = await browser.submit(APPROVE, body);

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(siteverified).toEqual([]);
  });

  it("answers the 11th GET /auth/approve from one client with 429", async () => {
    const env = sqliteEnv();
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      last = await get(APPROVE, env);
      statuses.push(last.status);
    }

    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 200, 429]);
    expect(last?.headers.get("retry-after")).toBe("60");
    expect(await last?.text()).toBe("Too many requests. Please try again later.");
  });

  it("logs a refused code as auth.approval.refused, and neither the refused nor the configured code reaches the log", async () => {
    const capture = captureLogs();
    const browser = openBrowser(sqliteEnv(), createWorker(securityHeaders, () => [capture.channel]).app);

    const refused = await browser.submit(APPROVE, await approvalForm(browser, WRONG_APPROVAL_CODE, solvedToken("approval")));
    const approved = await browser.submit(APPROVE, await approvalForm(browser, fixtures.ADMIN_APPROVAL_CODE, solvedToken("approval")));

    expect([refused.status, approved.status]).toEqual([422, 303]);
    // warden-allow apps-code-review-substring-markup — reads an array of log messages, not markup
    expect(capture.records.map((record) => record.message)).toContain("auth.approval.refused");
    expect(findLeakedSecrets(capture.records, [WRONG_APPROVAL_CODE, fixtures.ADMIN_APPROVAL_CODE])).toEqual([]);
  });
});

const ELEVATE = "/admin/elevate";

function withApprovalCode(code: string | undefined): AppEnv {
  const { ADMIN_APPROVAL_CODE: _configured, ...env } = sqliteEnv();
  return code === undefined ? env : { ...env, ADMIN_APPROVAL_CODE: code };
}

const CLOSED_CODES = [
  ["unset", undefined],
  ["empty", ""],
] as const;

describe("administrator approval with no code configured", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("sends a signed-in, enrolled and stepped-up GET /admin/elevate to the approval prompt while the code is configured", async () => {
    const browser = openBrowser(withApprovalCode(fixtures.ADMIN_APPROVAL_CODE));
    await signIn(browser);

    const res = await browser.send(ELEVATE);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/auth/approve?next=%2Fadmin%2Felevate");
  });

  it.each(CLOSED_CODES)("answers a signed-in, enrolled and stepped-up GET /admin/elevate with 404 when the code is %s", async (_label, code) => {
    const browser = openBrowser(withApprovalCode(code));
    await signIn(browser);

    const res = await browser.send(ELEVATE);

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
  });

  it.each(CLOSED_CODES)("redirects an anonymous GET /admin/elevate to sign-in with next naming it when the code is %s", async (_label, code) => {
    const res = await openBrowser(withApprovalCode(code)).send(ELEVATE);

    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/auth/signin?next=%2Fadmin%2Felevate");
  });

  it.each(CLOSED_CODES)("still serves GET /auth/signin when the code is %s", async (_label, code) => {
    const res = await openBrowser(withApprovalCode(code)).send("/auth/signin");

    expect(res.status).toBe(200);
    expect(readAttribute(await res.text(), "action", 'data-slot="form"')).toBe("/auth/signin");
  });

  it.each(CLOSED_CODES)("answers GET /auth/approve with 404 when the code is %s", async (_label, code) => {
    const res = await openBrowser(withApprovalCode(code)).send(APPROVE);

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
  });

  it.each(CLOSED_CODES)(
    "answers 404 to a signed-in POST of the formerly configured code from a prompt opened before the code became %s, never asking siteverify",
    async (_label, code) => {
      const configured = openBrowser(withApprovalCode(fixtures.ADMIN_APPROVAL_CODE));
      await signIn(configured);
      const body = await approvalForm(configured, fixtures.ADMIN_APPROVAL_CODE, solvedToken("approval"));
      siteverified.length = 0;

      const res = await openBrowser(withApprovalCode(code), app, configured.jar).submit(APPROVE, body);

      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not Found");
      expect(siteverified).toEqual([]);
      const elevate = await configured.send(ELEVATE);
      expect(elevate.status).toBe(302);
      expect(elevate.headers.get("location")).toBe("/auth/approve?next=%2Fadmin%2Felevate");
    },
  );
});

describe("administrator approval code length", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("serves GET /auth/approve with a 32-character code, the shortest the secret's declaration accepts", async () => {
    const res = await openBrowser(withApprovalCode("a".repeat(32))).send(APPROVE);

    expect(res.status).toBe(200);
  });

  it("fails GET /auth/signin closed with the error page's 500 when the code is a non-empty 31 characters", async () => {
    const res = await openBrowser(withApprovalCode("a".repeat(31))).send("/auth/signin");

    const html = await res.text();
    expect(res.status).toBe(500);
    expect(findElement(html, "h1")).toBe('<h1 class="mb-4 text-xl font-semibold">Something went wrong</h1>');
    expect(findElement(findElement(html, "div", "data-announce-failure"), "p")).toBe("<p>An unexpected error occurred.</p>");
  });
});

function expectedCsp(nonce: string, formAction = "'self'"): string {
  return (
    `default-src 'self'; script-src 'self' 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data:; ` +
    `font-src 'self'; connect-src 'self' https://challenges.cloudflare.com; form-action ${formAction}; frame-ancestors 'none'; ` +
    "frame-src 'self' https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; upgrade-insecure-requests"
  );
}

const CSP_NONCE = /'nonce-([^']*)'/;

function securityHeadersOf(res: Response) {
  const csp = res.headers.get("content-security-policy") ?? "";
  return {
    csp: csp.replace(CSP_NONCE, "'nonce-<nonce>'"),
    frameOptions: res.headers.get("x-frame-options"),
    cacheControl: res.headers.get("cache-control"),
  };
}

function nonceOf(res: Response): string {
  return CSP_NONCE.exec(res.headers.get("content-security-policy") ?? "")?.[1] ?? "";
}

const EXPECTED_HEADERS = { csp: expectedCsp("<nonce>"), frameOptions: "DENY", cacheControl: "no-store" };

async function signIn(browser: Browser): Promise<void> {
  const signin = await browser.submit("/auth/signin", await signinForm(browser, solvedToken("auth-signin")));
  expect(signin.headers.get("location")).toBe("/auth/verify");

  const emailed = await browser.openForm("/auth/verify");
  emailed.set("code", /code is (\d{6})/.exec(sent[0]?.text ?? "")?.[1] ?? "");
  emailed.set("cf-turnstile-response", solvedToken("auth-verify"));
  expect((await browser.submit("/auth/verify", emailed)).headers.get("location")).toBe("/auth/enroll/totp");

  expect((await browser.submit("/auth/enroll/totp/begin", await browser.openForm("/auth/enroll/totp"))).status).toBe(303);
  const enrollPage = await (await browser.send("/auth/enroll/totp")).text();
  const uri = readAttribute(findElement(enrollPage, "a", 'data-ref="totp-open-app"'), "href").replaceAll("&amp;", "&");
  const { current } = await deriveTotpCodes(uri, Date.now());
  const confirm = formBody(enrollPage);
  confirm.set("code", current);
  expect((await browser.submit("/auth/enroll/totp", confirm)).headers.get("location")).toBe("/account/recovery-codes");
}

async function registerNotes(callback = CALLBACK, postLogoutUris: readonly string[] = [], id?: string): Promise<string> {
  const created = await createAuthClientStore(createD1Client(db.binding)).create(
    { id, slug: "notes", name: "Notes", redirectUris: [callback], postLogoutUris, secretHash: new Uint8Array(32), access: { policy: "invite" } },
    { at: Date.now(), adminId: null },
  );
  if (!created.ok) throw created.error;
  return created.data.id;
}

async function registerNotesFor(userId: string, callback = CALLBACK, postLogoutUris: readonly string[] = []): Promise<string> {
  const clientId = await registerNotes(callback, postLogoutUris);
  const grants = createAuthClientGrantStore(createD1Client(db.binding));
  const granted = await grants.put({ userId, clientId }, "member", { at: Date.now(), adminId: null });
  if (!granted.ok) throw granted.error;
  return clientId;
}

function authorizePath(clientId: string, redirectUri = CALLBACK): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state: "s-1",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
  });
  return `/authorize?${query.toString()}`;
}

const notesOrigin = new URL(CALLBACK).origin;
const POST_LOGOUT = `${notesOrigin}/signed-out`;
const UNKNOWN_CLIENT_ID = "01890a5d-ac96-774b-bcce-b302099a80ff";

function signoutPath(clientId: string, postLogoutUri: string): string {
  return `/signout?${new URLSearchParams({ client_id: clientId, post_logout_redirect_uri: postLogoutUri }).toString()}`;
}

function journeyAppNamesOf(html: string): string[] {
  return findElements(html, "span", 'data-ref="journey-app-name"').map(readInnerMarkup);
}

describe("auth host security headers", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("serves GET /auth/signin with the exact CSP, frame denial and no-store", async () => {
    const res = await openBrowser(sqliteEnv()).send("/auth/signin");

    expect(res.status).toBe(200);
    expect(securityHeadersOf(res)).toEqual(EXPECTED_HEADERS);
  });

  it("mints a fresh CSP nonce per response", async () => {
    const browser = openBrowser(sqliteEnv());
    const first = await browser.send("/auth/signin");
    const second = await browser.send("/auth/signin");

    // warden-allow apps-code-review-substring-markup — reads a nonce, not markup
    expect(nonceOf(first)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    // warden-allow apps-code-review-substring-markup — reads a nonce, not markup
    expect(nonceOf(second)).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(nonceOf(second)).not.toBe(nonceOf(first));
  });

  it("answers a signed-in GET /authorize with a code redirect carrying the exact CSP, frame denial and no-store", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const clientId = await registerNotesFor(ADA_ID);

    const res = await browser.send(authorizePath(clientId));

    const location = new URL(res.headers.get("location") ?? "", "https://location.invalid");
    expect(res.status).toBe(302);
    expect({ target: `${location.origin}${location.pathname}`, params: [...location.searchParams.keys()] }).toEqual({
      target: CALLBACK,
      params: ["code", "state", "iss"],
    });
    expect(securityHeadersOf(res)).toEqual(EXPECTED_HEADERS);
  });

  it("adds the registered post-logout origin to form-action on GET /signout naming it", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const clientId = await registerNotesFor(ADA_ID, CALLBACK, [POST_LOGOUT]);

    const res = await browser.send(signoutPath(clientId, POST_LOGOUT));

    expect(res.status).toBe(200);
    expect(securityHeadersOf(res)).toEqual({ ...EXPECTED_HEADERS, csp: expectedCsp("<nonce>", `'self' ${notesOrigin}`) });
  });

  it("refuses GET /signout naming a post-logout URI the client has not registered with 400, keeping form-action 'self'", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const clientId = await registerNotesFor(ADA_ID, CALLBACK, [POST_LOGOUT]);

    const res = await browser.send(signoutPath(clientId, `${notesOrigin}/elsewhere`));

    expect(res.status).toBe(400);
    expect(findElement(await res.text(), "h1")).toBe(
      '<h1 class="text-xl font-semibold tracking-tight text-balance text-foreground">This sign-out link can&#39;t be used</h1>',
    );
    expect(securityHeadersOf(res)).toEqual(EXPECTED_HEADERS);
  });

  it("adds the journey client's origin to form-action and names the app on GET /auth/signin continuing to its /authorize", async () => {
    const clientId = await registerNotesFor(ADA_ID);

    const res = await openBrowser(sqliteEnv()).send(entryContinuing("/auth/signin", authorizePath(clientId)));

    expect(res.status).toBe(200);
    expect(journeyAppNamesOf(await res.text())).toEqual(["Notes"]);
    expect(securityHeadersOf(res)).toEqual({ ...EXPECTED_HEADERS, csp: expectedCsp("<nonce>", `'self' ${notesOrigin}`) });
  });

  it.each([
    ["names an unregistered client", () => authorizePath(UNKNOWN_CLIENT_ID)],
    ["names a redirect URI the client has not registered", (clientId: string) => authorizePath(clientId, `${notesOrigin}/elsewhere`)],
  ])("keeps form-action 'self' and names no app on GET /auth/signin whose next %s", async (_label, next) => {
    const clientId = await registerNotesFor(ADA_ID);

    const res = await openBrowser(sqliteEnv()).send(entryContinuing("/auth/signin", next(clientId)));

    expect(res.status).toBe(200);
    expect(journeyAppNamesOf(await res.text())).toEqual([]);
    expect(securityHeadersOf(res)).toEqual(EXPECTED_HEADERS);
  });

  it("keeps the journey client's origin and app name on a POST /auth/verify refusing a wrong emailed code with 422", async () => {
    const browser = openBrowser(sqliteEnv());
    const verify = `/auth/verify?${new URLSearchParams({ next: authorizePath(await registerNotesFor(ADA_ID)) }).toString()}`;
    await browser.submit("/auth/signin", await signinForm(browser, solvedToken("auth-signin")));
    const emailed = /code is (\d{6})/.exec(sent[0]?.text ?? "")?.[1] ?? "";
    const body = await browser.openForm(verify);
    body.set("code", shiftEveryDigit(emailed));
    body.set("cf-turnstile-response", solvedToken("auth-verify"));

    const res = await browser.submit(verify, body);

    // warden-allow apps-code-review-substring-markup — reads an emailed code, not markup
    expect(emailed).toMatch(/^\d{6}$/);
    expect(res.status).toBe(422);
    expect(journeyAppNamesOf(await res.text())).toEqual(["Notes"]);
    expect(securityHeadersOf(res)).toEqual({ ...EXPECTED_HEADERS, csp: expectedCsp("<nonce>", `'self' ${notesOrigin}`) });
  });
});

const PROXIED_ORIGIN = "https://auth-forge.proxied.example.net";

describe("the code redirect's issuer", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("sends the configured site origin as iss when GET /authorize arrives on another origin", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const clientId = await registerNotesFor(ADA_ID);

    const res = await app.request(
      `${PROXIED_ORIGIN}${authorizePath(clientId)}`,
      { headers: { "CF-Connecting-IP": CLIENT_IP, "Sec-Fetch-Site": "cross-site", cookie: browser.jar.cookie } },
      sqliteEnv(),
    );

    const location = new URL(res.headers.get("location") ?? "", "https://location.invalid");
    expect(res.status).toBe(302);
    expect({
      target: `${location.origin}${location.pathname}`,
      state: location.searchParams.get("state"),
      iss: location.searchParams.get("iss"),
    }).toEqual({ target: CALLBACK, state: "s-1", iss: SITE_ORIGIN });
  });
});

describe("passkey offer", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("begins a passkey registration bound to RP ID auth-forge.com, whatever origin the deployment is served on", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const page = await browser.send("/account/passkeys/new");
    expect(page.status).toBe(200);
    const token = readAttribute(findElement(await page.text(), "div", 'data-scope="passkey"'), "data-passkey-options-token");

    const res = await browser.send(
      "/account/passkeys/register/begin",
      { method: "POST", body: "{}" },
      { "Content-Type": "application/json", "X-CSRF-Token": token },
    );

    expect(res.status).toBe(200);
    expect(((await res.json()) as { rp: unknown }).rp).toEqual({ id: "auth-forge.com", name: "Auth forge" });
  });
});

// RFC 5321's 254-character path, the longest address forge's sign-in schema takes.
const LONGEST_EMAIL = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(56)}.test`;
const LONGEST_EMAIL_ID = "01890a5d-ac96-774b-bcce-b302099a8058";

// Cloudflare's URL size limit; forge caps each named /authorize parameter but neither `next` nor a parameter it ignores.
const URL_LIMIT = 16_384;

// RFC 6265 §6.1's floor, the most a browser keeps of one Set-Cookie.
const COOKIE_LIMIT = 4096;

// forge's CLIENT_URI_MAX and STATE_MAX, filled.
const LONGEST_CALLBACK = `https://notes.example.test/${"r".repeat(2048 - "https://notes.example.test/".length)}`;
const LONGEST_STATE = "s".repeat(512);

const LONGEST_NEXT_WRAPPER = "/account/recovery-codes/confirm?next=";

function longestAuthorizePath(clientId: string): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: LONGEST_CALLBACK,
    state: LONGEST_STATE,
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    max_age: "9999999999",
    pad: "",
  });
  const bare = `/authorize?${query.toString()}`;
  const wrapped = `${SITE_ORIGIN}${LONGEST_NEXT_WRAPPER}${new URLSearchParams({ next: bare }).toString().slice("next=".length)}`;
  return `${bare}${"p".repeat(URL_LIMIT - wrapped.length)}`;
}

function byteLength(header: string): number {
  return new TextEncoder().encode(header).length;
}

interface CookieReading {
  readonly url: string;
  readonly cookies: readonly string[];
}

function openRecordingBrowser(env: AppEnv) {
  let cookie = "";
  const readings: CookieReading[] = [];
  async function send(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = { "CF-Connecting-IP": CLIENT_IP, Origin: SITE_ORIGIN, "Sec-Fetch-Site": "same-origin", ...(cookie === "" ? {} : { cookie }) };
    const absolute = new URL(url, SITE_ORIGIN).href;
    const res = await app.request(absolute, { ...init, headers }, env);
    readings.push({ url: absolute, cookies: res.headers.getSetCookie() });
    const set = res.headers.getSetCookie().find((line) => line.startsWith("__Host-session="));
    if (set !== undefined) cookie = set.split(";")[0] ?? cookie;
    return res;
  }
  async function page(url: string): Promise<{ html: string; action: string; body: URLSearchParams }> {
    const res = await send(url);
    expect(res.status).toBe(200);
    const html = await res.text();
    const action = readAttribute(findElement(html, "form"), "action").replaceAll("&amp;", "&");
    return { html, action, body: formBody(html) };
  }
  async function submit(action: string, body: URLSearchParams): Promise<string> {
    const res = await send(action, { method: "POST", body });
    expect(res.status).toBe(303);
    return res.headers.get("location") ?? "";
  }
  return { send, page, submit, readings };
}

describe("auth host session cookie size", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedUser(LONGEST_EMAIL_ID, LONGEST_EMAIL);
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("keeps every Set-Cookie under 4 KB across a sign-in from the longest /authorize URL with the longest address", async () => {
    const clientId = await registerNotesFor(LONGEST_EMAIL_ID, LONGEST_CALLBACK);
    const browser = openRecordingBrowser(sqliteEnv());

    const toSignin = await browser.send(longestAuthorizePath(clientId));
    expect(toSignin.status).toBe(302);
    const signin = await browser.page(toSignin.headers.get("location") ?? "");
    signin.body.set("email", LONGEST_EMAIL);
    signin.body.set("cf-turnstile-response", solvedToken("auth-signin"));
    const toVerify = await browser.submit(signin.action, signin.body);

    const emailed = await browser.page(toVerify);
    emailed.body.set("code", /code is (\d{6})/.exec(sent[0]?.text ?? "")?.[1] ?? "");
    emailed.body.set("cf-turnstile-response", solvedToken("auth-verify"));
    const toEnroll = await browser.submit(emailed.action, emailed.body);

    const begin = await browser.page(toEnroll);
    const toConfirm = await browser.submit(begin.action, begin.body);
    const enrollPage = await browser.page(toConfirm);
    const uri = readAttribute(findElement(enrollPage.html, "a", 'data-ref="totp-open-app"'), "href").replaceAll("&amp;", "&");
    const { current } = await deriveTotpCodes(uri, Date.now());
    enrollPage.body.set("code", current);
    const toRecoveryCodes = await browser.submit(enrollPage.action, enrollPage.body);
    const generate = await browser.page(toRecoveryCodes);
    const shown = await (await browser.send(generate.action, { method: "POST", body: generate.body })).text();
    const confirm = formBody(shown);
    const confirmAction = readAttribute(findElement(shown, "form"), "action").replaceAll("&amp;", "&");
    const toCallback = await browser.send(await browser.submit(confirmAction, confirm));

    expect(toCallback.status).toBe(302);
    expect(toCallback.headers.get("location")?.startsWith(`${LONGEST_CALLBACK}?code=`)).toBe(true);
    expect(Math.max(...browser.readings.map((reading) => reading.url.length))).toBe(URL_LIMIT);
    expect(Math.max(...browser.readings.map((reading) => reading.cookies.map(byteLength).reduce((sum, size) => sum + size, 0)))).toBeLessThan(
      COOKIE_LIMIT,
    );
  });
});

const FORM_TYPE = { "Content-Type": "application/x-www-form-urlencoded" };

// The origin guard refuses on either signal alone, so each case forges one and leaves the other same-origin.
const CROSS_ORIGIN = [
  ["from a foreign Origin", { Origin: "https://evil.example" }],
  ["marked Sec-Fetch-Site cross-site", { "Sec-Fetch-Site": "cross-site" }],
] as const;

function padForm(body: URLSearchParams, bytes: number): string {
  const encoded = body.toString();
  // An empty `&`-separated sequence parses to no field (WHATWG URL §5.1), so the padded form submits exactly what the page rendered.
  return `${encoded}${"&".repeat(bytes - encoded.length)}`;
}

async function spend(times: number, request: () => Promise<Response>): Promise<{ statuses: number[]; last: Response }> {
  const statuses: number[] = [];
  let last = new Response(null, { status: 599 });
  for (let attempt = 0; attempt < times; attempt += 1) {
    last = await request();
    statuses.push(last.status);
  }
  return { statuses, last };
}

function repeated(status: number, times: number): number[] {
  return Array.from({ length: times }, () => status);
}

async function isSignedIn(browser: Browser): Promise<boolean> {
  return (await browser.send("/account/passkeys/new")).status === 200;
}

async function recoveryCodesIssued(): Promise<boolean> {
  return (await db.rows("SELECT id FROM auth_recovery_codes")).length > 0;
}

describe("the account group's guards", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it.each(CROSS_ORIGIN)("refuses a passkey registration begin %s carrying a valid CSRF token with 403 problem+json", async (_label, origin) => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const page = await browser.send("/account/passkeys/new");
    const token = readAttribute(findElement(await page.text(), "div", 'data-scope="passkey"'), "data-passkey-options-token");

    const res = await browser.send(
      "/account/passkeys/register/begin",
      { method: "POST", body: "{}" },
      { "Content-Type": "application/json", "X-CSRF-Token": token, ...origin },
    );

    expect(res.status).toBe(403);
    expect(res.headers.get("content-type")).toBe("application/problem+json; charset=utf-8");
    expect(await res.json()).toEqual({ type: "about:blank", title: "Forbidden", status: 403 });
  });

  it("shows freshly generated recovery codes for a same-origin POST /account/recovery-codes", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);

    const res = await browser.submit("/account/recovery-codes", await browser.openForm("/account/recovery-codes"));

    expect(res.status).toBe(200);
    expect(await recoveryCodesIssued()).toBe(true);
  });

  it.each(CROSS_ORIGIN)(
    "refuses a POST /account/recovery-codes %s carrying a valid CSRF token with 403, generating no codes",
    async (_label, origin) => {
      const browser = openBrowser(sqliteEnv());
      await signIn(browser);
      const body = await browser.openForm("/account/recovery-codes");

      const res = await browser.submit("/account/recovery-codes", body, origin);

      expect(res.status).toBe(403);
      expect(await res.text()).toBe("Forbidden");
      expect(await recoveryCodesIssued()).toBe(false);
    },
  );

  it("answers the 61st GET /account/factors from one signed-in client with 429", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);

    const { statuses, last } = await spend(61, () => browser.send("/account/factors"));

    expect(statuses).toEqual([...repeated(200, 60), 429]);
    expect(last.headers.get("retry-after")).toBe("60");
    expect(await last.text()).toBe("Too many requests. Please try again later.");
  });
});

const NEW_ADA_EMAIL = "ada.lovelace@example.com";

function linkIn(text: string): URL {
  return new URL(/https?:\/\/\S+/.exec(text)?.[0] ?? "", "https://no-link.invalid");
}

describe("the email-change link the auth host mails", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("points at forge's confirmation page on the site's own origin, which offers to confirm that token", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const form = await browser.openForm("/account/email-change");
    form.set("email", NEW_ADA_EMAIL);
    form.set("cf-turnstile-response", solvedToken("auth-email-change"));

    expect((await browser.submit("/account/email-change", form)).status).toBe(200);
    const mailed = sent.at(-1);
    const link = linkIn(mailed?.text ?? "");

    expect({ to: mailed?.to, origin: link.origin, pathname: link.pathname, params: [...link.searchParams.keys()] }).toEqual({
      to: ADA_EMAIL,
      origin: SITE_ORIGIN,
      pathname: EMAIL_CHANGE_CONFIRM,
      params: ["token"],
    });
    const page = await browser.send(`${link.pathname}${link.search}`);
    expect(page.status).toBe(200);
    expect(formBody(await page.text()).get("token")).toBe(link.searchParams.get("token"));
  });

  it("logs neither address nor either token across a whole move, while logging each confirmation request (BOUNDARIES §4a)", async () => {
    const capture = captureLogs();
    const browser = openBrowser(sqliteEnv(), createWorker(securityHeaders, () => [capture.channel]).app);
    await signIn(browser);
    const form = await browser.openForm("/account/email-change");
    form.set("email", NEW_ADA_EMAIL);
    form.set("cf-turnstile-response", solvedToken("auth-email-change"));
    expect((await browser.submit("/account/email-change", form)).status).toBe(200);

    const approve = linkIn(sent.findLast((mail) => mail.to === ADA_EMAIL)?.text ?? "");
    expect((await browser.submit(EMAIL_CHANGE_CONFIRM, await browser.openForm(`${approve.pathname}${approve.search}`))).status).toBe(200);
    const move = linkIn(sent.findLast((mail) => mail.to === NEW_ADA_EMAIL)?.text ?? "");
    expect((await browser.submit(EMAIL_CHANGE_CONFIRM, await browser.openForm(`${move.pathname}${move.search}`))).status).toBe(200);

    expect(await db.rows("SELECT email FROM auth_users")).toEqual([{ email: NEW_ADA_EMAIL }]);
    const secrets = [ADA_EMAIL, NEW_ADA_EMAIL, approve.searchParams.get("token") ?? "", move.searchParams.get("token") ?? ""];
    expect(findLeakedSecrets(capture.records, secrets)).toEqual([]);
    const confirmPaths = capture.records
      .filter((record) => record.message === "request.completed")
      .map((record) => record.data?.["path"])
      .filter((path) => path === EMAIL_CHANGE_CONFIRM);
    expect(confirmPaths).toEqual([EMAIL_CHANGE_CONFIRM, EMAIL_CHANGE_CONFIRM, EMAIL_CHANGE_CONFIRM, EMAIL_CHANGE_CONFIRM]);
  });
});

const ADA_KEY = `unhex('${ADA_ID.replaceAll("-", "")}')`;

function lapseResendCooldown(): Promise<unknown> {
  return db.binding.exec(`UPDATE auth_otp_budget SET last_issued_at = 0 WHERE user_id = ${ADA_KEY}`);
}

async function lockOutAda(browser: Browser): Promise<Response> {
  expect((await browser.submit("/auth/signin", await signinForm(browser, solvedToken("auth-signin")))).headers.get("location")).toBe(
    "/auth/verify",
  );
  const code = /code is (\d{6})/.exec(sent[0]?.text ?? "")?.[1] ?? "";
  // One guess short of the ceiling: spending them all here would close this browser's window too, which the unlock does not reset
  // (forge AUTH_FLOWS.md §8).
  await db.binding.exec(`UPDATE auth_otp_budget SET failed_total = ${AUTH_OTP_GUESS_CEILING - 1} WHERE user_id = ${ADA_KEY}`);
  const verify = await browser.openForm("/auth/verify");
  verify.set("cf-turnstile-response", solvedToken("auth-verify"));
  verify.set("code", shiftEveryDigit(code));
  expect((await browser.submit("/auth/verify", verify)).status).toBe(422);
  await lapseResendCooldown();
  return browser.submit("/auth/signin", await signinForm(browser, solvedToken("auth-signin")));
}

describe("the emailed-code unlock link the auth host mails", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("points at forge's unlock page on the site's own origin with the token as its token parameter, and spending it lets a fresh code sign in", async () => {
    const browser = openBrowser(sqliteEnv());
    const lockedSignin = await lockOutAda(browser);

    const mailed = sent.slice(1);
    const links = mailed.map((mail) => linkIn(mail.text));
    expect({
      signin: lockedSignin.headers.get("location"),
      to: mailed.map((mail) => mail.to),
      codes: mailed.filter((mail) => /code is \d{6}/.test(mail.text)).length,
      links: links.map((link) => ({ origin: link.origin, pathname: link.pathname, params: [...link.searchParams.keys()] })),
    }).toEqual({
      signin: "/auth/verify",
      to: [ADA_EMAIL],
      codes: 0,
      links: [{ origin: SITE_ORIGIN, pathname: "/auth/unlock", params: ["token"] }],
    });

    const link = links[0] ?? linkIn("");
    const unlock = await browser.openForm(`${link.pathname}${link.search}`);
    expect(unlock.get("token")).toBe(link.searchParams.get("token"));
    expect(readRedirect(await browser.submit("/auth/unlock", unlock))).toEqual({
      status: 303,
      origin: "https://location.invalid",
      pathname: "/auth/signin",
      query: { unlocked: "1" },
    });

    sent = [];
    await lapseResendCooldown();
    expect((await browser.submit("/auth/signin", await signinForm(browser, solvedToken("auth-signin")))).headers.get("location")).toBe(
      "/auth/verify",
    );
    const fresh = await browser.openForm("/auth/verify");
    fresh.set("code", /code is (\d{6})/.exec(sent[0]?.text ?? "")?.[1] ?? "");
    fresh.set("cf-turnstile-response", solvedToken("auth-verify"));
    expect((await browser.submit("/auth/verify", fresh)).headers.get("location")).toBe("/auth/enroll/totp");
  });

  it("logs neither the address nor an unlock token across lockout, mailed link and unlock, while logging each unlock request (BOUNDARIES §4a)", async () => {
    const capture = captureLogs();
    const browser = openBrowser(sqliteEnv(), createWorker(securityHeaders, () => [capture.channel]).app);
    expect((await lockOutAda(browser)).headers.get("location")).toBe("/auth/verify");
    const links = sent.slice(1).map((mail) => linkIn(mail.text));
    const link = links[0] ?? linkIn("");

    const unlock = await browser.openForm(`${link.pathname}${link.search}`);
    expect(readRedirect(await browser.submit("/auth/unlock", unlock)).query).toEqual({ unlocked: "1" });

    const secrets = [ADA_EMAIL, ...links.map((mailed) => mailed.searchParams.get("token") ?? "")];
    expect({ tokens: links.length, logged: findLeakedSecrets(capture.records, secrets) }).toEqual({ tokens: 1, logged: [] });
    const unlockPaths = capture.records
      .filter((record) => record.message === "request.completed")
      .map((record) => record.data?.["path"])
      .filter((path) => path === "/auth/unlock");
    expect(unlockPaths).toEqual(["/auth/unlock", "/auth/unlock"]);
  });
});

const BOB_ID = "01890a5d-ac96-774b-bcce-b302099a8059";
const BOB_EMAIL = "bob@example.com";
const GRACE_EMAIL = "grace@example.com";

interface AdminWrite {
  readonly label: string;
  readonly enter: (browser: Browser) => Promise<void>;
  readonly page: string;
  readonly action: string;
  readonly fill: (body: URLSearchParams) => void;
  readonly passed: { readonly status: number; readonly location: string | null };
  readonly written: () => Promise<unknown[]>;
}

async function enterAsAdmin(browser: Browser): Promise<void> {
  await db.binding.exec(`UPDATE auth_users SET is_admin = 1 WHERE email = '${ADA_EMAIL}'`);
  await seedUser(BOB_ID, BOB_EMAIL);
  await signIn(browser);
}

async function lockBobsAuthenticator(): Promise<void> {
  const now = Date.now();
  await db.binding.exec(
    `INSERT INTO auth_factors (id, user_id, kind, failed_attempts, confirmed_at, created_at, updated_at, failed_total, locked_at)
     VALUES (randomblob(16), unhex('${BOB_ID.replaceAll("-", "")}'), 'totp-app', 5, ${now}, ${now}, ${now}, 5, ${now})`,
  );
}

const NOTES_ID = "01890a5d-ac96-774b-bcce-b302099a8062";

async function enterAsAdminOfNotes(browser: Browser): Promise<void> {
  await enterAsAdmin(browser);
  await registerNotes(CALLBACK, [], NOTES_ID);
}

async function seedBobsSession(): Promise<void> {
  const now = Date.now();
  await db.binding.exec(
    `INSERT INTO auth_sessions (id, token_hash, user_id, signed_in_at, last_seen_at, expires_at)
     VALUES (randomblob(16), randomblob(32), unhex('${BOB_ID.replaceAll("-", "")}'), ${now}, ${now}, ${now + 3_600_000})`,
  );
}

const ADMIN_WRITES: readonly AdminWrite[] = [
  {
    label: "first-administrator claim",
    enter: async (browser) => {
      await signIn(browser);
      const approved = await browser.submit(APPROVE, await approvalForm(browser, fixtures.ADMIN_APPROVAL_CODE, solvedToken("approval")));
      expect(approved.headers.get("location")).toBe(ELEVATE);
    },
    page: ELEVATE,
    action: ELEVATE,
    fill: (body) => body.set("confirm", "yes"),
    passed: { status: 303, location: "/admin/users" },
    written: () => db.rows("SELECT is_admin FROM auth_users"),
  },
  {
    label: "user-page lock clearing",
    enter: async (browser) => {
      await enterAsAdmin(browser);
      await lockBobsAuthenticator();
    },
    page: `/admin/users/${BOB_ID}/factors`,
    action: `/admin/users/${BOB_ID}/factors/unlock`,
    fill: () => undefined,
    passed: { status: 303, location: `/admin/users/${BOB_ID}/factors` },
    written: () => db.rows(`SELECT locked_at FROM auth_factors WHERE user_id = unhex('${BOB_ID.replaceAll("-", "")}')`),
  },
  {
    label: "new-app registration",
    enter: enterAsAdmin,
    page: "/admin/clients/new",
    action: "/admin/clients",
    fill: (body) => {
      body.set("name", "Notes");
      body.set("slug", "notes");
      body.set("redirect_uris", CALLBACK);
      body.set("post_logout_uris", "");
      body.set("access_policy", "invite");
    },
    passed: { status: 200, location: null },
    written: () => db.rows("SELECT slug FROM auth_clients"),
  },
  {
    label: "session ending",
    enter: async (browser) => {
      await enterAsAdmin(browser);
      await seedBobsSession();
    },
    page: `/admin/users/${BOB_ID}/edit`,
    action: `/admin/users/${BOB_ID}/sessions/revoke`,
    fill: () => undefined,
    passed: { status: 303, location: `/admin/users/${BOB_ID}/edit` },
    written: () => db.rows(`SELECT hex(id) AS id FROM auth_sessions WHERE user_id = unhex('${BOB_ID.replaceAll("-", "")}')`),
  },
  {
    label: "invitation",
    enter: enterAsAdminOfNotes,
    page: `/admin/clients/${NOTES_ID}/members`,
    action: `/admin/clients/${NOTES_ID}/members`,
    fill: (body) => {
      body.set("email", GRACE_EMAIL);
      body.set("role", "editor");
    },
    passed: { status: 303, location: `/admin/clients/${NOTES_ID}/members` },
    written: () => db.rows("SELECT email_key, role FROM auth_client_invitations"),
  },
  {
    label: "role-list save",
    enter: enterAsAdminOfNotes,
    page: `/admin/clients/${NOTES_ID}`,
    action: `/admin/clients/${NOTES_ID}/roles`,
    fill: (body) => body.set("roles", "member\neditor"),
    passed: { status: 303, location: `/admin/clients/${NOTES_ID}` },
    written: () => db.rows("SELECT roles FROM auth_clients"),
  },
];

async function adminForm(browser: Browser, write: AdminWrite): Promise<URLSearchParams> {
  const page = await browser.send(write.page);
  expect(page.status).toBe(200);
  const body = formBody(findElement(await page.text(), "form", `action="${write.action}"`));
  write.fill(body);
  return body;
}

describe("the admin groups' guards", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it.each(ADMIN_WRITES)("passes a $label padded to exactly the form cap", async (write) => {
    const browser = openBrowser(sqliteEnv());
    await write.enter(browser);
    const before = await write.written();

    const res = await browser.send(
      write.action,
      { method: "POST", body: padForm(await adminForm(browser, write), FORM_MAX_BYTES_DEFAULT) },
      FORM_TYPE,
    );

    expect({ status: res.status, location: res.headers.get("location") }).toEqual(write.passed);
    expect(await write.written()).not.toEqual(before);
  });

  it.each(ADMIN_WRITES)("refuses a $label one byte over the form cap with 413, changing nothing", async (write) => {
    const browser = openBrowser(sqliteEnv());
    await write.enter(browser);
    const before = await write.written();

    const res = await browser.send(
      write.action,
      { method: "POST", body: padForm(await adminForm(browser, write), FORM_MAX_BYTES_DEFAULT + 1) },
      FORM_TYPE,
    );

    expect(res.status).toBe(413);
    expect(await res.text()).toBe("Payload Too Large");
    expect(await write.written()).toEqual(before);
  });

  it.each(ADMIN_WRITES)("refuses a $label carrying no CSRF token with 403, changing nothing", async (write) => {
    const browser = openBrowser(sqliteEnv());
    await write.enter(browser);
    const before = await write.written();
    const body = await adminForm(browser, write);
    body.delete("_csrf");

    const res = await browser.submit(write.action, body);

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(await write.written()).toEqual(before);
  });

  it.each(ADMIN_WRITES.flatMap((write) => CROSS_ORIGIN.map(([label, origin]) => ({ ...write, sent: label, origin }))))(
    "refuses a $label $sent carrying a valid CSRF token with 403, changing nothing",
    async (write) => {
      const browser = openBrowser(sqliteEnv());
      await write.enter(browser);
      const before = await write.written();

      const res = await browser.submit(write.action, await adminForm(browser, write), write.origin);

      expect(res.status).toBe(403);
      expect(await res.text()).toBe("Forbidden");
      expect(await write.written()).toEqual(before);
    },
  );

  it.each(ADMIN_WRITES)("answers the 31st GET of the $label page from one client with 429", async (write) => {
    const browser = openBrowser(sqliteEnv());
    await write.enter(browser);

    const { statuses, last } = await spend(31, () => browser.send(write.page));

    expect(statuses).toEqual([...repeated(200, 30), 429]);
    expect(last.headers.get("retry-after")).toBe("60");
    expect(await last.text()).toBe("Too many requests. Please try again later.");
  });
});

const CONSOLE_PAGES = [
  ["/admin", "Overview"],
  ["/admin/users", "Users"],
  [`/admin/users/${BOB_ID}`, "Users"],
  ["/admin/clients", "Apps"],
  ["/admin/sessions", "Sessions"],
  ["/admin/activity", "Activity"],
] as const;

function navItemsOf(html: string): { label: string; href: string; current: boolean }[] {
  return findElements(html, "a", 'data-slot="navbar-link"').map((link) => ({
    label: readInnerMarkup(link).replace(/<[^>]*>/g, ""),
    href: readAttribute(link, "href"),
    current: / aria-current="page"/.test(link),
  }));
}

describe("the admin console", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it.each(CONSOLE_PAGES)("serves GET %s to an administrator under the navigation bar with %s current", async (path, current) => {
    const browser = openBrowser(sqliteEnv());
    await enterAsAdmin(browser);

    const res = await browser.send(path);

    expect(res.status).toBe(200);
    expect(navItemsOf(await res.text())).toEqual(
      [
        { label: "Overview", href: "/admin" },
        { label: "Users", href: "/admin/users" },
        { label: "Apps", href: "/admin/clients" },
        { label: "Sessions", href: "/admin/sessions" },
        { label: "Activity", href: "/admin/activity" },
      ].map((item) => ({ ...item, current: item.label === current })),
    );
  });

  it.each(CONSOLE_PAGES)("refuses a signed-in GET %s by an account that is no administrator with 403", async (path) => {
    const browser = openBrowser(sqliteEnv());
    await seedUser(BOB_ID, BOB_EMAIL);
    await signIn(browser);

    const res = await browser.send(path);

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
  });

  it.each(CONSOLE_PAGES)("redirects an anonymous GET %s to sign-in with next naming it", async (path) => {
    expect(readRedirect(await openBrowser(sqliteEnv()).send(path))).toEqual({
      status: 302,
      origin: "https://location.invalid",
      pathname: "/auth/signin",
      query: { next: path },
    });
  });

  it("serves GET /admin/elevate without the navigation bar to an account that is no administrator, once approved", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    await browser.submit(APPROVE, await approvalForm(browser, fixtures.ADMIN_APPROVAL_CODE, solvedToken("approval")));

    const res = await browser.send(ELEVATE);

    const html = await res.text();
    expect(res.status).toBe(200);
    expect(readAttribute(findElement(html, "form", `action="${ELEVATE}"`), "method")).toBe("post");
    expect(navItemsOf(html)).toEqual([]);
  });
});

describe("the issuer front channel's guards", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("signs out on a POST /signout padded to exactly the form cap", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);

    const res = await browser.send(
      "/signout",
      { method: "POST", body: padForm(await browser.openForm("/signout"), FORM_MAX_BYTES_DEFAULT) },
      FORM_TYPE,
    );

    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/auth/signin");
    expect(await isSignedIn(browser)).toBe(false);
  });

  it("refuses a POST /signout one byte over the form cap with 413, keeping the session", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);

    const res = await browser.send(
      "/signout",
      { method: "POST", body: padForm(await browser.openForm("/signout"), FORM_MAX_BYTES_DEFAULT + 1) },
      FORM_TYPE,
    );

    expect(res.status).toBe(413);
    expect(await res.text()).toBe("Payload Too Large");
    expect(await isSignedIn(browser)).toBe(true);
  });

  it("refuses a POST /signout carrying no CSRF token with 403, keeping the session", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const body = await browser.openForm("/signout");
    body.delete("_csrf");

    const res = await browser.submit("/signout", body);

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(await isSignedIn(browser)).toBe(true);
  });

  it.each(CROSS_ORIGIN)("refuses a POST /signout %s carrying a valid CSRF token with 403, keeping the session", async (_label, origin) => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);

    const res = await browser.submit("/signout", await browser.openForm("/signout"), origin);

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(await isSignedIn(browser)).toBe(true);
  });

  it("answers the 61st signed-in GET /authorize from one client with 429", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const authorize = authorizePath(await registerNotesFor(ADA_ID));

    const { statuses, last } = await spend(61, () => browser.send(authorize));

    expect(statuses).toEqual([...repeated(302, 60), 429]);
    expect(last.headers.get("retry-after")).toBe("60");
    expect(await last.text()).toBe("Too many requests. Please try again later.");
  });

  it("answers the 61st GET /signout from one client with 429", async () => {
    const browser = openBrowser(sqliteEnv());

    const { statuses, last } = await spend(61, () => browser.send("/signout"));

    expect(statuses).toEqual([...repeated(200, 60), 429]);
    expect(last.headers.get("retry-after")).toBe("60");
    expect(await last.text()).toBe("Too many requests. Please try again later.");
  });
});

function accountHomeFor(clientId: string): string {
  return `/account?${new URLSearchParams({ client: clientId }).toString()}`;
}

function returnLinksOf(html: string): { href: string; text: string }[] {
  return findElements(html, "a", 'data-ref="auth-top-link"').map((link) => ({ href: readAttribute(link, "href"), text: readInnerMarkup(link) }));
}

describe("the account home at /account", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("links a signed-in GET /account naming an enabled client back to its first redirect origin from the top bar, by name", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const clientId = await registerNotesFor(ADA_ID);

    const res = await browser.send(accountHomeFor(clientId));

    expect(res.status).toBe(200);
    expect(returnLinksOf(await res.text())).toEqual([{ href: notesOrigin, text: '<span aria-hidden="true">‹</span> Back to Notes' }]);
  });

  it("offers no return link on a signed-in GET /account naming no client", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    await registerNotesFor(ADA_ID);

    const res = await browser.send("/account");

    expect(res.status).toBe(200);
    expect(returnLinksOf(await res.text())).toEqual([]);
  });

  it("redirects an anonymous GET /account naming a client to sign-in, carrying the account URL as next", async () => {
    const clientId = await registerNotesFor(ADA_ID);

    const res = await openBrowser(sqliteEnv()).send(accountHomeFor(clientId));

    expect(readRedirect(res)).toEqual({
      status: 302,
      origin: "https://location.invalid",
      pathname: "/auth/signin",
      query: { next: accountHomeFor(clientId) },
    });
  });
});

describe("the relying app's theme hint", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it("paints the sign-in page an /authorize carrying theme=dark sends to dark, and remembers the hint in __Host-theme", async () => {
    const browser = openBrowser(sqliteEnv());
    const authorize = `${authorizePath(await registerNotesFor(ADA_ID))}&theme=dark`;

    const toSignin = await browser.send(authorize);
    const signin = await browser.send(toSignin.headers.get("location") ?? "");

    expect(readRedirect(toSignin)).toEqual({
      status: 302,
      origin: "https://location.invalid",
      pathname: "/auth/signin",
      query: { next: authorize },
    });
    expect(signin.status).toBe(200);
    expect(findTag(await signin.text(), "lang")).toBe('<html lang="en" data-theme-preference="dark" class="dark">');
    expect(signin.headers.getSetCookie().filter((line) => line.startsWith("__Host-theme="))).toEqual([
      `__Host-theme=${btoa("dark")}; HttpOnly; Max-Age=31536000; Path=/; SameSite=Lax; Secure`,
    ]);
  });
});

const SETTLED_PATH = "/account/factors";
const ACCOUNT_HOME = "/account";

const ENTRY_PAGES = [
  ["sign-in", "/auth/signin", "auth-signin"],
  ["sign-up", "/auth/signup", "auth-signup"],
] as const;

function entryContinuing(page: string, next: string): string {
  return `${page}?${new URLSearchParams({ next }).toString()}`;
}

async function openEntryForm(browser: Browser, path: string, email: string, action: string) {
  const res = await browser.send(path);
  expect(res.status).toBe(200);
  const html = await res.text();
  const body = formBody(html);
  body.set("email", email);
  body.set("cf-turnstile-response", solvedToken(action));
  return { action: readAttribute(findElement(html, "form"), "action").replaceAll("&amp;", "&"), body };
}

async function signOut(browser: Browser): Promise<void> {
  expect((await browser.submit("/signout", await browser.openForm("/signout"))).status).toBe(303);
}

function codeRedirectOf(res: Response) {
  const location = new URL(res.headers.get("location") ?? "", "https://location.invalid");
  return { status: res.status, target: `${location.origin}${location.pathname}`, params: [...location.searchParams.keys()] };
}

describe("the sign-in and sign-up pages for a visitor already signed in", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it.each(ENTRY_PAGES)("forwards a signed-in GET of the %s page carrying a same-origin next to that next", async (_label, page) => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);

    const res = await browser.send(entryContinuing(page, `${ACCOUNT_HOME}?client=notes`));

    expect(readRedirect(res)).toEqual({ status: 303, origin: "https://location.invalid", pathname: ACCOUNT_HOME, query: { client: "notes" } });
  });

  it.each(
    ENTRY_PAGES.flatMap(([label, page]) =>
      [
        ["no next", page],
        ["a next on another origin", entryContinuing(page, "https://evil.example/account")],
        ["a scheme-relative next", entryContinuing(page, "//evil.example/account")],
        ["the sign-in page as next", entryContinuing(page, entryContinuing("/auth/signin", ACCOUNT_HOME))],
        ["the sign-up page as next", entryContinuing(page, entryContinuing("/auth/signup", ACCOUNT_HOME))],
      ].map(([asked, path]) => ({ label, asked, path })),
    ),
  )("forwards a signed-in GET of the $label page carrying $asked to the account factors page", async ({ path }) => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);

    const res = await browser.send(path ?? "");

    expect(readRedirect(res)).toEqual({ status: 303, origin: "https://location.invalid", pathname: SETTLED_PATH, query: {} });
  });

  it("continues a signed-in visitor's pending /authorize from the sign-in page to the relying app's callback with a code", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const authorize = authorizePath(await registerNotesFor(ADA_ID));

    const forwarded = await browser.send(entryContinuing("/auth/signin", authorize));
    const toApp = await browser.send(forwarded.headers.get("location") ?? "");

    expect({ status: forwarded.status, location: forwarded.headers.get("location") }).toEqual({ status: 303, location: authorize });
    expect(codeRedirectOf(toApp)).toEqual({ status: 302, target: CALLBACK, params: ["code", "state", "iss"] });
  });

  it("continues a signed-in visitor's pending /authorize carrying prompt=create from the sign-up page to the relying app's callback with a code", async () => {
    const browser = openBrowser(sqliteEnv());
    await signIn(browser);
    const authorize = `${authorizePath(await registerNotesFor(ADA_ID))}&prompt=create`;

    const forwarded = await browser.send(entryContinuing("/auth/signup", authorize));
    const toApp = await browser.send(forwarded.headers.get("location") ?? "");

    expect({ status: forwarded.status, location: forwarded.headers.get("location") }).toEqual({ status: 303, location: authorize });
    expect(codeRedirectOf(toApp)).toEqual({ status: 302, target: CALLBACK, params: ["code", "state", "iss"] });
  });
});

describe("a sign-in or sign-up form left open in a second tab", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it.each(ENTRY_PAGES)(
    "sends a %s POST from before another tab signed in back to its page keeping next, which forwards there, mailing nothing",
    async (_label, page, action) => {
      const browser = openBrowser(sqliteEnv());
      const stale = await openEntryForm(browser, entryContinuing(page, ACCOUNT_HOME), GRACE_EMAIL, action);
      await signIn(browser);
      const [mailed, verified] = [sent.length, siteverified.length];

      const res = await browser.submit(stale.action, stale.body);
      const forwarded = await browser.send(res.headers.get("location") ?? "");

      expect(readRedirect(res)).toEqual({ status: 303, origin: "https://location.invalid", pathname: page, query: { next: ACCOUNT_HOME } });
      expect(readRedirect(forwarded)).toEqual({ status: 303, origin: "https://location.invalid", pathname: ACCOUNT_HOME, query: {} });
      expect({ mailed: sent.length, verified: siteverified.length }).toEqual({ mailed, verified });
      expect(await db.rows("SELECT email FROM auth_users")).toEqual([{ email: ADA_EMAIL }]);
    },
  );

  it("sends a sign-up POST from before another tab signed in back to the sign-up page, which continues its prompt=create /authorize to the relying app", async () => {
    const browser = openBrowser(sqliteEnv());
    const authorize = `${authorizePath(await registerNotesFor(ADA_ID))}&prompt=create`;
    const stale = await openEntryForm(browser, entryContinuing("/auth/signup", authorize), GRACE_EMAIL, "auth-signup");
    await signIn(browser);

    const res = await browser.submit(stale.action, stale.body);
    const forwarded = await browser.send(res.headers.get("location") ?? "");
    const toApp = await browser.send(forwarded.headers.get("location") ?? "");

    expect(readRedirect(res)).toEqual({ status: 303, origin: "https://location.invalid", pathname: "/auth/signup", query: { next: authorize } });
    expect({ status: forwarded.status, location: forwarded.headers.get("location") }).toEqual({ status: 303, location: authorize });
    expect(codeRedirectOf(toApp)).toEqual({ status: 302, target: CALLBACK, params: ["code", "state", "iss"] });
  });

  it.each(ENTRY_PAGES)(
    "sends a %s POST from before another tab signed in and out back to its page keeping next, which renders a fresh form",
    async (_label, page, action) => {
      const browser = openBrowser(sqliteEnv());
      const stale = await openEntryForm(browser, entryContinuing(page, ACCOUNT_HOME), ADA_EMAIL, action);
      await signIn(browser);
      await signOut(browser);
      const [mailed, verified] = [sent.length, siteverified.length];

      const res = await browser.submit(stale.action, stale.body);
      const fresh = await browser.send(res.headers.get("location") ?? "");

      expect(readRedirect(res)).toEqual({ status: 303, origin: "https://location.invalid", pathname: page, query: { next: ACCOUNT_HOME } });
      expect(fresh.status).toBe(200);
      const html = await fresh.text();
      expect(readAttribute(findElement(html, "form"), "action")).toBe(`${page}?next=%2Faccount`);
      expect(formBody(html).get("_csrf")).not.toBe(stale.body.get("_csrf"));
      expect({ mailed: sent.length, verified: siteverified.length }).toEqual({ mailed, verified });
      expect(await isSignedIn(browser)).toBe(false);
    },
  );

  const STALE_REFUSALS = [
    ["carrying no CSRF token", (body: URLSearchParams) => body.delete("_csrf"), {}],
    ["carrying a CSRF token this host never minted", (body: URLSearchParams) => body.set("_csrf", "forged-token"), {}],
    ...CROSS_ORIGIN.map(([label, origin]) => [label, () => undefined, origin] as const),
  ] as const;

  it.each(
    ENTRY_PAGES.flatMap(([label, page, action]) =>
      STALE_REFUSALS.map(([refusal, alter, origin]) => ({ label, page, action, refusal, alter, origin })),
    ),
  )("still refuses a $label POST from before another tab signed in $refusal with 403, mailing nothing", async ({ page, action, alter, origin }) => {
    const browser = openBrowser(sqliteEnv());
    const stale = await openEntryForm(browser, entryContinuing(page, ACCOUNT_HOME), GRACE_EMAIL, action);
    await signIn(browser);
    alter(stale.body);
    const [mailed, verified] = [sent.length, siteverified.length];

    const res = await browser.submit(stale.action, stale.body, origin);

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect({ mailed: sent.length, verified: siteverified.length }).toEqual({ mailed, verified });
    expect(await db.rows("SELECT email FROM auth_users")).toEqual([{ email: ADA_EMAIL }]);
  });
});

function sessionStoreDown(): AppEnv {
  return createMinimumEnv({ ...sqliteEnv(), DB: createFakeFailingD1("auth_sessions") });
}

describe("the auth pages while the session store is down", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    createFakeNetwork();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    expect(unexpected).toEqual([]);
  });

  it.each([["/auth/signin"], ["/auth/signup"], ["/auth/signout"]])(
    "answers a signed-in GET %s with 503 under the CSP and frame denial while the session store is down",
    async (path) => {
      const signedIn = openBrowser(sqliteEnv());
      await signIn(signedIn);

      const res = await openBrowser(sessionStoreDown(), app, signedIn.jar).send(path);

      expect(res.status).toBe(503);
      expect(await res.text()).toBe("Service Unavailable");
      const { cacheControl: _pageOnly, ...appWide } = EXPECTED_HEADERS;
      const { cacheControl: _unset, ...answered } = securityHeadersOf(res);
      expect(answered).toEqual(appWide);
    },
  );

  it("serves the sign-in form to an anonymous GET /auth/signin while the session store is down", async () => {
    const res = await openBrowser(sessionStoreDown()).send("/auth/signin");

    expect(res.status).toBe(200);
    expect(readAttribute(await res.text(), "action", 'data-slot="form"')).toBe("/auth/signin");
  });
});
