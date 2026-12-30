// The node stub forge publishes, referenced here so only the node program (`tsconfig.node.json`) resolves `node:*`.
/// <reference types="@y-core/forge/testing/node" />

declare module "node:process" {
  // Forge's `testing/d1` calls both, and the `Process` its `testing/node` types declare has neither; delete this once it has both.
  export interface Process {
    on(event: string, listener: () => void): void;
    off(event: string, listener: () => void): void;
  }
}
