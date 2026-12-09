import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { assets } from "@assets";
import { createAuthClientGrantStore, createAuthClientStore } from "@y-core/forge/auth/issuer";
import { createD1Client } from "@y-core/forge/storage/db";
import { findElement, findElements, readAttribute, readAttributeValues } from "@y-core/forge/testing";
import { openBunD1 } from "@y-core/forge/testing/d1/bun";
import type { TestD1 } from "@y-core/forge/testing/d1/bun";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";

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

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAILCHANNELS_URL = "https://api.mailchannels.net/tx/v1/send";

// The shared fixture holds Cloudflare's testing secret, which a strict build refuses by throwing; siteverify is stubbed, so any other value serves.
const TURNSTILE_SECRET = "seam-turnstile-secret";

const ADA_ID = "01890a5d-ac96-774b-bcce-b302099a8057";
const ADA_EMAIL = "ada@example.com";
const CALLBACK = "https://notes.example.test/auth/callback";

const SITE_HOSTNAME = new URL(SITE_ORIGIN).hostname;

// A token the stub accepts as solved for `action` on `hostname`, as forge's own Turnstile stand-in spells it.
function solvedToken(action: string, hostname = SITE_HOSTNAME): string {
  return `stand-in:${action}@${hostname}`;
}

const STAND_IN_TOKEN = /^stand-in:([A-Za-z0-9_-]{1,32})@(.+)$/;

interface Siteverified {
  readonly secret: string;
  readonly response: string;
  readonly remoteip?: string;
}

interface SentMail {
  readonly to: string;
  readonly text: string;
}

let db: TestD1;
let siteverified: Siteverified[];
let sent: SentMail[];
let unexpected: string[];
const realFetch = globalThis.fetch;

function stubNetwork(): void {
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
    if (url === MAILCHANNELS_URL) {
      const body = JSON.parse(String(init?.body)) as { personalizations: { to: { email: string }[] }[]; content: { value: string }[] };
      sent.push({ to: body.personalizations[0]!.to[0]!.email, text: body.content[0]!.value });
      return new Response(null, { status: 202 });
    }
    unexpected.push(url);
    return new Response(null, { status: 599 });
  }) as typeof fetch;
}

function sqliteEnv(): AppEnv {
  return { ...createMinimumEnv(), ...createLimiters(), DB: db.binding, TURNSTILE_SECRET_KEY: TURNSTILE_SECRET } as unknown as AppEnv;
}

async function seedAda(): Promise<void> {
  const now = Date.now();
  await db.binding.exec(
    `INSERT INTO auth_users (id, email, email_key, email_verified_at, is_admin, created_at, updated_at)
     VALUES (unhex('${ADA_ID.replaceAll("-", "")}'), '${ADA_EMAIL}', '${ADA_EMAIL}', ${now}, 0, ${now}, ${now})`,
  );
}

// A browser submits every named control the form rendered, not the fields a test remembered to build.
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

// One same-origin browser on the site's own origin, keeping its session cookie across requests.
function openBrowser(env: AppEnv) {
  let cookie = "";
  async function send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = { "CF-Connecting-IP": CLIENT_IP, Origin: SITE_ORIGIN, "Sec-Fetch-Site": "same-origin", ...(cookie === "" ? {} : { cookie }) };
    const res = await app.request(`${SITE_ORIGIN}${path}`, { ...init, headers }, env);
    const set = res.headers.getSetCookie().find((line) => line.startsWith("__Host-session="));
    if (set !== undefined) cookie = set.split(";")[0] ?? cookie;
    return res;
  }
  async function openForm(path: string): Promise<URLSearchParams> {
    const res = await send(path);
    expect(res.status).toBe(200);
    return formBody(await res.text());
  }
  return { send, openForm, submit: (path: string, body: URLSearchParams) => send(path, { method: "POST", body }) };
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
  "Verification failed. Please try again.</p>";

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
    stubNetwork();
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

// Every directive written out: the Turnstile widget's script, its siteverify-bound fetches and its iframe each need Cloudflare's challenge origin.
function expectedCsp(nonce: string): string {
  return (
    `default-src 'self'; script-src 'self' 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data:; ` +
    "font-src 'self'; connect-src 'self' https://challenges.cloudflare.com; form-action 'self'; frame-ancestors 'none'; " +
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

// The authenticator app is mandatory, so a session is signed in only after an emailed code, an enrollment and a step-up with the new app.
async function signIn(browser: Browser): Promise<void> {
  const signin = await browser.submit("/auth/signin", await signinForm(browser, solvedToken("auth-signin")));
  expect(signin.headers.get("location")).toBe("/auth/verify");

  const emailed = await browser.openForm("/auth/verify");
  emailed.set("code", /code is (\d{6})/.exec(sent[0]?.text ?? "")?.[1] ?? "");
  emailed.set("cf-turnstile-response", solvedToken("auth-verify"));
  expect((await browser.submit("/auth/verify", emailed)).headers.get("location")).toBe("/auth/enroll/totp");

  expect((await browser.submit("/auth/enroll/totp/begin", await browser.openForm("/auth/enroll/totp"))).status).toBe(303);
  const enrollPage = await (await browser.send("/auth/enroll/totp")).text();
  const uri = /otpauth:[^"<]*/.exec(enrollPage)?.[0].replaceAll("&amp;", "&") ?? "";
  // One reading for both codes: the enrollment spends the earlier step, so the later one is still unspent for the step-up.
  const codes = await deriveTotpCodes(uri, Date.now());
  const confirm = formBody(enrollPage);
  confirm.set("code", codes.previous);
  expect((await browser.submit("/auth/enroll/totp", confirm)).headers.get("location")).toBe("/auth/verify");

  const stepUp = await browser.openForm("/auth/verify");
  stepUp.set("code", codes.current);
  stepUp.set("cf-turnstile-response", solvedToken("auth-verify"));
  expect((await browser.submit("/auth/verify?factor=totp-app", stepUp)).status).toBe(303);
}

async function registerNotesFor(userId: string): Promise<string> {
  const client = createD1Client(db.binding);
  const created = await createAuthClientStore(client).create(
    { slug: "notes", name: "Notes", redirectUris: [CALLBACK], postLogoutUris: [], secretHash: new Uint8Array(32) },
    Date.now(),
  );
  if (!created.ok) throw created.error;
  const granted = await createAuthClientGrantStore(client).put({ userId, clientId: created.data.id }, "member", Date.now());
  if (!granted.ok) throw granted.error;
  return created.data.id;
}

function authorizePath(clientId: string): string {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    state: "s-1",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
  });
  return `/authorize?${query.toString()}`;
}

describe("auth host security headers", () => {
  beforeAll(async () => {
    db = await openBunD1();
  });

  afterAll(() => db.dispose());

  beforeEach(async () => {
    await db.reset();
    await seedAda();
    stubNetwork();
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

    expect(nonceOf(first)).toMatch(/^[A-Za-z0-9_-]{22}$/);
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
});
