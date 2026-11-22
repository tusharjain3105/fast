import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, For, Fragment, h, query, Show, type State, state } from "@fast/core";

import { _setSSR } from "../../src/reactivity/env";
import { _hydrateInto, hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-84 tasks 2 and 3: apps/blog's /drafts page showed a draft twice after
// hydration, a <For> over a query() the server had already rendered.

interface Draft {
  slug: string;
  title: string;
}

const DRAFTS: Draft[] = [
  { slug: "one", title: "One" },
  { slug: "two", title: "Two" },
];

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

type DraftsQuery = ReturnType<typeof query<{ articles: Draft[] }>>;

function loadDrafts(): DraftsQuery {
  return query(() => Promise.resolve({ articles: DRAFTS }));
}

function Drafts(draftsQuery: DraftsQuery): Node {
  const drafts = compute<readonly Draft[]>(() => draftsQuery.data.value?.articles ?? []);
  return h(
    "div",
    null,
    For({
      each: drafts,
      children: (d: Draft) =>
        h("div", { key: d.slug, "data-testid": "draft-item" }, d.title) as Node,
    }) as Node,
  ) as Node;
}

function titles(): string[] {
  return Array.from(document.querySelectorAll('[data-testid="draft-item"]')).map(
    (el) => el.textContent ?? "",
  );
}

// ---------------------------------------------------------------------------
// Task 2: a server-rendered <For> over query() after hydration
// ---------------------------------------------------------------------------
describe("For(): hydrated list over query()", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  // The client query has no key, so it starts empty and the server rows have
  // nothing to adopt them; they must not survive next to the fetched rows.
  it("renders each item once after the client fetch resolves", async () => {
    _setSSR(true);
    // The route pipeline awaits a query's server promise before rendering.
    const serverQuery = loadDrafts();
    await serverQuery._ssrPromise;
    const html = await renderToString(() => Drafts(serverQuery));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    expect(titles()).toEqual(["One", "Two"]);

    // No hydration key, so the client query starts empty and fetches.
    hydrateApp(() => Drafts(loadDrafts()));
    await flush();
    await flush();

    expect(titles()).toEqual(["One", "Two"]);
  });
});

// ---------------------------------------------------------------------------
// Task 3: For adopts or removes whole server rows, whatever the client holds
// ---------------------------------------------------------------------------

// Every row carries an onClick so it allocates event ids: a server row the
// client does not render then shifts the ids of everything after the <For>
// unless hydration skips them.
interface RowKind {
  name: string;
  keyed: boolean;
  row: (d: Draft, clicks: string[]) => Node;
  // The draft-item titles one draft renders.
  expand: (d: Draft) => string[];
}

function item(d: Draft, clicks: string[], text = d.title, key?: string): Node {
  const props: Record<string, unknown> = {
    "data-testid": "draft-item",
    onClick: () => {
      clicks.push(text);
    },
  };
  if (key !== undefined) props.key = key;
  return h("div", props, text) as Node;
}

interface RowProps {
  d: Draft;
  clicks: string[];
}

function FragmentRow({ d, clicks }: RowProps): Node {
  return h(
    Fragment,
    null,
    item(d, clicks),
    h("p", { "data-testid": "detail" }, `${d.title} detail`) as Node,
  );
}

function ShowRow({ d, clicks }: RowProps): Node {
  return Show({ when: state(true), children: () => item(d, clicks) }) as Node;
}

function nestedFor(d: Draft, clicks: string[]): Node {
  return For({
    each: state([d.title, `${d.title}.2`]),
    children: (text: string) => item(d, clicks, text),
  }) as Node;
}

function NestedForRow({ d, clicks }: RowProps): Node {
  return nestedFor(d, clicks);
}

function SectionRow({ d, clicks }: RowProps): Node {
  return h("section", null, nestedFor(d, clicks)) as Node;
}

function keyedRow(component: (props: RowProps) => Node): RowKind["row"] {
  return (d, clicks) => h(component, { key: d.slug, d, clicks });
}

function nested(d: Draft): string[] {
  return [d.title, `${d.title}.2`];
}

