import { createMailChannelsTransport } from "../notify/services/mail";
import type { DevWiring } from "./types";

/** The wiring every build but `forge cf dev` resolves `#app/relax` to: the strict CSP, MailChannels delivery and no passkey offer. */
export const devWiring = (): DevWiring => ({ csp: {}, mail: createMailChannelsTransport, passkey: null });
