import { describe, expect, it } from "bun:test";

import { AuthStoreError } from "@y-core/forge/auth";
import type { AuthMessage, AuthNotifiedEventType, AuthSecurityNotice } from "@y-core/forge/auth";
import type { LogRecord } from "@y-core/forge/logging";
import { captureLogs } from "@y-core/forge/testing";

import { createAuthNotifier } from "../../src/notify/services/auth-notifier";
import { createMailChannelsTransport } from "../../src/notify/services/mail";
import type { MailChannelsConfig, MailFetch } from "../../src/notify/services/mail";

const CONFIG: MailChannelsConfig = {
  apiKey: "test-mail-api-key",
  apiUrl: "https://mail.test/tx/v1/send",
  from: "sender@example.test",
  senderName: "Test Sender",
};

const TO = "alice@example.test";
const CODE = "424242";
const EMAIL_CHANGE_TOKEN = "tok-email-change-0123456789";
const UNLOCK_TOKEN = "tok-otp-unlock-0123456789";
const EMAIL_CHANGE_URL = `https://auth.example.test/account/email/confirm?token=${EMAIL_CHANGE_TOKEN}`;
const UNLOCK_URL = `https://auth.example.test/sign-in/unlock?token=${UNLOCK_TOKEN}`;
// 14:05:59.999 UTC, so a renderer that rounded rather than truncated to the minute would show 14:06.
const AT = Date.UTC(2026, 11, 9, 14, 5, 59, 999);
const SIGN_OFF = "If this was not you, contact your administrator.";

const OTP: AuthMessage = { to: TO, kind: "otp", code: CODE, expiresAt: AT };
const EMAIL_CHANGE: AuthMessage = { to: TO, kind: "email-change", url: EMAIL_CHANGE_URL, expiresAt: AT };
const OTP_UNLOCK: AuthMessage = { to: TO, kind: "otp-unlock", url: UNLOCK_URL, expiresAt: AT };

// `satisfies` makes a new notified event type a compile error here until it is listed.
const NOTIFIED_TYPES = Object.keys({
  "factor-added": true,
  "factor-removed": true,
  "factor-replaced": true,
  "factor-locked": true,
  "factor-guesses": true,
  "locks-cleared": true,
  "recovery-codes-issued": true,
  "recovery-code-used": true,
  "email-changed": true,
  "admin-granted": true,
  "admin-revoked": true,
  "factors-reset": true,
  "account-deactivated": true,
  "account-reactivated": true,
} satisfies Record<AuthNotifiedEventType, true>) as AuthNotifiedEventType[];

function noticeOf(type: AuthNotifiedEventType): AuthSecurityNotice {
  return type === "factor-guesses" ? { type, factorKind: "email-otp", at: AT, guesses: 5 } : { type, factorKind: "passkey", at: AT };
}

const EVERY_MESSAGE: readonly AuthMessage[] = [
  OTP,
  EMAIL_CHANGE,
  OTP_UNLOCK,
  ...NOTIFIED_TYPES.map((type): AuthMessage => ({ to: TO, kind: "security-event", notice: noticeOf(type) })),
];

interface SentMail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

function provider(answer: () => Promise<Response>): { send: MailFetch; sent: SentMail[]; signals: AbortSignal[] } {
  const sent: SentMail[] = [];
  const signals: AbortSignal[] = [];
  const send: MailFetch = (_input, init) => {
    const body = JSON.parse(init.body as string) as {
      personalizations: { to: { email: string }[] }[];
      subject: string;
      content: { value: string }[];
    };
    sent.push({ to: body.personalizations[0]!.to[0]!.email, subject: body.subject, text: body.content[0]!.value });
    signals.push(init.signal!);
    return answer();
  };
  return { send, sent, signals };
}

const accepted = (): Promise<Response> => Promise.resolve(new Response(null, { status: 202 }));
const rejected = (): Promise<Response> => Promise.resolve(new Response(`{"echo":"${TO} ${CODE}"}`, { status: 500 }));
const unreachable = (): Promise<Response> => Promise.reject(new TypeError(`connect failed while sending to ${TO}`));

function notifierOver(answer: () => Promise<Response>) {
  const { channel, records } = captureLogs();
  const fetched = provider(answer);
  const notifier = createAuthNotifier(createMailChannelsTransport([channel], CONFIG, fetched.send), [channel]);
  return { notifier, records, ...fetched };
}

function withoutTimestamps(records: readonly LogRecord[]): Omit<LogRecord, "timestamp">[] {
  return records.map(({ timestamp: _timestamp, ...rest }) => rest);
}

async function deliver(message: AuthMessage): Promise<SentMail> {
  const { notifier, sent } = notifierOver(accepted);
  await notifier.send(message, new AbortController().signal);
  expect(sent.length).toBe(1);
  return sent[0]!;
}

