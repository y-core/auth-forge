/** @jsxRuntime automatic */
/** @jsxImportSource @y-core/forge/render/jsx */

import { renderShell } from "@y-core/forge/app";
import type { AuthEmailChangeInspect, AuthEmailChangeReason } from "@y-core/forge/auth";
import { EmailChangeConfirmView } from "@y-core/forge/auth/web";
import type { AuthRequestServicesResolver } from "@y-core/forge/auth/web";
import type { AppContext } from "@y-core/forge/context";
import { issueCsrfToken } from "@y-core/forge/form";
import { requestLog } from "@y-core/forge/logging";
import { v } from "@y-core/forge/validation";

import { defineAction, definePage } from "../app/handlers";
import type { AppEnv } from "../app/types";
import { routes } from "../routes";
import { EmailChangeFrame, EmailChangeOutcomeView } from "../views/email-change";
import type { EmailChangeOutcome } from "../views/email-change";

const EmailChangeConfirmSchema = v.strictObject({ token: v.pipe(v.string(), v.nonEmpty()) });

type EmailChangeConfirmPage = { outcome: "open"; token: string; link: AuthEmailChangeInspect; csrfToken: string } | EmailChangeOutcome;

const STATUS: Record<EmailChangeConfirmPage["outcome"], number> = {
  open: 200,
  moved: 200,
  forwarded: 200,
  unavailable: 503,
  stale: 409,
  refused: 400,
};

const SLOT = { mount: "app", page: "email-change-confirm", meta: { title: "Email change", robots: "noindex" } } as const;

const NO_STORE = { "cache-control": "no-store" };

function refusal(c: AppContext<AppEnv>, step: "inspect" | "confirm", reason: AuthEmailChangeReason): EmailChangeOutcome {
  if (reason === "unavailable") {
    requestLog.get(c).error("auth.email-change.confirm", { step, reason });
    return { outcome: "unavailable" };
  }
  requestLog.get(c).warn("auth.email-change.confirm", { step, reason });
  return reason === "stale" ? { outcome: "stale" } : { outcome: "refused" };
}

function render(c: AppContext<AppEnv>, page: EmailChangeConfirmPage, status = STATUS[page.outcome]): Promise<Response> {
  const body =
    page.outcome === "open" ? (
      <EmailChangeConfirmView
        stage={page.link.stage}
        address={page.link.address}
        token={page.token}
        submitPath={routes.emailChangeConfirmSubmit.href()}
        csrfToken={page.csrfToken}
      />
    ) : (
      <EmailChangeOutcomeView result={page} />
    );
  return renderShell(c, <EmailChangeFrame>{body}</EmailChangeFrame>, SLOT, { status, headers: NO_STORE });
}

export function createEmailChangeConfirmController(services: AuthRequestServicesResolver<AppEnv>) {
  const show = definePage(routes.emailChangeConfirm, {
    cache: "no-store",
    loader: async (c): Promise<EmailChangeConfirmPage> => {
      const parsed = v.safeParse(EmailChangeConfirmSchema, { token: c.url.searchParams.get("token") ?? undefined });
      if (!parsed.success) return { outcome: "refused" };
      const { token } = parsed.output;
      const link = await (await services(c)).emailChange.inspect(token, Date.now());
      if (!link.ok) return refusal(c, "inspect", link.error);
      return { outcome: "open", token, link: link.data, csrfToken: await issueCsrfToken(c, routes.emailChangeConfirmSubmit.href()) };
    },
    view: (c, _config, state) => render(c, state.data),
  });
  const submit = defineAction(routes.emailChangeConfirmSubmit, {
    schema: EmailChangeConfirmSchema,
    onValidationError: (_issues, c) => render(c, { outcome: "refused" }, 422),
    handle: async ({ token }, c) => {
      const outcome = await (await services(c)).emailChange.confirm(token, Date.now());
      if (!outcome.ok) return render(c, refusal(c, "confirm", outcome.error));
      if (outcome.data.status === "forwarded") return render(c, { outcome: "forwarded", sentTo: outcome.data.sentTo });
      return render(c, { outcome: "moved" });
    },
  });
  return { show, submit };
}
