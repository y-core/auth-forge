import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { expect } from "@playwright/test";
import { serveWorker } from "@y-core/forge/testing/harness";
import type { ServedWorker } from "@y-core/forge/testing/harness";
import { findElements, readAttribute } from "@y-core/forge/testing/markup";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";

import { fixtures } from "../../src/app/secrets.fixtures";

/** The relying fixture's served name, `<name>-test` because `serveWorker` serves its `env.test`. */
export const RELYING = "auth-forge-relying-fixture-test";
/** The public origin the relying fixture is reached on, which its `redirect_uri` is built from. */
export const RELYING_ORIGIN = "https://relying.example";

export const APPROVE = "/auth/approve?next=%2Fadmin%2Felevate";
export const ELEVATE = "/admin/elevate";

// Forge's limiters key on `cf-connecting-ip` and refuse a request without it; `env.test`'s limits leave every case room on one address.
const CLIENT_IP = "203.0.113.1";

/** Serves auth-forge through `entry.ts`'s outbound stubs, with the relying fixture beside it binding its back channel, both on https. */
export function serveAuthForge(): Promise<ServedWorker> {
  return serveWorker({
    config: "./wrangler.jsonc",
    entry: "./tests/workerd/entry.ts",
    // A relying app's `issuer` is an https origin, and auth-forge's is its served origin.
    protocol: "https",
    secrets: { TURNSTILE_SECRET_KEY: "workerd-turnstile-secret" },
    with: [{ config: "./tests/fixtures/relying/wrangler.jsonc", secretsModule: "secrets.ts" }],
  });
}

/** Where a client sends its requests: a served Worker, by name (the primary when absent), reached on `origin`. */
export interface ClientAt {
  readonly origin: string;
  readonly worker?: string | undefined;
}

interface SendInit {
  readonly method?: string | undefined;
  readonly body?: URLSearchParams | undefined;
}

/** A browser's view of one host: it holds the cookies that host sets and sends them back, with that host as the `Origin`. */
export interface Client {
  /** Sends `target`, a path on the client's origin or an absolute https URL dispatched to the client's Worker, without following a redirect. */
  readonly send: (target: string, init?: SendInit) => Promise<Response>;
  /** Asserts `path` answers 200 and reads the first form on it, or the one posting to `action`. */
  readonly openForm: (path: string, action?: string) => Promise<{ html: string; action: string; body: URLSearchParams }>;
  readonly submit: (path: string, body: URLSearchParams) => Promise<Response>;
}

