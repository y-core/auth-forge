import { afterEach, describe, expect, it, jest } from "bun:test";

import type { LogRecord } from "@y-core/forge/logging";
import { captureLogs } from "@y-core/forge/testing";

import { createMailChannelsTransport, MailDeliveryError } from "../../src/notify/services/mail";
import type { MailChannelsConfig, MailFetch, MailMessage } from "../../src/notify/services/mail";

const CONFIG: MailChannelsConfig = {
  apiKey: "test-mail-api-key",
  apiUrl: "https://mail.test/tx/v1/send",
  from: "sender@example.test",
  senderName: "Test Sender",
};

const MAIL: MailMessage = { to: ["alice@example.test"], subject: "Test subject", text: "Your code is 424242" };

interface Captured {
  readonly input: string;
  readonly init: RequestInit;
}

function fakeFetch(answer: (address: string, init: RequestInit) => Promise<Response>): { send: MailFetch; calls: Captured[] } {
  const calls: Captured[] = [];
  const send: MailFetch = (input, init) => {
    calls.push({ input, init });
    const payload = JSON.parse(init.body as string) as { personalizations: { to: { email: string }[] }[] };
    return answer(payload.personalizations[0]!.to[0]!.email, init);
  };
  return { send, calls };
}

function recipientsOf(calls: readonly Captured[]): string[] {
  return calls.map(
    (call) => (JSON.parse(call.init.body as string) as { personalizations: { to: { email: string }[] }[] }).personalizations[0]!.to[0]!.email,
  );
}

const accepted = (): Promise<Response> => Promise.resolve(new Response(null, { status: 202 }));

function withoutTimestamps(records: readonly LogRecord[]): Omit<LogRecord, "timestamp">[] {
  return records.map(({ timestamp: _timestamp, ...rest }) => rest);
}

// A real fetch rejects with the signal's reason once it aborts; the timeout and abort cases depend on that.
function hangUntilAborted(_address: string, init: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
  });
}

afterEach(() => {
  jest.useRealTimers();
});

describe("createMailChannelsTransport — the request", () => {
  it("posts one MailChannels send request carrying the plain-text mail to the configured URL", async () => {
    const { channel } = captureLogs();
    const { send, calls } = fakeFetch(accepted);

    const sent = await createMailChannelsTransport([channel], CONFIG, send).send(MAIL, new AbortController().signal);

    expect(sent).toEqual({ ok: true, data: undefined });
    expect(calls.map((call) => call.input)).toEqual(["https://mail.test/tx/v1/send"]);
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.headers).toEqual({ "content-type": "application/json", "x-api-key": "test-mail-api-key" });
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      personalizations: [{ to: [{ email: "alice@example.test" }] }],
      from: { email: "sender@example.test", name: "Test Sender" },
      subject: "Test subject",
      content: [{ type: "text/plain", value: "Your code is 424242" }],
    });
  });

  it("sends each recipient a request of their own, naming only that recipient", async () => {
    const { channel } = captureLogs();
    const { send, calls } = fakeFetch(accepted);

    await createMailChannelsTransport([channel], CONFIG, send).send(
      { ...MAIL, to: ["alice@example.test", "bob@example.test"] },
      new AbortController().signal,
    );

    expect(calls.map((call) => (JSON.parse(call.init.body as string) as { personalizations: unknown }).personalizations)).toEqual([
      [{ to: [{ email: "alice@example.test" }] }],
      [{ to: [{ email: "bob@example.test" }] }],
    ]);
  });

  it("logs nothing when the provider accepts the mail", async () => {
    const { channel, records } = captureLogs();
    const { send } = fakeFetch(accepted);

    await createMailChannelsTransport([channel], CONFIG, send).send(MAIL, new AbortController().signal);

    expect(records).toEqual([]);
  });
});

