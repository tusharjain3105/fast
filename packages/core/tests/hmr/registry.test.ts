// PRD-46 criterion 1 — the dev-only instance registry.
//
// Hot replacement needs to find what is mounted. Fast components run once, so
// nothing in the framework currently records that a component produced a
// particular stretch of DOM, nor which signals it created. Without both, an
// edited module has nothing to swap and no values to carry across.
//
// The registry exists only under the dev flag. Production must not construct it.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { fireUnmountLifecycles } from "../../src/dom/events";
import { h } from "../../src/dom/h";
import {
  _resetHmrRegistry,
  _setHmrEnabled,
  getInstances,
  hmrRegistry,
} from "../../src/hmr/registry";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

beforeEach(() => {
  // isSSR defaults to true in this environment; reactivity is inert until it is
  // cleared, as the other DOM suites do.
  _setSSR(false);
  _setHmrEnabled(true);
  _resetHmrRegistry();
});

afterEach(() => {
  _setHmrEnabled(false);
  _resetHmrRegistry();
  _setSSR(true);
});

// The compiler supplies these ids. Tests set them by hand.
function withId<T extends (...args: never[]) => Node>(fn: T, id: string): T {
  (fn as unknown as { __fastId: string }).__fastId = id;
  return fn;
}

describe("instance registry", () => {
  it("records one instance per mount, with its signals in creation order", () => {
    const Counter = withId(function Counter() {
      const first = state(1);
      const second = state(2);
      return h("div", null, `${first.value}/${second.value}`);
    }, "mod#Counter");

    h(Counter, null);

    const instances = getInstances("mod#Counter");
    expect(instances).toHaveLength(1);
    expect(instances[0]!.signals).toHaveLength(2);
    expect(instances[0]!.signals[0]!.peek()).toBe(1);
    expect(instances[0]!.signals[1]!.peek()).toBe(2);
  });

  it("records the live signals, not copies", () => {
    // Carrying state across a swap means writing into the new instance's
    // signals. If the registry held snapshots, the write would go nowhere.
    const Label = withId(function Label() {
      const text = state("before");
      return h(
        "p",
        null,
        compute(() => text.value),
      );
    }, "mod#Label");

    const node = h(Label, null) as HTMLElement;
    const signal = getInstances("mod#Label")[0]!.signals[0]!;
    signal.value = "after";

    expect(node.textContent).toBe("after");
  });

  it("keeps two mounts of one component independent", () => {
    const Item = withId(function Item() {
      const n = state(0);
      return h(
        "li",
        null,
        compute(() => String(n.value)),
      );
    }, "mod#Item");

    h(Item, null);
    h(Item, null);

    const instances = getInstances("mod#Item");
    expect(instances).toHaveLength(2);
    expect(instances[0]!.signals[0]).not.toBe(instances[1]!.signals[0]);
  });

  it("removes only the unmounted instance", () => {
    const Row = withId(function Row() {
      state(0);
      return h("div", null, "row");
    }, "mod#Row");

    const first = h(Row, null) as HTMLElement;
    h(Row, null);
    expect(getInstances("mod#Row")).toHaveLength(2);

    document.body.appendChild(first);
    fireUnmountLifecycles(first);

    const left = getInstances("mod#Row");
    expect(left).toHaveLength(1);
    expect(left[0]!.nodes).not.toContain(first);
  });

  it("bounds a component that returns several sibling roots", () => {
    // Replacement has to know where an instance starts and ends. A component
    // returning three siblings has no single element to stand for it.
    //
    // Comment markers were the obvious answer and are the wrong one: they add
    // DOM, and the hydration path never runs this branch (h() returns the
    // component's result untouched while hydrating), so a hydrated component
    // would get no markers at all. Recording the nodes themselves costs nothing
    // and works identically either way.
    const Three = withId(function Three() {
      const frag = document.createDocumentFragment();
      frag.appendChild(h("span", null, "a"));
      frag.appendChild(h("span", null, "b"));
      frag.appendChild(h("span", null, "c"));
      return frag;
    }, "mod#Three");

    const host = document.createElement("div");
    host.appendChild(h(Three, null));

    const instance = getInstances("mod#Three")[0]!;
    expect(instance.nodes).toHaveLength(3);
    expect(instance.nodes.map((n) => n.textContent)).toEqual(["a", "b", "c"]);

    // The recorded nodes are the live ones, still in the document, contiguous,
    // so a replacement can find the range without a marker to anchor on.
    expect(instance.nodes[0]!.parentNode).toBe(host);
    expect(instance.nodes[2]!.parentNode).toBe(host);
    expect(instance.nodes[0]!.nextSibling).toBe(instance.nodes[1] as ChildNode);
    expect(instance.nodes[1]!.nextSibling).toBe(instance.nodes[2] as ChildNode);
  });

  it("records a single-element component as one node", () => {
    const One = withId(function One() {
      return h("div", null, "solo");
    }, "mod#One");
    const node = h(One, null);
    expect(getInstances("mod#One")[0]!.nodes).toEqual([node]);
  });
});

describe("the dev gate", () => {
  it("does not construct a registry when disabled", () => {
    // An empty map still costs a module-level allocation and, worse, invites a
    // future caller to populate it in production. Absent is the assertion.
    _setHmrEnabled(false);
    expect(hmrRegistry()).toBeUndefined();
  });

  it("records nothing while disabled", () => {
    _setHmrEnabled(false);
    const Quiet = withId(function Quiet() {
      state(0);
      return h("div", null, "quiet");
    }, "mod#Quiet");

    h(Quiet, null);
    expect(getInstances("mod#Quiet")).toEqual([]);
  });
});
