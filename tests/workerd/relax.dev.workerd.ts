import { expect, test } from "@playwright/test";
import { serveWorker } from "@y-core/forge/testing/harness";
import type { ServedWorker } from "@y-core/forge/testing/harness";
import { findElements, readAttribute } from "@y-core/forge/testing/markup";

import { fixtures } from "../../src/app/secrets.fixtures";

const ADA_EMAIL = "ada@example.com";
const BOB_EMAIL = "bob@example.com";

const CODE_IN_TEXT = /code is (\d{6})/;

interface MailboxMessage {
  readonly to: readonly string[];
  readonly text: string | null;
}

test.describe.configure({ mode: "serial" });

let served: ServedWorker;
let origin: string;
let hostname: string;

test.beforeAll(async () => {
  served = await serveWorker({
    config: "./wrangler.jsonc",
    entry: "./tests/workerd/entry.ts",
    dev: true,
    secrets: { TURNSTILE_SECRET_KEY: "workerd-turnstile-secret", MAINTENANCE_MODE: "" },
  });
  origin = served.origin;
  hostname = new URL(origin).hostname;
  await served.harness.getWorker().applyD1Migrations("DB");
});

test.afterAll(async () => {
  await served.harness.close();
});

function openClient(ip: string) {
  let held = "";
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
  async function openForm(path: string): Promise<{ action: string; body: URLSearchParams }> {
    const res = await send(path);
    expect(res.status).toBe(200);
    const form = findElements(await res.text(), "form")[0] ?? "";
    const body = new URLSearchParams();
    for (const match of form.matchAll(/<input\b([^>]*)>/g)) {
      const tag = match[1] ?? "";
      const name = /\sname="([^"]*)"/.exec(tag)?.[1];
      if (name !== undefined) body.set(name, /\svalue="([^"]*)"/.exec(tag)?.[1] ?? "");
    }
    return { action: readAttribute(form, "action").replaceAll("&amp;", "&"), body };
  }
  return { send, openForm, submit: (path: string, body: URLSearchParams) => send(path, { method: "POST", body }) };
}

type Client = ReturnType<typeof openClient>;

function solvedToken(action: string): string {
  return `stand-in:${action}@${hostname}`;
}

async function requestCode(client: Client, email: string): Promise<string> {
  const signup = await client.openForm("/auth/signup");
  signup.body.set("email", email);
  signup.body.set("cf-turnstile-response", solvedToken("auth-signup"));
  const res = await client.submit(signup.action, signup.body);
  expect(res.status).toBe(303);
  return res.headers.get("location") ?? "";
}

function readMailbox(query: string, headers: Record<string, string>): Promise<Response> {
  return fetch(`${origin}/__dev/mail${query}`, { headers });
}

async function awaitMailboxFor(email: string): Promise<{ res: Response; messages: MailboxMessage[] }> {
  // The mail is sent after the response.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const res = await readMailbox(`?${new URLSearchParams({ to: email }).toString()}`, { authorization: `Bearer ${fixtures.DEV_MAILBOX_TOKEN}` });
    expect(res.status).toBe(200);
    const { messages } = (await res.json()) as { messages: MailboxMessage[] };
    if (messages.length > 0) return { res, messages };
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("awaitMailboxFor: no message reached the address");
}

test("serves the armed build's pages with wrangler's live-reload hash added to script-src", async () => {
  const res = await openClient("203.0.113.13").send("/auth/signin");

  const scriptSrc = /script-src ([^;]*)/.exec(res.headers.get("content-security-policy") ?? "")?.[1];
  expect(scriptSrc?.replace(/'nonce-[^']*'/, "'nonce-<nonce>'")).toBe(
    "'self' 'nonce-<nonce>' https://challenges.cloudflare.com 'sha256-g5a3SrOYIecCloZ8S7M4xdT1pbYi6e7mjHrmwphRxfE='",
  );
});

test.describe("GET /__dev/mail in the armed build", () => {
  test("answers the sign-in message mailed to the address in ?to=, whose code the sign-in then accepts", async () => {
    await requestCode(openClient("203.0.113.11"), BOB_EMAIL);
    const ada = openClient("203.0.113.12");
    const toVerify = await requestCode(ada, ADA_EMAIL);

    const { res, messages } = await awaitMailboxFor(ADA_EMAIL);

    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(messages.map((message) => message.to)).toEqual([[ADA_EMAIL]]);
    const code = CODE_IN_TEXT.exec(messages[0]?.text ?? "")?.[1];
    expect(code).toMatch(/^\d{6}$/);
    const emailed = await ada.openForm(toVerify);
    emailed.body.set("code", code ?? "");
    emailed.body.set("cf-turnstile-response", solvedToken("auth-verify"));
    const verified = await ada.submit(emailed.action, emailed.body);
    expect(verified.status).toBe(303);
    expect(verified.headers.get("location")).toBe("/auth/enroll/totp");
  });

  test("answers 404 Not Found to a GET carrying no Authorization header", async () => {
    const query = `?${new URLSearchParams({ to: ADA_EMAIL }).toString()}`;

    const res = await readMailbox(query, {});

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
    expect((await readMailbox(query, { authorization: `Bearer ${fixtures.DEV_MAILBOX_TOKEN}` })).status).toBe(200);
  });
});
