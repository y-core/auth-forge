/** @jsxRuntime automatic */
/** @jsxImportSource @y-core/forge/render/jsx */

import { createPageShell } from "@y-core/forge/app";
import type { PageShell, ShellDocument } from "@y-core/forge/app";
import { Announcer } from "@y-core/forge/ui/core";

import type { AppEnv } from "../app/types";

export function createDocumentShell(document: ShellDocument): PageShell<AppEnv> {
  const shell = createPageShell<AppEnv>(document);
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
