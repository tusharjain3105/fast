import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { For, Fragment, h, Match, Show, state, Switch } from "@fast/core";

import { mountApp } from "../../src/client";
import { fireMountLifecycles } from "../../src/dom/events";
import { _setSSR } from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

interface Item {
  id: number;
}

let calls: string[] = [];

function tracked(tag: string, name: string, ...children: (Node | string)[]): Node {
  return h(
    tag,
    {
      onMount: () => calls.push(`mount:${name}`),
      onUnmount: () => calls.push(`unmount:${name}`),
    },
    ...children,
  ) as Node;
}

// Every row has two elements, so a test can tell "the row" from "its root".
function ElementRow({ item }: { item: Item }): Node {
  return h(
    "li",
    {
      onMount: () => calls.push(`mount:li${item.id}`),
      onUnmount: () => calls.push(`unmount:li${item.id}`),
    },
    tracked("span", `span${item.id}`, String(item.id)),
  ) as Node;
}

function FragmentRow({ item }: { item: Item }): Node {
  return Fragment({
    children: [tracked("dt", `dt${item.id}`, "term"), " ", tracked("dd", `dd${item.id}`, "def")],
  });
}

function ShowRow({ item }: { item: Item }): Node {
  return Show({
    when: state(true),
    children: () => tracked("p", `p${item.id}`, tracked("b", `b${item.id}`, "x")),
  });
}

function NestedForRow({ item }: { item: Item }): Node {
  return For({
    each: state([1, 2]),
    children: (n: number) => tracked("i", `i${item.id}.${n}`, String(n)),
  });
}

type RowKind = (props: { item: Item }) => Node;

const rowKinds: [string, RowKind, (id: number) => string[]][] = [
  ["element row", ElementRow, (id) => [`span${id}`, `li${id}`]],
  ["fragment row", FragmentRow, (id) => [`dt${id}`, `dd${id}`]],
  ["Show-root row", ShowRow, (id) => [`b${id}`, `p${id}`]],
  ["nested For row", NestedForRow, (id) => [`i${id}.1`, `i${id}.2`]],
];

function list(kind: RowKind, items: ReturnType<typeof state<Item[]>>): Node {
  return h(
    "div",
    { id: "list" },
    For({
      each: items,
      children: (item: Item) => h(kind, { key: item.id, item }) as Node,
    }) as Node,
  ) as Node;
}

// Mounts like the client entry: insert into the document, then fire onMount.
function mountList(kind: RowKind, items: ReturnType<typeof state<Item[]>>): Element {
  const root = list(kind, items) as Element;
  document.body.appendChild(root);
  fireMountLifecycles(root);
  return root;
}

function events(prefix: "mount" | "unmount"): string[] {
  return calls.filter((c) => c.startsWith(`${prefix}:`)).map((c) => c.slice(prefix.length + 1));
}

// ---------------------------------------------------------------------------
// Task 2: For fires onUnmount and onMount once per row
// ---------------------------------------------------------------------------

