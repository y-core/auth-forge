import type { SecretFixtures } from "@y-core/forge/config";

import type { secrets } from "./secrets";

// Turnstile's secret is Cloudflare's always-pass testing secret, which only an armed build accepts.
export const fixtures = {
  APP_KEY_A: "de7bf4aef360e3a4c3254c9cec7e45d0f1fd98cc2219c62b5b07e826ba1bcc6e",
  APP_KEY_B: "6f2b4a7c0d3e5f7a9b1c3d5e9c1c1c5f57bd50b8b2df5b6d5a51c5cb3a8e9d1e",
  AUTH_KEY_A: "9c1c1c5f57bd50b8b2df5b6d5a51c5cb3a8e9d1e6f2b4a7c0d3e5f7a9b1c3d5e",
  AUTH_KEY_B: "4b7d1e9a2c5f8b0e3a6d9c2f5b8e1a4d7c0f3b6e9a2d5c8f1b4e7a0d3c6f9b2e",
  ADMIN_APPROVAL_CODE: "3d5e9c1c1c5f57bd50b8b2df5b6d5a51c5cb3a8e9d1e6f2b4a7c0d3e5f7a9b1c",
  DEV_MAILBOX_TOKEN: "8a1f3c5e7b9d2f4a6c8e0b1d3f5a7c9e2b4d6f8a0c1e3b5d7f9a2c4e6b8d0f1a", // warden-allow workers-platform-no-hardcoded-secret — a committed test value that no deployment holds
  EMAIL_API_KEY: "test-api-key",
  TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA", // warden-allow workers-platform-no-hardcoded-secret — a committed test value that no deployment holds
  TURNSTILE_SITE_KEY: "test-site-key",
  HEALTH_SECRET: "4b8e2f6a1c9d3e7f5a0b2c4d6e8f1a3b5c7d9e0f2a4b6c8d0e1f3a5b7c9d2e4f", // warden-allow workers-platform-no-hardcoded-secret — a committed test value that no deployment holds
} satisfies SecretFixtures<typeof secrets.definitions>;
