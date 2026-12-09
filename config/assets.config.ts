import { defineAssetsConfig } from "@y-core/forge/tooling/assets";
import { listForgeUiSpriteSources } from "@y-core/forge/ui/assets/build";

import { securityHeaders } from "../src/app/config";
import { ASSET_PUBLIC_PREFIX } from "./paths";

export default defineAssetsConfig({
  securityHeaders,
  paths: { publicDir: "public/assets", publicPrefix: ASSET_PUBLIC_PREFIX },
  css: [{ tool: "tailwindcss", input: "src/assets/tailwind.css", output: "css/main.css" }],
  sprites: { core: { target: "svg/sprite.svg", sources: [...listForgeUiSpriteSources()] } },
});
