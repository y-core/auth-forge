import { expect, test } from "@playwright/test";
import type { AuthBackChannelBinding } from "@y-core/forge/auth/relying";
import { createPkcePair, registerTestAuthClient } from "@y-core/forge/testing/auth-client";
import type { ServedWorker } from "@y-core/forge/testing/harness";
import { findElements } from "@y-core/forge/testing/markup";

import { fixtures } from "../fixtures/relying/secrets.fixtures";
import { createDriver, expectRedirect, installRelyingSchema, readForm, RELYING, RELYING_ORIGIN, serveAuthForge } from "./driver";
import type { Client } from "./driver";

// The apostrophe and ampersand show whether a page escapes the name.
const APP_NAME = "Fixture Notes & Co's";
const ADMIN_EMAIL = "admin@example.com";
const ALIAS_ORIGIN = "https://auth-internal.example";
// Forge's own retention constant is out of a Playwright spec's reach: its `./auth` ships TypeScript only.
const PAST_TOMBSTONE_RETENTION_MS = 10 * 365 * 86_400_000;
const SIGNED_OUT_AT_RELYING = "/auth/signin?next=%2Fprivate";

test.describe.configure({ mode: "serial" });

let served: ServedWorker;
let origin: string;
let clientId: string;
let authDb: D1Database;
let relyingDb: D1Database;
let admin: Client;

const { openClient, settle, elevate, solvedToken, drainOutbox, readMailedCode, readLogRecords } = createDriver(() => served);

test.beforeAll(async () => {
  served = await serveAuthForge();
  origin = served.origin;
  const auth = served.harness.getWorker<{ DB: D1Database }>();
  await auth.applyD1Migrations("DB");
  clientId = (
    await registerTestAuthClient((await auth.getEnv()).DB, {
      slug: "relying-fixture",
      name: APP_NAME,
      redirectUris: [`${RELYING_ORIGIN}/auth/callback`],
      postLogoutUris: [`${RELYING_ORIGIN}/`],
      access: { policy: "invite" },
      secret: fixtures.AUTH_CLIENT_SECRET,
    })
  ).id;
  await served.setVars({ [RELYING]: { AUTH_ISSUER: origin, AUTH_CLIENT_ID: clientId } });
  // The reload poisons every binding read before it, so each env is read after it.
  authDb = (await served.harness.getWorker<{ DB: D1Database }>().getEnv()).DB;
  relyingDb = (await served.harness.getWorker<{ DB: D1Database }>(RELYING).getEnv()).DB;
  await installRelyingSchema(relyingDb);
  admin = await elevate(ADMIN_EMAIL);
});

test.afterAll(async () => {
  await served.harness.close();
});

function openRelying(): Client {
  return openClient({ origin: RELYING_ORIGIN, worker: RELYING });
}

async function accountIdOf(email: string): Promise<string> {
  const row = await authDb.prepare("SELECT lower(hex(id)) AS id FROM auth_users WHERE email = ?").bind(email).first<{ id: string }>();
  return (row?.id ?? "").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}

async function sessionsRevokedOf(userId: string): Promise<number> {
  const row = await authDb
    .prepare("SELECT COUNT(*) AS n FROM auth_security_events WHERE lower(hex(user_id)) = ? AND type = 'sessions-revoked'")
    .bind(userId.replaceAll("-", ""))
    .first<{ n: number }>();
  return row?.n ?? 0;
}

async function grant(email: string, role: string): Promise<void> {
  const members = `/admin/clients/${clientId}/members`;
  const form = await admin.openForm(members, members);
  form.body.set("email", email);
  form.body.set("role", role);
  expect(expectRedirect(await admin.submit(form.action, form.body), 303)).toBe(members);
}

async function member(email: string) {
  const settled = await settle(email);
  await grant(email, "member");
  return settled;
}

