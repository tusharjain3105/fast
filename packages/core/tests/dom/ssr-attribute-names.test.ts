import { afterEach, describe, expect, it, spyOn } from "bun:test";

import { h } from "../../src/dom/h";
import { renderToString } from "../../src/ssr/render";

// PRD-77 review: a prop name is written into the markup as given, so one that is
// not an attribute name could add attributes of its own. The server drops it.

// The element's markup, without the state script every render appends.
async function render(tag: string, props: Record<string, unknown>): Promise<string> {
  const html = await renderToString(() => h(tag, props) as Node);
  return html.replace(/<script id="fast-state"[^>]*>[^<]*<\/script>$/, "");
}

describe("ssrAttribute(): attribute names", () => {
  let warn: ReturnType<typeof spyOn> | undefined;
  afterEach(() => warn?.mockRestore());

  it("drops a name that would inject another attribute, on any element", async () => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
    const div = await render("div", { 'x onclick="alert(1)" y': "1", id: "a" });
    expect(div).toBe(`<div id="a"></div>`);
    const script = await render("script", { 'x src="https://evil.com/x.js" y': "1" });
    expect(script).toBe(`<script></script>`);
  });

  it("drops names with whitespace, quotes, >, /, =, control characters, or none", async () => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
    for (const name of ["a b", "a\tb", 'a"', "a'", "a>", "a/", "a=b", "a\u0000", "a\u007f", ""]) {
      expect(await render("div", { [name]: "1" })).toBe("<div></div>");
    }
  });

  it("warns once per name in development", async () => {
    warn = spyOn(console, "warn").mockImplementation(() => {});
    await render("div", { "bad name once": "1" });
    await render("p", { "bad name once": "2" });
    const calls = warn.mock.calls.filter((call) => String(call[0]).includes("bad name once"));
    expect(calls).toHaveLength(1);
    expect(String(calls[0]?.[0])).toContain("not a valid attribute name");
  });

  it("renders ordinary names as before", async () => {
    const html = await render("svg", {
      "data-id": "1",
      "aria-label": "x",
      "xlink:href": "#a",
      class: "c",
      viewBox: "0 0 1 1",
    });
    expect(html).toBe(
      `<svg data-id="1" aria-label="x" xlink:href="#a" class="c" viewBox="0 0 1 1"></svg>`,
    );
  });
});