// An unkeyed row is keyed by its index, so an update keeps the row already at
// that index (the same as a client-rendered list). Those kinds are checked for
// the number of rows only.
const ROW_KINDS: RowKind[] = [
  {
    name: "keyed element rows",
    keyed: true,
    row: (d, clicks) => item(d, clicks, d.title, d.slug),
    expand: (d) => [d.title],
  },
  {
    name: "unkeyed element rows",
    keyed: false,
    row: (d, clicks) => item(d, clicks),
    expand: (d) => [d.title],
  },
  {
    name: "keyed fragment rows",
    keyed: true,
    row: keyedRow(FragmentRow),
    expand: (d) => [d.title],
  },
  {
    name: "unkeyed fragment rows",
    keyed: false,
    row: (d, clicks) => FragmentRow({ d, clicks }),
    expand: (d) => [d.title],
  },
  {
    name: "Show-root rows",
    keyed: true,
    row: keyedRow(ShowRow),
    expand: (d) => [d.title],
  },
  {
    name: "nested For rows",
    keyed: true,
    row: keyedRow(NestedForRow),
    expand: nested,
  },
  {
    name: "For nested in an element row",
    keyed: true,
    row: keyedRow(SectionRow),
    expand: nested,
  },
];

function draft(slug: string): Draft {
  return { slug, title: slug.toUpperCase() };
}

function drafts(...slugs: string[]): Draft[] {
  return slugs.map(draft);
}

// The list, then a later sibling with an onClick that toggles a Show: both have
// to bind to the right server elements after the <For>.
function Page(items: State<Draft[]>, kind: RowKind, clicks: string[]): Node {
  const open = state(false);
  return h(
    "div",
    null,
    For({ each: items, children: (d: Draft) => kind.row(d, clicks) }) as Node,
    h(
      "button",
      {
        "data-testid": "after",
        onClick: () => {
          open.value = !open.value;
        },
      },
      "toggle",
    ) as Node,
    Show({
      when: open,
      children: () => h("p", { "data-testid": "shown" }, "shown") as Node,
    }) as Node,
  ) as Node;
}

interface Hydrated {
  items: State<Draft[]>;
  clicks: string[];
}

// Server renders `server`, the client hydrates holding `client`.
async function hydratePage(kind: RowKind, server: Draft[], client: Draft[]): Promise<Hydrated> {
  _setSSR(true);
  const html = await renderToString(() => Page(state(server), kind, []));
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${html}</div>`;
  const items = state(client);
  const clicks: string[] = [];
  hydrateApp(() => Page(items, kind, clicks));
  await flush();
  return { items, clicks };
}

function expected(kind: RowKind, list: Draft[]): string[] {
  return list.flatMap((d) => kind.expand(d));
}

function clickEveryItem(): void {
  for (const el of Array.from(document.querySelectorAll('[data-testid="draft-item"]'))) {
    (el as HTMLElement).click();
  }
}

const COUNTS: { name: string; server: Draft[]; client: Draft[] }[] = [
  { name: "fewer client items", server: drafts("a", "b", "c"), client: drafts("a") },
  { name: "no client items", server: drafts("a", "b"), client: [] },
  { name: "the same client items", server: drafts("a", "b", "c"), client: drafts("a", "b", "c") },
  { name: "more client items", server: drafts("a"), client: drafts("a", "b", "c") },
];

for (const kind of ROW_KINDS) {
  describe(`For(): hydration with ${kind.name}`, () => {
    beforeEach(() => _setSSR(false));
    afterEach(() => {
      _setSSR(true);
      document.body.innerHTML = "";
    });

    for (const count of COUNTS) {
      it(`${count.name}: shows the client list, then one copy of each update`, async () => {
        const { items, clicks } = await hydratePage(kind, count.server, count.client);
        expect(titles()).toEqual(expected(kind, count.client));
        clickEveryItem();
        expect(clicks).toEqual(expected(kind, count.client));

        const next = drafts("c", "a", "e");
        items.value = next;
        await flush();
        if (kind.keyed) expect(titles()).toEqual(expected(kind, next));
        else expect(titles().length).toBe(expected(kind, next).length);
        if (kind.name.includes("fragment")) {
          expect(document.querySelectorAll('[data-testid="detail"]').length).toBe(next.length);
        }
      });

      it(`${count.name}: a later sibling's onClick and Show still work`, async () => {
        await hydratePage(kind, count.server, count.client);
        expect(document.querySelector('[data-testid="shown"]')).toBeNull();
        (document.querySelector('[data-testid="after"]') as HTMLElement).click();
        await flush();
        expect(document.querySelector('[data-testid="shown"]')).not.toBeNull();
      });
    }
  });
}