/** Drives the Workers `served` holds, read when each helper is called, so a spec builds it at module scope before `serveWorker` runs. */
export function createDriver(served: () => ServedWorker) {
  const authOrigin = () => served().origin;

  async function dispatch(url: string, init: RequestInit = {}, worker?: string): Promise<Response> {
    // Through the harness, which trusts the certificate the Worker is served on, where node's `fetch` refuses it.
    return (await served()
      .harness.getWorker(worker)
      .fetch(url, { ...init, redirect: "manual" } as never)) as unknown as Response;
  }

  function openClient(at: ClientAt = { origin: authOrigin() }): Client {
    const jar = new Map<string, string>();
    async function send(target: string, init: SendInit = {}): Promise<Response> {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
      const res = await dispatch(
        target.startsWith("https://") ? target : `${at.origin}${target}`,
        {
          method: init.method ?? "GET",
          headers: {
            "cf-connecting-ip": CLIENT_IP,
            origin: at.origin,
            ...(cookie === "" ? {} : { cookie }),
            ...(init.body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded" }),
          },
          ...(init.body === undefined ? {} : { body: init.body.toString() }),
        },
        at.worker,
      );
      for (const line of res.headers.getSetCookie()) {
        const [pair = "", ...attributes] = line.split(";");
        const split = pair.indexOf("=");
        const [name, value] = [pair.slice(0, split).trim(), pair.slice(split + 1).trim()];
        const expired = value === "" || attributes.some((attribute) => /^\s*max-age=0\s*$/i.test(attribute));
        if (expired) jar.delete(name);
        else jar.set(name, value);
      }
      return res;
    }
    async function openForm(path: string, action?: string): Promise<{ html: string; action: string; body: URLSearchParams }> {
      const res = await send(path);
      expect(res.status).toBe(200);
      const html = await res.text();
      return { html, ...readForm(html, action) };
    }
    return { send, openForm, submit: (path: string, body: URLSearchParams) => send(path, { method: "POST", body }) };
  }

  function solvedToken(action: string): string {
    return `stand-in:${action}@${new URL(authOrigin()).hostname}`;
  }

  async function drainOutbox(): Promise<{ to: string; text: string }[]> {
    return (await dispatch(`${authOrigin()}/__test/outbox`)).json() as Promise<{ to: string; text: string }[]>;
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

  async function settle(email: string): Promise<Client & { readonly totp: { readonly uri: string; readonly next: string } }> {
    const client = openClient();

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
    const readAt = Date.now();
    const codes = await deriveTotpCodes(uri, readAt);
    // Both steps are spent by the time `settle` returns, so the next code the account can sign in with is a period on.
    const periodMs = Number(new URL(uri).searchParams.get("period") ?? "30") * 1000;
    const next = (await deriveTotpCodes(uri, readAt + periodMs)).current;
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
    return { ...client, totp: { uri, next } };
  }

  async function approve(client: Client, code: string): Promise<Response> {
    const prompt = await client.openForm(APPROVE);
    prompt.body.set("code", code);
    prompt.body.set("cf-turnstile-response", solvedToken("approval"));
    return client.submit(prompt.action, prompt.body);
  }

  async function claim(client: Client): Promise<Response> {
    const prompt = await client.openForm(ELEVATE, ELEVATE);
    prompt.body.set("confirm", "yes");
    return client.submit(ELEVATE, prompt.body);
  }

  async function elevate(email: string): Promise<Client> {
    const admin = await settle(email);
    expect(expectRedirect(await approve(admin, fixtures.ADMIN_APPROVAL_CODE), 303)).toBe(ELEVATE);
    expect(expectRedirect(await claim(admin), 303)).toBe("/admin/users");
    return admin;
  }

  // Each record's timestamp is per-run, so it is dropped and a spec asserts the rest whole.
  function readLogRecords(prefix?: string): Record<string, unknown>[] {
    const records = served()
      .harness.getLogs()
      .map(({ message }) => {
        const { timestamp: _timestamp, ...record } = JSON.parse(String(message)) as Record<string, unknown>;
        return record;
      });
    return prefix === undefined ? records : records.filter((record) => record.prefix === prefix);
  }

  return { openClient, solvedToken, drainOutbox, readMailedCode, settle, approve, claim, elevate, readLogRecords };
}

/** The named fields of the first form on the page, or the one posting to `action`, with the action it posts to. */
export function readForm(html: string, action?: string): { action: string; body: URLSearchParams } {
  const form = findElements(html, "form", action === undefined ? "" : `action="${action}"`)[0] ?? "";
  const body = new URLSearchParams();
  for (const match of form.matchAll(/<input\b([^>]*)>/g)) {
    const tag = match[1] ?? "";
    const name = /\sname="([^"]*)"/.exec(tag)?.[1];
    if (name !== undefined) body.set(name, /\svalue="([^"]*)"/.exec(tag)?.[1] ?? "");
  }
  return { action: readAttribute(form, "action").replaceAll("&amp;", "&"), body };
}

/** Installs forge's relying-side schema, which a relying app's D1 carries beside its own migrations, into `db`. */
export async function installRelyingSchema(db: D1Database): Promise<void> {
  const schema = readFileSync(createRequire(import.meta.url).resolve("@y-core/forge/auth/relying/schema.sql"), "utf-8");
  await db.prepare(schema.replace(/^--.*$/gm, "")).run();
}

/** Asserts `res` answers `status` and returns its `location`, empty when it has none. */
export function expectRedirect(res: Response, status: number): string {
  expect(res.status).toBe(status);
  return res.headers.get("location") ?? "";
}
