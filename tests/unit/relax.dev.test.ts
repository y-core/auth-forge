import { afterEach, describe, expect, it } from "bun:test";

import { captureLogs } from "@y-core/forge/testing";

import { createDevWiring, devWiring } from "../../src/app/relax.dev";
import { createAuthNotifier } from "../../src/notify/services/auth-notifier";
import type { MailChannelsConfig } from "../../src/notify/services/mail";

const CONFIG: MailChannelsConfig = {
  apiKey: "test-mail-api-key",
  apiUrl: "https://mail.test/tx/v1/send",
  from: "sender@example.test",
  senderName: "Test Sender",
};

const realFetch = globalThis.fetch;

function recordFetches(): string[] {
  const urls: string[] = [];
  globalThis.fetch = ((input: string) => {
    urls.push(input);
    return Promise.resolve(new Response(null, { status: 202 }));
  }) as unknown as typeof fetch;
  return urls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("createDevWiring — mail", () => {
  it("delivers a sign-in code mail to the log channel, and to no provider", async () => {
    const urls = recordFetches();
    const { channel, records } = captureLogs();
    const notifier = createAuthNotifier(createDevWiring().mail([channel], CONFIG), [channel]);

    const result = await notifier.send(
      { to: "alice@example.test", kind: "otp", code: "424242", expiresAt: Date.UTC(2026, 11, 9, 14, 5) },
      new AbortController().signal,
    );

    expect(result).toEqual({ ok: true, data: undefined });
    expect(urls).toEqual([]);
    expect(records.map(({ timestamp: _timestamp, ...rest }) => rest)).toEqual([
      {
        level: "info",
        prefix: "mail",
        message: "mail.deliver",
        data: {
          to: ["alice@example.test"],
          subject: "Your sign-in code",
          text: "Your sign-in code is 424242\n\nIt expires at 2026-12-09 14:05 UTC.\n\nIf this was not you, contact your administrator.",
        },
      },
      { level: "info", prefix: "auth", message: "auth.notify", data: { kind: "otp", outcome: "sent" } },
    ]);
  });
});

describe("createDevWiring — passkey", () => {
  it("offers passkey as an optional second factor", () => {
    expect(createDevWiring().passkey).toBe("optional");
  });
});

describe("devWiring — in a build nothing armed", () => {
  it("offers no passkey", () => {
    expect(devWiring().passkey).toBeNull();
  });

  it("answers the strict wiring, posting mail to MailChannels rather than logging it", async () => {
    const urls = recordFetches();
    const { channel, records } = captureLogs();

    await devWiring()
      .mail([channel], CONFIG)
      .send({ to: ["alice@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 424242" }, new AbortController().signal);

    expect(urls).toEqual(["https://mail.test/tx/v1/send"]);
    expect(records).toEqual([]);
  });
});