async function signInAtRelying(account: Client): Promise<Client> {
  const relying = openRelying();
  const toAuthorize = expectRedirect(await relying.send(expectRedirect(await relying.send("/private"), 302)), 302);
  const toCallback = expectRedirect(await account.send(toAuthorize), 302);
  expect(expectRedirect(await relying.send(toCallback), 303)).toBe("/private");
  expect((await relying.send("/private")).status).toBe(200);
  return relying;
}

async function readPrivate(relying: Client): Promise<{ status: number; location: string | null; body: unknown }> {
  const res = await relying.send("/private");
  const body: unknown = res.status === 200 ? await res.json() : await res.text();
  return { status: res.status, location: res.headers.get("location"), body };
}

async function adminPost(page: string, action: string, fields: Record<string, string> = {}): Promise<Response> {
  const form = await admin.openForm(page, action);
  for (const [name, value] of Object.entries(fields)) form.body.set(name, value);
  return admin.submit(form.action, form.body);
}

async function removeAccount(email: string): Promise<Response> {
  const id = await accountIdOf(email);
  return adminPost(`/admin/users/${id}`, `/admin/users/${id}/remove`);
}

function relyingBinding(env: Record<string, unknown>): AuthBackChannelBinding {
  return env["AUTH"] as AuthBackChannelBinding;
}

async function redeemChildOverBinding(account: Client): Promise<Uint8Array> {
  const redirectUri = `${RELYING_ORIGIN}/auth/callback`;
  const pkce = await createPkcePair();
  const authorize = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    state: crypto.randomUUID(),
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
  });
  const code = new URL(expectRedirect(await account.send(`/authorize?${authorize.toString()}`), 302)).searchParams.get("code") ?? "";
  const tokenHash = crypto.getRandomValues(new Uint8Array(32));
  const binding = relyingBinding(await served.harness.getWorker(RELYING).getEnv());
  const redeemed = await binding.token({
    clientId,
    clientSecret: fixtures.AUTH_CLIENT_SECRET,
    code,
    codeVerifier: pkce.verifier,
    redirectUri,
    tokenHash,
  });
  expect(redeemed).toMatchObject({ ok: true });
  return tokenHash;
}

async function pullDeletions(): Promise<{ outcome: string; records: Record<string, unknown>[] }> {
  served.harness.clearLogs();
  const { outcome } = await served.harness.getWorker(RELYING).scheduled({ cron: "0 * * * *", scheduledTime: new Date() });
  return { outcome, records: readLogRecords("auth/relying") };
}

async function relyingCursor(): Promise<number | undefined> {
  return (await relyingDb.prepare("SELECT last_seq FROM auth_deletion_cursor").first<{ last_seq: number }>())?.last_seq;
}

async function tombstonesOf(emails: Record<string, string>): Promise<{ seq: number; account: string }[]> {
  const names = new Map(Object.entries(emails).map(([name, id]) => [id.replaceAll("-", ""), name]));
  const rows = await authDb
    .prepare("SELECT seq, lower(hex(user_id)) AS user_id FROM auth_user_tombstones ORDER BY seq")
    .all<{ seq: number; user_id: string }>();
  return rows.results.filter((row) => names.has(row.user_id)).map((row) => ({ seq: row.seq, account: names.get(row.user_id) ?? "" }));
}

function at(url: string): string {
  const parsed = new URL(url, origin);
  return `${parsed.origin}${parsed.pathname}`;
}

const NONCE = /'nonce-[A-Za-z0-9_-]+'/;

function cspWithFormAction(formAction: string): string {
  return (
    "default-src 'self'; script-src 'self' 'nonce-NONCE' https://challenges.cloudflare.com; style-src 'self'; img-src 'self' data:; " +
    "font-src 'self'; connect-src 'self' https://challenges.cloudflare.com; " +
    `form-action ${formAction}; ` +
    "frame-ancestors 'none'; frame-src 'self' https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; upgrade-insecure-requests"
  );
}

