/** @jsxRuntime automatic */
/** @jsxImportSource @y-core/forge/render/jsx */

import { createPageShell } from "@y-core/forge/app";
import type { PageShell, ShellDocument } from "@y-core/forge/app";
import { resolveThemeHint } from "@y-core/forge/auth/web";
import { Announcer } from "@y-core/forge/ui/core";

import type { AppEnv } from "../app/types";

/** The auth host's page shell: forge's shell with the relying app's theme hint and the live-region announcer; forge's `AuthLayout` draws the frame and the brand. */
export function createDocumentShell(document: Omit<ShellDocument<AppEnv>, "theme" | "colorScheme">): PageShell<AppEnv> {
  const shell = createPageShell<AppEnv>({ ...document, theme: resolveThemeHint });
  return (c, content, slot) =>
    shell(
      c,
      <>
        <Announcer />
        {content}
      </>,
      slot,
    );
}
