import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "@fast/core";

import { _resetDynamicIds, Dynamic } from "../../src/dom/dynamic";
import { _setSSR } from "../../src/reactivity/env";
import { _renderPPRHolesAndState } from "../../src/ssr/ppr";

// Audit run-1 lead core/ppr-hole-marker-forgery-via-attribute-value: escapeAttr left < and >,
// so marker text in an attribute value could steer the hole regex in _renderPPRHolesAndState.

beforeEach(() => {
  _setSSR(true);
  _resetDynamicIds();
});
afterEach(() => _setSSR(false));

const FORGED = "<b id=forged>x</b>";

describe("PPR hole extraction: marker text in an attribute value", () => {
  it("a forged end and begin marker cannot move markup into a later hole", async () => {
    const payload = `<!--/dynamic-hole:d0--><!--dynamic-hole:d1-->${FORGED}`;
    const page = (): Node =>
      h(
        "div",
        null,
        h(Dynamic, { fallback: h("i", null, "a") as Node }, h("img", { alt: payload }) as Node),
        h(Dynamic, { fallback: h("i", null, "b") as Node }, h("p", null, "real") as Node),
      ) as Node;
    const { holes } = await _renderPPRHolesAndState(page);
    expect([...holes.values()].join("")).not.toContain(FORGED);
    expect(holes.get("d1")).toBe("<p>real</p>");
  });

  it("a forged begin marker for the same hole cannot pair with the real end", async () => {
    const payload = `<!--/dynamic-hole:d0--><!--dynamic-hole:d0-->${FORGED}`;
    const page = (): Node =>
      h(
        "div",
        null,
        h(Dynamic, { fallback: h("i", null, "a") as Node }, h("img", { alt: payload }) as Node),
      ) as Node;
    const { holes } = await _renderPPRHolesAndState(page);
    expect([...holes.values()].join("")).not.toContain(FORGED);
  });
});
