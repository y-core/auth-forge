import { createQuietChannel } from "@y-core/forge/testing";

import { securityHeaders } from "../../src/app/config";
import type { AppLogChannels } from "../../src/app/types";
import { createWorker } from "../../src/worker";

export const quietChannels: AppLogChannels = () => [createQuietChannel()];

export const app = createWorker(securityHeaders, quietChannels).app;