describe("For(): hydration adoption", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("the same keyed items: every server row is adopted in place", async () => {
    const kind = ROW_KINDS[0] as RowKind;
    _setSSR(true);
    const html = await renderToString(() => Page(state(drafts("a", "b")), kind, []));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const before = Array.from(document.querySelectorAll('[data-testid="draft-item"]'));
    const items = state(drafts("a", "b"));
    hydrateApp(() => Page(items, kind, []));
    await flush();
    const after = Array.from(document.querySelectorAll('[data-testid="draft-item"]'));
    expect(after.length).toBe(2);
    expect(after.every((el, i) => Object.is(el, before[i]))).toBe(true);

    items.value = drafts("b", "c");
    await flush();
    expect(titles()).toEqual(["B", "C"]);
    expect(Object.is(document.querySelector('[data-testid="draft-item"]'), before[1])).toBe(true);
  });

  for (const kind of ROW_KINDS.filter((k) => k.keyed)) {
    it(`${kind.name}: a server row keyed differently from the client item is rebuilt`, async () => {
      const { clicks } = await hydratePage(kind, drafts("a", "b"), drafts("b"));
      expect(titles()).toEqual(expected(kind, drafts("b")));
      clickEveryItem();
      expect(clicks).toEqual(expected(kind, drafts("b")));
      if (kind.name.includes("fragment")) {
        expect(texts("detail")).toEqual(["B detail"]);
      }
    });
  }

  it("markup without boundaries: an update before the rebuild keeps whole fragment rows", async () => {
    const kind = ROW_KINDS.find((k) => k.name === "keyed fragment rows") as RowKind;
    _setSSR(true);
    const html = await renderToString(() => Page(state(drafts("a", "b")), kind, []));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html.replace(/<!--r:[^>]*-->/g, "")}</div>`;
    const items = state(drafts("a", "b"));
    hydrateApp(() => Page(items, kind, []));
    items.value = drafts("a", "b", "c");
    await flush();
    expect(titles()).toEqual(["A", "B", "C"]);
    expect(texts("detail")).toEqual(["A detail", "B detail", "C detail"]);
  });

  it("a key with a lone surrogate: the row renders, its boundary carries no key", async () => {
    const kind = ROW_KINDS[0] as RowKind;
    const broken = { slug: "cut\uD800", title: "CUT" };
    _setSSR(true);
    const html = await renderToString(() => Page(state([broken, draft("b")]), kind, []));
    _setSSR(false);
    expect(html).toContain("CUT");
    expect(html).toMatch(/<!--r:\d+\.\d+\.\d+-->/);
    expect(html).toContain(":b-->");
  });

  it("a region detached before the microtask gets no client-only rows", async () => {
    const kind = ROW_KINDS[0] as RowKind;
    _setSSR(true);
    const html = await renderToString(() => Page(state(drafts("a")), kind, []));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const root = document.getElementById("root") as HTMLElement;
    hydrateApp(() => Page(state(drafts("a", "b", "c")), kind, []));
    // Still attached to its parent, so only isConnected tells it is gone.
    root.remove();
    await flush();
    expect(root.querySelectorAll('[data-testid="draft-item"]').length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Task 3: what sits around the list, partial hydration and stale markup
// ---------------------------------------------------------------------------

interface Row {
  k: string;
}

function rows(...keys: string[]): Row[] {
  return keys.map((k) => ({ k }));
}

function texts(testId: string): string[] {
  return Array.from(document.querySelectorAll(`[data-testid="${testId}"]`)).map(
    (el) => el.textContent ?? "",
  );
}

function click(testId: string): void {
  (document.querySelector(`[data-testid="${testId}"]`) as HTMLElement).click();
}

function listRow(r: Row, log: string[]): Node {
  return h(
    "li",
    {
      key: r.k,
      "data-testid": "row",
      onClick: () => {
        log.push(r.k);
      },
    },
    r.k,
  ) as Node;
}

// Reactive text, events and a Show after the list, at several depths.
function DeepPage(items: State<Row[]>, log: string[]): Node {
  const count = state(0);
  const open = state(false);
  return h(
    "main",
    null,
    h(
      "div",
      null,
      h(
        "section",
        null,
        For({ each: items, children: (r: Row) => listRow(r, log) }) as Node,
        h(
          "button",
          {
            "data-testid": "count",
            onClick: () => {
              count.value++;
            },
          },
          "count",
        ) as Node,
        h(
          "span",
          { "data-testid": "text" },
          compute(() => `n=${count.value}`),
        ) as Node,
      ) as Node,
      h(
        "button",
        {
          "data-testid": "toggle",
          onClick: () => {
            open.value = !open.value;
          },
        },
        "toggle",
      ) as Node,
    ) as Node,
    Show({
      when: open,
      children: () => h("p", { "data-testid": "shown" }, "shown") as Node,
    }) as Node,
    h(
      "button",
      {
        "data-testid": "last",
        onClick: () => {
          log.push("last");
        },
      },
      "last",
    ) as Node,
  ) as Node;
}

// A list inside a Show, with buttons after the Show.
function ShownListPage(items: State<Row[]>, log: string[]): Node {
  const open = state(true);
  return h(
    "div",
    null,
    Show({
      when: open,
      children: () =>
        h("ul", null, For({ each: items, children: (r: Row) => listRow(r, log) }) as Node) as Node,
    }) as Node,
    h(
      "button",
      {
        "data-testid": "last",
        onClick: () => {
          log.push("last");
        },
      },
      "last",
    ) as Node,
    h(
      "button",
      {
        "data-testid": "toggle",
        onClick: () => {
          open.value = !open.value;
        },
      },
      "toggle",
    ) as Node,
  ) as Node;
}

type RowPage = (items: State<Row[]>, log: string[]) => Node;

async function serverHtml(page: RowPage, server: Row[]): Promise<string> {
  _setSSR(true);
  const html = await renderToString(() => page(state(server), []));
  _setSSR(false);
  return html;
}

async function hydrateRows(
  page: RowPage,
  html: string,
  client: Row[],
): Promise<{ items: State<Row[]>; log: string[] }> {
  document.body.innerHTML = `<div id="root">${html}</div>`;
  const items = state(client);
  const log: string[] = [];
  hydrateApp(() => page(items, log));
  await flush();
  return { items, log };
}

describe("For(): hydration and what follows the list", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  const cases: { name: string; server: Row[]; client: Row[] }[] = [
    { name: "fewer client items", server: rows("a", "b", "c"), client: rows("a") },
    { name: "no client items", server: rows("a", "b"), client: [] },
    { name: "more client items", server: rows("a"), client: rows("a", "b", "c") },
    { name: "an empty server list", server: [], client: rows("a", "b") },
  ];

  for (const c of cases) {
    it(`${c.name}: reactive text, events and Show after the list all bind`, async () => {
      const { log } = await hydrateRows(DeepPage, await serverHtml(DeepPage, c.server), c.client);
      const keys = c.client.map((r) => r.k);
      expect(texts("row")).toEqual(keys);
      click("count");
      expect(texts("text")).toEqual(["n=1"]);
      click("toggle");
      await flush();
      expect(texts("shown")).toEqual(["shown"]);
      click("last");
      for (const el of Array.from(document.querySelectorAll('[data-testid="row"]'))) {
        (el as HTMLElement).click();
      }
      expect(log).toEqual(["last", ...keys]);
    });
  }

  it("a list inside a Show: later events bind and the Show still toggles", async () => {
    const html = await serverHtml(ShownListPage, rows("a", "b", "c"));
    const { items, log } = await hydrateRows(ShownListPage, html, rows("a"));
    expect(texts("row")).toEqual(["a"]);
    click("last");
    click("row");
    expect(log).toEqual(["last", "a"]);
    click("toggle");
    await flush();
    expect(texts("row")).toEqual([]);
    click("toggle");
    await flush();
    items.value = rows("x", "a");
    await flush();
    expect(texts("row")).toEqual(["x", "a"]);
  });

  it("a client item keyed differently from its server row: the server row is not reused", async () => {
    const html = await serverHtml(ShownListPage, rows("a", "b", "c"));
    const { items, log } = await hydrateRows(ShownListPage, html, rows("b"));
    expect(texts("row")).toEqual(["b"]);
    click("last");
    click("row");
    expect(log).toEqual(["last", "b"]);
    items.value = rows("x", "b");
    await flush();
    expect(texts("row")).toEqual(["x", "b"]);
  });

  it("clear and replace all after hydration", async () => {
    const html = await serverHtml(DeepPage, rows("a", "b", "c"));
    const { items } = await hydrateRows(DeepPage, html, rows("a", "b"));
    items.value = [];
    await flush();
    expect(texts("row")).toEqual([]);
    items.value = rows("x", "y");
    await flush();
    expect(texts("row")).toEqual(["x", "y"]);
    items.value = rows("p", "q");
    await flush();
    expect(texts("row")).toEqual(["p", "q"]);
    click("count");
    expect(texts("text")).toEqual(["n=1"]);
  });

  it("markup without row boundaries: rows rebuild and ids after the list still match", async () => {
    // Cached HTML from before boundaries existed.
    const html = (await serverHtml(DeepPage, rows("a", "b", "c"))).replace(/<!--r:[^>]*-->/g, "");
    const { log } = await hydrateRows(DeepPage, html, rows("a", "b", "c"));
    expect(texts("row")).toEqual(["a", "b", "c"]);
    click("last");
    click("count");
    expect(texts("text")).toEqual(["n=1"]);
    expect(log).toEqual(["last"]);
  });
});

describe("_hydrateInto(): a page list beside a live layout list", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  function Layout(items: State<Row[]>): Node {
    return h(
      "nav",
      null,
      For({
        each: items,
        children: (r: Row) => h("a", { key: r.k, "data-testid": "nav" }, r.k) as Node,
      }) as Node,
      h("div", { id: "outlet" }) as Node,
    ) as Node;
  }

  function PartialPage(items: State<Row[]>, log: string[]): Node {
    return h(
      "ul",
      null,
      For({ each: items, children: (r: Row) => listRow(r, log) }) as Node,
      h(
        "button",
        {
          "data-testid": "last",
          onClick: () => {
            log.push("last");
          },
        },
        "last",
      ) as Node,
    ) as Node;
  }

  it("the page list, at the same control-flow id, leaves the layout list alone", async () => {
    const layoutItems = state(rows("L1", "L2", "L3"));
    _setSSR(true);
    const layoutHtml = await renderToString(() => Layout(state(rows("L1", "L2", "L3"))));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${layoutHtml}</div>`;
    hydrateApp(() => Layout(layoutItems));
    await flush();

    // A nav partial renders on its own, so its ids restart at cf0 too.
    const pageHtml = (await serverHtml(PartialPage, rows("p1", "p2"))).replace(
      /<script id="fast-state"[\s\S]*?<\/script>/,
      "",
    );
    const template = document.createElement("template");
    template.innerHTML = pageHtml;
    const pageItems = state(rows("p1"));
    const log: string[] = [];
    _hydrateInto(template.content, () => void PartialPage(pageItems, log), {});
    document.getElementById("outlet")?.appendChild(template.content);
    await flush();

    expect(texts("nav")).toEqual(["L1", "L2", "L3"]);
    expect(texts("row")).toEqual(["p1"]);
    click("last");
    click("row");
    expect(log).toEqual(["last", "p1"]);

    layoutItems.value = rows("L3", "L1", "L4");
    pageItems.value = rows("p1", "p9");
    await flush();
    expect(texts("nav")).toEqual(["L3", "L1", "L4"]);
    expect(texts("row")).toEqual(["p1", "p9"]);
  });
});

// ---------------------------------------------------------------------------
// A row that returns a getter stays live after hydration
// ---------------------------------------------------------------------------
describe("For(): a getter row after hydration", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  function Counts(count: State<number>, log: string[]): Node {
    return h(
      "div",
      null,
      h(
        "ul",
        { "data-testid": "counts" },
        For({ each: ["a", "b"], children: (label) => () => `${label}${count.value}` }) as Node,
      ) as Node,
      h(
        "button",
        {
          "data-testid": "last",
          onClick: () => {
            log.push("last");
          },
        },
        "last",
      ) as Node,
    ) as Node;
  }

  it("shows the server text, then follows the state; ids after the list still bind", async () => {
    _setSSR(true);
    const html = await renderToString(() => Counts(state(1), []));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    expect(texts("counts")).toEqual(["a1b1"]);

    const count = state(1);
    const log: string[] = [];
    hydrateApp(() => Counts(count, log));
    await flush();
    expect(texts("counts")).toEqual(["a1b1"]);

    count.value = 2;
    expect(texts("counts")).toEqual(["a2b2"]);
    click("last");
    expect(log).toEqual(["last"]);
  });
});
