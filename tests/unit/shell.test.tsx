/** @jsxRuntime automatic */
/** @jsxImportSource @y-core/forge/render/jsx */

import { describe, expect, it } from "bun:test";

import { createTestContext, findElement, findElements, findTag, readAttributeValues, render } from "@y-core/forge/testing";

import type { AppEnv } from "../../src/app/types";
import { createDocumentShell } from "../../src/views/shell";
import { CONFIG_ENV } from "../env";

const ANNOUNCER =
  '<div data-slot="announcer" data-scope="announcer" class="sr-only"><div data-slot="announcer-polite" aria-live="polite"></div><div data-slot="announcer-assertive" aria-live="assertive"></div></div>';

async function renderSignin(url = "https://example.com/"): Promise<string> {
  const shell = createDocumentShell({ stylesheet: "/assets/css/a.css", script: "/assets/js/b.js" });
  const c = createTestContext<AppEnv>(new Request(url), { env: CONFIG_ENV as unknown as AppEnv });
  return render(await shell(c, <p>body</p>, { mount: "auth", page: "signin", meta: { title: "Sign in", robots: "noindex" } }));
}

function colorSchemeMeta(html: string): string[] {
  return findElements(findElement(html, "head"), "meta", 'name="color-scheme"');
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

  it("puts the announcer ahead of the page content in <body>, drawing no brand of its own", async () => {
    expect(findElement(await renderSignin(), "body")).toBe(`<body>${ANNOUNCER}<p>body</p></body>`);
  });

  it("renders a single announcer for the whole document", async () => {
    expect(findElements(await renderSignin(), "div", 'data-slot="announcer"')).toEqual([ANNOUNCER]);
  });

  it("follows the OS color scheme when the request carries no theme hint", async () => {
    const html = await renderSignin();

    expect(findTag(html, "lang")).toBe('<html lang="en" data-theme-preference="system">');
    expect(colorSchemeMeta(html)).toEqual(['<meta name="color-scheme" content="light dark">']);
  });

  it("paints dark for a request whose theme hint is dark", async () => {
    const html = await renderSignin("https://example.com/auth/signin?theme=dark");

    expect(findTag(html, "lang")).toBe('<html lang="en" data-theme-preference="dark" class="dark">');
    expect(colorSchemeMeta(html)).toEqual(['<meta name="color-scheme" content="dark">']);
  });

  it("paints light for a request whose theme hint is light", async () => {
    const html = await renderSignin("https://example.com/auth/signin?theme=light");

    expect(findTag(html, "lang")).toBe('<html lang="en" data-theme-preference="light">');
    expect(colorSchemeMeta(html)).toEqual(['<meta name="color-scheme" content="light">']);
  });
});
