import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { FORM_MAX_BYTES_DEFAULT } from "@y-core/forge/form";
import { ok } from "@y-core/forge/result";
import { createSession, sessionCtx } from "@y-core/forge/session";
import { captureLogs, collectExecutionContext, createFakeAuthD1, createTestContext, findElement, readAttribute } from "@y-core/forge/testing";
import { openBunD1 } from "@y-core/forge/testing/d1/bun";
import type { TestD1 } from "@y-core/forge/testing/d1/bun";

import { securityHeaders } from "../../src/app/config";
import type { AppEnv } from "../../src/app/types";
import { createAuthHost } from "../../src/auth/app/auth";
import type { MailMessage } from "../../src/notify/services/mail";
import { routes } from "../../src/routes";
import { createWorker } from "../../src/worker";
import { app, quietChannels } from "./app";
import { CLIENT_IP, SITE_ORIGIN, createLimiters, createMinimumEnv } from "./bindings";

type App = typeof app;

const USER_ID = "01890a5d-ac96-774b-bcce-b302099a8057";
const USER_EMAIL = "ada@example.com";
const NEW_EMAIL = "ada.lovelace@example.com";
const OTHER_ID = "01890a5d-ac96-774b-bcce-b302099a8058";
const OTHER_EMAIL = "grace@example.com";
const OTHER_NEW_EMAIL = "grace.hopper@example.com";

const MAILCHANNELS_URL = "https://api.mailchannels.net/tx/v1/send";

// Forge caps an email-change link's life at one day, whatever the host configures.
const PAST_EVERY_TTL_MS = 86_400_001;

const MOVED = "Your email address has been changed. Sign in again to continue.";
const STALE = "This link was replaced by a newer request — use the latest email.";
const UNAVAILABLE = "Something went wrong on our side. Try the link again in a few minutes.";
const REFUSED = "That confirmation link is no longer valid. Request the change again from your account.";

const CALLER: Record<string, string> = { "CF-Connecting-IP": CLIENT_IP };

// What a same-origin browser POST carries: `Sec-Fetch-Site` is the origin guard's veto and `Origin` its allowlist check.
const BROWSER_POST: Record<string, string> = { ...CALLER, Origin: SITE_ORIGIN, "Sec-Fetch-Site": "same-origin" };

const FORM_POST: Record<string, string> = { ...BROWSER_POST, "content-type": "application/x-www-form-urlencoded" };

// An empty `&`-separated sequence parses to no field (WHATWG URL §5.1), so the padded form submits exactly what the page rendered.
function padForm(body: URLSearchParams, bytes: number): string {
  const encoded = body.toString();
  return `${encoded}${"&".repeat(bytes - encoded.length)}`;
}

interface SentMail {
  readonly to: string;
  readonly text: string;
}

let db: TestD1;
let sent: SentMail[];
let unexpected: string[];
const realFetch = globalThis.fetch;

beforeAll(async () => {
  db = await openBunD1();
});

afterAll(() => db.dispose());

