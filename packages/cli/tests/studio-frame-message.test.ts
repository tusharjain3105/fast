import { describe, expect, it } from "bun:test";

import {
  contextFor,
  FRAME_TEXT_MAX,
  frameOrigin,
  liveCommand,
  modeCommand,
  parseFrameMessage,
} from "../src/studio/ui/workbench/frame-message";

// ---------------------------------------------------------------------------
// Security review item 5: what the app frame may tell Studio
// ---------------------------------------------------------------------------

describe("frame-message: parseFrameMessage", () => {
  it("reads a location, a pick and Cmd J", () => {
    expect(parseFrameMessage({ source: "fast-app", type: "location", path: "/a?b=1" })).toEqual({
      type: "location",
      path: "/a?b=1",
    });
    expect(
      parseFrameMessage({
        source: "fast-app",
        type: "pick",
        element: {
          tag: "h1",
          id: "title",
          classes: ["big"],
          text: "Hi",
          selector: "main > h1#title",
        },
      }),
    ).toEqual({
      type: "pick",
      element: {
        tag: "h1",
        id: "title",
        classes: ["big"],
        text: "Hi",
        selector: "main > h1#title",
        src: null,
        component: null,
      },
    });
    expect(parseFrameMessage({ source: "fast-app", type: "key", key: "mod+j" })).toEqual({
      type: "key",
    });
  });

  it("ignores anything else: other sources, unknown types, wrong field types", () => {
    for (const data of [
      null,
      "fast-app",
      42,
      { type: "pick" },
      { source: "other", type: "location", path: "/" },
      { source: "fast-app", type: "eval", code: "x" },
      { source: "fast-app", type: "location", path: 42 },
      { source: "fast-app", type: "location", path: "javascript:alert(1)" },
      { source: "fast-app", type: "location", path: "//evil.example/x" },
      { source: "fast-app", type: "pick", element: "h1" },
      { source: "fast-app", type: "pick", element: { tag: "<script>", text: "", selector: "" } },
      { source: "fast-app", type: "pick", element: { tag: "h1", text: 5, selector: "" } },
      { source: "fast-app", type: "key", key: "mod+k" },
    ]) {
      expect(parseFrameMessage(data)).toBeNull();
    }
  });

  it("clamps what a page can make Studio show or send", () => {
    const long = "x".repeat(10_000);
    const parsed = parseFrameMessage({
      source: "fast-app",
      type: "pick",
      element: {
        tag: "div",
        id: long,
        classes: Array.from({ length: 50 }, () => long),
        text: long,
        selector: long,
      },
    });
    if (parsed?.type !== "pick") throw new Error("expected a pick");
    expect(parsed.element.text.length).toBeLessThanOrEqual(FRAME_TEXT_MAX + 1);
    expect(parsed.element.selector.length).toBeLessThanOrEqual(FRAME_TEXT_MAX + 1);
    expect(parsed.element.id?.length ?? 0).toBeLessThanOrEqual(FRAME_TEXT_MAX + 1);
    expect(parsed.element.classes.length).toBeLessThanOrEqual(8);
    const path = parseFrameMessage({ source: "fast-app", type: "location", path: `/${long}` });
    expect(path?.type === "location" && path.path.length <= 2048).toBe(true);
  });
});

describe("frame-message: frameOrigin and contextFor", () => {
  it("frames the app on the other loopback name, so Studio's cookie never reaches it", () => {
    expect(frameOrigin("http://127.0.0.1:3000", "127.0.0.1")).toBe("http://localhost:3000");
    expect(frameOrigin("http://127.0.0.1:3000", "localhost")).toBe("http://127.0.0.1:3000");
  });

  it("the context sent to Claude is exactly what the card shows, from clamped fields", () => {
    const text = contextFor(
      {
        tag: "h1",
        id: "title",
        classes: [],
        text: "Vaultline",
        selector: "main > h1#title",
        src: null,
        component: null,
      },
      "/listings",
      "routes/listings/index.tsx",
    );
    expect(text).toBe(
      'The user selected an element on /listings in the running app: <h1> main > h1#title, text "Vaultline". The page\'s route file is routes/listings/index.tsx.',
    );
  });
});

// ---------------------------------------------------------------------------
// PRD-85 Task 4: picks carry file:line and component; the frame's live tree
// ---------------------------------------------------------------------------

function pick(extra: Record<string, unknown>): unknown {
  return {
    source: "fast-app",
    type: "pick",
    element: { tag: "li", id: null, classes: [], text: "Buy milk", selector: "ul > li", ...extra },
  };
}

function tree(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    source: "fast-app",
    type: "tree",
    tab: "tab-abc123",
    path: "/todos",
    navigation: false,
    instances: [
      {
        component: "routes/todos.tsx#TodoList",
        parent: -1,
        src: "routes/todos.tsx:12",
        bound: 2,
        boundary: "hydrated",
        runs: 1,
      },
      {
        component: "routes/todos.tsx#TodoItem",
        parent: 0,
        src: "routes/todos.tsx:30",
        bound: 1,
        boundary: "server",
        runs: 3,
      },
    ],
    signals: [
      {
        id: "s1",
        name: "todos",
        kind: "state",
        component: "routes/todos.tsx#TodoList",
        value: "[]",
      },
    ],
    edges: [{ from: "s1", to: "c2" }],
    ...extra,
  };
}

