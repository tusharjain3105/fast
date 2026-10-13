import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _ssrElement, _ssrStatic } from "../../src/jsx-runtime";
import { _setSSR, _setSSRStringMode } from "../../src/reactivity/env";

// What the compiler's SSR target emits for
//   <ul class="list"><li data-id={id}>{name}</li><li>static</li></ul>
// split as the compiler splits it. Outside string mode the calls build the same
// DOM jsx() would; in string mode, the same markup.
const LI = {
  open: ["<li", ""],
  names: ["data-id"],
  kids: ["", ""],
  close: "</li>",
  shape: ["li", [["data-id", { v: 0 }]], [{ v: 1 }]],
} as const;

const STATIC = {
  html: '<ul class="list"><li>static</li></ul>',
  shape: ["ul", [["class", "list"]], [["li", [], ["static"]]]],
} as const;

type Template = Parameters<typeof _ssrElement>[0];
type StaticTemplate = Parameters<typeof _ssrStatic>[0];

// ---------------------------------------------------------------------------
// Task 4: compiled elements outside and inside string mode
// ---------------------------------------------------------------------------

describe("_ssrElement() - outside string mode", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("builds the element jsx() would have built", () => {
    const built = _ssrElement(LI as unknown as Template, 3, "a & b") as HTMLElement;
    const expected = h("li", { "data-id": 3 }, "a & b") as HTMLElement;
    expect(built.outerHTML).toBe(expected.outerHTML);
  });

  it("builds static markup through h() too", () => {
    const built = _ssrStatic(STATIC as unknown as StaticTemplate) as HTMLElement;
    expect(built.outerHTML).toBe('<ul class="list"><li>static</li></ul>');
  });
});

describe("_ssrElement() - string mode", () => {
  beforeEach(() => _setSSRStringMode(true));
  afterEach(() => _setSSRStringMode(false));

  it("renders the markup the runtime renders", () => {
    const compiled = String(_ssrElement(LI as unknown as Template, 3, "a & <b>"));
    const runtime = String(h("li", { "data-id": 3 }, "a & <b>"));
    expect(compiled).toBe(runtime);
    expect(compiled).toBe('<li data-id="3">a &amp; &lt;b&gt;</li>');
  });

  it("renders static markup as written", () => {
    expect(String(_ssrStatic(STATIC as unknown as StaticTemplate))).toBe(STATIC.html);
  });
});