// The strict wiring delivers through MailChannels, so every confirming POST reaches the network seam.
beforeEach(async () => {
  await db.reset();
  sent = [];
  unexpected = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== MAILCHANNELS_URL) {
      unexpected.push(url);
      return new Response(null, { status: 599 });
    }
    const body = JSON.parse(String(init?.body)) as { personalizations: { to: { email: string }[] }[]; content: { value: string }[] };
    sent.push({ to: body.personalizations[0]!.to[0]!.email, text: body.content[0]!.value });
    return new Response(null, { status: 202 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  expect(unexpected).toEqual([]);
});

async function seed(id: string, email: string, verified: boolean): Promise<void> {
  const now = Date.now();
  await db.binding.exec(
    `INSERT INTO auth_users (id, email, email_key, email_verified_at, is_admin, created_at, updated_at)
     VALUES (unhex('${id.replaceAll("-", "")}'), '${email}', '${email}', ${verified ? now : "NULL"}, 0, ${now}, ${now})`,
  );
}

function sqliteEnv(): AppEnv {
  return { ...createMinimumEnv(), ...createLimiters(), DB: db.binding } as unknown as AppEnv;
}

async function addressOf(id: string): Promise<{ email: string; verified: boolean }> {
  const [row] = await db.rows<{ email: string; email_verified_at: number | null }>(
    `SELECT email, email_verified_at FROM auth_users WHERE id = unhex('${id.replaceAll("-", "")}')`,
  );
  return { email: row?.email ?? "", verified: row?.email_verified_at !== null && row?.email_verified_at !== undefined };
}

async function requestChange(env: AppEnv, userId: string, email: string, at = Date.now()): Promise<URL> {
  const mailed: MailMessage[] = [];
  const host = createAuthHost(
    {
      mail: () => ({
        send: (message) => {
          mailed.push(message);
          return Promise.resolve(ok());
        },
      }),
      passkeyRpId: () => "example.com",
    },
    quietChannels,
    routes.emailChangeConfirm.href(),
  );
  const collected = collectExecutionContext();
  const c = createTestContext<AppEnv>(new Request(SITE_ORIGIN), { env, executionCtx: collected.executionCtx });
  sessionCtx.set(c, createSession());
  const requested = await (await host.services(c as never)).emailChange.request(userId, email, at);
  expect(requested.ok).toBe(true);
  await collected.drain();
  return linkIn(mailed[0]?.text ?? "");
}

// The notifier puts the link on its own line, after the sentence and a blank line.
function linkIn(text: string): URL {
  return new URL(text.split("\n")[2] ?? "", "https://no-link.invalid");
}

function pathOf(link: URL): string {
  return `${link.pathname}${link.search}`;
}

function open(env: AppEnv, path: string, via: App = app): Promise<Response> {
  return via.request(path, { headers: CALLER }, env);
}

function sessionCookieOf(res: Response): string {
  return (
    res.headers
      .getSetCookie()
      .find((line) => line.startsWith("__Host-session="))
      ?.split(";")[0] ?? ""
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

interface OpenedForm {
  readonly cookie: string;
  readonly body: URLSearchParams;
}

async function openForm(env: AppEnv, link: URL, via: App = app): Promise<OpenedForm> {
  const res = await open(env, pathOf(link), via);
  expect(res.status).toBe(200);
  return { cookie: sessionCookieOf(res), body: formBody(await res.text()) };
}

function post(env: AppEnv, cookie: string, body: BodyInit, headers: Record<string, string> = BROWSER_POST, via: App = app): Promise<Response> {
  return via.request(routes.emailChangeConfirmSubmit.href(), { method: "POST", headers: { ...headers, cookie }, body }, env);
}

async function confirm(env: AppEnv, link: URL, via: App = app): Promise<Response> {
  const form = await openForm(env, link, via);
  return post(env, form.cookie, form.body, BROWSER_POST, via);
}

function headingOf(html: string): string {
  return findElement(html, "h1");
}

function paragraphOf(html: string): string {
  return findElement(html, "p", 'class="text-muted-foreground"');
}

function outcome(copy: string): string {
  return `<p class="text-muted-foreground">${copy}</p>`;
}

function forwarded(address: string): string {
  return outcome(`Check ${address} for the last link, and open it to finish the change.`);
}

describe("the link the auth host mails", () => {
  it("points at the confirmation route on the site's own origin", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const link = await requestChange(sqliteEnv(), USER_ID, NEW_EMAIL);

    expect({ origin: link.origin, pathname: link.pathname, params: [...link.searchParams.keys()] }).toEqual({
      origin: SITE_ORIGIN,
      pathname: "/auth/email-change/confirm",
      params: ["token"],
    });
  });
});

describe("GET /auth/email-change/confirm", () => {
  it("renders the move form for a move token, with no-store, and leaves the address where it was", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const link = await requestChange(env, USER_ID, NEW_EMAIL);

    const res = await open(env, pathOf(link));
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(headingOf(html)).toBe('<h1 class="text-xl">Confirm your new email address</h1>');
    expect(readAttribute(findElement(html, "form"), "action")).toBe("/auth/email-change/confirm");
    expect(formBody(html).get("token")).toBe(link.searchParams.get("token"));
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });

  it("renders the approve form for a verified account's first link", async () => {
    await seed(USER_ID, USER_EMAIL, true);
    const env = sqliteEnv();
    const res = await open(env, pathOf(await requestChange(env, USER_ID, NEW_EMAIL)));

    expect(res.status).toBe(200);
    expect(headingOf(await res.text())).toBe('<h1 class="text-xl">Approve the new email address</h1>');
  });

  it("renders the form for a token a mail client appended tracking parameters around", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const token = (await requestChange(env, USER_ID, NEW_EMAIL)).searchParams.get("token") ?? "";

    const res = await open(env, `/auth/email-change/confirm?utm_source=x&token=${encodeURIComponent(token)}&utm_medium=y`);
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(formBody(html).get("token")).toBe(token);
  });

  it("refuses a request carrying no token with 400 and the refused copy", async () => {
    const res = await open(sqliteEnv(), "/auth/email-change/confirm");

    expect(res.status).toBe(400);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(paragraphOf(await res.text())).toBe(outcome(REFUSED));
  });

  it("refuses an empty token with 400 and the refused copy", async () => {
    const res = await open(sqliteEnv(), "/auth/email-change/confirm?token=");

    expect(res.status).toBe(400);
    expect(paragraphOf(await res.text())).toBe(outcome(REFUSED));
  });

  it("refuses an expired token with 400 and the refused copy, leaving the address", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const link = await requestChange(env, USER_ID, NEW_EMAIL, Date.now() - PAST_EVERY_TTL_MS);

    const res = await open(env, pathOf(link));

    expect(res.status).toBe(400);
    expect(paragraphOf(await res.text())).toBe(outcome(REFUSED));
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });

  it.each([
    ["a malformed token", () => " not.a.token "],
    ["a valid token with its last character changed", (token: string) => tamper(token)],
  ])("refuses %s with 400 and the refused copy", async (_label, forge) => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const token = (await requestChange(env, USER_ID, NEW_EMAIL)).searchParams.get("token") ?? "";

    const res = await open(env, `/auth/email-change/confirm?token=${encodeURIComponent(forge(token))}`);

    expect(res.status).toBe(400);
    expect(paragraphOf(await res.text())).toBe(outcome(REFUSED));
  });
});

