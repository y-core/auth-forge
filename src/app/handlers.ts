import { createHandlerFactory } from "@y-core/forge/app";

import type { AppConfig, AppEnv } from "./types";

/** This app's page and action builders, typed once with its bindings and configuration. @public */
export const { definePage, defineAction } = createHandlerFactory<AppEnv, AppConfig>();
