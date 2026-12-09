import { createMailChannelsTransport } from "../notify/services/mail";
import type { DevWiring } from "./types";

/** The wiring every build but `forge cf dev` resolves `#app/relax` to: the strict CSP and MailChannels delivery. */
export const devWiring = (): DevWiring => ({ csp: {}, mail: createMailChannelsTransport });