function tamper(token: string): string {
  return `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`;
}

describe("POST /auth/email-change/confirm", () => {
  it("moves an unverified account's address for its move token, verifies it and signs every session out", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const link = await requestChange(env, USER_ID, NEW_EMAIL);

    const res = await confirm(env, link);

    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(paragraphOf(await res.text())).toBe(outcome(MOVED));
    expect(await addressOf(USER_ID)).toEqual({ email: NEW_EMAIL, verified: true });
    expect(await db.rows("SELECT token_hash FROM auth_sessions")).toEqual([]);
    expect(sent.map((mail) => mail.to)).toEqual([USER_EMAIL]);
  });

  it("forwards a verified account's approval to the new address, whose link then moves it", async () => {
    await seed(USER_ID, USER_EMAIL, true);
    const env = sqliteEnv();
    const approve = await requestChange(env, USER_ID, NEW_EMAIL);

    const approved = await confirm(env, approve);

    expect(approved.status).toBe(200);
    expect(paragraphOf(await approved.text())).toBe(forwarded(NEW_EMAIL));
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: true });
    expect(sent.map((mail) => mail.to)).toEqual([NEW_EMAIL]);

    const move = linkIn(sent[0]?.text ?? "");
    expect({ origin: move.origin, pathname: move.pathname }).toEqual({ origin: SITE_ORIGIN, pathname: "/auth/email-change/confirm" });
    const opened = await open(env, pathOf(move));
    expect(headingOf(await opened.text())).toBe('<h1 class="text-xl">Confirm your new email address</h1>');

    const moved = await confirm(env, move);

    expect(moved.status).toBe(200);
    expect(paragraphOf(await moved.text())).toBe(outcome(MOVED));
    expect((await addressOf(USER_ID)).email).toBe(NEW_EMAIL);
  });

  it("refuses an expired token with 400 and the refused copy, and both accounts keep their address", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    await seed(OTHER_ID, OTHER_EMAIL, false);
    const env = sqliteEnv();
    const expired = await requestChange(env, USER_ID, NEW_EMAIL, Date.now() - PAST_EVERY_TTL_MS);
    const valid = await openForm(env, await requestChange(env, OTHER_ID, OTHER_NEW_EMAIL));
    valid.body.set("token", expired.searchParams.get("token") ?? "");

    const res = await post(env, valid.cookie, valid.body);

    expect(res.status).toBe(400);
    expect(paragraphOf(await res.text())).toBe(outcome(REFUSED));
    expect([await addressOf(USER_ID), await addressOf(OTHER_ID)]).toEqual([
      { email: USER_EMAIL, verified: false },
      { email: OTHER_EMAIL, verified: false },
    ]);
    expect(sent).toEqual([]);
  });

  it.each([
    ["a malformed token", () => " not.a.token "],
    ["a valid token with its last character changed", (token: string) => tamper(token)],
  ])("refuses %s with 400 and the refused copy, leaving the address", async (_label, forge) => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));
    form.body.set("token", forge(form.body.get("token") ?? ""));

    const res = await post(env, form.cookie, form.body);

    expect(res.status).toBe(400);
    expect(paragraphOf(await res.text())).toBe(outcome(REFUSED));
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });

  it("refuses the same move token a second time with 400, moving nothing more", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));
    expect((await post(env, form.cookie, form.body)).status).toBe(200);
    const mailedBefore = sent.length;

    const replay = await post(env, form.cookie, form.body);

    expect(replay.status).toBe(400);
    expect(paragraphOf(await replay.text())).toBe(outcome(REFUSED));
    expect(await addressOf(USER_ID)).toEqual({ email: NEW_EMAIL, verified: true });
    expect(sent.length).toBe(mailedBefore);
  });

  // A newer request restamps `email_change_requested_at`, which every earlier link carries.
  it("answers 409 with the replaced-link copy for an approve token a newer request superseded, forwarding nothing", async () => {
    await seed(USER_ID, USER_EMAIL, true);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));
    await db.binding.exec("UPDATE auth_users SET email_change_requested_at = email_change_requested_at + 1");

    const res = await post(env, form.cookie, form.body);

    expect(res.status).toBe(409);
    expect(paragraphOf(await res.text())).toBe(outcome(STALE));
    expect(sent).toEqual([]);
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: true });
  });

  it("answers 409 with the replaced-link copy for a move token a newer request superseded, moving nothing", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));
    await db.binding.exec("UPDATE auth_users SET email_change_requested_at = email_change_requested_at + 1");

    const res = await post(env, form.cookie, form.body);

    expect(res.status).toBe(409);
    expect(paragraphOf(await res.text())).toBe(outcome(STALE));
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });

  it("answers 503 with the unavailable copy when the nonce store is down", async () => {
    let armed = false;
    const env = {
      ...sqliteEnv(),
      DB: createFakeAuthD1([{ id: USER_ID, email: USER_EMAIL, emailVerifiedAt: null }], {
        failOn: (sql) => (armed && sql.includes("auth_nonces") ? new Error("D1 is unreachable") : null),
      }),
    } as unknown as AppEnv;
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));
    armed = true;

    const res = await post(env, form.cookie, form.body);

    expect(res.status).toBe(503);
    expect(paragraphOf(await res.text())).toBe(outcome(UNAVAILABLE));
  });

  it.each([
    ["an empty token", "token="],
    ["no token field", ""],
  ])("answers 422 with the refused copy for a post carrying %s", async (_label, field) => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));
    const body = `_csrf=${encodeURIComponent(form.body.get("_csrf") ?? "")}${field === "" ? "" : `&${field}`}`;

    const res = await post(env, form.cookie, body, { ...BROWSER_POST, "content-type": "application/x-www-form-urlencoded" });

    expect(res.status).toBe(422);
    expect(paragraphOf(await res.text())).toBe(outcome(REFUSED));
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });
});