function cspOf(res: Response): string {
  return (res.headers.get("content-security-policy") ?? "").replace(NONCE, "'nonce-NONCE'");
}

const SIGNIN_NAMING_THE_APP =
  '<h1 class="text-xl font-semibold tracking-tight text-balance text-foreground">' +
  'Sign in to <span data-ref="journey-app-name">Fixture Notes &amp; Co&#39;s</span></h1>';

const NAMING_THE_APP =
  '<p data-ref="journey-app" class="text-center text-sm text-muted-foreground">' +
  'Continue to <span data-ref="journey-app-name" class="font-semibold text-foreground">Fixture Notes &amp; Co&#39;s</span></p>';

function namingTheApp(html: string): string[] {
  return findElements(html, "p", 'data-ref="journey-app"');
}

async function pageAndForm(client: Client, path: string): Promise<{ res: Response; html: string; action: string; body: URLSearchParams }> {
  const res = await client.send(path);
  const html = await res.text();
  return { res, html, ...readForm(html) };
}

test("signs a visitor in from the relying fixture through auth-forge's sign-in, which names the app on each page, and back to the page that asked", async () => {
  const email = "member@example.com";
  const settled = await member(email);
  const relying = openRelying();
  const visitor = openClient();
  await drainOutbox();

  const toSignin = expectRedirect(await relying.send("/private"), 302);
  const toAuthorize = expectRedirect(await relying.send(toSignin), 302);
  const authorize = new URL(toAuthorize);
  const authorizePath = `${authorize.pathname}${authorize.search}`;
  const toAuthSignin = expectRedirect(await visitor.send(toAuthorize), 302);
  const signin = await pageAndForm(visitor, toAuthSignin);
  signin.body.set("email", email);
  signin.body.set("cf-turnstile-response", solvedToken("auth-signin"));
  const toEmailed = expectRedirect(await visitor.submit(signin.action, signin.body), 303);
  const emailed = await pageAndForm(visitor, toEmailed);
  emailed.body.set("code", await readMailedCode(email));
  emailed.body.set("cf-turnstile-response", solvedToken("auth-verify"));
  const toAuthenticator = expectRedirect(await visitor.submit(emailed.action, emailed.body), 303);
  const authenticator = await pageAndForm(visitor, toAuthenticator);
  authenticator.body.set("code", settled.totp.next);
  authenticator.body.set("cf-turnstile-response", solvedToken("auth-verify"));
  const backToAuthorize = expectRedirect(await visitor.submit(authenticator.action, authenticator.body), 303);
  const toCallback = expectRedirect(await visitor.send(backToAuthorize), 302);
  const callback = new URL(toCallback);
  const landed = expectRedirect(await relying.send(toCallback), 303);

  expect(toSignin).toBe(SIGNED_OUT_AT_RELYING);
  expect([at(toAuthorize), authorize.searchParams.get("client_id")]).toEqual([`${origin}/authorize`, clientId]);
  expect(toAuthSignin).toBe(`/auth/signin?${new URLSearchParams({ next: authorizePath }).toString()}`);
  expect([signin.res.status, emailed.res.status, authenticator.res.status]).toEqual([200, 200, 200]);
  expect([findElements(signin.html, "h1"), namingTheApp(emailed.html), namingTheApp(authenticator.html)]).toEqual([
    [SIGNIN_NAMING_THE_APP],
    [NAMING_THE_APP],
    [NAMING_THE_APP],
  ]);
  expect(cspOf(authenticator.res)).toBe(cspWithFormAction(`'self' ${RELYING_ORIGIN}`));
  expect(backToAuthorize).toBe(authorizePath);
  expect([at(toCallback), callback.searchParams.get("iss"), callback.searchParams.get("state")]).toEqual([
    `${RELYING_ORIGIN}/auth/callback`,
    origin,
    authorize.searchParams.get("state"),
  ]);
  expect(landed).toBe("/private");
  expect(await readPrivate(relying)).toEqual({ status: 200, location: null, body: { userId: await accountIdOf(email), role: "member" } });
});

