import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { For, Show } from "../../src/dom/control-flow";
import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setHydrating, _setSSR, _setSSRStringMode } from "../../src/reactivity/env";
import { query } from "../../src/reactivity/query";
import { state } from "../../src/reactivity/state";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-59: the compiler now wraps {q.loading} as compute(() => q.loading). Query
// members are State signals, so the wrap yields a reactive whose value is itself
// reactive. Every reader has to resolve through both layers and follow the inner one.

function mount(node: Node): HTMLDivElement {
  const container = document.createElement("div");
  container.appendChild(node);
  return container;
}

// ---------------------------------------------------------------------------
// Task 1: nested reactives in child position
// ---------------------------------------------------------------------------

describe("h() - nested reactive child", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("renders the inner value and follows inner writes", () => {
    const status = state("loading");
    const el = h(
      "p",
      null,
      compute(() => status),
    ) as HTMLElement;
    expect(el.textContent).toBe("loading");
    status.value = "done";
    expect(el.textContent).toBe("done");
  });

  it("follows a query member wrapped by the compiler", async () => {
    let resolve: (v: string) => void = () => {};
    const q = query(() => new Promise<string>((r) => (resolve = r)));
    const el = h(
      "p",
      null,
      compute(() => q.status),
    ) as HTMLElement;
    expect(el.textContent).toBe("loading");
    resolve("done");
    await new Promise((r) => setTimeout(r, 0));
    expect(el.textContent).toBe("success");
  });
});

describe("Show / For - nested reactive props", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("Show resolves when= through the inner signal", () => {
    const loading = state(false);
    const container = mount(
      Show({ when: compute(() => loading), children: h("span", null, "busy") }),
    );
    expect(container.textContent).toBe("");
    loading.value = true;
    expect(container.textContent).toBe("busy");
  });

  it("For resolves each= through the inner signal", () => {
    const items = state(["a", "b"]);
    const container = mount(
      For({
        // Compiler output is untyped; the nested shape is what reaches For at runtime.
        each: compute(() => items) as unknown as string[],
        children: (item: string) => h("i", null, item),
      }),
    );
    expect(container.textContent).toBe("ab");
    items.value = ["a", "b", "c"];
    expect(container.textContent).toBe("abc");
  });
});

describe("SSR and hydration - nested reactive child", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
  });

  it("renders the inner value on the server and updates after hydration", async () => {
    const status = state("loading");
    function App(): Node {
      return h(
        "p",
        { id: "status" },
        compute(() => status),
      );
    }

    _setSSR(true);
    _setSSRStringMode(true);
    const html = await renderToString(App);
    expect(html).toContain("loading");
    expect(html).not.toContain("[object Object]");
    (document.getElementById("root") as HTMLElement).innerHTML = html;

    _setSSR(false);
    _setHydrating(false);
    hydrateApp(App);
    status.value = "done";
    expect(document.getElementById("status")?.textContent).toBe("done");
    _setSSR(true);
  });
});
