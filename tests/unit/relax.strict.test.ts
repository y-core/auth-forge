import { describe, expect, it } from "bun:test";

import { createLogger } from "@y-core/forge/logging";
import type { CloudflareEmailMessage, MailMessage } from "@y-core/forge/services/mail";
import { captureLogs, createTestContext } from "@y-core/forge/testing";

import { devWiring } from "../../src/app/relax.strict";
import type { AppEnv } from "../../src/app/types";
import { createConfigEnv } from "../env";

const MESSAGE: MailMessage = { to: ["alice@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 424242" };

function sendThrough(send: (message: CloudflareEmailMessage) => Promise<{ messageId: string }>) {
  const { channel, records } = captureLogs();
  const env = createConfigEnv({ EMAIL: { send }, EMAIL_FROM: "sender@example.test" });
  const c = createTestContext<AppEnv>(new Request("https://example.com"), { env });
  return {
    records,
    sending: devWiring()
      .mail(c, createLogger("auth", { channels: [channel] }))
      .send(MESSAGE),
  };
}

describe("devWiring (strict) — mail", () => {
  it("sends through the EMAIL binding from EMAIL_FROM under the site's name, writing nothing to the log channel", async () => {
    const messages: CloudflareEmailMessage[] = [];
    const { records, sending } = sendThrough((message) => {
      messages.push(message);
      return Promise.resolve({ messageId: "m-1" });
    });

    expect(await sending).toEqual({ ok: true, data: { provider: "cloudflare", messageId: "m-1" } });
    expect(messages).toEqual([
      {
        from: { email: "sender@example.test", name: "Auth forge" },
        to: ["alice@example.test"],
        subject: "Your sign-in code",
        text: "Your sign-in code is 424242",
      },
    ]);
    expect(records).toEqual([]);
  });

  it("answers a refusal and logs its code without the address, subject or text", async () => {
    const { records, sending } = sendThrough(() =>
      Promise.reject(Object.assign(new Error("alice@example.test is not allowed"), { code: "E_RECIPIENT_NOT_ALLOWED" })),
    );
    const sent = await sending;

    expect({ ok: sent.ok, failure: sent.ok ? null : sent.error.failure }).toEqual({ ok: false, failure: "rejected" });
    expect(records.map(({ timestamp: _timestamp, ...rest }) => rest)).toEqual([
      {
        level: "error",
        prefix: "auth",
        message: "mail.send.failed",
        data: { provider: "cloudflare", failure: "rejected", status: null, code: "E_RECIPIENT_NOT_ALLOWED", thrown: "Error" },
      },
    ]);
  });
});
