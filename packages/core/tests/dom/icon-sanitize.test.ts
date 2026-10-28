import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { svgFileTree } from "../../../compiler/src/icons";
import { _icon, type IconNode } from "../../src/dom/icon";
import { _setSSR, _setSSRStringMode } from "../../src/reactivity/env";

// PRD-131 review: every vector the reviewer used is inert once a `?component`
// SVG has been compiled and rendered, on the server and in the browser.

const HOSTILE = `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
     viewBox="0 0 32 32" onload="alert(1)" style="background:url(https://x.test/t)">
  <svg:script>alert(1)</svg:script>
  <script type="text/javascript">alert(2)</script>
  <foreignObject width="10" height="10"><iframe src="javascript:alert(3)"></iframe></foreignObject>
  <form action="javascript:alert(4)"><button formaction="javascript:alert(5)">go</button></form>
  <object data="javascript:alert(6)"></object>
  <embed src="javascript:alert(7)"/>
  <a href="javascript:alert(8)"><rect width="4" height="4"/></a>
  <image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/>
  <use href="data:image/svg+xml,%3Csvg%20onload%3Dalert(9)%3E"/>
  <use xlink:href="javascript:alert(10)"/>
  <set attributeName="onclick" to="alert(11)"/>
  <animate attributeName="href" values="javascript:alert(12)"/>
  <style>@import url(https://x.test/a.css);</style>
  <defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs>
  <use href="#g"/>
  <circle cx="16" cy="16" r="14" fill="url(#g)" onclick="alert(13)"/>
</svg>`;

const FORBIDDEN = [
  "alert",
  "javascript",
  "data:",
  "x.test",
  "script",
  "foreignobject",
  "iframe",
  "form",
  "button",
  "object",
  "embed",
  "image",
  "<a",
  "<set",
  "<animate",
  "style",
  "onload",
  "onclick",
];

const Hostile = _icon(svgFileTree(HOSTILE) as IconNode);

function expectInert(markup: string): void {
  const lower = markup.toLowerCase();
  for (const word of FORBIDDEN)
    expect({ word, found: lower.includes(word) }).toEqual({ word, found: false });
  // The static drawing survives.
  expect(markup).toContain('fill="url(#g)"');
  expect(markup).toContain('href="#g"');
  expect(markup).toContain("<linearGradient");
}

describe("_icon(): a hostile ?component SVG in SSR", () => {
  beforeEach(() => _setSSRStringMode(true));
  afterEach(() => _setSSRStringMode(false));

  it("renders no vector", () => {
    expectInert(String(Hostile()));
  });
});

describe("_icon(): a hostile ?component SVG on the client", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("builds no vector", () => {
    const svg = Hostile() as Element;
    expectInert(svg.outerHTML);
    for (const el of [svg, ...svg.querySelectorAll("*")]) {
      for (const attribute of el.getAttributeNames())
        expect(attribute.startsWith("on")).toBe(false);
    }
  });
});
