/** @jsxRuntime automatic */
/** @jsxImportSource @y-core/forge/render/jsx */

import { describe, expect, it } from "bun:test";

import { render } from "@y-core/forge/testing";

import { EmailChangeFrame, EmailChangeOutcomeView } from "../../src/views/email-change";
import type { EmailChangeOutcome } from "../../src/views/email-change";

const HEADING = '<h1 class="text-2xl font-semibold text-balance">Email change</h1>';

function page(copy: string): string {
  return `${HEADING}<p class="text-muted-foreground">${copy}</p>`;
}

describe("EmailChangeOutcomeView", () => {
  it.each<[EmailChangeOutcome, string]>([
    [{ outcome: "moved" }, "Your email address has been changed. Sign in again to continue."],
    [{ outcome: "forwarded", sentTo: "ada@example.com" }, "Check ada@example.com for the last link, and open it to finish the change."],
    [{ outcome: "stale" }, "This link was replaced by a newer request — use the latest email."],
    [{ outcome: "unavailable" }, "Something went wrong on our side. Try the link again in a few minutes."],
    [{ outcome: "refused" }, "That confirmation link is no longer valid. Request the change again from your account."],
  ])("renders the heading and the copy for %o", async (result, copy) => {
    expect(await render(<EmailChangeOutcomeView result={result} />)).toBe(page(copy));
  });

  it("entity-encodes the address the last link went to", async () => {
    expect(await render(<EmailChangeOutcomeView result={{ outcome: "forwarded", sentTo: "a<b&c@example.com" }} />)).toBe(
      page("Check a&lt;b&amp;c@example.com for the last link, and open it to finish the change."),
    );
  });
});

describe("EmailChangeFrame", () => {
  it("wraps its children in the page's centered column", async () => {
    expect(
      await render(
        <EmailChangeFrame>
          <p>inside</p>
        </EmailChangeFrame>,
      ),
    ).toBe('<div class="mx-auto flex max-w-md flex-col gap-4 px-6 py-16"><p>inside</p></div>');
  });

  it("renders the empty column when it is handed no children", async () => {
    expect(await render(<EmailChangeFrame />)).toBe('<div class="mx-auto flex max-w-md flex-col gap-4 px-6 py-16"></div>');
  });
});
