import { mock } from "bun:test";

// `cloudflare:workers` exists only inside workerd, so `bun test` resolves it to this stand-in, which
// holds what the runtime's base class gives an entrypoint and nothing else.
class WorkerEntrypoint {
  protected readonly ctx: unknown;
  protected readonly env: unknown;

  constructor(ctx: unknown, env: unknown) {
    this.ctx = ctx;
    this.env = env;
  }
}

await mock.module("cloudflare:workers", () => ({ WorkerEntrypoint }));