describe("For(): row lifecycle on the client", () => {
  beforeEach(() => {
    _setSSR(false);
    calls = [];
  });
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  for (const [name, kind, elementsOf] of rowKinds) {
    describe(name, () => {
      it("removing a row fires onUnmount once for every element in it", () => {
        const items = state<Item[]>([{ id: 1 }, { id: 2 }, { id: 3 }]);
        mountList(kind, items);
        calls = [];

        items.value = [{ id: 1 }, { id: 3 }];

        expect(events("unmount").toSorted()).toEqual(elementsOf(2).toSorted());
        expect(events("mount")).toEqual([]);
      });

      it("a row created later fires onMount once for every element in it", () => {
        const items = state<Item[]>([{ id: 1 }]);
        mountList(kind, items);
        calls = [];

        items.value = [{ id: 1 }, { id: 2 }];
        items.value = [{ id: 1 }, { id: 2 }];
        items.value = [{ id: 2 }, { id: 1 }];

        expect(events("mount").toSorted()).toEqual(elementsOf(2).toSorted());
        expect(events("unmount")).toEqual([]);
      });

      it("reordering rows fires neither onUnmount nor onMount", () => {
        const items = state<Item[]>([{ id: 1 }, { id: 2 }, { id: 3 }]);
        const root = mountList(kind, items);
        calls = [];

        items.value = [{ id: 3 }, { id: 1 }, { id: 2 }];

        expect(calls).toEqual([]);
        expect(root.textContent?.length).toBeGreaterThan(0);
      });

      it("clearing the list fires onUnmount for every row", () => {
        const items = state<Item[]>([{ id: 1 }, { id: 2 }]);
        mountList(kind, items);
        calls = [];

        items.value = [];

        expect(events("unmount").toSorted()).toEqual(
          [...elementsOf(1), ...elementsOf(2)].toSorted(),
        );
      });
    });
  }

  it("element row: unmount fires innermost first, before the row leaves the document", () => {
    const connected: boolean[] = [];
    const items = state<Item[]>([{ id: 1 }]);
    const root = h(
      "ul",
      null,
      For({
        each: items,
        children: (item: Item) =>
          h(
            "li",
            {
              key: item.id,
              onUnmount: () => {
                calls.push("unmount:li");
                connected.push(document.body.contains(root));
              },
            },
            h("span", { onUnmount: () => calls.push("unmount:span") }, "x") as Node,
          ) as Node,
      }) as Node,
    ) as Element;
    document.body.appendChild(root);
    fireMountLifecycles(root);

    items.value = [];

    expect(calls).toEqual(["unmount:span", "unmount:li"]);
    expect(connected).toEqual([true]);
    expect(root.querySelector("li")).toBeNull();
  });

  it("a row removed and added back mounts again", () => {
    const items = state<Item[]>([{ id: 1 }]);
    mountList(ElementRow, items);
    calls = [];

    items.value = [];
    items.value = [{ id: 1 }];

    expect(calls).toEqual(["unmount:span1", "unmount:li1", "mount:span1", "mount:li1"]);
  });

  it("a list outside the document does not fire onMount until it is mounted", () => {
    const items = state<Item[]>([{ id: 1 }]);
    const root = list(ElementRow, items) as Element;

    items.value = [{ id: 1 }, { id: 2 }];
    expect(calls).toEqual([]);

    document.body.appendChild(root);
    fireMountLifecycles(root);
    expect(events("mount").toSorted()).toEqual(["li1", "li2", "span1", "span2"]);
  });

  it("an element unmounted earlier in the same mount pass does not mount", () => {
    const items = state<Item[]>([{ id: 1 }]);
    const root = h(
      "div",
      null,
      h("header", {
        onMount: () => {
          calls.push("mount:header");
          items.value = [];
        },
      }) as Node,
      For({
        each: items,
        children: (item: Item) => h(ElementRow, { key: item.id, item }) as Node,
      }) as Node,
    ) as Element;
    document.body.appendChild(root);

    fireMountLifecycles(root);

    // The row's elements are collected after the header (children before
    // parents, siblings in order), so they are queued when the header empties
    // the list.
    expect(events("mount")).not.toContain("li1");
    expect(events("mount")).not.toContain("span1");
  });
});

describe("For(): row lifecycle after hydration", () => {
  beforeEach(() => {
    _setSSR(false);
    calls = [];
  });
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  async function hydrateList(
    kind: RowKind,
    initial: Item[],
  ): Promise<ReturnType<typeof state<Item[]>>> {
    _setSSR(true);
    const serverItems = state<Item[]>(initial);
    const html = await renderToString(() => list(kind, serverItems));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const items = state<Item[]>(initial);
    hydrateApp(() => list(kind, items));
    return items;
  }

  for (const [name, kind, elementsOf] of rowKinds) {
    it(`${name}: a hydrated row then removed fires onUnmount once per element, mount once`, async () => {
      const items = await hydrateList(kind, [{ id: 1 }, { id: 2 }]);
      expect(events("mount").toSorted()).toEqual([...elementsOf(1), ...elementsOf(2)].toSorted());
      calls = [];

      items.value = [{ id: 1 }, { id: 3 }];

      expect(events("unmount").toSorted()).toEqual(elementsOf(2).toSorted());
      expect(events("mount").toSorted()).toEqual(elementsOf(3).toSorted());
    });
  }

  it("a hydrated list cleared fires onUnmount for every row", async () => {
    const items = await hydrateList(ElementRow, [{ id: 1 }, { id: 2 }]);
    calls = [];

    items.value = [];

    expect(events("unmount").toSorted()).toEqual(["li1", "li2", "span1", "span2"]);
  });

  it("hydrated rows reordered fire nothing", async () => {
    const items = await hydrateList(ElementRow, [{ id: 1 }, { id: 2 }]);
    calls = [];

    items.value = [{ id: 2 }, { id: 1 }];

    expect(calls).toEqual([]);
  });

  it("a client-only row added after hydration mounts once", async () => {
    _setSSR(true);
    const html = await renderToString(() => list(ElementRow, state<Item[]>([{ id: 1 }])));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const items = state<Item[]>([{ id: 1 }, { id: 2 }]);

    hydrateApp(() => list(ElementRow, items));
    await Promise.resolve();
    await Promise.resolve();

    expect(events("mount").toSorted()).toEqual(["li1", "li2", "span1", "span2"]);
    expect(events("unmount")).toEqual([]);
  });

  it("a stale server row rebuilt after hydration unmounts once and its rebuild mounts once", async () => {
    _setSSR(true);
    const html = await renderToString(() => list(ElementRow, state<Item[]>([{ id: 9 }])));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const items = state<Item[]>([{ id: 1 }]);

    hydrateApp(() => list(ElementRow, items));
    await Promise.resolve();
    await Promise.resolve();

    expect(document.querySelectorAll("li").length).toBe(1);
    expect(document.querySelector("li")?.textContent).toBe("1");
    // Hydration binds the server row's handlers with the client item, so the
    // stale row reports as item 1 both when it mounts and when it is removed.
    expect(events("unmount")).toEqual(["span1", "li1"]);
    expect(events("mount")).toEqual(["span1", "li1", "span1", "li1"]);
  });
});

