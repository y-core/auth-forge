import { createQuietChannel } from "@y-core/forge/testing";

import { securityHeaders } from "../../src/app/config";
import type { AppLogChannels } from "../../src/app/types";
import { createWorker } from "../../src/worker";

/** Channels that drop every record, for an app built in a spec that asserts on none of them. */
export const quietChannels: AppLogChannels = () => [createQuietChannel()];

/** The production app, logging nowhere. */
export const app = createWorker(securityHeaders, quietChannels).app;
