import { expect, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { serveTurnstileStandIn } from "@y-core/forge/testing/turnstile";

import { seededAddress } from "./seeded";
import { completeSignIn } from "./signin";

test.beforeEach(async ({ context }) => {
  await serveTurnstileStandIn(context);
});

async function signIn(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await page.goto("/auth/signin");
  await completeSignIn(page, request, email);
  await expect(page).not.toHaveURL(/\/auth\//);
}

test("/admin/elevate sends an enrolled non-admin to the administrator approval prompt", async ({ page, request, browserName }) => {
  await signIn(page, request, seededAddress(browserName));

  await page.goto("/admin/elevate");

  await expect(page).toHaveURL(/\/auth\/approve\?next=%2Fadmin%2Felevate$/);
  await expect(page.getByRole("heading", { name: "Administrator approval" })).toBeVisible();
  await expect(page.getByLabel("Administrator code")).toBeVisible();
});
