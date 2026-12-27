// Bun loads JSONC as a module; this types only the keys that decide where the Worker answers.
declare module "*/wrangler.jsonc" {
  interface Exposure {
    route?: unknown;
    routes?: unknown;
    workers_dev?: unknown;
    preview_urls?: unknown;
  }
  const config: Exposure & { env: Record<"dev" | "test", Exposure> };
  export default config;
}