test("sends the configured origin as iss from an /authorize reached on an alias host, and the fixture's callback accepts it", async () => {
  const email = "aliased@example.com";
  const account = await member(email);
  const relying = openRelying();

  const authorize = new URL(expectRedirect(await relying.send(expectRedirect(await relying.send("/private"), 302)), 302));
  const toCallback = expectRedirect(await account.send(`${ALIAS_ORIGIN}${authorize.pathname}${authorize.search}`), 302);
  const callback = new URL(toCallback);
  const landed = expectRedirect(await relying.send(toCallback), 303);

  expect(new URL(origin).host).not.toBe(new URL(ALIAS_ORIGIN).host);
  expect([at(toCallback), callback.searchParams.get("iss")]).toEqual([`${RELYING_ORIGIN}/auth/callback`, origin]);
  expect(landed).toBe("/private");
  expect(await readPrivate(relying)).toEqual({ status: 200, location: null, body: { userId: await accountIdOf(email), role: "member" } });
});

test("signs out of the fixture and auth-forge at once through /signout, whose form-action admits the fixture's origin only for its client", async () => {
  const account = await member("leaver@example.com");
  const relying = await signInAtRelying(account);

  const signout = readForm(await (await relying.send("/account")).text());
  const toConfirm = new URL(expectRedirect(await relying.submit(signout.action, signout.body), 303));
  const confirm = await pageAndForm(account, toConfirm.href);
  const bare = await account.send("/signout");
  await bare.body?.cancel();
  const signedOut = expectRedirect(await account.submit(confirm.action, confirm.body), 303);

  expect([at(toConfirm.href), toConfirm.searchParams.get("client_id"), toConfirm.searchParams.get("post_logout_redirect_uri")]).toEqual([
    `${origin}/signout`,
    clientId,
    `${RELYING_ORIGIN}/`,
  ]);
  expect([confirm.res.status, cspOf(confirm.res)]).toEqual([200, cspWithFormAction(`'self' ${RELYING_ORIGIN}`)]);
  expect([bare.status, cspOf(bare)]).toEqual([200, cspWithFormAction("'self'")]);
  const nonces = [confirm.res, bare].map((res) => NONCE.exec(res.headers.get("content-security-policy") ?? "")?.[0]);
  expect(nonces[0]).toMatch(/^'nonce-[A-Za-z0-9_-]{16,}'$/);
  expect(nonces[1]).not.toBe(nonces[0]);
  expect(signedOut).toBe(`${RELYING_ORIGIN}/`);
  expect(await readPrivate(relying)).toEqual({ status: 302, location: SIGNED_OUT_AT_RELYING, body: "" });
  expect(expectRedirect(await account.send("/account/factors"), 302)).toBe("/auth/signin?next=%2Faccount%2Ffactors");
});

test("refuses the fixture's next request once an administrator revokes the account's grant on auth-forge", async () => {
  const email = "revoked@example.com";
  const relying = await signInAtRelying(await member(email));
  const grants = `/admin/users/${await accountIdOf(email)}/grants`;

  const before = await readPrivate(relying);
  const revoked = expectRedirect(await adminPost(grants, `${grants}/revoke`), 303);
  const after = await readPrivate(relying);

  expect(before).toEqual({ status: 200, location: null, body: { userId: await accountIdOf(email), role: "member" } });
  expect(revoked).toBe(grants);
  expect(after).toEqual({ status: 302, location: SIGNED_OUT_AT_RELYING, body: "" });
});

