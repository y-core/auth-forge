import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { serveTurnstileStandIn } from "@y-core/forge/testing/turnstile";
import { addVirtualAuthenticator } from "@y-core/forge/testing/webauthn";

import { AUTH_ORIGIN, RELYING_ORIGIN } from "./hosts";
import { journeyAddress, SEEDED_CLIENT } from "./seeded";
import { completeSignIn, confirmMailedCode, confirmSignIn, countMail, requestSignInCode } from "./signin";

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
  await expect(named).toHaveText("Continue to Fixture Notes");
  await requestSignInCode(page, email);
  await expect(named).toHaveText("Continue to Fixture Notes");
  const landed = page.waitForResponse(`${RELYING_ORIGIN}/private`);
  await confirmSignIn(page, request, email);

  await expect(page).toHaveURL(`${RELYING_ORIGIN}/private`);
  expect(await (await landed).json()).toEqual({ userId: expect.stringMatching(UUID), role: "member" });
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

test("answers an account holding no grant on the fixture with auth-forge's access-denied page, naming the app and linking back to it", async ({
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
  const card = page.locator("[data-ref='issuer-denied']");
  await expect(card.getByRole("heading", { level: 1 })).toHaveText("You do not have access to Fixture Notes");
  await expect(card.locator("[data-slot='card-description']")).toHaveText(
    `You are signed in as ${email}. Ask an administrator of Fixture Notes for access, or sign in with another account.`,
  );
  await expect(card.getByRole("link", { name: "Return to Fixture Notes" })).toHaveAttribute("href", RELYING_ORIGIN);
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
  await page.goto("/auth/signin");
  await completeSignIn(page, request, journeyAddress(browserName, "admin"));
  await expect(page).not.toHaveURL(/\/auth\//);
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
