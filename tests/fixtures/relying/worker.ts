import { createRelyingApp, syncRelyingDeletions } from "./app";
import type { RelyingEnv } from "./app";

// The issuer and client id are vars, so the app is built from each request's env rather than held at module scope.
// oxlint-disable-next-line import/no-default-export -- the fixture's wrangler `main`, which workerd loads by its default export
export default {
  fetch(request: Request, env: RelyingEnv, ctx: ExecutionContext): Promise<Response> {
    return createRelyingApp(env).fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, env: RelyingEnv): Promise<void> {
    const report = await syncRelyingDeletions(env);
    if (report.status === "failed") throw new Error(`deletion pull failed at ${report.failedAt ?? "an unknown stage"}`);
  },
};
