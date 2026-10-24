import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { h } from "../../src/dom/h";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

// PRD-77 review: the client leaves out the names the server does, so a client
// render never throws on one and both sides agree.

describe("h(): attribute names in the browser", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("skips a refused static or reactive name without throwing, and keeps the rest", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const el = h("div", {
        'x onclick="alert(1)" y': "1",
        "a b": state("2"),
        "data-ok": "3",
        "aria-label": state("4"),
      }) as HTMLElement;
      expect(el.getAttributeNames().sort()).toEqual(["aria-label", "data-ok"]);
      expect(el.getAttribute("aria-label")).toBe("4");
    } finally {
      warn.mockRestore();
    }
  });
});
