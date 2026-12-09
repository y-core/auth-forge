import { afterEach, describe, expect, it } from "bun:test";

import { captureLogs } from "@y-core/forge/testing";

import { devWiring } from "../../src/app/relax.strict";
import type { MailChannelsConfig } from "../../src/notify/services/mail";

const CONFIG: MailChannelsConfig = {
  apiKey: "test-mail-api-key",
  apiUrl: "https://mail.test/tx/v1/send",
  from: "sender@example.test",
  senderName: "Test Sender",
};

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("devWiring (strict) — mail", () => {
  it("delivers mail by posting it to MailChannels, writing nothing to the log channel", async () => {
    const posted: { url: string; method: string | undefined }[] = [];
    globalThis.fetch = ((input: string, init: RequestInit) => {
      posted.push({ url: input, method: init.method });
      return Promise.resolve(new Response(null, { status: 202 }));
    }) as unknown as typeof fetch;
    const { channel, records } = captureLogs();

    const sent = await devWiring()
      .mail([channel], CONFIG)
      .send({ to: ["alice@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 424242" }, new AbortController().signal);

    expect(sent).toEqual({ ok: true, data: undefined });
    expect(posted).toEqual([{ url: "https://mail.test/tx/v1/send", method: "POST" }]);
    expect(records).toEqual([]);
  });
});

describe("devWiring (strict) — passkey", () => {
  it("offers no passkey", () => {
    expect(devWiring().passkey).toBeNull();
  });
});
