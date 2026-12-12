import { defineAssetsConfig } from "@y-core/forge/tooling/assets";
import { listForgeUiSpriteSources } from "@y-core/forge/ui/assets/build";

import { securityHeaders } from "../src/app/config";
import { ASSET_PUBLIC_PREFIX } from "./paths";
import { siteConfig } from "./site.config";

export const assetsConfig = defineAssetsConfig({
  securityHeaders,
  paths: { publicDir: "public/assets", publicPrefix: ASSET_PUBLIC_PREFIX },
  css: [{ tool: "tailwindcss", input: "src/assets/tailwind.css", output: "css/main.css" }],
  js: { bundles: [{ entry: "src/client/main.ts", outdir: "js", splitting: true, format: "esm" }] },
  sprites: {
    core: {
      target: "svg/sprite.svg",
      sources: [
        {
          path: "https://raw.githubusercontent.com/lucide-icons/lucide/1.47.0/icons/",
          files: [
            { key: "alert", file: "triangle-alert.svg", sha256: "4866f38b8560d410f21e3226413e0b77997b6dfbb6931fadfe0a0d5aef9ffeb4" },
            { key: "key", file: "key.svg", sha256: "1f0bdf32374dacfca8cfc7f942c59d27a438e409dccaef11a8ce57de9365ae60" },
            { key: "mail", file: "mail.svg", sha256: "3236a51d5b8ce9b0528cf2e6ad07e527bd636dded6f5a9d656072052b99caea8" },
          ],
        },
        ...listForgeUiSpriteSources(),
      ],
    },
  },
  site: { outDir: "public", config: siteConfig },
});
