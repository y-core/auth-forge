// Preloaded into a `forge` CLI child process, so its Cloudflare client meets a zone that holds no rules yet and no request leaves the machine.

const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4/";

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(CLOUDFLARE_API)) throw new Error(`cloudflare-api.preload: refused a request outside the Cloudflare API: ${url}`);
  // Each call goes to stderr, which the spec reads back, because stdout carries the command's JSON report alone.
  console.error(`requested ${init?.method ?? "GET"} ${url.slice(CLOUDFLARE_API.length)}`);
  return Response.json({ success: false, errors: [{ code: 10003, message: "not found" }], messages: [], result: null }, { status: 404 });
}) as typeof fetch;
