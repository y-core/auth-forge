import { describe, expect, it } from "bun:test";

import { createLogger } from "@y-core/forge/logging";
import { captureLogs } from "@y-core/forge/testing";

import { requestLogRedaction } from "../../src/app/config";
import { createAuthLogger } from "../../src/auth/app/logger";
import { createMinimumEnv } from "../seam/bindings";

const DATA = { recipient: "alice@example.test", sentTo: "alice@example.test", connectingIp: "203.0.113.7", code: "E_RECIPIENT_NOT_ALLOWED" };

type LogChannels = Parameters<typeof createAuthLogger>[0];

function logThrough(open: (channels: LogChannels) => Pick<ReturnType<typeof createAuthLogger>, "error">) {
  const { channel, records } = captureLogs();
  open(() => [channel]).error("mail.send.failed", DATA);
  return records.map((record) => record.data);
}

const env = createMinimumEnv();

describe("the log redaction policies", () => {
  it("masks an address and an IP in a record the auth host logs, keeping the mail provider's error code", () => {
    expect(logThrough((channels) => createAuthLogger(channels, env))).toEqual([
      { recipient: "[redacted]", sentTo: "[redacted]", connectingIp: "[redacted]", code: "E_RECIPIENT_NOT_ALLOWED" },
    ]);
  });

  it("masks a request record's code too, where it may be an authorization code", () => {
    expect(logThrough((channels) => createLogger("request", { channels: channels(env), redact: requestLogRedaction }))).toEqual([
      { recipient: "[redacted]", sentTo: "[redacted]", connectingIp: "[redacted]", code: "[redacted]" },
    ]);
  });
});