describe("createAuthNotifier — rendering", () => {
  it("mails the sign-in code to the message's address", async () => {
    expect(await deliver(OTP)).toEqual({
      to: TO,
      subject: "Your sign-in code",
      text: `Your sign-in code is 424242\n\nIt expires at 2026-12-09 14:05 UTC.\n\n${SIGN_OFF}`,
    });
  });

  it("mails the address-change confirmation link", async () => {
    expect(await deliver(EMAIL_CHANGE)).toEqual({
      to: TO,
      subject: "Confirm your new email address",
      text: `Open this link to confirm your new email address:\n\n${EMAIL_CHANGE_URL}\n\nIt expires at 2026-12-09 14:05 UTC.\n\n${SIGN_OFF}`,
    });
  });

  it("mails the sign-in code unlock link", async () => {
    expect(await deliver(OTP_UNLOCK)).toEqual({
      to: TO,
      subject: "Unlock sign-in codes",
      text:
        "Sign-in codes for your account are locked after too many wrong codes. Open this link to unlock them:\n\n" +
        `${UNLOCK_URL}\n\nThe link unlocks the codes and does not sign anyone in. It expires at 2026-12-09 14:05 UTC.\n\n${SIGN_OFF}`,
    });
  });

  it("names the method and counts the wrong codes in a factor-guesses notice", async () => {
    const notice: AuthSecurityNotice = { type: "factor-guesses", factorKind: "totp-app", at: AT, guesses: 3 };

    expect(await deliver({ to: TO, kind: "security-event", notice })).toEqual({
      to: TO,
      subject: "Wrong codes were entered",
      text:
        "Wrong codes were entered for a sign-in method on your account.\n" +
        `Method: authenticator app\n3 wrong codes were entered since you last used it.\nWhen: 2026-12-09 14:05 UTC\n\n${SIGN_OFF}`,
    });
  });

  it("omits the method line from a notice that names no method", async () => {
    const notice: AuthSecurityNotice = { type: "account-deactivated", factorKind: null, at: AT };

    expect(await deliver({ to: TO, kind: "security-event", notice })).toEqual({
      to: TO,
      subject: "Your account was deactivated",
      text: `Your account was deactivated, and every session on it was signed out.\nWhen: 2026-12-09 14:05 UTC\n\n${SIGN_OFF}`,
    });
  });

  it("gives every notified event type a subject of its own", async () => {
    const subjects = new Set<string>();
    for (const type of NOTIFIED_TYPES) subjects.add((await deliver({ to: TO, kind: "security-event", notice: noticeOf(type) })).subject);

    expect(subjects.size).toBe(14);
  });

  it("labels each factor kind by name in a notice", async () => {
    const methods: string[] = [];
    for (const factorKind of ["email-otp", "passkey", "recovery-code", "totp-app"] as const) {
      const { text } = await deliver({ to: TO, kind: "security-event", notice: { type: "factor-added", factorKind, at: AT } });
      methods.push(text.split("\n")[1]!);
    }

    expect(methods).toEqual(["Method: email code", "Method: passkey", "Method: recovery code", "Method: authenticator app"]);
  });
});

describe("createAuthNotifier — outcome", () => {
  it("answers ok and logs the kind with outcome sent when the mail is accepted", async () => {
    const { notifier, records } = notifierOver(accepted);

    const result = await notifier.send(OTP, new AbortController().signal);

    expect(result).toEqual({ ok: true, data: undefined });
    expect(withoutTimestamps(records)).toEqual([{ level: "info", prefix: "auth", message: "auth.notify", data: { kind: "otp", outcome: "sent" } }]);
  });

  it("answers unavailable and logs the kind with outcome failed when the provider rejects the mail", async () => {
    const { notifier, records } = notifierOver(rejected);

    const result = await notifier.send(OTP, new AbortController().signal);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBeInstanceOf(AuthStoreError);
    expect(result.error.code).toBe("unavailable");
    expect(result.error.operation).toBe("notifier.send");
    expect(withoutTimestamps(records)).toEqual([
      { level: "error", prefix: "mail", message: "mail.send rejected", data: { status: 500 } },
      { level: "error", prefix: "auth", message: "auth.notify", data: { kind: "otp", outcome: "failed" } },
    ]);
  });

  it("answers unavailable when the provider cannot be reached", async () => {
    const { notifier } = notifierOver(unreachable);

    const result = await notifier.send(EMAIL_CHANGE, new AbortController().signal);

    expect(result.ok ? null : { code: result.error.code, operation: result.error.operation }).toEqual({
      code: "unavailable",
      operation: "notifier.send",
    });
  });

  it("hands the caller's signal to the transport, so aborting it abandons the send", async () => {
    const { notifier, signals } = notifierOver(accepted);
    const caller = new AbortController();

    await notifier.send(OTP, caller.signal);
    caller.abort();

    expect(signals[0]!.aborted).toBe(true);
  });
});

describe("createAuthNotifier — no address, code or token reaches a log", () => {
  const needles = [TO, CODE, EMAIL_CHANGE_TOKEN, UNLOCK_TOKEN];
  const outcomes = { accepted, rejected, unreachable } as const;
  const LOGGED: Record<string, string[]> = {
    accepted: ["auth.notify"],
    rejected: ["mail.send rejected", "auth.notify"],
    unreachable: ["mail.send failed", "auth.notify"],
  };

  for (const [outcome, answer] of Object.entries(outcomes)) {
    it(`keeps every message kind out of the log when the provider is ${outcome}`, async () => {
      for (const message of EVERY_MESSAGE) {
        const { notifier, records, sent } = notifierOver(answer);
        await notifier.send(message, new AbortController().signal);

        expect(sent.map((mail) => mail.to)).toEqual([TO]);
        expect(records.map((record) => record.message)).toEqual(LOGGED[outcome]);
        const logged = JSON.stringify(records);
        for (const needle of needles) expect(logged).not.toContain(needle);
      }
    });
  }
});
