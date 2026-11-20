// PRD-85 FR2 (2026-11-19 decision): under `fast studio`, highlight and select reach the framed
// app over postMessage, accepted only from Studio's origins and only in the bridge's shape.

import { useDom } from "../setup/dom";

useDom();

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";

import { _resetLiveMarks } from "../../src/devtools/highlight";
import { startStudioFrame } from "../../src/devtools/studio-frame";

const STUDIO = "http://127.0.0.1:4700";
const posted: unknown[] = [];
let stopFrame: () => void = () => {};
// Held directly: the DOM globals are already detached when this file's afterAll runs.
const win = window;
const parentDescriptor = Object.getOwnPropertyDescriptor(win, "parent");

function deliver(data: unknown, origin: string): void {
  window.dispatchEvent(new MessageEvent("message", { data, origin }));
}

function paragraph(): HTMLElement {
  return document.querySelector("p") as HTMLElement;
}

beforeAll(() => {
  Object.defineProperty(window, "parent", {
    configurable: true,
    value: { postMessage: (message: unknown) => posted.push(message) },
  });
});

afterAll(() => {
  if (parentDescriptor !== undefined) Object.defineProperty(win, "parent", parentDescriptor);
  else Reflect.deleteProperty(win, "parent");
});

// Started and stopped per test: the DOM globals are gone by the time afterAll runs, and a
// helper left running would post to the next test file's window.
beforeEach(() => {
  stopFrame = startStudioFrame([STUDIO]);
  _resetLiveMarks();
  document.body.innerHTML =
    '<section data-fast-c="routes/index.tsx#Home"><p data-fast-src="routes/index.tsx:7">hi</p></section>';
});

afterEach(() => stopFrame());

// ---------------------------------------------------------------------------
// Task 2: highlight and select over the studio-frame channel
// ---------------------------------------------------------------------------

