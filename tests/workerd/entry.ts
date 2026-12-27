/* dead-code-allow: unreachable-file — `serveWorker` serves it by path */
import type { SendEmailBinding } from "@y-core/forge/services/mail";

import type { AppEnv } from "../../src/app/types";
import worker from "../../src/worker";

/* dead-code-allow: unused-export — the relying fixture's `AUTH` service binding names this entrypoint */
export { AuthBackChannel } from "../../src/worker";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

const STAND_IN_TOKEN = /^stand-in:([A-Za-z0-9_-]{1,32})@(.+)$/;

const outbox: { to: string; text: string }[] = [];

const email: SendEmailBinding = {
  send: (message) => {
    const to = message.to[0] ?? "";
    outbox.push({ to: typeof to === "string" ? to : to.email, text: message.text ?? "" });
    return Promise.resolve({ messageId: "workerd-message" });
  },
};

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === SITEVERIFY_URL) {
    const { response } = await request.json<{ response: string }>();
    const solved = STAND_IN_TOKEN.exec(response);
    return Response.json(solved === null ? { success: false } : { success: true, action: solved[1], hostname: solved[2] });
  }
  throw new Error(`unexpected request to ${request.url}`);
};

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/__test/outbox") return Response.json(outbox.splice(0));
    return worker.fetch(request, { ...env, EMAIL: email }, ctx);
  },
  scheduled: (controller, env) => worker.scheduled(controller, env),
} satisfies ExportedHandler<AppEnv>;
