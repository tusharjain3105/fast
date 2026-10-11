import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR, compute, h, state } from "@fast/core";

import {
  _resetEventRegistry,
  _resetSSRRegistry,
  _setSSRStringMode,
  _ssrStringMode,
} from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-84: a reactive child's getter used to run twice during server rendering
// (once through peek() in flattenReactive, once through .value), so the second
// run's event ids were the ones written to the HTML.

function noop(): void {}

// ---------------------------------------------------------------------------
// Task 1: one getter run per reactive child during server rendering
// ---------------------------------------------------------------------------
describe("renderToString() — single evaluation of reactive children", () => {
  it("string mode — a reactive child's getter runs once", async () => {
    const items = state(["a", "b"]);
    let runs = 0;
    await renderToString(() =>
      h(
        "ul",
        null,
        compute(() => {
          runs++;
          return items.value.map((x) => h("li", { onClick: noop }, x));
        }),
      ),
    );
    expect(runs).toBe(1);
  });

  it("string mode — a nested reactive child's getters each run once", async () => {
    let outerRuns = 0;
    let innerRuns = 0;
    const inner = compute(() => {
      innerRuns++;
      return "text";
    });
    await renderToString(() =>
      h(
        "p",
        null,
        compute(() => {
          outerRuns++;
          return inner;
        }),
      ),
    );
    expect(outerRuns).toBe(1);
    expect(innerRuns).toBe(1);
  });

  it("string mode — event ids are contiguous from e0", async () => {
    const items = state(["a", "b"]);
    const html = await renderToString(() =>
      h(
        "div",
        { onClick: noop },
        h(
          "ul",
          null,
          compute(() => items.value.map((x) => h("li", { onClick: noop }, x))),
        ),
      ),
    );
    const ids = [...html.matchAll(/data-fast-ev="(e\d+)"/g)].map((m) => m[1]);
    // Arguments evaluate before the call, so the inner items are numbered before
    // the outer div; what matters is that no id is skipped.
    expect(ids.toSorted()).toEqual(["e0", "e1", "e2"]);
  });

  it("DOM mode — a reactive child's getter runs once", () => {
    const previousStringMode = _ssrStringMode;
    _setSSR(true);
    _setSSRStringMode(false);
    try {
      _resetSSRRegistry();
      _resetEventRegistry();
      const items = state(["a", "b"]);
      let runs = 0;
      const el = h(
        "ul",
        null,
        compute(() => {
          runs++;
          return items.value.map((x) => h("li", null, x));
        }),
      ) as HTMLElement;
      expect(runs).toBe(1);
      expect(el.querySelectorAll("li").length).toBe(2);
    } finally {
      _setSSR(false);
      _setSSRStringMode(previousStringMode);
    }
  });
});

// ---------------------------------------------------------------------------
// Task 1: hydration attaches each list item's handler to its own element
// ---------------------------------------------------------------------------
describe("hydrateApp() — reactive list with handlers", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("clicking each server-rendered item runs its own handler", async () => {
    const clicked: string[] = [];
    function List(): Node {
      const items = state(["a", "b", "c"]);
      return h(
        "div",
        { onClick: noop },
        h(
          "ul",
          null,
          compute(() =>
            items.value.map((x) =>
              h(
                "li",
                {
                  onClick: () => {
                    clicked.push(x);
                  },
                },
                x,
              ),
            ),
          ),
        ),
      ) as Node;
    }

    _setSSR(true);
    document.body.innerHTML = await renderToString(() => List());
    _setSSR(false);

    hydrateApp(List);
    const lis = Array.from(document.body.querySelectorAll("li"));
    expect(lis.map((li) => li.textContent)).toEqual(["a", "b", "c"]);
    for (const li of lis) li.click();
    expect(clicked).toEqual(["a", "b", "c"]);
  });
});

// ---------------------------------------------------------------------------
// Task 1: FR3, peek() keeps its contract once it caches
// ---------------------------------------------------------------------------
describe("compute() — peek() after SSR", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("a peeked value goes stale when a dependency changes", () => {
    const s = state(1);
    let runs = 0;
    const c = compute(() => {
      runs++;
      return s.value * 2;
    });
    expect(c.peek()).toBe(2);
    expect(c.value).toBe(2);
    expect(runs).toBe(1);
    s.value = 5;
    expect(c.peek()).toBe(10);
  });

  it("a compute peeked during SSR re-tracks when subscribed on the client", () => {
    const s = state(1);
    const c = compute(() => s.value + 1);
    _setSSR(true);
    expect(c.peek()).toBe(2);
    _setSSR(false);

    const seen: number[] = [];
    c.subscribe((v) => seen.push(v));
    s.value = 2;
    expect(seen).toEqual([3]);
  });
});