test("answers the fixture's next request 503 once an administrator disables its client on auth-forge, the back channel refusing the client", async () => {
  const email = "disabled@example.com";
  const relying = await signInAtRelying(await member(email));
  const page = `/admin/clients/${clientId}`;
  const status = `${page}/status`;

  const before = await readPrivate(relying);
  let disabled: string;
  let after: Awaited<ReturnType<typeof readPrivate>>;
  let records: Record<string, unknown>[];
  try {
    disabled = expectRedirect(await adminPost(page, status, { status: "disabled" }), 303);
    served.harness.clearLogs();
    after = await readPrivate(relying);
    records = readLogRecords("auth/relying");
  } finally {
    expectRedirect(await adminPost(page, status, { status: "enabled" }), 303);
  }

  expect(before).toEqual({ status: 200, location: null, body: { userId: await accountIdOf(email), role: "member" } });
  expect(disabled).toBe(page);
  expect(after).toEqual({ status: 503, location: null, body: "Service Unavailable" });
  expect(records).toEqual([
    {
      operation: "resolve",
      reason: "refused",
      error: "invalid_client",
      level: "error",
      prefix: "auth/relying",
      message: "auth relying back channel failure",
    },
  ]);
});

test("ends the parent session and its sibling child when a child's back-channel revoke names scope parent, recording sessions-revoked", async () => {
  const email = "parent@example.com";
  const account = await member(email);
  const [revoking, sibling] = [await redeemChildOverBinding(account), await redeemChildOverBinding(account)];
  const binding = relyingBinding(await served.harness.getWorker(RELYING).getEnv());
  const credentials = { clientId, clientSecret: fixtures.AUTH_CLIENT_SECRET };
  const before = await Promise.all([revoking, sibling].map((tokenHash) => binding.resolve({ ...credentials, tokenHash })));
  const userId = await accountIdOf(email);
  const eventsBefore = await sessionsRevokedOf(userId);

  const revoked = await binding.revoke({ ...credentials, tokenHash: revoking, scope: "parent" });

  const held = before.map((answer) => (answer.ok && answer.data !== null ? answer.data : null));
  expect(held.map((session) => session?.user.id)).toEqual([userId, userId]);
  expect(held[0]?.session.id).toBe(held[1]?.session.id);
  expect(held[0]?.clientSession.id).not.toBe(held[1]?.clientSession.id);
  expect(revoked).toEqual({ ok: true, data: { revoked: true } });
  expect([await binding.resolve({ ...credentials, tokenHash: revoking }), await binding.resolve({ ...credentials, tokenHash: sibling })]).toEqual([
    { ok: true, data: null },
    { ok: true, data: null },
  ]);
  expect(expectRedirect(await account.send("/account/factors"), 302)).toBe("/auth/signin?next=%2Faccount%2Ffactors");
  expect(await sessionsRevokedOf(userId)).toBe(eventsBefore + 1);
});

test("signs a user out of the fixture once an administrator ends their session from the user's page, recording who ended it", async () => {
  const email = "ended@example.com";
  const relying = await signInAtRelying(await member(email));
  const userId = await accountIdOf(email);
  const page = `/admin/users/${userId}`;

  const before = await readPrivate(relying);
  const ended = expectRedirect(await adminPost(page, `${page}/sessions/revoke`), 303);
  const after = await readPrivate(relying);
  const events = await authDb
    .prepare("SELECT lower(hex(admin_id)) AS admin FROM auth_security_events WHERE lower(hex(user_id)) = ? AND type = 'sessions-revoked'")
    .bind(userId.replaceAll("-", ""))
    .all<{ admin: string }>();

  expect(before).toEqual({ status: 200, location: null, body: { userId, role: "member" } });
  expect(ended).toBe(`${page}/edit`);
  expect(after).toEqual({ status: 302, location: SIGNED_OUT_AT_RELYING, body: "" });
  expect(events.results).toEqual([{ admin: (await accountIdOf(ADMIN_EMAIL)).replaceAll("-", "") }]);
});

