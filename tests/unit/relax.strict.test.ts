import { afterEach, describe, expect, it } from "bun:test";

import { createLogger } from "@y-core/forge/logging";
import type { MailChannelsConfig, MailMessage } from "@y-core/forge/services/mail";
import { captureLogs } from "@y-core/forge/testing";

import { configStore } from "../../src/app/config";
import { devWiring } from "../../src/app/relax.strict";
import { secrets } from "../../src/app/secrets";
import { CONFIG_ENV, createConfigEnv } from "../env";

const CONFIG: MailChannelsConfig = {
  apiKey: "test-mail-api-key",
  apiUrl: "https://mail.test/tx/v1/send",
  from: "sender@example.test",
  senderName: "Test Sender",
};

const MESSAGE: MailMessage = { to: ["alice@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 424242" };

interface Posted {
  readonly url: string;
  readonly method: string | undefined;
  readonly apiKey: string | null;
}

const realFetch = globalThis.fetch;

function createFakeFetch(status: number): Posted[] {
  const posted: Posted[] = [];
  globalThis.fetch = ((input: string, init: RequestInit) => {
    posted.push({ url: input, method: init.method, apiKey: new Headers(init.headers).get("x-api-key") });
    return Promise.resolve(new Response(null, { status }));
  }) as unknown as typeof fetch; // warden-allow forge-consumption-upgrade-cast — a test stub standing in for `fetch`
  return posted;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("devWiring (strict) — mail", () => {
  it("delivers mail by posting it to MailChannels, writing nothing to the log channel", async () => {
    const posted = createFakeFetch(202);
    const { channel, records } = captureLogs();

    const sent = await devWiring()
      .mail(CONFIG, createLogger("auth", { channels: [channel] }))
      .send(MESSAGE);

    expect(sent).toEqual({ ok: true, data: { provider: "mailchannels", messageId: null } });
    expect(posted.map(({ url, method }) => ({ url, method }))).toEqual([{ url: "https://mail.test/tx/v1/send", method: "POST" }]);
    expect(records).toEqual([]);
  });

  it("posts the configured mail group to the host EMAIL_API_KEY is declared for", async () => {
    const posted = createFakeFetch(202);
    const { channel } = captureLogs();

    await devWiring()
      .mail(configStore.get(createConfigEnv()).mail, createLogger("auth", { channels: [channel] }))
      .send(MESSAGE);

    expect(posted.map(({ url, apiKey }) => ({ hostname: new URL(url).hostname, apiKey }))).toEqual([
      { hostname: secrets.definitions.EMAIL_API_KEY.host, apiKey: CONFIG_ENV.EMAIL_API_KEY ?? "" },
    ]);
  });

  it("answers a failure and logs it without the address, subject or text", async () => {
    createFakeFetch(500);
    const { channel, records } = captureLogs();

    const sent = await devWiring()
      .mail(CONFIG, createLogger("auth", { channels: [channel] }))
      .send(MESSAGE);

    expect({ ok: sent.ok, failure: sent.ok ? null : sent.error.failure }).toEqual({ ok: false, failure: "unknown" });
    expect(records.map(({ timestamp: _timestamp, ...rest }) => rest)).toEqual([
      {
        level: "error",
        prefix: "auth",
        message: "mail.send.failed",
        data: { provider: "mailchannels", failure: "unknown", status: 500, code: null },
      },
    ]);
  });
});
