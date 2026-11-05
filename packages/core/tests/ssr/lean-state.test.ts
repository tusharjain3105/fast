import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, For, h, Show, type State, state } from "@fast/core";

import { Dynamic } from "../../src/dom/dynamic";
import { _setSSR } from "../../src/reactivity/env";
import { _hydrateInto, hydrateApp } from "../../src/ssr/hydrate";
import { _renderPPRHolesAndState, renderPPRShell } from "../../src/ssr/ppr";
import { renderToString } from "../../src/ssr/render";

// PRD-143 FR1 and FR3: the hydration state holds no second copy of rendered markup,
// and a reactive text update keeps its text node.

const STATE_PATTERN = /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/;

function stateOf(html: string): Record<string, unknown> {
  const json = STATE_PATTERN.exec(html)?.[1];
  return json === undefined ? {} : (JSON.parse(json) as Record<string, unknown>);
}

function markupOf(html: string): string {
  return html.replace(STATE_PATTERN, "");
}

interface Signals {
  label: State<string>;
  open: State<boolean>;
  items: State<string[]>;
}

function signals(): Signals {
  return { label: state("hello"), open: state(true), items: state(["one", "two"]) };
}

// A page with every kind of reactive child: text, a JSX conditional and a mapped list
// (both as the compiler emits them, a compute returning markup), Show and For.
function Page(s: Signals): Node {
  return h(
    "main",
    null,
    h(
      "p",
      { "data-testid": "text" },
      compute(() => s.label.value),
    ) as Node,
    h(
      "div",
      { "data-testid": "conditional" },
      compute(() => (s.open.value ? h("strong", null, "open-branch") : null)),
    ) as Node,
    h(
      "ul",
      { "data-testid": "mapped" },
      compute(() => s.items.value.map((item) => h("li", { key: item }, `mapped-${item}`))),
    ) as Node,
    h(
      "section",
      { "data-testid": "show" },
      Show({
        when: s.open,
        children: () => h("em", null, "show-branch") as Node,
      }) as Node,
    ) as Node,
    h(
      "ol",
      { "data-testid": "for" },
      For({
        each: s.items,
        children: (item: string) =>
          h(
            "li",
            { key: item },
            "for-",
            compute(() => `${item}-${s.label.value}`),
          ) as Node,
      }) as Node,
    ) as Node,
  ) as Node;
}

async function serverRender(): Promise<string> {
  _setSSR(true);
  try {
    return await renderToString(() => Page(signals()));
  } finally {
    _setSSR(false);
  }
}

function text(testId: string): string {
  return document.querySelector(`[data-testid="${testId}"]`)?.textContent ?? "";
}

// ---------------------------------------------------------------------------
// Task 1: hydration state contents per control-flow kind
// ---------------------------------------------------------------------------
describe("renderToString(): hydration state carries no markup", () => {
  it("a JSX conditional's branch: not in the state", async () => {
    const html = await serverRender();
    expect(markupOf(html)).toContain("open-branch");
    expect(JSON.stringify(stateOf(html))).not.toContain("open-branch");
  });

  it("a mapped list's rows: not in the state", async () => {
    const html = await serverRender();
    expect(markupOf(html)).toContain("mapped-one");
    expect(JSON.stringify(stateOf(html))).not.toContain("mapped-");
  });

  it("Show and For: their markup is not in the state", async () => {
    const html = await serverRender();
    const json = JSON.stringify(stateOf(html));
    expect(markupOf(html)).toContain("show-branch");
    expect(json).not.toContain("show-branch");
    expect(json).not.toContain("<li");
    expect(json).not.toContain("<");
    expect(json).not.toContain("\\u003c");
  });

  it("a reactive text value: still in the state", async () => {
    const html = await serverRender();
    const values = Object.values(stateOf(html)).map((entry) => (entry as { value: unknown }).value);
    expect(values).toContain("hello");
    expect(values).toContain("one-hello");
  });

  it("a page whose only reactive child is markup: the empty state", async () => {
    _setSSR(true);
    const html = await renderToString(
      () =>
        h(
          "div",
          null,
          compute(() => h("b", null, "only")),
        ) as Node,
    );
    _setSSR(false);
    expect(stateOf(html)).toEqual({});
  });

  it("a PPR hole's state: no markup", async () => {
    _setSSR(true);
    const open = state(true);
    const page = (): Node =>
      h(
        "div",
        null,
        h(
          Dynamic,
          { fallback: h("i", null, "loading") as Node },
          h(
            "p",
            null,
            compute(() => (open.value ? h("b", null, "hole-branch") : null)),
          ) as Node,
        ) as Node,
      ) as Node;
    const shell = await renderPPRShell(page);
    const { holes, state: holeState } = await _renderPPRHolesAndState(page);
    _setSSR(false);
    expect([...holes.values()].join("")).toContain("hole-branch");
    expect(JSON.stringify(stateOf(shell))).not.toContain("hole-branch");
    expect(JSON.stringify(holeState)).not.toContain("hole-branch");
  });
});

