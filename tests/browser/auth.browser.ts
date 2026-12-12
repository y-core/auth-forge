import { expect, test } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { TURNSTILE_TEST_KEYS } from "@y-core/forge/testing/form";
import { deriveTotpCodes } from "@y-core/forge/testing/totp";

import { fixtures } from "../../src/app/secrets.fixtures";
import { callAsEngine } from "./caller";
import { SEEDED_TOTP_URI, seededAddress } from "./seeded";

// Cloudflare's widget cannot run against the fixture's placeholder site key, so the page gets a widget that hands back the dummy
// token, which siteverify accepts under the fixture's always-pass testing secret.
const STAND_IN_TURNSTILE = `
  (() => {
    const widgets = new Map();
    let rendered = 0;
    const field = (widget) => widget.params["response-field-name"] ?? "cf-turnstile-response";
    const find = (target) => (typeof target === "string" ? widgets.get(target) : [...widgets.values()].find((widget) => widget.el === target));
    window.turnstile = {
      render(el, params) {
        rendered += 1;
        const id = "stand-in-" + rendered;
        widgets.set(id, { el, params });
        el.setAttribute("data-stand-in", "rendered");
        return id;
      },
      execute(target) {
        const widget = find(target);
        if (widget === undefined) return;
        let input = widget.el.querySelector("input[name='" + field(widget) + "']");
        if (input === null) {
          input = document.createElement("input");
          input.type = "hidden";
          input.name = field(widget);
          widget.el.appendChild(input);
        }
        input.value = ${JSON.stringify(TURNSTILE_TEST_KEYS.token)};
        widget.params.callback?.(input.value);
      },
      reset(id) {
        const widget = widgets.get(id);
        const input = widget?.el.querySelector("input[name='" + field(widget) + "']");
        if (input) input.value = "";
      },
      remove(id) {
        widgets.delete(id);
      },
    };
  })();
`;

test.beforeEach(async ({ context, page, browserName, baseURL }) => {
  await callAsEngine(context, browserName, baseURL);
  await page.route("https://challenges.cloudflare.com/turnstile/**", (route) =>
    route.fulfill({ contentType: "text/javascript", body: STAND_IN_TURNSTILE }),
  );
});

async function readMailedCode(request: APIRequestContext, email: string): Promise<string> {
  // The code is mailed after the response, so the spec polls the dev mailbox rather than reading it once.
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const res = await request.get("/__dev/mail", { params: { to: email }, headers: { authorization: `Bearer ${fixtures.DEV_MAILBOX_TOKEN}` } });
    expect(res.status()).toBe(200);
    // Newest first, as forge's dev mailbox lists them.
    const { messages } = (await res.json()) as { messages: { text: string | null }[] };
    const code = /code is (\d{6})/.exec(messages[0]?.text ?? "")?.[1];
    if (code !== undefined) return code;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("readMailedCode: no sign-in code reached the address");
}

async function submitOnceArmed(page: Page, button: string): Promise<void> {
  const submit = page.getByRole("button", { name: button });
  const form = page.locator("form", { has: submit });
  // Turnstile loads on the form's first focus, and a submission before it renders goes out without a token.
  if ((await form.locator("[data-ref='turnstile']").count()) > 0) await expect(form.locator("[data-stand-in='rendered']")).toBeAttached();
  await submit.click();
}

async function confirmCode(page: Page, label: string, code: string): Promise<void> {
  await page.getByLabel(label).fill(code);
  await submitOnceArmed(page, "Confirm");
}

async function signIn(page: Page, request: APIRequestContext, email: string): Promise<void> {
  await page.goto("/auth/signin");
  await page.getByLabel("Email address").fill(email);
  await submitOnceArmed(page, "Sign in");
  await expect(page).toHaveURL(/\/auth\/verify$/);
  await confirmCode(page, "Verification code", await readMailedCode(request, email));
  // The second factor replaces the form in place on the same URL, so the spec waits for its prompt before filling the field.
  await expect(page.getByText("Enter the current code from your authenticator app.")).toBeVisible();
  // The current step's code is accepted even when it lands in the next step, inside the one-step drift window, so no boundary wait is needed.
  const { current } = await deriveTotpCodes(SEEDED_TOTP_URI, Date.now());
  await confirmCode(page, "Verification code", current);
  await expect(page).not.toHaveURL(/\/auth\//);
}

test("/admin/elevate sends an enrolled non-admin to the administrator approval prompt", async ({ page, request, browserName }) => {
  await signIn(page, request, seededAddress(browserName));

  await page.goto("/admin/elevate");

  await expect(page).toHaveURL(/\/auth\/approve\?next=%2Fadmin%2Felevate$/);
  await expect(page.getByRole("heading", { name: "Administrator approval" })).toBeVisible();
  await expect(page.getByLabel("Administrator code")).toBeVisible();
});
