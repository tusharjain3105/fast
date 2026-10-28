import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _ssrElement } from "../../src/jsx-runtime";
import { _setSSR } from "../../src/reactivity/env";
import { renderToString } from "../../src/ssr/render";

// PRD-77 task 5: a component that forwards an optional handler (`onClick={props.onClick}`)
// with none given wrote onclick="undefined", an inline handler the CSP refuses on every
// click, which in fast dev covered the page with the violation overlay. An absent handler
// is left out, on the server and in the browser.

async function rendered(factory: () => Node): Promise<string> {
  const html = await renderToString(factory);
  return html.replace(/<script id="fast-state"[^>]*>[^<]*<\/script>$/, "");
}

describe("ssrAttribute(): an absent handler", () => {
  it("writes no attribute for an undefined, null or false on* prop", async () => {
    for (const value of [undefined, null, false]) {
      expect(await rendered(() => h("button", { type: "submit", onClick: value }) as Node)).toBe(
        `<button type="submit"></button>`,
      );
    }
  });

  it("writes none on the compiled template path either", async () => {
    const template = {
      open: ["<button", "", ""],
      names: ["onClick", "type"],
      kids: [""],
      close: "</button>",
      shape: ["button", [], []],
    } as unknown as Parameters<typeof _ssrElement>[0];
    expect(await rendered(() => _ssrElement(template, undefined, "submit"))).toBe(
      `<button type="submit"></button>`,
    );
  });
});

describe("h(): an absent handler in the browser", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("sets no on* attribute for an undefined, null or false prop", () => {
    for (const value of [undefined, null, false]) {
      const el = h("button", { type: "submit", onClick: value }) as HTMLElement;
      expect(el.getAttributeNames()).toEqual(["type"]);
    }
  });
});