describe("For(): unkeyed rows (index keys)", () => {
  beforeEach(() => {
    _setSSR(false);
    calls = [];
  });
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  function mountUnkeyed(items: ReturnType<typeof state<string[]>>): Element {
    const root = h(
      "ul",
      null,
      For({ each: items, children: (name: string) => tracked("li", name, name) }) as Node,
    ) as Element;
    document.body.appendChild(root);
    fireMountLifecycles(root);
    return root;
  }

  it("removing an item unmounts the last row once", () => {
    const items = state(["a", "b", "c"]);
    mountUnkeyed(items);
    calls = [];

    items.value = ["a", "c"];

    // Rows are matched by index, so index 2 (built for "c") is the one removed.
    expect(calls).toEqual(["unmount:c"]);
  });

  it("adding an item mounts the new row once", () => {
    const items = state(["a"]);
    mountUnkeyed(items);
    calls = [];

    items.value = ["a", "b"];
    items.value = ["a", "b"];

    expect(calls).toEqual(["mount:b"]);
  });

  it("reordering fires nothing", () => {
    const items = state(["a", "b"]);
    mountUnkeyed(items);
    calls = [];

    items.value = ["b", "a"];

    expect(calls).toEqual([]);
  });
});

describe("Show(), Switch() and mountApp(): onMount outside For", () => {
  beforeEach(() => {
    _setSSR(false);
    calls = [];
  });
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("mountApp: a Show's first branch mounts once", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    mountApp(
      () => Show({ when: state(true), children: () => tracked("p", "p", "x") }) as Node,
      host,
    );

    expect(calls).toEqual(["mount:p"]);
  });

  it("mountApp: an element at the root mounts once", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    mountApp(() => tracked("main", "main", tracked("p", "p", "x")), host);

    expect(calls).toEqual(["mount:p", "mount:main"]);
  });

  it("appendChild into a connected container: a Show's first branch mounts once", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);

    host.appendChild(Show({ when: state(true), children: () => tracked("p", "p", "x") }));

    expect(calls).toEqual(["mount:p"]);
  });

  it("a Show inside a Match that swaps in later mounts once", () => {
    const on = state("a");
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.appendChild(
      Switch({
        on,
        children: [
          Match({ is: "a", children: () => tracked("span", "a", "a") }),
          Match({
            is: "b",
            children: () =>
              Show({ when: state(true), children: () => tracked("p", "b", "b") }) as Node,
          }),
        ],
      } as Parameters<typeof Switch>[0]),
    );
    calls = [];

    on.value = "b";

    expect(calls).toEqual(["unmount:a", "mount:b"]);
  });

  it("an element inside a Match that swaps in later mounts once", () => {
    const on = state("a");
    const host = document.createElement("div");
    document.body.appendChild(host);
    host.appendChild(
      Switch({
        on,
        children: [
          Match({ is: "a", children: () => tracked("span", "a", "a") }),
          Match({ is: "b", children: () => tracked("em", "b", "b") }),
        ],
      } as Parameters<typeof Switch>[0]),
    );
    calls = [];

    on.value = "b";
    on.value = "a";

    expect(calls).toEqual(["unmount:a", "mount:b", "unmount:b", "mount:a"]);
  });
});
