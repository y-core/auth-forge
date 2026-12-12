import { expect, test } from "@playwright/test";
import { serveWorker } from "@y-core/forge/testing/harness";
import type { ServedWorker } from "@y-core/forge/testing/harness";
import { findElements, readAttribute } from "@y-core/forge/testing/markup";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";

import { fixtures } from "../../src/app/secrets.fixtures";

const APPROVE = "/auth/approve?next=%2Fadmin%2Felevate";
const ELEVATE = "/admin/elevate";

const ADA_EMAIL = "ada@example.com";
const BOB_EMAIL = "bob@example.com";

// A 64-hex code of the configured code's shape that is not the configured code.
const WRONG_APPROVAL_CODE = "0".repeat(64);

const APPROVAL_REFUSED =
  `<p data-slot="field-error" class="text-sm font-normal text-destructive-text" id="field-code-error">` +
  `<svg data-slot="icon" viewBox="0 0 24 24" class="me-2 inline-block size-4" aria-hidden="true"><use href="/assets/svg/sprite.svg#icon-alert"></use></svg>` +
  "Approval failed. Please try again.</p>";

test.describe.configure({ mode: "serial" });

let served: ServedWorker;
let origin: string;
let hostname: string;
let db: D1Database;

test.beforeAll(async () => {
  served = await serveWorker({
    config: "./wrangler.jsonc",
    entry: "./tests/workerd/entry.ts",
    secrets: { TURNSTILE_SECRET_KEY: "workerd-turnstile-secret" },
  });
  origin = served.origin;
  hostname = new URL(origin).hostname;
  const worker = served.harness.getWorker();
  await worker.applyD1Migrations("DB");
  db = ((await worker.getEnv()) as { DB: D1Database }).DB;
});

test.beforeEach(async () => {
  await db.prepare("DELETE FROM auth_users").run();
  await drainOutbox();
});

test.afterAll(async () => {
  await served.harness.close();
});

let lastIp = 0;

function allocateIp(): string {
  // Each user its own address, so every one has the real limiter's per-client budget to itself.
  lastIp += 1;
  return `203.0.113.${lastIp}`;
}

function openClient(ip: string, cookie = "") {
  let held = cookie;
  async function send(path: string, init: { method?: string; body?: URLSearchParams } = {}): Promise<Response> {
    const res = await fetch(`${origin}${path}`, {
      method: init.method ?? "GET",
      redirect: "manual",
      headers: {
        "cf-connecting-ip": ip,
        origin,
        ...(held === "" ? {} : { cookie: held }),
        ...(init.body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded" }),
      },
      ...(init.body === undefined ? {} : { body: init.body.toString() }),
    });
    const set = res.headers.getSetCookie().find((line) => line.startsWith("__Host-session="));
    if (set !== undefined) held = set.split(";")[0] ?? held;
    return res;
  }
  async function openForm(path: string, action?: string): Promise<{ html: string; action: string; body: URLSearchParams }> {
    const res = await send(path);
    expect(res.status).toBe(200);
    const html = await res.text();
    return { html, ...readForm(html, action) };
  }
  return { send, openForm, submit: (path: string, body: URLSearchParams) => send(path, { method: "POST", body }), cookie: () => held };
}

type Client = ReturnType<typeof openClient>;

function readForm(html: string, action?: string): { action: string; body: URLSearchParams } {
  const form = findElements(html, "form", action === undefined ? "" : `action="${action}"`)[0] ?? "";
  const body = new URLSearchParams();
  for (const match of form.matchAll(/<input\b([^>]*)>/g)) {
    const tag = match[1] ?? "";
    const name = /\sname="([^"]*)"/.exec(tag)?.[1];
    if (name !== undefined) body.set(name, /\svalue="([^"]*)"/.exec(tag)?.[1] ?? "");
  }
  return { action: readAttribute(form, "action").replaceAll("&amp;", "&"), body };
}

function solvedToken(action: string): string {
  return `stand-in:${action}@${hostname}`;
}

async function drainOutbox(): Promise<{ to: string; text: string }[]> {
  return (await fetch(`${origin}/__test/outbox`)).json() as Promise<{ to: string; text: string }[]>;
}

async function readMailedCode(email: string): Promise<string> {
  // The mail is sent after the response, so the spec waits for it rather than reading the outbox once.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const mail = (await drainOutbox()).find((sent) => sent.to === email);
    const code = /code is (\d{6})/.exec(mail?.text ?? "")?.[1];
    if (code !== undefined) return code;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`readMailedCode: no sign-in code reached ${email}`);
}

function expectRedirect(res: Response, status: number): string {
  expect(res.status).toBe(status);
  return res.headers.get("location") ?? "";
}

