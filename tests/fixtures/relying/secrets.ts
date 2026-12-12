import { defineSecrets } from "@y-core/forge/config";
import { v } from "@y-core/forge/validation";

/** The fixture's key root, which signs its session and CSRF tokens, and the secret its client authenticates to auth-forge with. */
export const secrets = defineSecrets({
  APP_KEY: { kind: "root", domain: "app", guards: [{ kind: "at-rest" }] },
  AUTH_CLIENT_SECRET: {
    kind: "provided",
    source: "auth-forge, which shows it once when the client is registered",
    schema: v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{43}$/)),
  },
});