test("admits a person invited before they had an account at their first /authorize, in the invited role", async () => {
  const email = "invited@example.com";
  const roleHeld = () =>
    authDb
      .prepare("SELECT role FROM auth_client_grants JOIN auth_users ON auth_users.id = user_id WHERE email = ?")
      .bind(email)
      .all<{ role: string }>();
  const invitations = () => authDb.prepare("SELECT role FROM auth_client_invitations WHERE email_key = ?").bind(email).all<{ role: string }>();

  const accountAtInvite = await accountIdOf(email);
  await grant(email, "editor");
  const invited = await invitations();
  const account = await settle(email);
  const grantedAtSignUp = await roleHeld();
  const relying = await signInAtRelying(account);

  expect(accountAtInvite).toBe("");
  expect(invited.results).toEqual([{ role: "editor" }]);
  expect(grantedAtSignUp.results).toEqual([]);
  expect(await readPrivate(relying)).toEqual({ status: 200, location: null, body: { userId: await accountIdOf(email), role: "editor" } });
  expect((await roleHeld()).results).toEqual([{ role: "editor" }]);
  expect((await invitations()).results).toEqual([]);
});

test("carries an account deleted on auth-forge to the fixture's deletion pull through auth-forge's tombstone trigger, naming the administrator in the tombstone", async () => {
  const email = "deleted@example.com";
  await signInAtRelying(await member(email));
  const id = await accountIdOf(email);
  const atHead = await pullDeletions();
  const cursorBefore = await relyingCursor();

  const removed = await removeAccount(email);
  const tombstones = await tombstonesOf({ deleted: id });
  const deletedBy = await authDb
    .prepare("SELECT lower(hex(admin_id)) AS admin FROM auth_user_tombstones WHERE lower(hex(user_id)) = ?")
    .bind(id.replaceAll("-", ""))
    .all<{ admin: string }>();
  const pulled = await pullDeletions();

  expect(atHead.outcome).toBe("ok");
  expect(expectRedirect(removed, 303)).toBe("/admin/users");
  expect(await accountIdOf(email)).toBe("");
  expect(tombstones).toEqual([{ seq: (cursorBefore ?? 0) + 1, account: "deleted" }]);
  expect(deletedBy.results).toEqual([{ admin: (await accountIdOf(ADMIN_EMAIL)).replaceAll("-", "") }]);
  expect([pulled.outcome, pulled.records, await relyingCursor()]).toEqual(["ok", [], tombstones[0]?.seq]);
});

test("fails the fixture's deletion pull at the gap auth-forge's tombstone purge leaves, holding its cursor, run last as that purge ends every session", async () => {
  const [lostEmail, keptEmail] = ["lost@example.com", "kept@example.com"];
  await member(lostEmail);
  await member(keptEmail);
  const ids = { lost: await accountIdOf(lostEmail), kept: await accountIdOf(keptEmail) };
  const atHead = await pullDeletions();
  const cursorBefore = await relyingCursor();

  await removeAccount(lostEmail);
  await removeAccount(keptEmail);
  const written = await tombstonesOf(ids);
  served.harness.clearLogs();
  const purge = await served.harness
    .getWorker()
    .scheduled({ cron: "0 * * * *", scheduledTime: new Date(Date.now() + PAST_TOMBSTONE_RETENTION_MS) });
  const left = await tombstonesOf(ids);
  const gapped = await pullDeletions();

  expect(atHead.outcome).toBe("ok");
  expect(written.map((row) => row.account)).toEqual(["lost", "kept"]);
  expect(written[0]?.seq).toBe((cursorBefore ?? 0) + 1);
  expect([purge.outcome, left]).toEqual(["ok", [written[1]]]);
  expect([gapped.outcome, gapped.records, await relyingCursor()]).toEqual([
    "exception",
    [
      {
        operation: "syncAuthDeletions",
        failedAt: "gap",
        cursor: cursorBefore,
        oldest: written[1]?.seq,
        reset: false,
        level: "error",
        prefix: "auth/relying",
        message: "auth relying deletion sync failed",
      },
    ],
    cursorBefore,
  ]);
});
