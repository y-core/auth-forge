import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";
import { serveTurnstileStandIn } from "@y-core/forge/testing/turnstile";
import { addVirtualAuthenticator } from "@y-core/forge/testing/webauthn";

import { grantOnFixture } from "./forge-cli";
import { AUTH_ORIGIN, RELYING_ORIGIN } from "./hosts";
import { journeyAddress, SEEDED_CLIENT } from "./seeded";
import { completeSignIn, confirmMailedCode, confirmSignIn, countMail, requestSignInCode, signInDirectly, submitOnceArmed } from "./signin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function startsWith(prefix: string): (url: URL) => boolean {
  return (url) => url.href.startsWith(prefix);
}

function collectFormActionRefusals(context: BrowserContext): string[] {
  const messages: string[] = [];
  context.on("console", (message) => {
    if (/form-action/i.test(message.text())) messages.push(message.text());
  });
  return messages;
}

async function signInThroughFixture(page: Page, email: string): Promise<unknown> {
  await page.goto(`${RELYING_ORIGIN}/private`);
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/signin?`));
  const landed = page.waitForResponse(`${RELYING_ORIGIN}/private`);
  await completeSignIn(page, page.request, email);
  await expect(page).toHaveURL(`${RELYING_ORIGIN}/private`);
  return (await landed).json();
}

test("signs in from the relying fixture with an emailed code and the authenticator app, naming the app on auth-forge's pages, and lands on the page that asked", async ({
  context,
  page,
  request,
  browserName,
}) => {
  await serveTurnstileStandIn(context);
  const email = journeyAddress(browserName, "member");
  const named = page.locator("[data-ref='journey-app']");

  await page.goto(`${RELYING_ORIGIN}/private`);
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/signin?`));
  await expect(page.locator("[data-ref='auth-brand']")).toHaveText("Auth forge");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in to Fixture Notes");
  await requestSignInCode(page, email);
  await expect(named).toHaveText("Continue to Fixture Notes");
  const landed = page.waitForResponse(`${RELYING_ORIGIN}/private`);
  await confirmSignIn(page, request, email);

  await expect(page).toHaveURL(`${RELYING_ORIGIN}/private`);
  expect(await (await landed).json()).toEqual({ userId: expect.stringMatching(UUID), role: "member" });
});

test("signs a new visitor up from the relying fixture's /auth/signup through prompt=create, through verify, enrollment and recovery codes, back to the fixture's callback", async ({
  context,
  page,
  request,
  browserName,
}) => {
  await serveTurnstileStandIn(context);
  const email = `signup+${browserName}@example.com`;
  const authorizeCalls: URL[] = [];
  page.on("request", (sent) => {
    if (sent.url().startsWith(`${AUTH_ORIGIN}/authorize?`)) authorizeCalls.push(new URL(sent.url()));
  });

  await page.goto(`${RELYING_ORIGIN}/auth/signup?next=%2Fprivate`);
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/signup?`));
  const authorize = authorizeCalls[0];
  const authorizePath = `${authorize?.pathname ?? ""}${authorize?.search ?? ""}`;
  expect([authorize?.searchParams.get("prompt"), authorize?.searchParams.get("client_id")]).toEqual(["create", SEEDED_CLIENT.id]);
  expect(new URL(page.url()).searchParams.get("next")).toBe(authorizePath);
  await page.getByLabel("Email address").fill(email);
  await submitOnceArmed(page, "Create account");
  await expect(page).toHaveURL(/\/auth\/verify\?/);
  // The fixture's client admits invitees only, and the sign-up has just written the account, so it is granted before /authorize is reached again.
  grantOnFixture(email, "member");
  await confirmMailedCode(page, request, email);

  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/enroll/totp`));
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  const openApp = page.locator("[data-ref='totp-open-app']");
  await expect(openApp).toHaveAttribute("href", /^otpauth:/);
  const totpUri = String(await openApp.getAttribute("href"));
  const enrolledAt = Date.now();
  await page.getByLabel("Enter the 6-digit code from the app").fill((await deriveTotpCodes(totpUri, enrolledAt)).current);
  await submitOnceArmed(page, "Confirm the code");
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/verify?`));
  // Enrollment spends the current step, so the step-up takes the next one, inside the server's one-step drift.
  await page.getByLabel("Authenticator app code").fill((await deriveTotpCodes(totpUri, enrolledAt + 30_000)).current);
  await submitOnceArmed(page, "Verify code");
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/account/recovery-codes?`));
  await page.getByRole("button", { name: "Generate recovery codes" }).click();
  await page.getByLabel("I have saved my recovery codes").check();
  const landed = page.waitForResponse(`${RELYING_ORIGIN}/private`);
  const callback = page.waitForRequest((sent) => sent.url().startsWith(`${RELYING_ORIGIN}/auth/callback?`));
  await page.getByRole("button", { name: "Continue" }).click();

  expect(new URL((await callback).url()).searchParams.get("state")).toBe(authorize?.searchParams.get("state"));
  await expect(page).toHaveURL(`${RELYING_ORIGIN}/private`);
  expect(await (await landed).json()).toEqual({ userId: expect.stringMatching(UUID), role: "member" });
  expect(authorizeCalls.map((call) => `${call.pathname}${call.search}`)).toEqual([authorizePath, authorizePath]);
});