describe("startStudioFrame(): highlight and select", () => {
  it("marks the element a highlight from Studio's origin names, and clears it with null", () => {
    deliver({ type: "highlight", target: { src: "routes/index.tsx:7" } }, STUDIO);
    expect(paragraph().style.outline).not.toBe("");
    deliver({ type: "highlight", target: null }, STUDIO);
    expect(paragraph().style.outline).toBe("");
  });

  it("selects by component id", () => {
    deliver({ type: "select", target: { component: "routes/index.tsx#Home" } }, STUDIO);
    expect((document.querySelector("section") as HTMLElement).style.outline).not.toBe("");
  });

  it("ignores another origin and a malformed shape", () => {
    deliver({ type: "highlight", target: { src: "routes/index.tsx:7" } }, "http://evil.test");
    deliver({ type: "highlight", target: { src: ["routes/index.tsx:7"] } }, STUDIO);
    deliver({ type: "highlight", target: { src: "x".repeat(400) } }, STUDIO);
    expect(paragraph().style.outline).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Task 4: picks with dev tags, the live tree, and the Live view's modes
// ---------------------------------------------------------------------------

type Posted = Record<string, unknown>;

function lastPosted(type: string): Posted | undefined {
  return (posted as Posted[]).filter((message) => message.type === type).at(-1);
}

const TODOS =
  '<main data-fast-c="routes/todos.tsx#TodoList" data-fast-src="routes/todos.tsx:12">' +
  '<button data-fast-src="routes/todos.tsx:14" data-fast-ev="e1">Add</button>' +
  '<ul data-fast-src="routes/todos.tsx:16">' +
  '<li data-fast-c="routes/todos.tsx#TodoItem" data-fast-src="routes/todos.tsx:30">a</li>' +
  '<li data-fast-c="routes/todos.tsx#TodoItem" data-fast-src="routes/todos.tsx:30">b</li>' +
  "</ul></main>" +
  '<footer data-fast-c="routes/_layout.tsx#Footer" data-fast-src="routes/_layout.tsx:9">x</footer>';

async function nextTree(): Promise<Posted> {
  posted.length = 0;
  deliver({ type: "tree-request" }, STUDIO);
  await Bun.sleep(80);
  const tree = lastPosted("tree");
  if (tree === undefined) throw new Error("no tree posted");
  return tree;
}

describe("startStudioFrame(): picks", () => {
  it("an Alt-click names the element's file:line and its component", () => {
    posted.length = 0;
    paragraph().dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: true }));
    const pick = lastPosted("pick");
    expect(pick?.element).toMatchObject({
      tag: "p",
      src: "routes/index.tsx:7",
      component: "routes/index.tsx#Home",
    });
  });
});

describe("startStudioFrame(): the live tree", () => {
  it("lists each instance root with its parent, bound nodes, boundary and runs", async () => {
    document.body.innerHTML = TODOS;
    const tree = await nextTree();
    expect(tree.signals).toEqual([]);
    expect(tree.instances).toEqual([
      {
        component: "routes/todos.tsx#TodoList",
        parent: -1,
        src: "routes/todos.tsx:12",
        bound: 1,
        boundary: "hydrated",
        runs: 1,
      },
      {
        component: "routes/todos.tsx#TodoItem",
        parent: 0,
        src: "routes/todos.tsx:30",
        bound: 0,
        boundary: "server",
        runs: 2,
      },
      {
        component: "routes/todos.tsx#TodoItem",
        parent: 0,
        src: "routes/todos.tsx:30",
        bound: 0,
        boundary: "server",
        runs: 2,
      },
      {
        component: "routes/_layout.tsx#Footer",
        parent: -1,
        src: "routes/_layout.tsx:9",
        bound: 0,
        boundary: "server",
        runs: 1,
      },
    ]);
  });

  it("counts a remounted instance as another run", async () => {
    document.body.innerHTML = TODOS;
    await nextTree();
    (document.querySelector("footer") as HTMLElement).replaceWith(
      Object.assign(document.createElement("footer"), {}),
    );
    const again = document.querySelector("footer") as HTMLElement;
    again.setAttribute("data-fast-c", "routes/_layout.tsx#Footer");
    const tree = await nextTree();
    const footer = (tree.instances as Posted[]).find((instance) =>
      String(instance.component).endsWith("#Footer"),
    );
    expect(footer?.runs).toBe(2);
  });

  it("answers only Studio's origin", async () => {
    posted.length = 0;
    deliver({ type: "tree-request" }, "http://evil.test");
    await Bun.sleep(80);
    expect(lastPosted("tree")).toBeUndefined();
  });

  it("leaves Fast's own dev UI out", async () => {
    document.body.innerHTML = `${TODOS}<div id="__fast-x"><b data-fast-c="x.tsx#X">x</b></div>`;
    const tree = await nextTree();
    expect((tree.instances as Posted[]).some((i) => i.component === "x.tsx#X")).toBe(false);
  });
});

describe("startStudioFrame(): modes", () => {
  function overlayBoxes(): NodeListOf<Element> {
    return document.querySelectorAll("#__fast-studio-overlay [data-boundary]");
  }

  it("X-ray: a plain click selects instead of reaching the app", () => {
    deliver({ type: "mode", mode: "xray" }, STUDIO);
    let reached = false;
    paragraph().addEventListener("click", () => (reached = true));
    posted.length = 0;
    paragraph().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(reached).toBe(false);
    expect(lastPosted("pick")?.element).toMatchObject({ src: "routes/index.tsx:7" });
  });

  it("X-ray: hovering labels the node with its component and file:line", () => {
    deliver({ type: "mode", mode: "xray" }, STUDIO);
    paragraph().dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    const label = document.querySelector("#__fast-studio-overlay [data-xray-label]");
    expect(label?.textContent).toBe("Home · routes/index.tsx:7");
  });

  it("Off: a plain click reaches the app and picks nothing", () => {
    deliver({ type: "mode", mode: "xray" }, STUDIO);
    deliver({ type: "mode", mode: "off" }, STUDIO);
    let reached = false;
    paragraph().addEventListener("click", () => (reached = true));
    posted.length = 0;
    paragraph().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(reached).toBe(true);
    expect(lastPosted("pick")).toBeUndefined();
  });

  it("Boundaries: one box per instance, server only or hydrated, and none when off", () => {
    document.body.innerHTML = TODOS;
    deliver({ type: "mode", mode: "boundaries" }, STUDIO);
    const kinds = [...overlayBoxes()].map((box) => box.getAttribute("data-boundary"));
    expect(kinds).toEqual(["hydrated", "server", "server", "server"]);
    deliver({ type: "mode", mode: "off" }, STUDIO);
    expect(overlayBoxes().length).toBe(0);
  });

  it("ignores a mode from another origin, or one it does not know", () => {
    document.body.innerHTML = TODOS;
    deliver({ type: "mode", mode: "boundaries" }, "http://evil.test");
    deliver({ type: "mode", mode: "heat" }, STUDIO);
    expect(overlayBoxes().length).toBe(0);
  });
});
