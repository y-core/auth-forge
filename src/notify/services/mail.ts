import { createLogger } from "@y-core/forge/logging";
import type { LogChannel } from "@y-core/forge/logging";
import { err, ok } from "@y-core/forge/result";
import type { Result } from "@y-core/forge/result";

/** One composed plain-text mail, delivered to each address in `to` separately. @public */
export interface MailMessage {
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string;
}

/** Why a delivery failed: the provider's HTTP status, or `null` where no response arrived. @public */
export class MailDeliveryError extends Error {
  readonly status: number | null;

  constructor(status: number | null) {
    super(status === null ? "mail delivery failed: no response" : `mail delivery failed: http ${status}`);
    this.name = "MailDeliveryError";
    this.status = status;
  }
}

/** What a delivery answered. @public */
export type MailResult = Result<void, MailDeliveryError>;

/** Delivers composed mail, answering a `Result` rather than throwing. @public */
export interface MailTransport {
  send(mail: MailMessage, signal: AbortSignal): Promise<MailResult>;
}

/** The MailChannels settings a transport sends with. @public */
export interface MailChannelsConfig {
  readonly apiKey: string;
  readonly apiUrl: string;
  readonly from: string;
  readonly senderName: string;
}

/** Builds a transport from the log channels and the mail settings; `#app/relax` chooses which one. @public */
export type MailTransportFactory = (channels: LogChannel[], config: MailChannelsConfig) => MailTransport;

/** The fetch a transport posts through, injectable so a test captures the request. @public */
export type MailFetch = (input: string, init: RequestInit) => Promise<Response>;

const MAIL_TIMEOUT_MS = 10_000;

const fetchGlobal: MailFetch = (input, init) => fetch(input, init);

/** Builds the transport that posts each recipient's copy of a mail to MailChannels, logging a failure by its HTTP status alone. @public */
export function createMailChannelsTransport(channels: LogChannel[], config: MailChannelsConfig, send: MailFetch = fetchGlobal): MailTransport {
  const logger = createLogger("mail", { channels });

  async function postOne(address: string, mail: MailMessage, signal: AbortSignal): Promise<MailResult> {
    let res: Response;
    try {
      res = await send(config.apiUrl, {
        method: "POST",
        signal: AbortSignal.any([signal, AbortSignal.timeout(MAIL_TIMEOUT_MS)]),
        headers: { "content-type": "application/json", "x-api-key": config.apiKey },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: address }] }],
          from: { email: config.from, name: config.senderName },
          subject: mail.subject,
          content: [{ type: "text/plain", value: mail.text }],
        }),
      });
    } catch (thrown) {
      logger.error("mail.send failed", { failure: thrown instanceof Error ? thrown.name : typeof thrown });
      return err(new MailDeliveryError(null));
    }
    // A rejection's body echoes the payload it refused, address and text included (BOUNDARIES.md §4a).
    if (!res.ok) {
      logger.error("mail.send rejected", { status: res.status });
      return err(new MailDeliveryError(res.status));
    }
    return ok();
  }

  return {
    async send(mail, signal) {
      let outcome: MailResult = ok();
      for (const address of mail.to) {
        const sent = await postOne(address, mail, signal);
        if (!sent.ok && outcome.ok) outcome = sent;
      }
      await logger.flush();
      return outcome;
    },
  };
}
