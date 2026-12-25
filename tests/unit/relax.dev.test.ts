import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { createApp } from "@y-core/forge/app";
import { createLogger } from "@y-core/forge/logging";
import { mergeSecurityHeaders, nonceKey } from "@y-core/forge/security";
import type { MailChannelsConfig, MailMessage } from "@y-core/forge/services/mail";
import { captureLogs, createTestContext } from "@y-core/forge/testing";

import { configStore, securityHeaders } from "../../src/app/config";
import { createDevWiring, devWiring } from "../../src/app/relax.dev";
import { fixtures } from "../../src/app/secrets.fixtures";
import type { AppEnv } from "../../src/app/types";
import { CONFIG_ENV } from "../env";

const CONFIG: MailChannelsConfig = {
  apiKey: "test-mail-api-key",
  apiUrl: "https://mail.test/tx/v1/send",
  from: "sender@example.test",
  senderName: "Test Sender",
};

const MESSAGE: MailMessage = { to: ["alice@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 424242" };

const realFetch = globalThis.fetch;

function recordFetches(): string[] {
  const urls: string[] = [];
  globalThis.fetch = ((input: string) => {
    urls.push(input);
    return Promise.resolve(new Response(null, { status: 202 }));
  }) as unknown as typeof fetch;
  return urls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

function contextServing(origin: string) {
  return createTestContext<AppEnv>(new Request(origin), { env: { ...CONFIG_ENV, SITE_ORIGIN: origin } as unknown as AppEnv });
}

describe("createDevWiring — mail", () => {
  it("writes a size-only mail.deliver record in an unarmed run, and posts to no provider", async () => {
    const urls = recordFetches();
    const { channel, records } = captureLogs();

    const sent = await createDevWiring()
      .mail(CONFIG, createLogger("auth", { channels: [channel] }))
      .send(MESSAGE);

    expect(sent).toEqual({ ok: true, data: { provider: "dev", messageId: null } });
    expect(urls).toEqual([]);
    expect(records.map(({ timestamp: _timestamp, ...rest }) => rest)).toEqual([
      { level: "info", prefix: "auth", message: "mail.deliver", data: { recipients: 1, bytes: 27 } },
    ]);
  });
});

describe("createDevWiring — CSP", () => {
  it("widens the production script-src by wrangler's live-reload hash alone", () => {
    expect(mergeSecurityHeaders(securityHeaders, createDevWiring().csp)).toEqual({
      ...securityHeaders,
      scriptSrc: ["'self'", nonceKey, "https://challenges.cloudflare.com", "'sha256-g5a3SrOYIecCloZ8S7M4xdT1pbYi6e7mjHrmwphRxfE='"],
    });
  });
});

describe("createDevWiring — passkey RP ID", () => {
  it("is the hostname of the devbox origin forge cf dev serves, without its port", () => {
    expect(createDevWiring().passkeyRpId(contextServing("https://auth-forge.devbox.test:8443"))).toBe("auth-forge.devbox.test");
  });

  it("is the bare address when forge cf dev serves on an IP origin", () => {
    expect(createDevWiring().passkeyRpId(contextServing("https://127.0.0.1:8787"))).toBe("127.0.0.1");
  });
});

describe("devWiring — in a build nothing armed", () => {
  it("pins the passkey RP ID to auth-forge.com, whatever origin it is served on", () => {
    expect(devWiring().passkeyRpId(contextServing("https://auth-forge.devbox.test:8443"))).toBe("auth-forge.com");
  });

  it("answers the strict wiring, posting mail to MailChannels rather than logging it", async () => {
    const urls = recordFetches();
    const { channel, records } = captureLogs();

    await devWiring()
      .mail(CONFIG, createLogger("auth", { channels: [channel] }))
      .send(MESSAGE);

    expect(urls).toEqual(["https://mail.test/tx/v1/send"]);
    expect(records).toEqual([]);
  });
});

const flags = globalThis as { __FORGE_DEV__?: unknown };

const MAILBOX = "/__dev/mail?to=alice%40example.test";

// Shaped like the configured token, so only its value is wrong.
const WRONG_TOKEN = "0".repeat(64);

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function armedEnv(): AppEnv {
  return { ...CONFIG_ENV, SITE_ORIGIN: "https://example.com" } as unknown as AppEnv;
}

function envWithoutMailboxToken(): AppEnv {
  const { DEV_MAILBOX_TOKEN: _unset, ...rest } = CONFIG_ENV;
  return { ...rest, SITE_ORIGIN: "https://example.com" } as unknown as AppEnv;
}

async function mountedAfterMailing() {
  const wiring = createDevWiring();
  const app = createApp<AppEnv>({ config: configStore });
  wiring.mount?.(app);
  const transport = wiring.mail(CONFIG, createLogger("auth", { channels: [captureLogs().channel] }));
  expect(await transport.send(MESSAGE)).toEqual({ ok: true, data: { provider: "dev", messageId: null } });
  expect(await transport.send({ to: ["bob@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 135790" })).toEqual({
    ok: true,
    data: { provider: "dev", messageId: null },
  });
  return app;
}

type MountedApp = Awaited<ReturnType<typeof mountedAfterMailing>>;

const BEARING_TOKEN = { authorization: `Bearer ${fixtures.DEV_MAILBOX_TOKEN}` };

function readMailbox(app: MountedApp, env: AppEnv, headers: Record<string, string> = {}) {
  return app.request(MAILBOX, { headers }, env);
}

async function servedStatus(app: MountedApp): Promise<number> {
  return (await readMailbox(app, armedEnv(), BEARING_TOKEN)).status;
}

describe("createDevWiring — the dev mailbox, in an armed build", () => {
  beforeEach(() => {
    flags.__FORGE_DEV__ = true;
  });

  afterEach(() => {
    delete flags.__FORGE_DEV__;
  });

  it("answers GET /__dev/mail?to= bearing DEV_MAILBOX_TOKEN with the sign-in message sent to that address, uncached", async () => {
    const app = await mountedAfterMailing();

    const res = await readMailbox(app, armedEnv(), BEARING_TOKEN);

    const body = (await res.json()) as { messages: { sentAt: string }[] };
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.messages.map(({ sentAt, ...rest }) => ({ ...rest, sentAt: ISO_INSTANT.test(sentAt) }))).toEqual([
      { to: ["alice@example.test"], subject: "Your sign-in code", text: "Your sign-in code is 424242", sentAt: true },
    ]);
  });

  it("answers 404 Not Found to a GET carrying no Authorization header", async () => {
    const app = await mountedAfterMailing();

    const res = await readMailbox(app, armedEnv());

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
    expect(await servedStatus(app)).toBe(200);
  });

  it("answers 404 Not Found to a GET bearing a token other than DEV_MAILBOX_TOKEN", async () => {
    const app = await mountedAfterMailing();

    const res = await readMailbox(app, armedEnv(), { authorization: `Bearer ${WRONG_TOKEN}` });

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
    expect(await servedStatus(app)).toBe(200);
  });

  it("answers 404 Not Found to a GET bearing the configured token's value when DEV_MAILBOX_TOKEN is unset", async () => {
    const app = await mountedAfterMailing();

    const res = await readMailbox(app, envWithoutMailboxToken(), BEARING_TOKEN);

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
    expect(await servedStatus(app)).toBe(200);
  });
});
