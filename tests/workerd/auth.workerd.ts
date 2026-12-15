import { expect, test } from "@playwright/test";
import type { ServedWorker } from "@y-core/forge/testing/harness";
import { findElements } from "@y-core/forge/testing/markup";

import { fixtures } from "../../src/app/secrets.fixtures";
import { APPROVE, createDriver, ELEVATE, expectRedirect, installRelyingSchema, RELYING, RELYING_ORIGIN, serveAuthForge } from "./driver";

const ADA_EMAIL = "ada@example.com";
const BOB_EMAIL = "bob@example.com";

// A 64-hex code of the configured code's shape that is not the configured code.
const WRONG_APPROVAL_CODE = "0".repeat(64);

const APPROVAL_REFUSED =
  `<p data-slot="field-error" class="text-sm font-normal text-destructive-text" id="field-code-error">` +
  `<svg data-slot="icon" viewBox="0 0 24 24" class="me-2 inline-block size-4" aria-hidden="true"><use href="/assets/svg/sprite.svg#icon-alert"></use></svg>` +
  "That approval did not go through. Try again.</p>";

test.describe.configure({ mode: "serial" });

let served: ServedWorker;
let origin: string;
let db: D1Database;

const { openClient, drainOutbox, settle, approve, claim, elevate, readLogRecords } = createDriver(() => served);

test.beforeAll(async () => {
  served = await serveAuthForge();
  origin = served.origin;
  await served.setVars({ [RELYING]: { AUTH_ISSUER: origin } });
  // The reload poisons every binding read before it, so the env is read after it.
  const worker = served.harness.getWorker();
  await worker.applyD1Migrations("DB");
  db = ((await worker.getEnv()) as { DB: D1Database }).DB;
});

test.beforeEach(async () => {
  await db.prepare("DELETE FROM auth_users").run();
  await drainOutbox();
});

test.afterAll(async () => {
  await served.harness.close();
});

async function listAccounts(): Promise<unknown[]> {
  return (await db.prepare("SELECT email, is_admin FROM auth_users ORDER BY email").all()).results;
}

function fieldErrorsOf(html: string): string[] {
  return findElements(html, "p", 'data-slot="field-error"');
}

test.describe("the first administrator, through the approval code", () => {
  test("elevates the first signed-in user who enters the approval code, who then reaches /admin/clients", async () => {
    const ada = await settle(ADA_EMAIL);

    const prompted = await ada.send(ELEVATE);
    const approved = await approve(ada, fixtures.ADMIN_APPROVAL_CODE);
    const elevatePage = await ada.send(ELEVATE);
    const claimed = await claim(ada);
    const clients = await ada.send("/admin/clients");

    expect(expectRedirect(prompted, 302)).toBe(APPROVE);
    expect(expectRedirect(approved, 303)).toBe(ELEVATE);
    expect(elevatePage.status).toBe(200);
    expect(expectRedirect(claimed, 303)).toBe("/admin/users");
    expect(clients.status).toBe(200);
    expect(await listAccounts()).toEqual([{ email: ADA_EMAIL, is_admin: 1 }]);
  });

  test("refuses a second user's wrong approval code", async () => {
    await elevate(ADA_EMAIL);
    const bob = await settle(BOB_EMAIL);

    const refused = await approve(bob, WRONG_APPROVAL_CODE);
    const refusedHtml = await refused.text();
    const prompted = await bob.send(ELEVATE);
    const clients = await bob.send("/admin/clients");

    expect(refused.status).toBe(422);
    expect(fieldErrorsOf(refusedHtml).map((error) => error.replace(/sprite\.[0-9a-f]+\.svg/, "sprite.svg"))).toEqual([APPROVAL_REFUSED]);
    expect(expectRedirect(prompted, 302)).toBe(APPROVE);
    expect(clients.status).toBe(403);
    expect(await listAccounts()).toEqual([
      { email: ADA_EMAIL, is_admin: 1 },
      { email: BOB_EMAIL, is_admin: 0 },
    ]);
  });

  test("refuses a second claim with 409 once an administrator exists", async () => {
    await elevate(ADA_EMAIL);
    const bob = await settle(BOB_EMAIL);

    const approved = await approve(bob, fixtures.ADMIN_APPROVAL_CODE);
    const claimed = await claim(bob);

    expect(expectRedirect(approved, 303)).toBe(ELEVATE);
    expect(claimed.status).toBe(409);
    expect(await listAccounts()).toEqual([
      { email: ADA_EMAIL, is_admin: 1 },
      { email: BOB_EMAIL, is_admin: 0 },
    ]);
  });
});

