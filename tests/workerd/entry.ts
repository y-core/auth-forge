/* dead-code-allow: unreachable-file — `serveWorker` serves it by path */
import type { AppEnv } from "../../src/app/types";
import worker from "../../src/worker";

/* dead-code-allow: unused-export — the relying fixture's `AUTH` service binding names this entrypoint */
export { AuthBackChannel } from "../../src/worker";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAILCHANNELS_URL = "https://api.mailchannels.net/tx/v1/send";

const STAND_IN_TOKEN = /^stand-in:([A-Za-z0-9_-]{1,32})@(.+)$/;

const outbox: { to: string; text: string }[] = [];

interface MailChannelsBody {
  personalizations: { to: { email: string }[] }[];
  content: { value: string }[];
}

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === SITEVERIFY_URL) {
    const { response } = await request.json<{ response: string }>();
    const solved = STAND_IN_TOKEN.exec(response);
    return Response.json(solved === null ? { success: false } : { success: true, action: solved[1], hostname: solved[2] });
  }
  if (request.url === MAILCHANNELS_URL) {
    const body = await request.json<MailChannelsBody>();
    outbox.push({ to: body.personalizations[0]?.to[0]?.email ?? "", text: body.content[0]?.value ?? "" });
    return new Response(null, { status: 202 });
  }
  throw new Error(`unexpected request to ${request.url}`);
};

export default {
  fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/__test/outbox") return Response.json(outbox.splice(0));
    return worker.fetch(request, env, ctx);
  },
  scheduled: (controller, env) => worker.scheduled(controller, env),
} satisfies ExportedHandler<AppEnv>;