// ---------------------------------------------------------------------------
// Task 1: hydration from the server markup alone
// ---------------------------------------------------------------------------
describe("hydrateApp(): adopts lists and conditionals from the DOM", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("a whole page: the server's content kept and live after hydration", async () => {
    const html = await serverRender();
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const strong = document.querySelector("strong");

    const s = signals();
    hydrateApp(() => Page(s));
    expect(document.querySelector("strong")).toBe(strong);
    expect(text("conditional")).toBe("open-branch");
    expect(text("mapped")).toBe("mapped-onemapped-two");
    expect(text("show")).toBe("show-branch");
    expect(text("for")).toBe("for-one-hellofor-two-hello");

    s.open.value = false;
    expect(text("conditional")).toBe("");
    expect(text("show")).toBe("");
    s.open.value = true;
    expect(text("conditional")).toBe("open-branch");
    s.items.value = ["one", "two", "three"];
    expect(text("mapped")).toBe("mapped-onemapped-twomapped-three");
    expect(text("for")).toBe("for-one-hellofor-two-hellofor-three-hello");
    s.label.value = "bye";
    expect(text("text")).toBe("bye");
    expect(text("for")).toBe("for-one-byefor-two-byefor-three-bye");
  });

  it("a nav partial: hydrates from its markup and lean state", async () => {
    const full = await serverRender();
    const template = document.createElement("template");
    template.innerHTML = markupOf(full);
    const container = document.createElement("div");
    container.appendChild(template.content);
    document.body.appendChild(container);

    const s = signals();
    _hydrateInto(container, () => void Page(s), stateOf(full));
    s.items.value = ["two"];
    expect(text("mapped")).toBe("mapped-two");
    expect(text("for")).toBe("for-two-hello");
  });
});

// ---------------------------------------------------------------------------
// Task 1: a reactive text update keeps its text node
// ---------------------------------------------------------------------------
describe("reactive text: updated in place", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("after hydration: the same text node, new data", async () => {
    const html = await serverRender();
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const s = signals();
    hydrateApp(() => Page(s));

    const p = document.querySelector('[data-testid="text"]') as Element;
    const node = Array.from(p.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    s.label.value = "first";
    s.label.value = "second";
    const after = Array.from(p.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    expect(after).toBe(node);
    expect((after as Text).data).toBe("second");
  });

  it("after hydration, from empty text: one node is created, then kept", async () => {
    _setSSR(true);
    const html = await renderToString(
      () =>
        h(
          "p",
          null,
          compute(() => ""),
        ) as Node,
    );
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const label = state("");
    hydrateApp(
      () =>
        h(
          "p",
          null,
          compute(() => label.value),
        ) as Node,
    );

    const p = document.querySelector("p") as Element;
    label.value = "a";
    const created = Array.from(p.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    label.value = "b";
    const after = Array.from(p.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    expect(after).toBe(created);
    expect(p.textContent).toBe("b");
  });

  it("on the client: the same text node, new data", () => {
    const label = state("one");
    const p = h(
      "p",
      null,
      compute(() => label.value),
    ) as HTMLElement;
    const node = Array.from(p.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    label.value = "two";
    const after = Array.from(p.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    expect(after).toBe(node);
    expect(p.textContent).toBe("two");
  });

  it("on the client, text to markup and back: still correct", () => {
    const value = state<string | Node>("text");
    const p = h(
      "p",
      null,
      compute(() => value.value),
    ) as HTMLElement;
    value.value = h("b", null, "bold") as Node;
    expect(p.innerHTML).toContain("<b>bold</b>");
    value.value = "plain";
    expect(p.textContent).toBe("plain");
    expect(p.querySelector("b")).toBeNull();
  });

  it("on the client, a Text node the app supplied: never written over", () => {
    const mine = document.createTextNode("mine");
    const value = state<string | Node>(mine);
    const p = h(
      "p",
      null,
      compute(() => value.value),
    ) as HTMLElement;
    value.value = "other";
    expect(mine.data).toBe("mine");
    expect(p.textContent).toBe("other");
    // And the node Fast made for "other" is the one edited next.
    const made = Array.from(p.childNodes).find((n) => n.nodeType === Node.TEXT_NODE);
    value.value = "again";
    expect(Array.from(p.childNodes).find((n) => n.nodeType === Node.TEXT_NODE)).toBe(made);
  });

  it("after hydration, a Text node the app supplied: never written over", async () => {
    _setSSR(true);
    const html = await renderToString(
      () =>
        h(
          "p",
          null,
          compute(() => "server"),
        ) as Node,
    );
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const value = state<string | Node>("server");
    hydrateApp(
      () =>
        h(
          "p",
          null,
          compute(() => value.value),
        ) as Node,
    );
    const mine = document.createTextNode("mine");
    value.value = mine;
    value.value = "other";
    expect(mine.data).toBe("mine");
    expect(document.querySelector("p")?.textContent).toBe("other");
  });
});