test("signs out of the relying fixture and auth-forge at once with script off, through auth-forge's confirm page and back to the fixture", async ({
  browser,
  context,
  page,
  browserName,
}) => {
  test.skip(
    browserName === "webkit",
    "chore-261212-101: Playwright 1.65's WebKit closes the context when auth-forge's POST /signout answers 303 to the fixture, another site that sent COOP same-origin (https://github.com/microsoft/playwright/issues/44254)",
  );
  await serveTurnstileStandIn(context);
  await signInThroughFixture(page, journeyAddress(browserName, "leaver"));
  // The sessions carry over, so only the sign-out runs with script off; the sign-in needs it for Turnstile.
  const noScript = await browser.newContext({ storageState: await context.storageState(), javaScriptEnabled: false });
  const refusals = collectFormActionRefusals(noScript);
  const tab = await noScript.newPage();

  await tab.goto(`${RELYING_ORIGIN}/account`);
  await tab.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(tab).toHaveURL(startsWith(`${AUTH_ORIGIN}/signout?`));
  await tab.getByRole("button", { name: "Sign out", exact: true }).click();

  await expect(tab).toHaveURL(`${RELYING_ORIGIN}/`);
  await expect(tab.locator("body")).toHaveText("Signed out.");
  await tab.goto(`${RELYING_ORIGIN}/private`);
  await expect(tab).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/signin?`));
  await tab.goto(`${AUTH_ORIGIN}/account/factors`);
  await expect(tab).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/signin?`));
  expect(refusals).toEqual([]);
  await noScript.close();
});

test("answers an account holding no grant on the fixture with auth-forge's access-denied page, naming the app and linking back to it from the top bar", async ({
  context,
  page,
  request,
  browserName,
}) => {
  await serveTurnstileStandIn(context);
  const email = journeyAddress(browserName, "outsider");
  await page.goto(`${RELYING_ORIGIN}/private`);
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/signin?`));
  await requestSignInCode(page, email);
  const refused = page.waitForResponse((res) => res.url().startsWith(`${AUTH_ORIGIN}/authorize?`));

  await confirmSignIn(page, request, email);

  expect((await refused).status()).toBe(403);
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/authorize?`));
  const denied = page.locator("main#issuer-denied");
  await expect(denied.getByRole("heading", { level: 1 })).toHaveText("You do not have access to Fixture Notes");
  await expect(denied.locator("[data-slot='auth-step-description']")).toHaveText(
    `You are signed in as ${email}. Ask an administrator of Fixture Notes for access, or sign in with another account.`,
  );
  const back = denied.locator("[data-ref='auth-top-link']");
  await expect(back).toHaveAttribute("data-kind", "app");
  await expect(back).toHaveAttribute("href", RELYING_ORIGIN);
  await expect(back).toHaveText("‹ Back to Fixture Notes");
});

