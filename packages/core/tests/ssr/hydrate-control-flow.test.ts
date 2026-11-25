import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, conditional, For, h, Match, Show, state, store, Switch } from "@fast/core";

import { _setSSR, isHydrating } from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// Render a factory to SSR HTML, mount it under #root, then hydrate. Returns
// nothing — tests interact via the captured client-side signals.
async function ssrThenHydrate(factory: () => Node): Promise<void> {
  _setSSR(true);
  const html = await renderToString(factory);
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${html}</div>`;
  hydrateApp(factory as never);
}

// Microtask + macrotask flush so reactive subscriptions settle.
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  _setSSR(false);
});
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// PRD-32.5: control-flow hydration adoption.
//
// Each component is fed thunk-form children/fallback, mirroring the compiler's
// output, so it can rebuild branches as real DOM after hydration.
// ---------------------------------------------------------------------------

describe("<Show> hydration adoption", () => {
  let open: ReturnType<typeof state<boolean>>;

  function Page(): Node {
    const o = state(true);
    if (isHydrating) open = o; // capture the client-side instance
    return h(
      "div",
      null,
      Show({
        when: o,
        fallback: () => h("p", { "data-testid": "closed" }, "Closed") as Node,
        children: () => h("section", { "data-testid": "shown" }, "Shown") as Node,
      }) as Node,
    ) as Node;
  }

  it("adopts the shown branch and toggles both ways without re-mounting", async () => {
    await ssrThenHydrate(Page);

    // Server rendered the truthy branch; it is adopted in place.
    expect(document.querySelector('[data-testid="shown"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="closed"]')).toBeNull();
    const shownNode = document.querySelector('[data-testid="shown"]');

    // Toggle false → children removed, fallback built as real DOM.
    open.value = false;
    await flush();
    expect(document.querySelector('[data-testid="shown"]')).toBeNull();
    expect(document.querySelector('[data-testid="closed"]')?.textContent).toBe("Closed");

    // Toggle true → fallback removed, children rebuilt.
    open.value = true;
    await flush();
    expect(document.querySelector('[data-testid="closed"]')).toBeNull();
    expect(document.querySelector('[data-testid="shown"]')?.textContent).toBe("Shown");
    // A fresh node (rebuilt), not the stale server node.
    expect(document.querySelector('[data-testid="shown"]')).not.toBe(shownNode);
  });
});

describe("conditional() hydration adoption", () => {
  let cond: ReturnType<typeof state<boolean>>;

  function Page(): Node {
    const c = state(true);
    if (isHydrating) cond = c;
    return h(
      "div",
      null,
      conditional(
        c,
        () => h("span", { "data-testid": "then" }, "Then") as Node,
        () => h("span", { "data-testid": "else" }, "Else") as Node,
      ) as Node,
    ) as Node;
  }

  it("adopts the active branch and swaps on change", async () => {
    await ssrThenHydrate(Page);
    expect(document.querySelector('[data-testid="then"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="else"]')).toBeNull();

    cond.value = false;
    await flush();
    expect(document.querySelector('[data-testid="then"]')).toBeNull();
    expect(document.querySelector('[data-testid="else"]')?.textContent).toBe("Else");
  });
});

describe("<Switch>/<Match> hydration adoption", () => {
  let tab: ReturnType<typeof state<string>>;

  function Page(): Node {
    const t = state("a");
    if (isHydrating) tab = t;
    return h(
      "div",
      null,
      Switch({
        children: [
          Match({
            when: compute(() => t.value === "a"),
            children: () => h("span", { "data-testid": "case-a" }, "A") as Node,
          }) as Node,
          Match({
            when: compute(() => t.value === "b"),
            children: () => h("span", { "data-testid": "case-b" }, "B") as Node,
          }) as Node,
        ],
      }) as Node,
    ) as Node;
  }

  it("adopts the active case and swaps cases reactively", async () => {
    await ssrThenHydrate(Page);
    expect(document.querySelector('[data-testid="case-a"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="case-b"]')).toBeNull();

    tab.value = "b";
    await flush();
    expect(document.querySelector('[data-testid="case-a"]')).toBeNull();
    expect(document.querySelector('[data-testid="case-b"]')?.textContent).toBe("B");
  });
});

describe("<Switch on>/<Match is> hydration adoption", () => {
  let status: ReturnType<typeof state<string>>;

  function Page(): Node {
    const t = state("loading");
    if (isHydrating) status = t;
    return h(
      "div",
      null,
      Switch({
        on: t,
        children: [
          Match({
            is: "loading",
            children: () => h("span", { "data-testid": "case-loading" }, "L") as Node,
          }) as Node,
          Match({
            is: ["error", "timeout"],
            children: () => h("span", { "data-testid": "case-error" }, "E") as Node,
          }) as Node,
          Match({
            default: true,
            children: () => h("span", { "data-testid": "case-default" }, "D") as Node,
          }) as Node,
        ],
      }) as Node,
    ) as Node;
  }

  it("server output carries the same markers and branch index as the when form", async () => {
    _setSSR(true);
    const html = await renderToString(Page);
    expect(html).toMatch(/<!--switch:cf\d+--><span data-testid="case-loading">L<\/span>/);
    expect(html).toMatch(/<!--\/switch:cf\d+:0:/);
  });

  it("adopts the active case and swaps cases, the default included", async () => {
    await ssrThenHydrate(Page);
    const adopted = document.querySelector('[data-testid="case-loading"]');
    expect(adopted).not.toBeNull();

    status.value = "timeout";
    await flush();
    expect(document.querySelector('[data-testid="case-loading"]')).toBeNull();
    expect(document.querySelector('[data-testid="case-error"]')?.textContent).toBe("E");

    status.value = "other";
    await flush();
    expect(document.querySelector('[data-testid="case-error"]')).toBeNull();
    expect(document.querySelector('[data-testid="case-default"]')?.textContent).toBe("D");
  });

  it("a default branch is adopted without a swap", async () => {
    function DefaultPage(): Node {
      return Switch({
        on: "zzz",
        children: [
          Match({ is: "a", children: () => h("i", null, "A") as Node }) as Node,
          Match({
            default: true,
            children: () => h("b", { "data-testid": "dflt" }, "D") as Node,
          }) as Node,
        ],
      }) as Node;
    }
    _setSSR(true);
    const html = await renderToString(DefaultPage);
    expect(html).toMatch(/<!--\/switch:cf\d+:1:/);
    await ssrThenHydrate(DefaultPage);
    const before = document.querySelector('[data-testid="dflt"]');
    await flush();
    expect(document.querySelector('[data-testid="dflt"]')).toBe(before);
  });
});

describe("<Match default> hydration adoption: position among the cases", () => {
  let status: ReturnType<typeof state<string>>;

  function pageWith(order: "first" | "middle"): () => Node {
    return function Page(): Node {
      const t = state("b");
      if (isHydrating) status = t;
      const a = Match({
        is: "a",
        children: () => h("i", { "data-testid": "case-a" }, "A") as Node,
      }) as Node;
      const b = Match({
        is: "b",
        children: () => h("i", { "data-testid": "case-b" }, "B") as Node,
      }) as Node;
      const d = Match({
        default: true,
        children: () => h("i", { "data-testid": "case-d" }, "D") as Node,
      }) as Node;
      return Switch({ on: t, children: order === "first" ? [d, a, b] : [a, d, b] }) as Node;
    };
  }

  for (const order of ["first", "middle"] as const) {
    it(`default written ${order}: adopts the matching case, then falls to the default`, async () => {
      const Page = pageWith(order);
      _setSSR(true);
      const html = await renderToString(Page);
      expect(html).toMatch(/\/switch:cf\d+:2:/);
      await ssrThenHydrate(Page);
      const adopted = document.querySelector('[data-testid="case-b"]');
      expect(adopted).not.toBeNull();
      await flush();
      expect(document.querySelector('[data-testid="case-b"]')).toBe(adopted);

      status.value = "zzz";
      await flush();
      expect(document.querySelector('[data-testid="case-b"]')).toBeNull();
      expect(document.querySelector('[data-testid="case-d"]')?.textContent).toBe("D");
    });
  }

  it("default written first and chosen on the server is adopted", async () => {
    function Page(): Node {
      return Switch({
        on: "q",
        children: [
          Match({
            default: true,
            children: () => h("i", { "data-testid": "case-d" }, "D") as Node,
          }) as Node,
          Match({ is: "a", children: () => h("i", null, "A") as Node }) as Node,
        ],
      }) as Node;
    }
    _setSSR(true);
    const html = await renderToString(Page);
    expect(html).toMatch(/\/switch:cf\d+:0:/);
    await ssrThenHydrate(Page);
    const before = document.querySelector('[data-testid="case-d"]');
    await flush();
    expect(document.querySelector('[data-testid="case-d"]')).toBe(before);
  });
});

describe("<For> hydration adoption", () => {
  let items: ReturnType<typeof state<{ id: number; name: string }[]>>;

  function Page(): Node {
    const list = state([
      { id: 1, name: "Alice" },
      { id: 2, name: "Bob" },
    ]);
    if (isHydrating) items = list;
    return h(
      "ul",
      null,
      For({
        each: list,
        children: (item: { id: number; name: string }) =>
          h("li", { key: item.id, "data-testid": `item-${item.id}` }, item.name) as Node,
      }) as Node,
    ) as Node;
  }

  it("adopts server list items by data-fast-key and mutates surgically", async () => {
    await ssrThenHydrate(Page);

    const alice = document.querySelector('[data-testid="item-1"]');
    const bob = document.querySelector('[data-testid="item-2"]');
    expect(alice?.textContent).toBe("Alice");
    expect(bob?.textContent).toBe("Bob");

    // Append a new item — existing nodes must be reused (same identity).
    items.value = [...items.value, { id: 3, name: "Carol" }];
    await flush();

    expect(document.querySelector('[data-testid="item-1"]')).toBe(alice);
    expect(document.querySelector('[data-testid="item-2"]')).toBe(bob);
    expect(document.querySelector('[data-testid="item-3"]')?.textContent).toBe("Carol");

    // Remove the first item — its node is removed, others retained.
    items.value = items.value.slice(1);
    await flush();
    expect(document.querySelector('[data-testid="item-1"]')).toBeNull();
    expect(document.querySelector('[data-testid="item-2"]')).toBe(bob);
  });
});

// when={errors.email}: a store string, judged by truthiness. The compiler wraps the
// expression in compute(); written as a getter it reaches Show as the function.
describe("<Show when={errors.email}> hydration", () => {
  type Errors = { email: string | undefined };
  let errors: Errors;

  function page(form: "compute" | "getter", initial: string | undefined): () => Node {
    return function Page(): Node {
      const e = store<Errors>({ email: initial });
      if (isHydrating) errors = e;
      return h(
        "form",
        null,
        Show({
          when: form === "compute" ? compute(() => e.email) : () => e.email,
          fallback: () => h("p", { "data-testid": "ok" }, "ok") as Node,
          children: () => h("p", { "data-testid": "error" }, e.email ?? "") as Node,
        }) as Node,
      ) as Node;
    };
  }

  for (const form of ["compute", "getter"] as const) {
    it(`${form}: an empty error renders the fallback, then a message shows the branch`, async () => {
      await ssrThenHydrate(page(form, ""));
      expect(document.querySelector('[data-testid="ok"]')).not.toBeNull();
      expect(document.querySelector('[data-testid="error"]')).toBeNull();

      errors.email = "Enter an email";
      await flush();
      expect(document.querySelector('[data-testid="ok"]')).toBeNull();
      expect(document.querySelector('[data-testid="error"]')?.textContent).toBe("Enter an email");

      errors.email = undefined;
      await flush();
      expect(document.querySelector('[data-testid="error"]')).toBeNull();
      expect(document.querySelector('[data-testid="ok"]')).not.toBeNull();
    });

    it(`${form}: a server-rendered error is adopted, and clearing it shows the fallback`, async () => {
      await ssrThenHydrate(page(form, "Taken"));
      const adopted = document.querySelector('[data-testid="error"]');
      expect(adopted?.textContent).toBe("Taken");
      expect(document.querySelector('[data-testid="ok"]')).toBeNull();

      errors.email = "";
      await flush();
      expect(document.querySelector('[data-testid="error"]')).toBeNull();
      expect(document.querySelector('[data-testid="ok"]')).not.toBeNull();
    });
  }
});
