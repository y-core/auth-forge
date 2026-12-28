import { createLogger } from "@y-core/forge/logging";
import type { Logger, LoggerOptions } from "@y-core/forge/logging";

import { authLogRedaction } from "../../app/config";
import type { AppEnv, AppLogChannels } from "../../app/types";

/** The auth host's one logger, so no record of its own skips the redaction policy. */
export function createAuthLogger(logChannels: AppLogChannels, env: AppEnv, options?: Pick<LoggerOptions, "minLevel">): Logger {
  return createLogger("auth", { ...options, channels: logChannels(env), redact: authLogRedaction });
}
