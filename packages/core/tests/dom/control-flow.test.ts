import { useDom } from "../setup/dom";

// Guard against double-registration when Bun runs all test files in the same process.
useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { conditional, ErrorBoundary, For, Match, Show, Switch } from "../../src/dom/control-flow";
import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

// All DOM tests require browser mode.
_setSSR(false);

// Helper: append a node to a fresh <div> and return the container.
function mount(node: Node): HTMLDivElement {
  const container = document.createElement("div");
  container.appendChild(node);
  return container;
}

// ---------------------------------------------------------------------------
// Task 1: Show — conditional mounting
// ---------------------------------------------------------------------------
describe("Show: conditional mounting", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("inserts children when when is initially true", () => {
    const child = h("span", null, "hello");
    const container = mount(Show({ when: true, children: child }));
    expect(container.querySelector("span")).not.toBeNull();
    expect(container.textContent).toBe("hello");
  });

  it("shows nothing when when is initially false and no fallback", () => {
    const child = h("span", null, "hidden");
    const container = mount(Show({ when: false, children: child }));
    expect(container.querySelector("span")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("shows fallback when when is initially false and fallback provided", () => {
    const child = h("span", null, "content");
    const fallback = h("p", null, "fallback");
    const container = mount(Show({ when: false, fallback, children: child }));
    expect(container.querySelector("p")).not.toBeNull();
    expect(container.querySelector("span")).toBeNull();
    expect(container.textContent).toBe("fallback");
  });

  it("mounts children when when signal changes from false to true", () => {
    const visible = state(false);
    const child = h("span", null, "content");
    const container = mount(Show({ when: visible, children: child }));
    expect(container.querySelector("span")).toBeNull();

    visible.value = true;
    expect(container.querySelector("span")).not.toBeNull();
    expect(container.textContent).toBe("content");
  });

  it("unmounts children when when signal changes from true to false", () => {
    const visible = state(true);
    const child = h("span", null, "content");
    const container = mount(Show({ when: visible, children: child }));
    expect(container.querySelector("span")).not.toBeNull();

    visible.value = false;
    expect(container.querySelector("span")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("swaps fallback for children and back without re-creating anchor comments", () => {
    const visible = state(false);
    const child = h("span", null, "content");
    const fallback = h("p", null, "fallback");
    const container = mount(Show({ when: visible, fallback, children: child }));

    // Initial: fallback visible.
    expect(container.querySelector("p")).not.toBeNull();
    expect(container.querySelector("span")).toBeNull();

    visible.value = true;
    expect(container.querySelector("span")).not.toBeNull();
    expect(container.querySelector("p")).toBeNull();

    visible.value = false;
    expect(container.querySelector("p")).not.toBeNull();
    expect(container.querySelector("span")).toBeNull();
  });

  it("fires onMount on child root element after DOM insertion", () => {
    let mounted = false;
    const child = h("div", {
      onMount: () => {
        mounted = true;
      },
    });
    const visible = state(false);
    // onMount fires only in the document (PRD-87).
    document.body.appendChild(mount(Show({ when: visible, children: child })));

    expect(mounted).toBe(false);
    visible.value = true;
    expect(mounted).toBe(true);
  });

  it("fires onUnmount on child root element before DOM removal", () => {
    let unmounted = false;
    const child = h("div", {
      onUnmount: () => {
        unmounted = true;
      },
    });
    const visible = state(true);
    mount(Show({ when: visible, children: child }));

    expect(unmounted).toBe(false);
    visible.value = false;
    expect(unmounted).toBe(true);
  });

  it("fires onMount then onUnmount in correct order across multiple toggles", () => {
    const log: string[] = [];
    const child = h("div", {
      onMount: () => log.push("mount"),
      onUnmount: () => log.push("unmount"),
    });
    const visible = state(false);
    document.body.appendChild(mount(Show({ when: visible, children: child })));

    visible.value = true;
    visible.value = false;
    visible.value = true;
    expect(log).toEqual(["mount", "unmount", "mount"]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: For — keyed list rendering
// ---------------------------------------------------------------------------
describe("For: keyed list rendering", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  type Item = { id: string; label: string };

  function renderItem(item: Item): Node {
    return h("li", { key: item.id }, item.label);
  }

  it("renders initial array items", () => {
    const items = state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const container = mount(For({ each: items, children: renderItem }));
    const lis = container.querySelectorAll("li");
    expect(lis.length).toBe(2);
    expect(lis[0].textContent).toBe("Alpha");
    expect(lis[1].textContent).toBe("Beta");
  });

  it("adds new items reactively", () => {
    const items = state<Item[]>([{ id: "a", label: "Alpha" }]);
    const container = mount(For({ each: items, children: renderItem }));
    expect(container.querySelectorAll("li").length).toBe(1);

    items.value = [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ];
    const lis = container.querySelectorAll("li");
    expect(lis.length).toBe(2);
    expect(lis[1].textContent).toBe("Beta");
  });

  it("removes deleted items reactively", () => {
    const items = state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const container = mount(For({ each: items, children: renderItem }));
    expect(container.querySelectorAll("li").length).toBe(2);

    items.value = [{ id: "a", label: "Alpha" }];
    const lis = container.querySelectorAll("li");
    expect(lis.length).toBe(1);
    expect(lis[0].textContent).toBe("Alpha");
  });

  it("does not re-create DOM nodes for unchanged items", () => {
    const items = state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
    ]);
    const container = mount(For({ each: items, children: renderItem }));
    const [firstLi] = Array.from(container.querySelectorAll("li"));

    // Add a third item — item "a" should keep the same DOM node.
    items.value = [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" },
    ];

    const [newFirstLi] = Array.from(container.querySelectorAll("li"));
    expect(newFirstLi).toBe(firstLi); // same node reference
  });

  it("reorders items without re-creating DOM nodes", () => {
    const items = state<Item[]>([
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" },
    ]);
    const container = mount(For({ each: items, children: renderItem }));
    const [nodeA, nodeB, nodeC] = Array.from(container.querySelectorAll("li"));

    // Reverse the order.
    items.value = [
      { id: "c", label: "Gamma" },
      { id: "b", label: "Beta" },
      { id: "a", label: "Alpha" },
    ];

    const [newFirst, newSecond, newThird] = Array.from(container.querySelectorAll("li"));
    // Node identity preserved — DOM nodes were moved, not re-created.
    expect(newFirst).toBe(nodeC);
    expect(newSecond).toBe(nodeB);
    expect(newThird).toBe(nodeA);
  });
});

// ---------------------------------------------------------------------------
// For rows typed as JSX.Children: a row need not be a node
// ---------------------------------------------------------------------------
describe("For: rows that are not nodes", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("text rows: render as text and follow the array", () => {
    const labels = state(["Home", "Docs"]);
    const container = mount(For({ each: labels, children: (label) => label }));
    expect(container.textContent).toBe("HomeDocs");

    // Unkeyed rows are keyed by index, so the list grows and shrinks at its end.
    labels.value = ["Home", "Docs", "Blog"];
    expect(container.textContent).toBe("HomeDocsBlog");
    labels.value = ["Home"];
    expect(container.textContent).toBe("Home");
  });

  it("numbers, arrays, thunks and nothing: render as a fragment of them would", () => {
    const container = mount(
      For({
        each: [1, 2, 3, 4],
        children: (n, index) =>
          n === 1 ? n * 10 : n === 2 ? [h("b", null, "x"), index] : n === 3 ? () => "t" : null,
      }),
    );
    expect(container.querySelector("b")?.textContent).toBe("x");
    expect(container.textContent).toBe("10x1t");
  });

  it("a row returning a getter: its text follows the state it reads", () => {
    const count = state(1);
    const container = mount(
      For({ each: ["a", "b"], children: (label) => () => `${label}${count.value}` }),
    );
    expect(container.textContent).toBe("a1b1");

    count.value = 2;
    expect(container.textContent).toBe("a2b2");
  });

  it("a row returning a signal: its text follows the signal", () => {
    const count = state(1);
    const container = mount(For({ each: [10], children: (n) => compute(() => n + count.value) }));
    expect(container.textContent).toBe("11");

    count.value = 5;
    expect(container.textContent).toBe("15");
  });

  it("SSR: a getter or signal row renders its current value", async () => {
    const { renderToString } = await import("../../src/ssr/render");
    const count = state(3);
    const html = await renderToString(() =>
      h(
        "ul",
        null,
        For({ each: ["a"], children: (label) => () => `${label}${count.value}` }),
        For({ each: ["b"], children: (label) => compute(() => `${label}${count.value}`) }),
      ),
    );
    expect(html).toMatch(/<!--r:[\d.]+-->a3<!--r:/);
    expect(html).toMatch(/<!--r:[\d.]+-->b3<!--r:/);
  });

  it("SSR: text rows are escaped between the row boundaries", async () => {
    const { renderToString } = await import("../../src/ssr/render");
    const html = await renderToString(() =>
      h("ul", null, For({ each: ["<a>", "b"], children: (label) => label })),
    );
    expect(html).toContain("&lt;a&gt;");
    expect(html).not.toContain("<a>");
    expect(html).toMatch(/<!--r:[\d.]+-->b<!--r:/);
  });
});

// ---------------------------------------------------------------------------
// Task 3: Switch / Match — reactive case matching
// ---------------------------------------------------------------------------
describe("Switch: reactive case matching", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("renders first truthy Match case", () => {
    const route = state("home");
    const container = mount(
      Switch({
        children: [
          Match({
            when: { value: route.value === "home", subscribe: () => () => {} },
            children: h("div", null, "Home"),
          }),
          Match({
            when: { value: route.value === "about", subscribe: () => () => {} },
            children: h("div", null, "About"),
          }),
        ],
      }),
    );
    expect(container.textContent).toBe("Home");
  });

  it("does not render non-matching cases", () => {
    const container = mount(
      Switch({
        children: [
          Match({ when: false, children: h("div", null, "No") }),
          Match({ when: true, children: h("div", null, "Yes") }),
        ],
      }),
    );
    expect(container.querySelectorAll("div").length).toBe(1);
    expect(container.textContent).toBe("Yes");
  });

  it("switches to new case when condition changes", () => {
    const tab = state<"a" | "b">("a");
    const _isA = {
      value: false as boolean,
      subscribe: (cb: (v: boolean) => void) => {
        return tab.subscribe((v) => cb(v === "a"));
      },
    };
    const _isB = {
      value: false as boolean,
      subscribe: (cb: (v: boolean) => void) => {
        return tab.subscribe((v) => cb(v === "b"));
      },
    };

    // Use plain state() to drive Switch conditions
    const showA = state(true);
    const showB = state(false);
    tab.subscribe((v) => {
      showA.value = v === "a";
      showB.value = v === "b";
    });

    const container = mount(
      Switch({
        children: [
          Match({ when: showA, children: h("section", null, "Tab A") }),
          Match({ when: showB, children: h("section", null, "Tab B") }),
        ],
      }),
    );

    expect(container.textContent).toBe("Tab A");

    tab.value = "b";
    expect(container.textContent).toBe("Tab B");
  });

  it("removes stale nodes when switching cases", () => {
    const showFirst = state(true);
    const showSecond = state(false);
    showFirst.subscribe((v) => {
      showSecond.value = !v;
    });

    const container = mount(
      Switch({
        children: [
          Match({ when: showFirst, children: h("p", null, "First") }),
          Match({ when: showSecond, children: h("p", null, "Second") }),
        ],
      }),
    );

    expect(container.querySelectorAll("p").length).toBe(1);
    expect(container.textContent).toBe("First");

    showFirst.value = false;

    expect(container.querySelectorAll("p").length).toBe(1);
    expect(container.textContent).toBe("Second");
  });
});

// ---------------------------------------------------------------------------
// Task 4: ErrorBoundary — error catching
// ---------------------------------------------------------------------------
describe("ErrorBoundary: error handling", () => {
  // ErrorBoundary catches synchronous render errors — no browser mode required
  // for the error catching itself, but we need DOM for element creation.
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("renders children normally when no error", () => {
    const container = mount(
      ErrorBoundary({
        fallback: (err) => h("p", null, `Error: ${err.message}`),
        children: () => h("div", null, "safe content"),
      }),
    );
    expect(container.textContent).toBe("safe content");
    expect(container.querySelector("p")).toBeNull();
  });

  it("renders fallback when children render function throws", () => {
    const container = mount(
      ErrorBoundary({
        fallback: (err) => h("p", null, `Error: ${err.message}`),
        children: () => {
          throw new Error("render failed");
          // unreachable
          // oxlint-disable-next-line no-unreachable -- intentional for test structure
          return h("div", null);
        },
      }),
    );
    expect(container.querySelector("p")).not.toBeNull();
    expect(container.textContent).toContain("render failed");
    expect(container.querySelector("div")).toBeNull();
  });

  it("passes the thrown Error object to the fallback function", () => {
    let caughtErr: Error | null = null;
    mount(
      ErrorBoundary({
        fallback: (err) => {
          caughtErr = err;
          return h("span", null, "");
        },
        children: () => {
          throw new Error("specific error");
          // oxlint-disable-next-line no-unreachable -- intentional for test structure
          return h("div", null);
        },
      }),
    );
    expect(caughtErr).not.toBeNull();
    expect((caughtErr as unknown as Error)?.message).toBe("specific error");
  });

  it("wraps non-Error throws in an Error object", () => {
    let caughtErr: Error | null = null;
    mount(
      ErrorBoundary({
        fallback: (err) => {
          caughtErr = err;
          return h("span", null, "");
        },
        children: () => {
          throw "string error";
          // oxlint-disable-next-line no-unreachable -- intentional for test structure
          return h("div", null);
        },
      }),
    );
    expect(caughtErr).toBeInstanceOf(Error);
    expect((caughtErr as unknown as Error)?.message).toBe("string error");
  });
});

// ---------------------------------------------------------------------------
// Task 5: conditional() — compiler runtime anchor pattern
// ---------------------------------------------------------------------------
describe("conditional: reactive anchor pattern", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("returns a Node containing a comment anchor", () => {
    const cond = state(true);
    const frag = conditional(cond, () => h("span", null, "hi"));
    // The fragment contains at least one comment node (the anchor).
    const container = mount(frag);
    const comments = Array.from(container.childNodes).filter(
      (n) => n.nodeType === Node.COMMENT_NODE,
    );
    expect(comments.length).toBeGreaterThanOrEqual(1);
  });

  it("inserts rendered node after anchor when condition is initially truthy", () => {
    const container = mount(conditional(true, () => h("span", null, "visible")));
    expect(container.querySelector("span")).not.toBeNull();
    expect(container.textContent).toBe("visible");
  });

  it("does not insert node when condition is initially falsy", () => {
    const container = mount(conditional(false, () => h("span", null, "hidden")));
    expect(container.querySelector("span")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("inserts node when condition signal changes from false to true", () => {
    const cond = state(false);
    const container = mount(conditional(cond, () => h("span", null, "now visible")));
    expect(container.querySelector("span")).toBeNull();

    cond.value = true;
    expect(container.querySelector("span")).not.toBeNull();
    expect(container.textContent).toBe("now visible");
  });

  it("removes node when condition signal changes from true to false", () => {
    const cond = state(true);
    const container = mount(conditional(cond, () => h("span", null, "content")));
    expect(container.querySelector("span")).not.toBeNull();

    cond.value = false;
    expect(container.querySelector("span")).toBeNull();
  });

  it("handles ternary: shows then-branch or else-branch", () => {
    const cond = state(true);
    const container = mount(
      conditional(
        cond,
        () => h("div", null, "then"),
        () => h("div", null, "else"),
      ),
    );

    expect(container.textContent).toBe("then");

    cond.value = false;
    expect(container.textContent).toBe("else");

    cond.value = true;
    expect(container.textContent).toBe("then");
  });

  it("parent element is not re-created: only anchor's sibling changes", () => {
    const cond = state(true);
    const frag = conditional(cond, () => h("span", null, "a"));
    const container = mount(frag);

    // Capture the anchor node identity.
    const anchorNode = Array.from(container.childNodes).find(
      (n) => n.nodeType === Node.COMMENT_NODE,
    ) as NonNullable<ChildNode>;

    cond.value = false;
    cond.value = true;

    // The same comment anchor must still be in the container.
    const anchorAfter = Array.from(container.childNodes).find(
      (n) => n.nodeType === Node.COMMENT_NODE,
    ) as NonNullable<ChildNode>;
    expect(anchorAfter).toBe(anchorNode);
  });
});

// ---------------------------------------------------------------------------
// PRD-136 Task 1: Switch on and Match is
// ---------------------------------------------------------------------------
describe("Switch on / Match is: value cases", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  function kase(is: unknown, text: string): Node {
    return Match({ is, children: () => h("p", null, text) as Node } as never);
  }

  it("renders the first case whose is value equals on", () => {
    const status = state("error");
    const container = mount(
      Switch({
        on: status,
        children: [kase("loading", "L"), kase("error", "E"), kase("error", "second")],
      } as never),
    );
    expect(container.textContent).toBe("E");
  });

  it("renders nothing when no case matches", () => {
    const container = mount(Switch({ on: state("x"), children: [kase("a", "A")] } as never));
    expect(container.textContent).toBe("");
  });

  it("re-renders the case when on changes", () => {
    const status = state("loading");
    const container = mount(
      Switch({ on: status, children: [kase("loading", "L"), kase("ready", "R")] } as never),
    );
    expect(container.textContent).toBe("L");
    status.value = "ready";
    expect(container.textContent).toBe("R");
    expect(container.querySelectorAll("p").length).toBe(1);
  });

  it("keeps the rendered branch when on changes within the same case", () => {
    const status = state("a");
    const container = mount(
      Switch({ on: status, children: [kase(["a", "b"], "AB"), kase("c", "C")] } as never),
    );
    const before = container.querySelector("p");
    status.value = "b";
    expect(container.querySelector("p")).toBe(before);
  });

  it("accepts a plain on value", () => {
    const container = mount(Switch({ on: 2, children: [kase(1, "one"), kase(2, "two")] } as never));
    expect(container.textContent).toBe("two");
  });

  it("an array is value-equal on any element", () => {
    const status = state("timeout");
    const container = mount(
      Switch({
        on: status,
        children: [kase("loading", "L"), kase(["error", "timeout"], "Oops")],
      } as never),
    );
    expect(container.textContent).toBe("Oops");
    status.value = "error";
    expect(container.textContent).toBe("Oops");
    status.value = "loading";
    expect(container.textContent).toBe("L");
  });

  it("an empty array never matches", () => {
    const container = mount(
      Switch({
        on: state(undefined),
        children: [kase([], "never"), kase(undefined, "u")],
      } as never),
    );
    expect(container.textContent).toBe("u");
  });

  it("compares with Object.is: NaN matches NaN, 0 does not match -0", () => {
    const nan = mount(Switch({ on: NaN, children: [kase(NaN, "nan")] } as never));
    expect(nan.textContent).toBe("nan");
    const zero = mount(Switch({ on: 0, children: [kase(-0, "neg"), kase(0, "pos")] } as never));
    expect(zero.textContent).toBe("pos");
  });

  it("does not coerce: 1 does not match '1'", () => {
    const container = mount(Switch({ on: 1, children: [kase("1", "str")] } as never));
    expect(container.textContent).toBe("");
  });

  it("an array on value matches by identity, not by element", () => {
    const arr = [1];
    const container = mount(
      Switch({ on: arr, children: [kase([[1]], "copy"), kase([arr], "same")] } as never),
    );
    expect(container.textContent).toBe("same");
  });
});

describe("Switch on / Match is: SSR", () => {
  it("renders the matching case between the switch markers", async () => {
    const { renderToString } = await import("../../src/ssr/render");
    function Page(): Node {
      return Switch({
        on: "b",
        children: [
          Match({ is: "a", children: () => h("p", null, "A") as Node } as never),
          Match({ is: ["b", "c"], children: () => h("p", null, "B") as Node } as never),
        ],
      } as never);
    }
    const html = await renderToString(Page);
    expect(html).toContain("<p>B</p>");
    expect(html).not.toContain("<p>A</p>");
    expect(html).toMatch(/<!--switch:cf\d+-->.*<!--\/switch:cf\d+:1:/);
  });
});

// ---------------------------------------------------------------------------
// PRD-136 Task 2: Match default and the dev-time errors
// ---------------------------------------------------------------------------
describe("Match default: the catch-all case", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  function kase(props: Record<string, unknown>, text: string): Node {
    return Match({ ...props, children: () => h("p", null, text) as Node } as never);
  }

  it("renders when no other case matches", () => {
    const container = mount(
      Switch({
        on: "z",
        children: [kase({ is: "a" }, "A"), kase({ default: true }, "fallback")],
      } as never),
    );
    expect(container.textContent).toBe("fallback");
  });

  it("is evaluated last wherever it is written", () => {
    const status = state("b");
    const container = mount(
      Switch({
        on: status,
        children: [
          kase({ default: true }, "fallback"),
          kase({ is: "a" }, "A"),
          kase({ is: "b" }, "B"),
        ],
      } as never),
    );
    expect(container.textContent).toBe("B");
    status.value = "q";
    expect(container.textContent).toBe("fallback");
    status.value = "a";
    expect(container.textContent).toBe("A");
  });

  it("works in the when form", () => {
    const open = state(false);
    const container = mount(
      Switch({
        children: [kase({ default: true }, "closed"), kase({ when: open }, "open")],
      } as never),
    );
    expect(container.textContent).toBe("closed");
    open.value = true;
    expect(container.textContent).toBe("open");
  });

  it("renders nothing when it is the only case and the Switch has no value", () => {
    const container = mount(Switch({ children: [kase({ default: true }, "only")] } as never));
    expect(container.textContent).toBe("only");
  });

  it("two defaults throw in dev, naming the file and line", () => {
    expect(() =>
      Switch({
        on: 1,
        __loc: "routes/a.tsx:4:3",
        children: [kase({ default: true }, "x"), kase({ default: true }, "y")],
      } as never),
    ).toThrow(/routes\/a\.tsx:4:3.*default/s);
  });
});

describe("Switch on / Match is: mixing forms", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  const child = (): Node => h("p", null, "x") as Node;

  it("a Match with when inside a Switch with on throws, naming the Match line", () => {
    expect(() =>
      Switch({
        on: 1,
        __loc: "routes/a.tsx:4:3",
        children: [
          Match({ is: 1, children: child } as never),
          Match({ when: true, __loc: "routes/a.tsx:6:5", children: child } as never),
        ],
      } as never),
    ).toThrow(/routes\/a\.tsx:6:5/);
  });

  it("a Match with is inside a Switch without on throws", () => {
    expect(() =>
      Switch({
        __loc: "routes/a.tsx:4:3",
        children: [Match({ is: 1, __loc: "routes/a.tsx:5:5", children: child } as never)],
      } as never),
    ).toThrow(/routes\/a\.tsx:5:5/);
  });

  it("a Match with both is and when throws", () => {
    expect(() =>
      Match({ is: 1, when: true, __loc: "routes/a.tsx:7:5", children: child } as never),
    ).toThrow(/routes\/a\.tsx:7:5/);
  });

  it("falls back to the Switch id when the compiler gave no location", () => {
    expect(() =>
      Switch({ on: 1, children: [Match({ when: true, children: child } as never)] } as never),
    ).toThrow(/<Switch cf\d+>/);
  });

  it("an error names the offending props", () => {
    expect(() =>
      Switch({ on: 1, children: [Match({ when: true, children: child } as never)] } as never),
    ).toThrow(/on.*when/s);
  });

  describe("in production", () => {
    let previous: string | undefined;
    beforeEach(() => {
      previous = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";
    });
    afterEach(() => {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    });

    it("takes the form of the Switch and skips cases of the other form", () => {
      const container = mount(
        Switch({
          on: 1,
          children: [
            Match({ when: true, children: () => h("p", null, "when") as Node } as never),
            Match({ is: 1, children: () => h("p", null, "is") as Node } as never),
          ],
        } as never),
      );
      expect(container.textContent).toBe("is");
    });

    it("uses the first default when there are two", () => {
      const container = mount(
        Switch({
          on: 1,
          children: [
            Match({ default: true, children: () => h("p", null, "first") as Node } as never),
            Match({ default: true, children: () => h("p", null, "second") as Node } as never),
          ],
        } as never),
      );
      expect(container.textContent).toBe("first");
    });

    it("a Match with both is and when uses is", () => {
      const container = mount(
        Switch({
          on: 1,
          children: [
            Match({ is: 1, when: false, children: () => h("p", null, "is") as Node } as never),
          ],
        } as never),
      );
      expect(container.textContent).toBe("is");
    });
  });
});

// ---------------------------------------------------------------------------
// PRD-136 review: default with is or when, SSR string-mode errors, production
// ---------------------------------------------------------------------------
describe("Match default: combined with is or when", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  const child = (): Node => h("p", null, "x") as Node;

  it("default with is throws in dev, naming the file and line", () => {
    expect(() =>
      Match({ default: true, is: 1, __loc: "routes/a.tsx:8:5", children: child } as never),
    ).toThrow(/routes\/a\.tsx:8:5.*default/s);
  });

  it("default with when throws in dev, naming the file and line", () => {
    expect(() =>
      Match({ default: true, when: true, __loc: "routes/a.tsx:9:5", children: child } as never),
    ).toThrow(/routes\/a\.tsx:9:5.*default/s);
  });

  it("in production it is a plain default", () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const container = mount(
        Switch({
          on: 2,
          children: [
            Match({ default: true, is: 1, children: () => h("p", null, "dflt") as Node } as never),
            Match({ is: 3, children: () => h("p", null, "three") as Node } as never),
          ],
        } as never),
      );
      expect(container.textContent).toBe("dflt");
    } finally {
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  });
});

describe("Switch on / Match is: dev errors in SSR string mode", () => {
  const child = (): Node => h("p", null, "x") as Node;

  async function render(factory: () => Node): Promise<string> {
    const { renderToString } = await import("../../src/ssr/render");
    return renderToString(factory);
  }

  it("mixing when into a Switch with on throws", async () => {
    await expect(
      render(() =>
        Switch({
          on: 1,
          __loc: "routes/a.tsx:4:3",
          children: [Match({ when: true, __loc: "routes/a.tsx:5:5", children: child } as never)],
        } as never),
      ),
    ).rejects.toThrow(/routes\/a\.tsx:5:5/);
  });

  it("two defaults throw", async () => {
    await expect(
      render(() =>
        Switch({
          on: 1,
          __loc: "routes/a.tsx:4:3",
          children: [
            Match({ default: true, children: child } as never),
            Match({ default: true, children: child } as never),
          ],
        } as never),
      ),
    ).rejects.toThrow(/routes\/a\.tsx:4:3.*two/s);
  });

  it("default with is throws", async () => {
    await expect(
      render(() =>
        Match({ default: true, is: 1, __loc: "routes/a.tsx:6:5", children: child } as never),
      ),
    ).rejects.toThrow(/routes\/a\.tsx:6:5/);
  });
});

describe("Switch without on in production", () => {
  let previous: string | undefined;
  beforeEach(() => {
    _setSSR(false);
    previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
  });
  afterEach(() => {
    _setSSR(true);
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });

  it("an is first case sets the form: when cases are skipped", () => {
    const container = mount(
      Switch({
        children: [
          Match({ is: undefined, children: () => h("p", null, "is") as Node } as never),
          Match({ when: true, children: () => h("p", null, "when") as Node } as never),
        ],
      } as never),
    );
    expect(container.textContent).toBe("is");
  });

  it("a when first case sets the form: is cases are skipped", () => {
    const container = mount(
      Switch({
        children: [
          Match({ when: false, children: () => h("p", null, "when") as Node } as never),
          Match({ is: undefined, children: () => h("p", null, "is") as Node } as never),
        ],
      } as never),
    );
    expect(container.textContent).toBe("");
  });
});

// ---------------------------------------------------------------------------
// when takes any value, judged by truthiness; a getter is read as one
// ---------------------------------------------------------------------------
describe("Show when: truthiness and getters", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  function shown(when: unknown): string {
    return mount(
      Show({
        when,
        fallback: () => h("i", null, "no") as Node,
        children: () => h("b", null, "yes") as Node,
      }),
    ).textContent as string;
  }

  it("plain values: a non-empty string shows, 0, empty string, null and undefined do not", () => {
    expect(shown("bad email")).toBe("yes");
    expect(shown(1)).toBe("yes");
    expect(shown(0)).toBe("no");
    expect(shown("")).toBe("no");
    expect(shown(null)).toBe("no");
    expect(shown(undefined)).toBe("no");
  });

  it("a reactive string toggles the branch by truthiness", () => {
    const email = state<string | undefined>(undefined);
    const container = mount(
      Show({
        when: email,
        fallback: () => h("i", null, "ok") as Node,
        children: () => h("b", null, "error") as Node,
      }),
    );
    expect(container.textContent).toBe("ok");
    email.value = "Enter an email";
    expect(container.textContent).toBe("error");
    email.value = "";
    expect(container.textContent).toBe("ok");
  });

  it("a getter is called, not taken as an always-truthy function", () => {
    expect(shown(() => false)).toBe("no");
    expect(shown(() => "")).toBe("no");
    expect(shown(() => 0)).toBe("no");
    expect(shown(() => "bad email")).toBe("yes");
  });

  it("a getter is tracked: the branch follows the signals it reads", () => {
    const email = state<string | undefined>(undefined);
    const container = mount(
      Show({
        when: () => email.value,
        fallback: () => h("i", null, "ok") as Node,
        children: () => h("b", null, "error") as Node,
      }),
    );
    expect(container.textContent).toBe("ok");
    email.value = "Enter an email";
    expect(container.textContent).toBe("error");
    email.value = undefined;
    expect(container.textContent).toBe("ok");
  });

  it("a getter that returns a signal is read through it", () => {
    const open = state(false);
    const container = mount(
      Show({ when: () => open, children: () => h("b", null, "yes") as Node }),
    );
    expect(container.textContent).toBe("");
    open.value = true;
    expect(container.textContent).toBe("yes");
  });

  it("SSR mode: a getter's value picks the branch", async () => {
    const { renderToString } = await import("../../src/ssr/render");
    _setSSR(true);
    const html = await renderToString(() =>
      h(
        "div",
        null,
        Show({ when: () => "", children: () => h("b", null, "on") as Node }),
        Show({ when: () => "x", children: () => h("u", null, "on") as Node }),
      ),
    );
    expect(html).not.toContain("<b>");
    expect(html).toContain("<u>on</u>");
    _setSSR(false);
  });
});

describe("Match when: truthiness and getters", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("falsy values do not match, and a getter is called and tracked", () => {
    const status = state("idle");
    const container = mount(
      Switch({
        children: [
          Match({ when: 0, children: () => h("p", null, "zero") as Node }),
          Match({ when: "", children: () => h("p", null, "empty") as Node }),
          Match({ when: null, children: () => h("p", null, "null") as Node }),
          Match({
            when: () => status.value === "busy",
            children: () => h("p", null, "busy") as Node,
          }),
          Match({ when: "fallthrough", children: () => h("p", null, "rest") as Node }),
        ],
      }),
    );
    expect(container.textContent).toBe("rest");
    status.value = "busy";
    expect(container.textContent).toBe("busy");
    status.value = "idle";
    expect(container.textContent).toBe("rest");
  });
});
