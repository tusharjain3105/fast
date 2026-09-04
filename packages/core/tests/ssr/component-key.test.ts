import { describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR, _setSSRStringMode } from "../../src/reactivity/env";

/**
 * `key` on a component, in SSR output.
 *
 * <For> rebuilds its key-to-node map during hydration by reading data-fast-key
 * off the server DOM. h() emitted that attribute only for intrinsic elements:
 * a component was called and its HTML returned before the attribute loop ever
 * ran, so `<Row key={item.id} />` produced markup with no key at all.
 *
 * Nothing failed loudly. The client had keys (h() records them in a WeakMap for
 * component results) while the server DOM had none, so reconciliation could not
 * match a row to its server node and re-inserted it: one riff rendered twice.
 */

function ssr(fn: () => unknown): string {
  _setSSR(true);
  _setSSRStringMode(true);
  try {
    return String(fn());
  } finally {
    _setSSRStringMode(false);
    _setSSR(typeof globalThis.document === "undefined");
  }
}

function Row(props: { label: string }): Node {
  return h("article", { className: "row" }, props.label) as unknown as Node;
}

describe("key on a component in SSR", () => {
  it("emits data-fast-key on the component's root element", () => {
    const html = ssr(() => h(Row, { key: "r1", label: "one" }));
    expect(html).toContain('data-fast-key="r1"');
    expect(html).toContain("one");
  });

  it("emits the key for a numeric value", () => {
    expect(ssr(() => h(Row, { key: 42, label: "x" }))).toContain('data-fast-key="42"');
  });

  it("escapes a key containing quotes", () => {
    const html = ssr(() => h(Row, { key: 'a"b', label: "x" }));
    expect(html).toContain("data-fast-key=");
    expect(html).not.toContain('data-fast-key="a"b"');
  });

  it("leaves markup unchanged when no key is given", () => {
    expect(ssr(() => h(Row, { label: "one" }))).not.toContain("data-fast-key");
  });

  it("does not pass key through as a prop the component sees", () => {
    let seen: unknown = "unset";
    function Probe(props: Record<string, unknown>): Node {
      seen = props.key;
      return h("div", {}, "x") as unknown as Node;
    }
    ssr(() => h(Probe, { key: "k" }));
    // `key` is a framework concern, not data. A component that spreads its
    // props onto an element must not emit key="k" into the HTML.
    expect(seen).toBe("k");
  });

  it("still emits the key for an intrinsic element", () => {
    // The existing behaviour, unchanged.
    expect(ssr(() => h("li", { key: "e1" }, "x"))).toContain('data-fast-key="e1"');
  });

  it("keys the root even when a descendant is already keyed", () => {
    // A row component almost always renders its own <For> inside, so its
    // subtree is full of data-fast-key attributes. Checking the whole string
    // for one made the outer key silently do nothing, which is the case the
    // feed actually hit.
    function RowWithList(props: { label: string }): Node {
      return h(
        "article",
        { className: "row" },
        props.label,
        h("span", { key: "inner-a" }, "a"),
        h("span", { key: "inner-b" }, "b"),
      ) as unknown as Node;
    }
    const html = ssr(() => h(RowWithList, { key: "outer", label: "x" }));
    expect(html).toContain('<article data-fast-key="outer"');
    expect(html.match(/data-fast-key=/g)?.length).toBe(3);
  });

  it("unwraps a reactive key the compiler produced", () => {
    // Every non-literal JSX attribute is compiled to compute(() => expr), so
    // key={riff.id} arrives as a signal. Stringifying it directly writes
    // "[object Object]" into the markup and every row shares one key.
    const html = ssr(() => h(Row, { key: compute(() => 7), label: "x" }));
    expect(html).toContain('data-fast-key="7"');
    expect(html).not.toContain("object Object");
  });

  it("does not add a second key when the component already emitted one", () => {
    function Keyed(): Node {
      return h("div", { key: "inner" }, "x") as unknown as Node;
    }
    const html = ssr(() => h(Keyed, { key: "outer" }));
    expect(html.match(/data-fast-key=/g)?.length).toBe(1);
  });

  it("leaves output alone when the component returns no element", () => {
    function TextOnly(): Node {
      return "just text" as unknown as Node;
    }
    expect(ssr(() => h(TextOnly, { key: "k" }))).toBe("just text");
  });

  it("leaves output alone when the component returns several roots", () => {
    // No single element to key, so there is nothing correct to do; the row
    // simply does not participate in keyed adoption.
    function Two(): Node {
      return `${h("div", {}, "a")}${h("div", {}, "b")}` as unknown as Node;
    }
    const html = ssr(() => h(Two, { key: "k" }));
    expect(html.match(/data-fast-key=/g) ?? []).toHaveLength(0);
  });

  it("keys each row of a list independently", () => {
    const html = ssr(() =>
      h("ul", {}, ...["a", "b", "c"].map((label) => h(Row, { key: label, label }))),
    );
    expect(html.match(/data-fast-key="[abc]"/g)).toEqual([
      'data-fast-key="a"',
      'data-fast-key="b"',
      'data-fast-key="c"',
    ]);
  });
});