describe("the email-change confirmation's guards", () => {
  it("refuses a post carrying no CSRF token with 403, leaving the link usable", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const link = await requestChange(env, USER_ID, NEW_EMAIL);
    const form = await openForm(env, link);
    form.body.delete("_csrf");

    const res = await post(env, form.cookie, form.body);

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
    expect((await confirm(env, link)).status).toBe(200);
    expect(await addressOf(USER_ID)).toEqual({ email: NEW_EMAIL, verified: true });
  });

  it("refuses a cross-site post carrying a valid CSRF token with 403, leaving the address", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));

    const res = await post(env, form.cookie, form.body, { ...CALLER, Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" });

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });

  it("refuses a JSON body with 415, leaving the address", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));
    const json = JSON.stringify(Object.fromEntries(form.body));

    const res = await post(env, form.cookie, json, {
      ...BROWSER_POST,
      "content-type": "application/json",
      "X-CSRF-Token": form.body.get("_csrf") ?? "",
    });

    expect(res.status).toBe(415);
    expect(await res.text()).toBe("Unsupported Media Type");
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });

  it("refuses a body declaring no content type with 415, leaving the address", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));
    // Bytes, not a string, so the request declares no type of its own.
    const untyped = new TextEncoder().encode(form.body.toString());

    const res = await post(env, form.cookie, untyped, { ...BROWSER_POST, "X-CSRF-Token": form.body.get("_csrf") ?? "" });

    expect(res.status).toBe(415);
    expect(await res.text()).toBe("Unsupported Media Type");
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });

  it("moves the address for a post padded to exactly the form cap", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));

    const res = await post(env, form.cookie, padForm(form.body, FORM_MAX_BYTES_DEFAULT), FORM_POST);

    expect(res.status).toBe(200);
    expect(paragraphOf(await res.text())).toBe(outcome(MOVED));
    expect(await addressOf(USER_ID)).toEqual({ email: NEW_EMAIL, verified: true });
  });

  it("refuses a post one byte over the form cap with 413, leaving the address", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL));

    const res = await post(env, form.cookie, padForm(form.body, FORM_MAX_BYTES_DEFAULT + 1), FORM_POST);

    expect(res.status).toBe(413);
    expect(await res.text()).toBe("Payload Too Large");
    expect(await addressOf(USER_ID)).toEqual({ email: USER_EMAIL, verified: false });
  });

  it("fails closed with 503 when AUTH_LIMITER is absent", async () => {
    const { AUTH_LIMITER: _absent, ...bound } = createLimiters();
    const env = { ...createMinimumEnv(), ...bound, DB: db.binding } as unknown as AppEnv;

    const res = await open(env, "/auth/email-change/confirm?token=not-a-token");

    expect(res.status).toBe(503);
    expect(await res.text()).toBe("Service Unavailable");
  });

  it("answers the 11th visit from one client with 429", async () => {
    const env = sqliteEnv();
    const statuses: number[] = [];
    let last: Response | undefined;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      last = await open(env, "/auth/email-change/confirm?token=not-a-token");
      statuses.push(last.status);
    }

    expect(statuses).toEqual([400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 429]);
    expect(last?.headers.get("retry-after")).toBe("60");
    expect(await last?.text()).toBe("Too many requests. Please try again later.");
  });

  it("keys its limit per route, so a link still opens after ten sign-in POSTs from the same client", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await app.request(
        "/auth/signin",
        { method: "POST", headers: { ...BROWSER_POST, "Content-Type": "application/x-www-form-urlencoded" }, body: "email=visitor%40example.test" },
        env,
      );
    }

    const res = await open(env, pathOf(await requestChange(env, USER_ID, NEW_EMAIL)));

    expect(res.status).toBe(200);
  });
});

