import type { DevWiring } from "./types";

/** The wiring every build but `forge cf dev` resolves `#app/relax` to, which adds nothing. */
export const devWiring = (): DevWiring => ({ csp: {} });
