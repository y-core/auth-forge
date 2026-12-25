import { createHandlerFactory } from "@y-core/forge/app";

import type { AppConfig, AppEnv } from "./types";

/** @public */
export const { definePage, defineAction } = createHandlerFactory<AppEnv, AppConfig>();