function innerOf(element: string): string {
  return element.slice(element.indexOf(">") + 1, element.lastIndexOf("<"));
}

test.describe("a relying app's sign-in, served with auth-forge", () => {
  test("sends an anonymous visitor through the fixture's sign-in to /authorize, which refuses its unregistered client with 400 and redirects nowhere", async () => {
    const { AUTH_CLIENT_ID } = await served.harness.getWorker<{ AUTH_CLIENT_ID: string }>(RELYING).getEnv();

    const relying = openClient({ origin: RELYING_ORIGIN, worker: RELYING });
    const privatePage = await relying.send("/private");
    const toSignin = expectRedirect(privatePage, 302);
    const toAuthorize = new URL(expectRedirect(await relying.send(toSignin), 302));
    const again = new URL(expectRedirect(await relying.send(toSignin), 302));
    const authorizePath = `${toAuthorize.pathname}${toAuthorize.search}`;
    const anonymous = await openClient().send(authorizePath);
    const ada = await settle(ADA_EMAIL);
    const refused = await ada.send(authorizePath);
    const refusedHtml = await refused.text();

    expect(toSignin).toBe("/auth/signin?next=%2Fprivate");
    expect(`${toAuthorize.origin}${toAuthorize.pathname}`).toBe(`${origin}/authorize`);
    expect([...toAuthorize.searchParams.keys()].toSorted()).toEqual([
      "client_id",
      "code_challenge",
      "code_challenge_method",
      "redirect_uri",
      "state",
    ]);
    expect(toAuthorize.searchParams.get("client_id")).toBe(AUTH_CLIENT_ID);
    expect(toAuthorize.searchParams.get("redirect_uri")).toBe(`${RELYING_ORIGIN}/auth/callback`);
    expect(toAuthorize.searchParams.get("code_challenge_method")).toBe("S256");
    // RFC 7636 §4.2: an S256 challenge is the unpadded base64url of a SHA-256 digest, 43 characters.
    expect(toAuthorize.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(toAuthorize.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(again.searchParams.get("code_challenge")).not.toBe(toAuthorize.searchParams.get("code_challenge"));
    expect(again.searchParams.get("state")).not.toBe(toAuthorize.searchParams.get("state"));
    expect(expectRedirect(anonymous, 302)).toBe(`/auth/signin?${new URLSearchParams({ next: authorizePath }).toString()}`);
    expect(refused.status).toBe(400);
    expect(refused.headers.get("location")).toBeNull();
    const pages = findElements(refusedHtml, "main", 'id="issuer-refused"');
    expect(pages).toHaveLength(1);
    expect(findElements(pages[0] ?? "", "h1")).toEqual([
      '<h1 class="text-xl font-semibold tracking-tight text-balance text-foreground">This app cannot sign you in here</h1>',
    ]);
    expect(findElements(pages[0] ?? "", "p", 'data-slot="auth-step-description"').map(innerOf)).toEqual([
      "The app that sent you here is not registered with this sign-in service.",
    ]);
  });

  test("reaches auth-forge's back channel through the fixture's AUTH binding, which refuses the unregistered client with invalid_client", async () => {
    const relying = served.harness.getWorker<{ DB: D1Database }>(RELYING);
    await installRelyingSchema((await relying.getEnv()).DB);
    served.harness.clearLogs();

    const pulled = await relying.scheduled({ cron: "0 * * * *", scheduledTime: new Date() });

    const records = readLogRecords();

    expect(pulled.outcome).toBe("exception");
    expect(records).toEqual([
      {
        operation: "deletions",
        reason: "refused",
        error: "invalid_client",
        level: "error",
        prefix: "auth/relying",
        message: "auth relying back channel failure",
      },
      {
        operation: "syncAuthDeletions",
        failedAt: "feed",
        cursor: 0,
        level: "error",
        prefix: "auth/relying",
        message: "auth relying deletion sync failed",
      },
    ]);
  });
});
