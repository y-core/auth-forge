import { expect } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";
import { TURNSTILE_STAND_IN_RENDERED } from "@y-core/forge/testing/turnstile";

import { fixtures } from "../../src/app/secrets.fixtures";
import { SEEDED_TOTP_URI } from "./seeded";

async function listMail(request: APIRequestContext, email: string): Promise<{ text: string | null }[]> {
  const res = await request.get("/__dev/mail", { params: { to: email }, headers: { authorization: `Bearer ${fixtures.DEV_MAILBOX_TOKEN}` } });
  expect(res.status()).toBe(200);
  // Forge's dev mailbox lists the newest first.
  return ((await res.json()) as { messages: { text: string | null }[] }).messages;
}

export async function countMail(request: APIRequestContext, email: string): Promise<number> {
  return (await listMail(request, email)).length;
}

async function readMailedCode(request: APIRequestContext, email: string, seen: number): Promise<string> {
  // The mail is sent after the response.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const messages = await listMail(request, email);
    const code = messages.length > seen ? /code is (\d{6})/.exec(messages[0]?.text ?? "")?.[1] : undefined;
    if (code !== undefined) return code;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("readMailedCode: no sign-in code reached the address");
}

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

export async function requestSignInCode(page: Page, email: string): Promise<void> {
  await page.getByLabel("Email address").fill(email);
  await submitOnceArmed(page, "Send a code");
  await expect(page).toHaveURL(/\/auth\/verify(\?|$)/);
}

/** `seen` is how many messages the mailbox already held. */
export async function confirmMailedCode(page: Page, request: APIRequestContext, email: string, seen = 0): Promise<void> {
  await confirmCode(page, "Emailed code", await readMailedCode(request, email, seen));
}

export async function confirmSignIn(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await confirmMailedCode(page, request, email);
  // The second factor replaces the form on the same URL, so only its prompt shows it has arrived.
  await expect(page.getByText("Open your authenticator app and enter the code it shows")).toBeVisible();
  // Forge accepts one step of drift, so a code read at a step boundary still passes.
  const { current } = await deriveTotpCodes(SEEDED_TOTP_URI, Date.now());
  await confirmCode(page, "Authenticator app code", current);
}

export async function completeSignIn(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await requestSignInCode(page, email);
  await confirmSignIn(page, request, email);
}

export async function signInDirectly(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await page.goto("/auth/signin");
  await completeSignIn(page, request, email);
  await expect(page).not.toHaveURL(/\/auth\//);
}
