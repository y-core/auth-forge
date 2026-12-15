import { expect } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";
import { TURNSTILE_STAND_IN_RENDERED } from "@y-core/forge/testing/turnstile";

import { fixtures } from "../../src/app/secrets.fixtures";
import { SEEDED_TOTP_URI } from "./seeded";

async function listMail(request: APIRequestContext, email: string): Promise<{ text: string | null }[]> {
  const res = await request.get("/__dev/mail", { params: { to: email }, headers: { authorization: `Bearer ${fixtures.DEV_MAILBOX_TOKEN}` } });
  expect(res.status()).toBe(200);
  // Newest first, as forge's dev mailbox lists them.
  return ((await res.json()) as { messages: { text: string | null }[] }).messages;
}

/** How many messages the dev mailbox holds for `email`. */
export async function countMail(request: APIRequestContext, email: string): Promise<number> {
  return (await listMail(request, email)).length;
}

async function readMailedCode(request: APIRequestContext, email: string, seen: number): Promise<string> {
  // The code is mailed after the response, so the spec polls the dev mailbox rather than reading it once.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const messages = await listMail(request, email);
    const code = messages.length > seen ? /code is (\d{6})/.exec(messages[0]?.text ?? "")?.[1] : undefined;
    if (code !== undefined) return code;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("readMailedCode: no sign-in code reached the address");
}

/** Clicks `button` once its form's Turnstile widget, if it has one, has rendered. */
export async function submitOnceArmed(page: Page, button: string): Promise<void> {
  const submit = page.getByRole("button", { name: button });
  const form = page.locator("form", { has: submit });
  // Turnstile loads on the form's first focus, and a submission before it renders goes out without a token.
  if ((await form.locator("[data-ref='turnstile']").count()) > 0)
    await expect(form.locator(`[${TURNSTILE_STAND_IN_RENDERED}="rendered"]`)).toBeAttached();
  await submit.click();
}

async function confirmCode(page: Page, label: "Emailed code" | "Authenticator app code", code: string): Promise<void> {
  await page.getByLabel(label).fill(code);
  await submitOnceArmed(page, "Verify code");
}

/** Submits `email` on the sign-in form `page` shows, and waits for the verify page. */
export async function requestSignInCode(page: Page, email: string): Promise<void> {
  await page.getByLabel("Email address").fill(email);
  await submitOnceArmed(page, "Send a code");
  await expect(page).toHaveURL(/\/auth\/verify(\?|$)/);
}

/** Confirms the code mailed to `email` after the `seen` messages its mailbox already held. */
export async function confirmMailedCode(page: Page, request: APIRequestContext, email: string, seen = 0): Promise<void> {
  await confirmCode(page, "Emailed code", await readMailedCode(request, email, seen));
}

/** Confirms `email`'s mailed code, then the seeded authenticator app's code. */
export async function confirmSignIn(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await confirmMailedCode(page, request, email);
  // The second factor replaces the form in place on the same URL, so the spec waits for its prompt before filling the field.
  await expect(page.getByText("Open your authenticator app and enter the code it shows")).toBeVisible();
  // The current step's code is accepted even when it lands in the next step, inside the one-step drift window, so no boundary wait is needed.
  const { current } = await deriveTotpCodes(SEEDED_TOTP_URI, Date.now());
  await confirmCode(page, "Authenticator app code", current);
}

/** Signs `email` in from the sign-in form `page` shows, through `confirmSignIn`. */
export async function completeSignIn(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await requestSignInCode(page, email);
  await confirmSignIn(page, request, email);
}

/** Signs `email` in on auth-forge's own sign-in page, with no app to return to, and waits to leave the auth pages. */
export async function signInDirectly(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await page.goto("/auth/signin");
  await completeSignIn(page, request, email);
  await expect(page).not.toHaveURL(/\/auth\//);
}
