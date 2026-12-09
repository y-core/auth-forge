import { AuthStoreError } from "@y-core/forge/auth";
import type { AuthFactorKind, AuthMessage, AuthNotifiedEventType, AuthNotifier, AuthSecurityNotice } from "@y-core/forge/auth";
import { createLogger } from "@y-core/forge/logging";
import type { LogChannel } from "@y-core/forge/logging";
import { err, ok } from "@y-core/forge/result";

import type { MailMessage, MailTransport } from "./mail";

const SIGN_OFF = "If this was not you, contact your administrator.";

const FACTOR_LABELS: Readonly<Record<AuthFactorKind, string>> = {
  "email-otp": "email code",
  passkey: "passkey",
  "recovery-code": "recovery code",
  "totp-app": "authenticator app",
};

const NOTICE_COPY: Readonly<Record<AuthNotifiedEventType, { readonly subject: string; readonly body: string }>> = {
  "factor-added": { subject: "A sign-in method was added", body: "A sign-in method was added to your account." },
  "factor-removed": { subject: "A sign-in method was removed", body: "A sign-in method was removed from your account." },
  "factor-replaced": { subject: "A sign-in method was replaced", body: "A sign-in method on your account was replaced." },
  "factor-locked": { subject: "A sign-in method was locked", body: "A sign-in method on your account was locked after too many wrong codes." },
  "factor-guesses": { subject: "Wrong codes were entered", body: "Wrong codes were entered for a sign-in method on your account." },
  "locks-cleared": { subject: "Locks were cleared", body: "The locks on your account's sign-in methods were cleared." },
  "recovery-codes-issued": { subject: "New recovery codes were issued", body: "New recovery codes were issued, and the old ones no longer work." },
  "recovery-code-used": { subject: "A recovery code was used", body: "A recovery code was used to sign in to your account." },
  "email-changed": { subject: "Your email address was changed", body: "The email address on your account was changed." },
  "admin-granted": { subject: "Administrator role granted", body: "Your account was given the administrator role." },
  "admin-revoked": { subject: "Administrator role removed", body: "The administrator role was removed from your account." },
  "factors-reset": { subject: "Your sign-in methods were reset", body: "An administrator reset the sign-in methods on your account." },
  "account-deactivated": { subject: "Your account was deactivated", body: "Your account was deactivated, and every session on it was signed out." },
  "account-reactivated": { subject: "Your account was reactivated", body: "Your account was reactivated." },
};

function formatUtc(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function renderNotice(notice: AuthSecurityNotice): Pick<MailMessage, "subject" | "text"> {
  const copy = NOTICE_COPY[notice.type];
  const lines = [
    copy.body,
    ...(notice.factorKind === null ? [] : [`Method: ${FACTOR_LABELS[notice.factorKind]}`]),
    ...(notice.type === "factor-guesses" ? [`${notice.guesses} wrong codes were entered since you last used it.`] : []),
    `When: ${formatUtc(notice.at)}`,
    "",
    SIGN_OFF,
  ];
  return { subject: copy.subject, text: lines.join("\n") };
}

function renderAuthMessage(message: AuthMessage): Pick<MailMessage, "subject" | "text"> {
  switch (message.kind) {
    case "otp":
      return {
        subject: "Your sign-in code",
        text: `Your sign-in code is ${message.code}\n\nIt expires at ${formatUtc(message.expiresAt)}.\n\n${SIGN_OFF}`,
      };
    case "email-change":
      return {
        subject: "Confirm your new email address",
        text: `Open this link to confirm your new email address:\n\n${message.url}\n\nIt expires at ${formatUtc(message.expiresAt)}.\n\n${SIGN_OFF}`,
      };
    case "otp-unlock":
      return {
        subject: "Unlock sign-in codes",
        text: `Sign-in codes for your account are locked after too many wrong codes. Open this link to unlock them:\n\n${message.url}\n\nThe link unlocks the codes and does not sign anyone in. It expires at ${formatUtc(message.expiresAt)}.\n\n${SIGN_OFF}`,
      };
    case "security-event":
      return renderNotice(message.notice);
  }
}

/** Builds the `AuthNotifier` that renders each message as mail for `transport`, logging its kind and outcome alone to `channels`. @public */
export function createAuthNotifier(transport: MailTransport, channels: LogChannel[]): AuthNotifier {
  const logger = createLogger("auth", { channels });
  return {
    async send(message, signal) {
      const sent = await transport.send({ to: [message.to], ...renderAuthMessage(message) }, signal);
      if (sent.ok) logger.info("auth.notify", { kind: message.kind, outcome: "sent" });
      else logger.error("auth.notify", { kind: message.kind, outcome: "failed" });
      await logger.flush();
      return sent.ok ? ok() : err(new AuthStoreError("unavailable", "notifier.send"));
    },
  };
}
