import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { serveTurnstileStandIn } from "@y-core/forge/testing/turnstile";
import { addVirtualAuthenticator } from "@y-core/forge/testing/webauthn";

import { AUTH_ORIGIN, RELYING_ORIGIN } from "./hosts";
import { journeyAddress, SEEDED_CLIENT } from "./seeded";
import { signInDirectly } from "./signin";

const HUB_PAGES = [
  "/account/factors",
  "/account/passkeys",
  "/account/totp",
  "/account/recovery-codes",
  "/account/sessions",
  "/account/activity",
  "/account/email-change",
] as const;

test.beforeEach(async ({ context }) => {
  await serveTurnstileStandIn(context);
});

function topLink(page: Page) {
  return page.locator("[data-ref='auth-top-link']");
}

async function expectUpLink(page: Page, path: string, parent: string, label: string): Promise<void> {
  await page.goto(path);
  await expect(page).toHaveURL(`${AUTH_ORIGIN}${path}`);
  await expect(topLink(page)).toHaveCount(1);
  await expect(topLink(page)).toHaveAttribute("data-kind", "up");
  await expect(topLink(page)).toHaveAttribute("href", parent);
  await expect(topLink(page)).toHaveText(`‹ ${label}`);

  await topLink(page).click();

  await expect(page).toHaveURL(`${AUTH_ORIGIN}${parent}`);
}

test("walks the account hub and every page under it, each linking up to its parent from the top bar, with no way back to an app on an ordinary visit", async ({
  page,
  request,
  browserName,
}) => {
  await signInDirectly(page, request, journeyAddress(browserName, "account"));

  await page.goto("/account");
  await expect(page.locator("[data-ref='auth-brand']")).toHaveText("Auth forge");
  await expect(topLink(page)).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Continue to / })).toHaveCount(0);
  const rows = page.locator("[data-ref='account-hub-row']");
  await expect(rows).toHaveCount(HUB_PAGES.length);
  expect(await rows.evaluateAll((links) => links.map((link) => link.getAttribute("href")))).toEqual([...HUB_PAGES]);

  for (const path of HUB_PAGES) await expectUpLink(page, path, "/account", "Account");
  await expectUpLink(page, "/account/passkeys/new", "/account/passkeys", "Passkeys");
  await expectUpLink(page, "/account/totp/replace", "/account/totp", "Authenticator app");
});

test("links the account hub back to the app a visit named, on that visit and on a later ordinary one, while its pages still link up", async ({
  page,
  request,
  browserName,
}) => {
  await signInDirectly(page, request, journeyAddress(browserName, "returning"));

  await page.goto(`/account?client=${SEEDED_CLIENT.id}`);
  const named = { kind: await topLink(page).getAttribute("data-kind"), href: await topLink(page).getAttribute("href") };
  await page.goto("/account");

  expect(named).toEqual({ kind: "app", href: RELYING_ORIGIN });
  await expect(topLink(page)).toHaveAttribute("data-kind", "app");
  await expect(topLink(page)).toHaveAttribute("href", RELYING_ORIGIN);
  await expect(topLink(page)).toHaveText(`‹ Back to ${SEEDED_CLIENT.name}`);
  await expectUpLink(page, "/account/sessions", "/account", "Account");
});

test("links a passkey's own page and its rename page up to the passkeys page", async ({ page, request, browserName }) => {
  // warden-allow apps-testing-split-not-dropped — a one-engine skip that names its task
  test.skip(
    browserName !== "chromium",
    "feat-261212-106: the virtual WebAuthn authenticator is a CDP domain, which Firefox and WebKit do not expose, so no passkey can be enrolled",
  );
  await addVirtualAuthenticator(page);
  await signInDirectly(page, request, journeyAddress(browserName, "keyholder"));
  await page.goto("/account/passkeys/new");
  await page.getByLabel("Name this passkey").fill("virtual");
  await page.getByRole("button", { name: "Create a passkey" }).click();
  await expect(page).toHaveURL(`${AUTH_ORIGIN}/account/passkeys`);
  const edit = String(await page.locator("[data-ref='credential-rename']").getAttribute("href"));

  await expectUpLink(page, edit.replace(/\/edit$/, ""), "/account/passkeys", "Passkeys");
  await expectUpLink(page, edit, "/account/passkeys", "Passkeys");
});
