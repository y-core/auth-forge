import { expect, test } from "@playwright/test";
import { serveTurnstileStandIn } from "@y-core/forge/testing/turnstile";

import { seededAddress } from "./seeded";
import { signInDirectly } from "./signin";

test.beforeEach(async ({ context }) => {
  await serveTurnstileStandIn(context);
});

test("/admin/elevate sends an enrolled non-admin to the administrator approval prompt", async ({ page, request, browserName }) => {
  await signInDirectly(page, request, seededAddress(browserName));

  await page.goto("/admin/elevate");

  await expect(page).toHaveURL(/\/auth\/approve\?next=%2Fadmin%2Felevate$/);
  await expect(page.getByRole("heading", { name: "Administrator approval" })).toBeVisible();
  await expect(page.getByLabel("Administrator code")).toBeVisible();
});
