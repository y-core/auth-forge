import type { BrowserContext } from "@playwright/test";

// Same-origin only: Turnstile's challenge requests carrying a client-set `CF-Connecting-IP` never issue a token.
const ENGINE_CALLERS: Record<string, string> = { chromium: "192.0.2.1", firefox: "192.0.2.2", webkit: "192.0.2.3" };

/** Sends this engine's requests to the app as its own caller, since the limiter keys on `CF-Connecting-IP` and every engine shares one server. */
export async function callAsEngine(context: BrowserContext, browserName: string, baseURL: string | undefined): Promise<void> {
  const caller = ENGINE_CALLERS[browserName];
  if (caller === undefined) throw new Error(`no caller address for engine ${browserName}`);
  if (baseURL === undefined) throw new Error("callAsEngine needs the project's baseURL to know which origin is this app's");
  const origin = new URL(baseURL).origin;
  // Every method, not only POST: the auth limiter counts a page's GET against the same route key as its form's POST.
  await context.route(
    (url) => url.origin === origin,
    (route) => route.continue({ headers: { ...route.request().headers(), "cf-connecting-ip": caller } }),
  );
}
