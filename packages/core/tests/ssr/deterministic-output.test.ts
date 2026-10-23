import { describe, expect, it } from "bun:test";

import { compute, h, state } from "@fast/core";

import { Dynamic } from "../../src/dom/dynamic";
import { renderPPRHoles, renderPPRShell } from "../../src/ssr/ppr";
import { renderToString } from "../../src/ssr/render";

// PRD-77 FR1: a CSP hash only holds if the inline content Fast emits is the same
// bytes every time the same input is rendered. These render twice and compare.

function stateJson(html: string): string {
  return (
    /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ""
  );
}

// A page that awaits before rendering, as a route with a loader or module query does.
function page(label: string, delay: number): () => Promise<Node> {
  return async () => {
    await Bun.sleep(delay);
    const name = state(label);
    return h(
      "div",
      null,
      h(
        "p",
        null,
        compute(() => name.value),
      ),
      h(
        "p",
        null,
        compute(() => `${name.value}!`),
      ),
    ) as Node;
  };
}

// ---------------------------------------------------------------------------
// Task 1: state serialization
// ---------------------------------------------------------------------------
describe("renderToString(): byte-stable state", () => {
  it("the same input rendered twice: identical bytes", async () => {
    const input = (): Record<string, unknown> => ({
      "q:posts": [{ id: 1, tags: ["a", "b"], author: { name: "Ada", roles: ["x"] } }],
      __fastLoader: { href: "/p", data: { count: 2, nested: { deep: { deeper: true } } } },
    });
    const first = await renderToString(page("a", 0), { state: input() });
    const second = await renderToString(page("a", 0), { state: input() });
    expect(second).toBe(first);
  });

  it("state keys inserted in a different order: identical bytes", async () => {
    const forward = { "q:a": 1, "q:b": 2, __fastLoader: { href: "/", data: null } };
    const backward = { __fastLoader: { href: "/", data: null }, "q:b": 2, "q:a": 1 };
    const first = await renderToString(page("a", 0), { state: forward });
    const second = await renderToString(page("a", 0), { state: backward });
    expect(stateJson(second)).toBe(stateJson(first));
  });

  it("a value's own keys keep their order: the client reads the object the server rendered", async () => {
    const html = await renderToString(() => h("p", null, "ok") as Node, {
      state: { "q:k": { zebra: 1, apple: 2 } },
    });
    expect(Object.keys((JSON.parse(stateJson(html)) as Record<string, object>)["q:k"])).toEqual([
      "zebra",
      "apple",
    ]);
  });

  it("Maps and Sets in state: identical bytes on every render", async () => {
    const input = (): Record<string, unknown> => ({
      "q:m": new Map([
        ["b", 1],
        ["a", 2],
      ]),
      "q:s": new Set([3, 1, 2]),
    });
    const first = await renderToString(() => h("p", null, "ok") as Node, { state: input() });
    const second = await renderToString(() => h("p", null, "ok") as Node, { state: input() });
    expect(second).toBe(first);
  });
});

// ---------------------------------------------------------------------------
// Task 1: hydration ids under concurrency
// ---------------------------------------------------------------------------
describe("renderToString(): byte-stable ids across concurrent renders", () => {
  it("a page rendered alongside another: the bytes it renders alone", async () => {
    const alone = await renderToString(page("a", 5));
    const [first, second] = await Promise.all([
      renderToString(page("a", 5)),
      renderToString(page("b", 6)),
    ]);
    const secondAlone = await renderToString(page("b", 6));
    expect(first).toBe(alone);
    expect(second).toBe(secondAlone);
  });

  it("a concurrent render's bindings stay out of another page's state", async () => {
    const [first, second] = await Promise.all([
      renderToString(page("mine", 6)),
      renderToString(page("theirs", 5)),
    ]);
    expect(stateJson(first)).not.toContain("theirs");
    expect(stateJson(second)).not.toContain("mine");
  });

  it("a render nested inside a render leaves the outer page's ids alone", async () => {
    const outer = async (): Promise<Node> => {
      const name = state("outer");
      const before = h(
        "p",
        null,
        compute(() => name.value),
      );
      await renderToString(page("inner", 0));
      const after = h(
        "p",
        null,
        compute(() => `${name.value}!`),
      );
      return h("div", null, before, after) as Node;
    };
    const html = await renderToString(outer);
    expect(html).toContain("<!--fast:c0-->outer");
    expect(html).toContain("<!--fast:c1-->outer!");
    expect(stateJson(html)).toBe('{"c0":{"value":"outer"},"c1":{"value":"outer!"}}');
  });
});

// ---------------------------------------------------------------------------
// Task 1: PPR shells and holes
// ---------------------------------------------------------------------------
describe("renderPPRShell(): byte-stable shells", () => {
  const holePage = async (): Promise<Node> => {
    await Bun.sleep(2);
    const name = state("x");
    return h(
      "div",
      null,
      h(
        "p",
        null,
        compute(() => name.value),
      ),
      h(Dynamic, { fallback: h("span", null, "Loading") as Node }, h("b", null, "Real") as Node),
      h(
        "p",
        null,
        compute(() => `${name.value}?`),
      ),
    ) as Node;
  };

  it("the same page's shell rendered twice, and twice at once: identical bytes", async () => {
    const first = await renderPPRShell(holePage);
    const second = await renderPPRShell(holePage);
    const [third, fourth] = await Promise.all([renderPPRShell(holePage), renderPPRShell(holePage)]);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(fourth).toBe(first);
  });

  it("the same page's holes rendered twice: identical bytes", async () => {
    const first = [...(await renderPPRHoles(holePage))];
    const second = [...(await renderPPRHoles(holePage))];
    expect(second).toEqual(first);
  });
});
