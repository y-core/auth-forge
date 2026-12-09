/** @jsxRuntime automatic */
/** @jsxImportSource @y-core/forge/render/jsx */

import type { JSXElement, JSXNode } from "@y-core/forge/render/jsx";

export type EmailChangeOutcome =
  | { outcome: "moved" }
  | { outcome: "forwarded"; sentTo: string }
  | { outcome: "unavailable" }
  | { outcome: "stale" }
  | { outcome: "refused" };

export function EmailChangeFrame({ children }: { children?: JSXNode | undefined }): JSXElement {
  return <div class='mx-auto flex max-w-md flex-col gap-4 px-6 py-16'>{children}</div>;
}

function outcomeCopy(result: EmailChangeOutcome): string {
  switch (result.outcome) {
    case "moved":
      return "Your email address has been changed. Sign in again to continue.";
    case "forwarded":
      return `Check ${result.sentTo} for the last link, and open it to finish the change.`;
    case "stale":
      return "This link was replaced by a newer request — use the latest email.";
    case "unavailable":
      return "Something went wrong on our side. Try the link again in a few minutes.";
    case "refused":
      return "That confirmation link is no longer valid. Request the change again from your account.";
  }
}

export function EmailChangeOutcomeView({ result }: { result: EmailChangeOutcome }): JSXElement {
  return (
    <>
      <h1 class='text-2xl font-semibold text-balance'>Email change</h1>
      <p class='text-muted-foreground'>{outcomeCopy(result)}</p>
    </>
  );
}
