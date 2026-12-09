import { describe, expect, it } from "bun:test";

import { captureLogs } from "@y-core/forge/testing";

import { createLoggingMailTransport } from "../../src/notify/services/mail.log.dev";

describe("createLoggingMailTransport", () => {
  it("delivers a mail by writing its recipients, subject and text to the channel, unredacted", async () => {
    const { channel, records } = captureLogs();

    const sent = await createLoggingMailTransport([channel]).send(
      { to: ["alice@example.test", "bob@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 424242" },
      new AbortController().signal,
    );

    expect(sent).toEqual({ ok: true, data: undefined });
    expect(records.map(({ timestamp: _timestamp, ...rest }) => rest)).toEqual([
      {
        level: "info",
        prefix: "mail",
        message: "mail.deliver",
        data: { to: ["alice@example.test", "bob@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 424242" },
      },
    ]);
  });
});