async function settle(email: string, ip: string): Promise<Client> {
  const client = openClient(ip);

  const signup = await client.openForm("/auth/signup");
  signup.body.set("email", email);
  signup.body.set("cf-turnstile-response", solvedToken("auth-signup"));
  const toVerify = expectRedirect(await client.submit(signup.action, signup.body), 303);

  const emailed = await client.openForm(toVerify);
  emailed.body.set("code", await readMailedCode(email));
  emailed.body.set("cf-turnstile-response", solvedToken("auth-verify"));
  const toEnroll = expectRedirect(await client.submit(emailed.action, emailed.body), 303);

  const begin = await client.openForm(toEnroll);
  const toConfirm = expectRedirect(await client.submit(begin.action, begin.body), 303);
  const enroll = await client.openForm(toConfirm);
  const uri = /otpauth:[^"<]*/.exec(enroll.html)?.[0].replaceAll("&amp;", "&") ?? "";
  // One reading for both codes: the enrollment spends the earlier step, so the later one is still unspent for the step-up.
  const codes = await deriveTotpCodes(uri, Date.now());
  enroll.body.set("code", codes.previous);
  const toStepUp = expectRedirect(await client.submit(enroll.action, enroll.body), 303);

  const stepUp = await client.openForm(toStepUp);
  stepUp.body.set("code", codes.current);
  stepUp.body.set("cf-turnstile-response", solvedToken("auth-verify"));
  const toRecoveryCodes = expectRedirect(await client.submit(`${toStepUp}?factor=totp-app`, stepUp.body), 303);

  const generate = await client.openForm(toRecoveryCodes);
  const shown = await client.send(generate.action, { method: "POST", body: generate.body });
  expect(shown.status).toBe(200);
  const shownHtml = await shown.text();
  const confirm = readForm(shownHtml);
  confirm.body.set("code", /data-ref="recovery-codes"[^>]*>([A-Z0-9-]+)/.exec(shownHtml)?.[1] ?? "");
  expectRedirect(await client.submit(confirm.action, confirm.body), 303);
  return client;
}

async function approve(client: Client, code: string): Promise<Response> {
  const prompt = await client.openForm(APPROVE);
  prompt.body.set("code", code);
  prompt.body.set("cf-turnstile-response", solvedToken("approval"));
  return client.submit(prompt.action, prompt.body);
}

async function claim(client: Client): Promise<Response> {
  const elevate = await client.openForm(ELEVATE, ELEVATE);
  elevate.body.set("confirm", "yes");
  return client.submit(ELEVATE, elevate.body);
}

async function listAccounts(): Promise<unknown[]> {
  return (await db.prepare("SELECT email, is_admin FROM auth_users ORDER BY email").all()).results;
}

function fieldErrorsOf(html: string): string[] {
  return findElements(html, "p", 'data-slot="field-error"');
}

async function elevateAda(): Promise<Client> {
  const ada = await settle(ADA_EMAIL, allocateIp());
  expect(expectRedirect(await approve(ada, fixtures.ADMIN_APPROVAL_CODE), 303)).toBe(ELEVATE);
  expect(expectRedirect(await claim(ada), 303)).toBe("/admin/users");
  return ada;
}

test.describe("the first administrator, through the approval code", () => {
  test("elevates the first signed-in user who enters the approval code, who then reaches /admin/clients", async () => {
    const ada = await settle(ADA_EMAIL, allocateIp());

    const prompted = await ada.send(ELEVATE);
    const approved = await approve(ada, fixtures.ADMIN_APPROVAL_CODE);
    const elevatePage = await ada.send(ELEVATE);
    const claimed = await claim(ada);
    const clients = await ada.send("/admin/clients");

    expect(expectRedirect(prompted, 302)).toBe(APPROVE);
    expect(expectRedirect(approved, 303)).toBe(ELEVATE);
    expect(elevatePage.status).toBe(200);
    expect(expectRedirect(claimed, 303)).toBe("/admin/users");
    expect(clients.status).toBe(200);
    expect(await listAccounts()).toEqual([{ email: ADA_EMAIL, is_admin: 1 }]);
  });

  test("refuses a second user's wrong approval code", async () => {
    await elevateAda();
    const bob = await settle(BOB_EMAIL, allocateIp());

    const refused = await approve(bob, WRONG_APPROVAL_CODE);
    const refusedHtml = await refused.text();
    const prompted = await bob.send(ELEVATE);
    const clients = await bob.send("/admin/clients");

    expect(refused.status).toBe(422);
    expect(fieldErrorsOf(refusedHtml).map((error) => error.replace(/sprite\.[0-9a-f]+\.svg/, "sprite.svg"))).toEqual([APPROVAL_REFUSED]);
    expect(expectRedirect(prompted, 302)).toBe(APPROVE);
    expect(clients.status).toBe(403);
    expect(await listAccounts()).toEqual([
      { email: ADA_EMAIL, is_admin: 1 },
      { email: BOB_EMAIL, is_admin: 0 },
    ]);
  });

  test("refuses a second claim with 409 once an administrator exists", async () => {
    await elevateAda();
    const bob = await settle(BOB_EMAIL, allocateIp());

    const approved = await approve(bob, fixtures.ADMIN_APPROVAL_CODE);
    const claimed = await claim(bob);

    expect(expectRedirect(approved, 303)).toBe(ELEVATE);
    expect(claimed.status).toBe(409);
    expect(await listAccounts()).toEqual([
      { email: ADA_EMAIL, is_admin: 1 },
      { email: BOB_EMAIL, is_admin: 0 },
    ]);
  });
});