test("lets an administrator grant an account access on /admin/clients/<id>/members, in the role the fixture then reads", async ({
  browser,
  context,
  page,
  request,
  browserName,
}) => {
  await serveTurnstileStandIn(context);
  const grantee = journeyAddress(browserName, "grantee");
  await signInDirectly(page, request, journeyAddress(browserName, "admin"));
  await page.goto(`/admin/clients/${SEEDED_CLIENT.id}/members`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Who has access to Fixture Notes");
  const granted = page.getByRole("row").filter({ hasText: grantee });
  await expect(granted).toHaveCount(0);

  await page.getByLabel("Email address").fill(grantee);
  await page.getByLabel("Role").fill("editor");
  await page.getByRole("button", { name: "Grant access" }).click();

  await expect(page).toHaveURL(`${AUTH_ORIGIN}/admin/clients/${SEEDED_CLIENT.id}/members`);
  await expect(granted.getByRole("cell")).toHaveText([grantee, "editor", "Manage access"]);
  const granteeContext = await browser.newContext();
  await serveTurnstileStandIn(granteeContext);
  expect(await signInThroughFixture(await granteeContext.newPage(), grantee)).toEqual({ userId: expect.stringMatching(UUID), role: "editor" });
  await granteeContext.close();
});

test("enrolls a passkey on auth-forge after signing in from the relying fixture, then signs back in from the fixture with it in place of the authenticator app", async ({
  context,
  page,
  request,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "feat-261212-106: the virtual WebAuthn authenticator is a CDP domain, which Firefox and WebKit do not expose, so no ceremony can be answered",
  );
  await serveTurnstileStandIn(context);
  const { session, authenticatorId } = await addVirtualAuthenticator(page);
  const email = journeyAddress(browserName, "passkey");
  await signInThroughFixture(page, email);

  await page.goto(`${AUTH_ORIGIN}/account/passkeys`);
  await page.locator("[data-ref='passkey-enroll']").click();
  await expect(page).toHaveURL(`${AUTH_ORIGIN}/account/passkeys/new`);
  await page.getByLabel("Name this passkey").fill("virtual");
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page).toHaveURL(`${AUTH_ORIGIN}/account/passkeys`);
  const enrolled = (await session.send("WebAuthn.getCredentials", { authenticatorId })).credentials;
  expect(enrolled.map(({ rpId, isResidentCredential }) => ({ rpId, isResidentCredential }))).toEqual([
    { rpId: new URL(AUTH_ORIGIN).hostname, isResidentCredential: true },
  ]);

  await page.goto(`${RELYING_ORIGIN}/account`);
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/signout?`));
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(`${RELYING_ORIGIN}/`);

  await page.goto(`${RELYING_ORIGIN}/private`);
  await expect(page).toHaveURL(startsWith(`${AUTH_ORIGIN}/auth/signin?`));
  const seen = await countMail(request, email);
  await requestSignInCode(page, email);
  await confirmMailedCode(page, request, email, seen);
  await page.getByRole("link", { name: "Use a passkey instead" }).click();
  await expect(page).toHaveURL(
    (url) => `${url.origin}${url.pathname}` === `${AUTH_ORIGIN}/auth/verify` && url.searchParams.get("factor") === "passkey",
  );
  const landed = page.waitForResponse(`${RELYING_ORIGIN}/private`);
  await page.getByRole("button", { name: "Confirm with a passkey" }).click();

  await expect(page).toHaveURL(`${RELYING_ORIGIN}/private`);
  expect(await (await landed).json()).toEqual({ userId: expect.stringMatching(UUID), role: "member" });
  const asserted = (await session.send("WebAuthn.getCredentials", { authenticatorId })).credentials;
  expect(asserted.map(({ credentialId }) => credentialId)).toEqual(enrolled.map(({ credentialId }) => credentialId));
  expect(asserted[0]?.signCount).toBeGreaterThan(enrolled[0]?.signCount ?? Number.POSITIVE_INFINITY);
});