describe("frame-message: picks with dev tags", () => {
  it("keeps file:line and the component id from the dev tags", () => {
    const parsed = parseFrameMessage(
      pick({ src: "routes/todos.tsx:30", component: "routes/todos.tsx#TodoItem" }),
    );
    if (parsed?.type !== "pick") throw new Error("expected a pick");
    expect(parsed.element.src).toBe("routes/todos.tsx:30");
    expect(parsed.element.component).toBe("routes/todos.tsx#TodoItem");
  });

  it("drops a malformed src or component, and keeps the pick", () => {
    for (const bad of [42, "", "x".repeat(400), "a\u0000b", "routes/a.tsx"]) {
      const parsed = parseFrameMessage(pick({ src: bad, component: bad }));
      if (parsed?.type !== "pick") throw new Error("expected a pick");
      expect([parsed.element.src, parsed.element.component]).toEqual([null, null]);
    }
  });

  it("the context names file:line and component when the pick has them", () => {
    const text = contextFor(
      {
        tag: "li",
        id: null,
        classes: [],
        text: "Buy milk",
        selector: "ul > li",
        src: "routes/todos.tsx:30",
        component: "routes/todos.tsx#TodoItem",
      },
      "/todos",
      "routes/todos.tsx",
    );
    expect(text).toBe(
      'The user selected an element on /todos in the running app: <li> ul > li, text "Buy milk". It is rendered at routes/todos.tsx:30, by the component routes/todos.tsx#TodoItem.',
    );
  });
});

describe("frame-message: the live tree", () => {
  it("reads instances, signals and edges in the shape the frame helper sends", () => {
    const parsed = parseFrameMessage(tree({}));
    if (parsed?.type !== "tree") throw new Error("expected a tree");
    expect(parsed.tab).toBe("tab-abc123");
    expect(parsed.path).toBe("/todos");
    expect(parsed.instances).toHaveLength(2);
    expect(parsed.instances[1]).toEqual({
      component: "routes/todos.tsx#TodoItem",
      parent: 0,
      src: "routes/todos.tsx:30",
      bound: 1,
      boundary: "server",
      runs: 3,
    });
    expect(parsed.signals[0]).toEqual({
      id: "s1",
      name: "todos",
      kind: "state",
      component: "routes/todos.tsx#TodoList",
      value: "[]",
    });
    expect(parsed.edges).toEqual([{ from: "s1", to: "c2" }]);
  });

  it("refuses a tree whose instances point forward, or are not instances", () => {
    const forward = tree({
      instances: [
        { component: "a#A", parent: 0, src: null, bound: 0, boundary: "server", runs: 1 },
      ],
    });
    expect(parseFrameMessage(forward)).toBeNull();
    expect(parseFrameMessage(tree({ instances: "all" }))).toBeNull();
    expect(parseFrameMessage(tree({ path: "//evil" }))).toBeNull();
    expect(
      parseFrameMessage(
        tree({
          instances: [{ component: 5, parent: -1, src: null, bound: 0, boundary: "x", runs: 1 }],
        }),
      ),
    ).toBeNull();
  });

  it("caps and clamps what a page can make Studio show", () => {
    const many = Array.from({ length: 5_000 }, (_, index) => ({
      component: `a.tsx#C${index}`,
      parent: index - 1,
      src: null,
      bound: 0,
      boundary: "hydrated",
      runs: 1,
    }));
    const signals = Array.from({ length: 5_000 }, (_, index) => ({
      id: `s${index}`,
      name: "n".repeat(1_000),
      kind: "state",
      component: null,
      value: "v".repeat(10_000),
    }));
    const parsed = parseFrameMessage(tree({ instances: many, signals, tab: "bad tab!" }));
    if (parsed?.type !== "tree") throw new Error("expected a tree");
    expect(parsed.instances.length).toBeLessThanOrEqual(400);
    expect(parsed.signals.length).toBeLessThanOrEqual(500);
    expect((parsed.signals[0]?.name ?? "").length).toBeLessThanOrEqual(FRAME_TEXT_MAX + 1);
    expect((parsed.signals[0]?.value ?? "").length).toBeLessThanOrEqual(FRAME_TEXT_MAX + 1);
    expect(parsed.tab).toBeNull();
  });
});

describe("frame-message: modeCommand", () => {
  it("builds the three modes, and nothing else", () => {
    expect(modeCommand("xray")).toEqual({ type: "mode", mode: "xray" });
    expect(modeCommand("boundaries")).toEqual({ type: "mode", mode: "boundaries" });
    expect(modeCommand("off")).toEqual({ type: "mode", mode: "off" });
  });
});

// ---------------------------------------------------------------------------
// PRD-85 Task 2: what Studio may tell the app frame
// ---------------------------------------------------------------------------

describe("frame-message: liveCommand", () => {
  it("builds highlight and select in the shape the frame accepts", () => {
    expect(liveCommand("highlight", { src: "routes/index.tsx:4" })).toEqual({
      type: "highlight",
      target: { src: "routes/index.tsx:4" },
    });
    expect(liveCommand("select", { component: "routes/index.tsx#Home" })).toEqual({
      type: "select",
      target: { component: "routes/index.tsx#Home" },
    });
    expect(liveCommand("highlight", null)).toEqual({ type: "highlight", target: null });
  });

  it("refuses a target the frame would drop", () => {
    expect(liveCommand("highlight", {})).toBeNull();
    expect(liveCommand("select", { src: "x".repeat(400) })).toBeNull();
    expect(liveCommand("select", { src: "a\u0000b" })).toBeNull();
  });
});
