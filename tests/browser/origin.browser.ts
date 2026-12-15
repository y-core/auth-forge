import { expect, test } from "@playwright/test";
import { serveTurnstileStandIn } from "@y-core/forge/testing/turnstile";

import { AUTH_ORIGIN, RELYING_CLIENT_ID, RELYING_ORIGIN } from "./hosts";
import { submitOnceArmed } from "./signin";

test("auth-forge on its local origin admits its own sign-in form, so the server names that origin as SITE_ORIGIN", async ({ context, page }) => {
  await serveTurnstileStandIn(context);
  await page.goto(`${AUTH_ORIGIN}/auth/signin`);
  await page.getByLabel("Email address").fill("origin-probe@example.com");

  await submitOnceArmed(page, "Send a code");

  // The origin guard compares the form's Origin to SITE_ORIGIN, and refuses any other spelling with 403 before the verify page.
  await expect(
    page,
    `the auth-forge server on ${AUTH_ORIGIN} refused a same-origin form, so it names another SITE_ORIGIN — something else may be listening on its port; stop it and let Playwright start \`forge cf dev --tests\``,
  ).toHaveURL(`${AUTH_ORIGIN}/auth/verify`);
});

test("the relying fixture on its local origin sends a sign-in to auth-forge's origin as the seeded client, so it serves its env.test vars", async ({
  request,
}) => {
  const res = await request.get(`${RELYING_ORIGIN}/auth/signin`, { params: { next: "/private" }, maxRedirects: 0 });

  const sentTo = new URL(res.headers()["location"] ?? "", RELYING_ORIGIN);
  expect(
    [res.status(), `${sentTo.origin}${sentTo.pathname}`, sentTo.searchParams.get("client_id")],
    `the server on ${RELYING_ORIGIN} does not send a sign-in to ${AUTH_ORIGIN}/authorize as client ${RELYING_CLIENT_ID} — its env.test vars disagree with hosts.ts, or something else is listening on its port; stop it and let Playwright start the fixture's \`forge cf dev --tests\``,
  ).toEqual([302, `${AUTH_ORIGIN}/authorize`, RELYING_CLIENT_ID]);
});
