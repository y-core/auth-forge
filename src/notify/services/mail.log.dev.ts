import { createLogger } from "@y-core/forge/logging";
import type { LogChannel } from "@y-core/forge/logging";
import { ok } from "@y-core/forge/result";

import type { MailTransport } from "./mail";

// Forge's default redaction rather than a stricter one: this record is the delivery, so it shows the
// address and text (docs/AUTH_HOST.md §5). Only `src/app/relax.dev.ts` imports this module.
/** Builds the transport that delivers each mail by writing its recipients, subject and text to `channels`. @public */
export function createLoggingMailTransport(channels: LogChannel[]): MailTransport {
  const logger = createLogger("mail", { channels });
  return {
    async send(mail) {
      logger.info("mail.deliver", { to: mail.to, subject: mail.subject, text: mail.text });
      await logger.flush();
      return ok();
    },
  };
}