describe("createMailChannelsTransport — failures", () => {
  it("answers the provider's status and logs it alone when the provider rejects the mail", async () => {
    const { channel, records } = captureLogs();
    // A rejection body echoing the payload is what a provider sends back; none of it may reach the log.
    const { send } = fakeFetch(() => Promise.resolve(new Response(JSON.stringify({ errors: ["bad", "alice@example.test"] }), { status: 422 })));

    const sent = await createMailChannelsTransport([channel], CONFIG, send).send(MAIL, new AbortController().signal);

    expect(sent.ok).toBe(false);
    if (sent.ok) return;
    expect(sent.error).toBeInstanceOf(MailDeliveryError);
    expect(sent.error.status).toBe(422);
    expect(sent.error.message).toBe("mail delivery failed: http 422");
    expect(withoutTimestamps(records)).toEqual([{ level: "error", prefix: "mail", message: "mail.send rejected", data: { status: 422 } }]);
  });

  it("answers a null status and logs the error's name alone when the fetch throws", async () => {
    const { channel, records } = captureLogs();
    const { send } = fakeFetch(() => Promise.reject(new TypeError("connect failed for alice@example.test")));

    const sent = await createMailChannelsTransport([channel], CONFIG, send).send(MAIL, new AbortController().signal);

    expect(sent.ok).toBe(false);
    if (sent.ok) return;
    expect(sent.error.status).toBeNull();
    expect(sent.error.message).toBe("mail delivery failed: no response");
    expect(withoutTimestamps(records)).toEqual([{ level: "error", prefix: "mail", message: "mail.send failed", data: { failure: "TypeError" } }]);
  });

  it("logs the thrown value's type when the fetch throws something other than an Error", async () => {
    const { channel, records } = captureLogs();
    const { send } = fakeFetch(() => Promise.reject("alice@example.test"));

    const sent = await createMailChannelsTransport([channel], CONFIG, send).send(MAIL, new AbortController().signal);

    expect(sent.ok ? null : sent.error.status).toBeNull();
    expect(withoutTimestamps(records)).toEqual([{ level: "error", prefix: "mail", message: "mail.send failed", data: { failure: "string" } }]);
  });

  it("aborts the request when the caller's signal aborts", async () => {
    const { channel, records } = captureLogs();
    const { send, calls } = fakeFetch(hangUntilAborted);
    const caller = new AbortController();

    const pending = createMailChannelsTransport([channel], CONFIG, send).send(MAIL, caller.signal);
    caller.abort();
    const sent = await pending;

    expect(recipientsOf(calls)).toEqual(["alice@example.test"]);
    expect(sent.ok ? null : sent.error.status).toBeNull();
    expect(withoutTimestamps(records)).toEqual([{ level: "error", prefix: "mail", message: "mail.send failed", data: { failure: "AbortError" } }]);
  });

  it("aborts the request at 10 seconds when the caller's signal never does", async () => {
    jest.useFakeTimers();
    const { channel, records } = captureLogs();
    const { send, calls } = fakeFetch(hangUntilAborted);

    const pending = createMailChannelsTransport([channel], CONFIG, send).send(MAIL, new AbortController().signal);
    await Promise.resolve();
    jest.advanceTimersByTime(9_999);
    expect(calls[0]!.init.signal!.aborted).toBe(false);
    jest.advanceTimersByTime(1);
    const sent = await pending;

    expect(sent.ok ? null : sent.error.status).toBeNull();
    expect(withoutTimestamps(records)).toEqual([
      { level: "error", prefix: "mail", message: "mail.send failed", data: { failure: "TimeoutError" } },
    ]);
  });

  it("tries every recipient and answers the first failure when more than one fails", async () => {
    const { channel, records } = captureLogs();
    const statuses: Record<string, number> = { "alice@example.test": 202, "bob@example.test": 500, "carol@example.test": 503 };
    const { send, calls } = fakeFetch((address) => Promise.resolve(new Response(null, { status: statuses[address]! })));

    const sent = await createMailChannelsTransport([channel], CONFIG, send).send(
      { ...MAIL, to: ["alice@example.test", "bob@example.test", "carol@example.test"] },
      new AbortController().signal,
    );

    expect(recipientsOf(calls)).toEqual(["alice@example.test", "bob@example.test", "carol@example.test"]);
    expect(sent.ok ? null : sent.error.status).toBe(500);
    expect(withoutTimestamps(records)).toEqual([
      { level: "error", prefix: "mail", message: "mail.send rejected", data: { status: 500 } },
      { level: "error", prefix: "mail", message: "mail.send rejected", data: { status: 503 } },
    ]);
  });

  it("still delivers to the recipients after one that fails", async () => {
    const { channel } = captureLogs();
    const { send, calls } = fakeFetch((address) => (address === "alice@example.test" ? Promise.reject(new TypeError("network down")) : accepted()));

    const sent = await createMailChannelsTransport([channel], CONFIG, send).send(
      { ...MAIL, to: ["alice@example.test", "bob@example.test"] },
      new AbortController().signal,
    );

    expect(recipientsOf(calls)).toEqual(["alice@example.test", "bob@example.test"]);
    expect(sent.ok ? null : sent.error.status).toBeNull();
  });
});
