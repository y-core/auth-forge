import type { SecretFixtures } from "@y-core/forge/config";

import type { secrets } from "./secrets";

/** Test-only values: both slots of the key root, and the client secret; never a deployed key. */
export const fixtures = {
  APP_KEY_A: "6bb50abde7cf5bad51e085442b4ce90a1ac31e4add62581a3967c29a61c4a984",
  APP_KEY_B: "a45dfe0dfe190006d4e842f8f2380f6af2a75a79565f538b1d290713fff83cdc",
  AUTH_CLIENT_SECRET: "R7RIYwB9wtKy0IgfwAy1_1RArdPsQdc-5t7CZWojAXo",
} satisfies SecretFixtures<(typeof secrets)["definitions"]>;
