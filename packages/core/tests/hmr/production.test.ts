// PRD-46 criterion 6 — production must not pay for a dev feature.
//
// The registry, the ids and the signatures exist so `fast dev` can replace a
// component. None of it should reach a built bundle, and enabling it must not
// change what the page renders, because hydration binds by position: one extra
// or missing node shifts every id after it, and the layout, rendered last,
// absorbs the drift with no error anywhere.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _resetHmrRegistry, _setHmrEnabled, hmrRegistry } from "../../src/hmr/registry";
import { compute } from "../../src/reactivity/compute";
import { _setSSR, _setSSRStringMode } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

type Comp = ((props: Record<string, unknown>) => Node) & {
  __fastId?: string;
  __fastSig?: string | null;
};

function Widget(): Node {
  const n = state(0);
  return h(
    "div",
    null,
    h("button", { onClick: () => n.value++ }, "inc"),
    h(
      "span",
      null,
      compute(() => String(n.value)),
    ),
  );
}
(Widget as Comp).__fastId = "m#Widget";
(Widget as Comp).__fastSig = "state:n";

/** Markup with the global id counters removed, so two renders are comparable. */
function strip(markup: string): string {
  return markup.replace(/data-fast-ev="e\d+"/g, 'data-fast-ev="e"').replace(/fast:c\d+/g, "fast:c");
}

function renderMarkup(): string {
  _setSSRStringMode(true);
  try {
    return String(h(Widget as Comp, null));
  } finally {
    _setSSRStringMode(false);
  }
}

beforeEach(() => _setSSR(false));
afterEach(() => {
  _setHmrEnabled(false);
  _resetHmrRegistry();
  _setSSR(true);
});

describe("the dev gate", () => {
  it("constructs no registry when disabled", () => {
    _setHmrEnabled(false);
    expect(hmrRegistry()).toBeUndefined();
  });

  it("advances the same global id counters on a second render, flag or no flag", () => {
    // Control for the test below. Event and marker ids come from module-level
    // counters that no reset clears here, so two renders never produce the same
    // string regardless of this feature. Proving that first means the next
    // assertion is about the registry rather than about render order.
    _setHmrEnabled(false);
    const first = renderMarkup();
    const second = renderMarkup();
    expect(second).not.toBe(first);
    expect(strip(second)).toBe(strip(first));
  });

  it("renders identical markup with the registry on and off", () => {
    // This is the assertion that matters. Registration must add no DOM and
    // reorder nothing, or hydration ids shift and handlers bind to the wrong
    // nodes, silently.
    _setHmrEnabled(false);
    const off = renderMarkup();

    _setHmrEnabled(true);
    _resetHmrRegistry();
    const on = renderMarkup();

    expect(strip(on)).toBe(strip(off));
  });

  it("emits the same number of event markers either way", () => {
    _setHmrEnabled(false);
    const off = (renderMarkup().match(/data-fast-ev/g) ?? []).length;
    _setHmrEnabled(true);
    _resetHmrRegistry();
    const on = (renderMarkup().match(/data-fast-ev/g) ?? []).length;

    expect(on).toBe(off);
    expect(off).toBeGreaterThan(0);
  });

  it("produces the same client DOM either way", () => {
    _setHmrEnabled(false);
    const off = (h(Widget as Comp, null) as HTMLElement).outerHTML;
    _setHmrEnabled(true);
    _resetHmrRegistry();
    const on = (h(Widget as Comp, null) as HTMLElement).outerHTML;

    expect(strip(on)).toBe(strip(off));
  });
});
