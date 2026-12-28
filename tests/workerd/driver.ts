import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { expect } from "@playwright/test";
import { serveWorker } from "@y-core/forge/testing/harness";
import type { ServedWorker } from "@y-core/forge/testing/harness";
import { findElement, findElements, readAttribute } from "@y-core/forge/testing/markup";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";

import { fixtures } from "../../src/app/secrets.fixtures";

/** `<name>-test`, because `serveWorker` serves the fixture's `env.test`. */
export const RELYING = "auth-forge-relying-fixture-test";
export const RELYING_ORIGIN = "https://relying.example";

export const APPROVE = "/auth/approve?next=%2Fadmin%2Felevate";
export const ELEVATE = "/admin/elevate";

// Forge's limiters refuse a request without `cf-connecting-ip`.
const CLIENT_IP = "203.0.113.1";

export function serveAuthForge(): Promise<ServedWorker> {
  return serveWorker({
    config: "./wrangler.jsonc",
    entry: "./tests/workerd/entry.ts",
    // A relying app's `issuer` is an https origin.
    protocol: "https",
    // `secrets.required` names the switch and the fixtures leave it out; empty is maintenance off.
    secrets: { TURNSTILE_SECRET_KEY: "workerd-turnstile-secret", MAINTENANCE_MODE: "" },
    with: [{ config: "./tests/fixtures/relying/wrangler.jsonc", secretsModule: "secrets.ts" }],
  });
}

interface ClientAt {
  readonly origin: string;
  // The primary Worker when absent.
  readonly worker?: string | undefined;
}

interface SendInit {
  readonly method?: string | undefined;
  readonly body?: URLSearchParams | undefined;
}

export interface Client {
  /** Follows no redirect; an absolute `target` still goes to the client's own Worker. */
  readonly send: (target: string, init?: SendInit) => Promise<Response>;
  /** Reads the first form on the page, or the one posting to `action`. */
  readonly openForm: (path: string, action?: string) => Promise<{ html: string; action: string; body: URLSearchParams }>;
  readonly submit: (path: string, body: URLSearchParams) => Promise<Response>;
}

/** `served` is read on each call, so a spec builds the driver before `serveWorker` runs. */
export function createDriver(served: () => ServedWorker) {
  const authOrigin = () => served().origin;

  async function dispatch(url: string, init: RequestInit = {}, worker?: string): Promise<Response> {
    // The harness trusts the certificate the Worker is served on; node's `fetch` refuses it.
    return (await served()
      .harness.getWorker(worker)
      .fetch(url, { ...init, redirect: "manual" } as never)) as unknown as Response; // warden-allow forge-consumption-upgrade-cast — the harness types its own `Response`, not the runtime's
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
    // The mail is sent after the response.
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
    const uri = readAttribute(findElement(enroll.html, "a", 'data-ref="totp-open-app"'), "href").replaceAll("&amp;", "&");
    // Enrollment spends the step it is given, so the previous one leaves the current for the next sign-in.
    const codes = await deriveTotpCodes(uri, Date.now());
    enroll.body.set("code", codes.previous);
    const toRecoveryCodes = expectRedirect(await client.submit(enroll.action, enroll.body), 303);

    const generate = await client.openForm(toRecoveryCodes);
    const shown = await client.send(generate.action, { method: "POST", body: generate.body });
    expect(shown.status).toBe(200);
    const shownHtml = await shown.text();
    const confirm = readForm(shownHtml);
    expectRedirect(await client.submit(confirm.action, confirm.body), 303);
    return { ...client, totp: { uri, next: codes.current } };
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

/** The first form on the page, or the one posting to `action`. */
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

export async function installRelyingSchema(db: D1Database): Promise<void> {
  const schema = readFileSync(createRequire(import.meta.url).resolve("@y-core/forge/auth/relying/schema.sql"), "utf-8");
  await db.prepare(schema.replace(/^--.*$/gm, "")).run();
}

/** Returns the `location`, empty when there is none. */
export function expectRedirect(res: Response, status: number): string {
  expect(res.status).toBe(status);
  return res.headers.get("location") ?? "";
}
