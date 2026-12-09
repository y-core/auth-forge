/** @jsxRuntime automatic */
/** @jsxImportSource @y-core/forge/render/jsx */

import { describe, expect, it } from "bun:test";

import { createTestContext, findElement, findElements, readAttributeValues, render } from "@y-core/forge/testing";

import type { AppEnv } from "../../src/app/types";
import { createDocumentShell } from "../../src/views/shell";

const ANNOUNCER =
  '<div data-slot="announcer" data-scope="announcer" class="sr-only"><div data-slot="announcer-polite" aria-live="polite"></div><div data-slot="announcer-assertive" aria-live="assertive"></div></div>';

async function renderSignin(): Promise<string> {
  const shell = createDocumentShell({ stylesheet: "/assets/css/a.css", script: "/assets/js/b.js" });
  const c = createTestContext<AppEnv>(new Request("https://example.com/"));
  return render(await shell(c, <p>body</p>, { mount: "auth", page: "signin", meta: { title: "Sign in", robots: "noindex" } }));
}

describe("createDocumentShell", () => {
  it("links the one stylesheet and loads the one module script it is handed, from <head>", async () => {
    const head = findElement(await renderSignin(), "head");

    expect(readAttributeValues(head, "href", 'rel="stylesheet"')).toEqual(["/assets/css/a.css"]);
    expect(findElements(head, "script")).toEqual(['<script type="module" src="/assets/js/b.js"></script>']);
  });

  it("titles the document from the slot's meta", async () => {
    expect(findElement(await renderSignin(), "title")).toBe("<title>Sign in</title>");
  });

  it("puts the announcer ahead of the page content in <body>", async () => {
    expect(findElement(await renderSignin(), "body")).toBe(`<body>${ANNOUNCER}<p>body</p></body>`);
  });

  it("renders a single announcer for the whole document", async () => {
    expect(findElements(await renderSignin(), "div", 'data-slot="announcer"')).toEqual([ANNOUNCER]);
  });
});