describe("the email-change confirmation's logging", () => {
  it("logs neither address nor the token across a whole move (BOUNDARIES §4a)", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const capture = captureLogs();
    const via = createWorker(securityHeaders, () => [capture.channel]).app;
    const link = await requestChange(env, USER_ID, NEW_EMAIL);

    expect((await confirm(env, link, via)).status).toBe(200);

    const logged = JSON.stringify(capture.records);
    expect([USER_EMAIL, NEW_EMAIL, link.searchParams.get("token") ?? ""].filter((secret) => logged.includes(secret))).toEqual([]);
    expect(capture.records.filter((record) => record.message === "request.completed").map((record) => record.data?.["path"])).toEqual([
      "/auth/email-change/confirm",
      "/auth/email-change/confirm",
    ]);
  });

  it("warns of a refused token by its step and reason alone", async () => {
    await seed(USER_ID, USER_EMAIL, false);
    const env = sqliteEnv();
    const capture = captureLogs();
    const via = createWorker(securityHeaders, () => [capture.channel]).app;
    const form = await openForm(env, await requestChange(env, USER_ID, NEW_EMAIL), via);
    form.body.set("token", " not.a.token ");

    expect((await post(env, form.cookie, form.body, BROWSER_POST, via)).status).toBe(400);

    const refusals = capture.records.filter((record) => record.message === "auth.email-change.confirm");
    expect(refusals.map(({ level, data }) => ({ level, data: { ...data, requestId: "<request-id>" } }))).toEqual([
      { level: "warn", data: { step: "confirm", reason: "unrecognized", requestId: "<request-id>" } },
    ]);
    expect(String(refusals[0]?.data?.["requestId"])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});
