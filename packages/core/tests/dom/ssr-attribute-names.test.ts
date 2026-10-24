import { describe, expect, it, spyOn } from "bun:test";

import { h } from "../../src/dom/h";
import { _ssrElement } from "../../src/jsx-runtime";
import { renderToString } from "../../src/ssr/render";

// PRD-77 review: a prop name is written into the markup as given, so one that is
// not an attribute name could add attributes of its own. The server drops it.

// The element's markup, without the state script every render appends.
async function rendered(factory: () => Node): Promise<string> {
  const html = await renderToString(factory);
  return html.replace(/<script id="fast-state"[^>]*>[^<]*<\/script>$/, "");
}

function render(tag: string, props: Record<string, unknown>): Promise<string> {
  return rendered(() => h(tag, props) as Node);
}

// Runs `fn` with console.warn silenced; returns what was warned.
async function warnings(fn: () => Promise<void>): Promise<string[]> {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    await fn();
    return warn.mock.calls.map((call: unknown[]) => String(call[0]));
  } finally {
    warn.mockRestore();
  }
}

describe("ssrAttribute(): attribute names", () => {
  it("drops a name that would inject another attribute, on any element", async () => {
    await warnings(async () => {
      expect(await render("div", { 'x onclick="alert(1)" y': "1", id: "a" })).toBe(
        `<div id="a"></div>`,
      );
      expect(await render("script", { 'x src="https://evil.com/x.js" y': "1" })).toBe(
        `<script></script>`,
      );
    });
  });

  it("drops names with whitespace, quotes, >, /, =, control characters, or none", async () => {
    await warnings(async () => {
      for (const name of [
        "a b",
        "a\tb",
        'a"',
        "a'",
        "a>",
        "a/",
        "a=b",
        "a\u0000",
        "a\u007f",
        "a b",
        "a b",
        "a\u0085b",
        "",
      ]) {
        expect(await render("div", { [name]: "1" })).toBe("<div></div>");
      }
    });
  });

  it("drops a refused name on the compiled template path too", async () => {
    const template = {
      open: ["<div", "", ""],
      names: ["x y", "data-ok"],
      kids: [""],
      close: "</div>",
      shape: ["div", [], []],
    } as unknown as Parameters<typeof _ssrElement>[0];
    await warnings(async () => {
      expect(await rendered(() => _ssrElement(template, "1", "2"))).toBe(`<div data-ok="2"></div>`);
    });
  });

  it("warns once per name in development", async () => {
    const seen = await warnings(async () => {
      await render("div", { "bad name once": "1" });
      await render("p", { "bad name once": "2" });
    });
    const about = seen.filter((text) => text.includes("bad name once"));
    expect(about).toHaveLength(1);
    expect(about[0]).toContain("not a valid attribute name");
  });

  it("renders ordinary names as before", async () => {
    const html = await render("svg", {
      "data-id": "1",
      "data-user-name": "ada",
      "data-x.y": "2",
      "aria-label": "x",
      "aria-describedby": "d",
      "xlink:href": "#a",
      class: "c",
      viewBox: "0 0 1 1",
    });
    expect(html).toBe(
      `<svg data-id="1" data-user-name="ada" data-x.y="2" aria-label="x" aria-describedby="d" xlink:href="#a" class="c" viewBox="0 0 1 1"></svg>`,
    );
  });
});
