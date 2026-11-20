// PRD-85 task 4: the Live view's model, worked out from the frame's tree, the live hub's
// actions and the dev server's traces. No DOM, so all of it is tested here.

import { describe, expect, it } from "bun:test";

import type { ActionMessage } from "../../core/src/devtools/live";
import type { Trace } from "../src/studio/ui/types";
import type { FrameTree } from "../src/studio/ui/workbench/frame-message";
import {
  buildLiveTree,
  callLabel,
  findNode,
  flattenTree,
  inspectorModel,
  laneLayout,
  LANES,
  layoutsFor,
} from "../src/studio/ui/workbench/live-model";

const ROUTES = [
  { path: "/", pattern: "/", kind: "layout", file: "routes/_layout.tsx" },
  { path: "/todos", pattern: "/todos", kind: "layout", file: "routes/todos/_layout.tsx" },
  { path: "/admin", pattern: "/admin", kind: "layout", file: "routes/admin/_layout.tsx" },
  { path: "/todos", pattern: "/todos", kind: "page", file: "routes/todos/index.tsx" },
];

function frameTree(extra: Partial<FrameTree> = {}): FrameTree {
  return {
    type: "tree",
    tab: "tab-abc123",
    path: "/todos",
    navigation: false,
    instances: [
      {
        component: "routes/_layout.tsx#Nav",
        parent: -1,
        src: "routes/_layout.tsx:8",
        bound: 0,
        boundary: "server",
        runs: 1,
      },
      {
        component: "routes/todos/index.tsx#TodoList",
        parent: -1,
        src: "routes/todos/index.tsx:12",
        bound: 2,
        boundary: "hydrated",
        runs: 1,
      },
      {
        component: "routes/todos/index.tsx#TodoItem",
        parent: 1,
        src: "routes/todos/index.tsx:30",
        bound: 1,
        boundary: "hydrated",
        runs: 3,
      },
      {
        component: "routes/todos/index.tsx#Check",
        parent: 2,
        src: "routes/todos/index.tsx:40",
        bound: 1,
        boundary: "hydrated",
        runs: 3,
      },
      {
        component: "routes/todos/index.tsx#TodoItem",
        parent: 1,
        src: "routes/todos/index.tsx:30",
        bound: 1,
        boundary: "hydrated",
        runs: 3,
      },
      {
        component: "routes/todos/index.tsx#Check",
        parent: 4,
        src: "routes/todos/index.tsx:40",
        bound: 1,
        boundary: "hydrated",
        runs: 3,
      },
      {
        component: "routes/todos/index.tsx#TodoItem",
        parent: 1,
        src: "routes/todos/index.tsx:30",
        bound: 1,
        boundary: "hydrated",
        runs: 3,
      },
    ],
    signals: [
      {
        id: "s1",
        name: "todos",
        kind: "state",
        component: "routes/todos/index.tsx#TodoList",
        value: "[]",
      },
      {
        id: "c1",
        name: "left",
        kind: "compute",
        component: "routes/todos/index.tsx#TodoList",
        value: "0",
      },
      { id: "s9", name: "theme", kind: "state", component: null, value: '"dark"' },
      {
        id: "s7",
        name: "count",
        kind: "state",
        component: "routes/todos/index.tsx#default",
        value: "1",
      },
    ],
    edges: [
      { from: "s1", to: "c1" },
      { from: "s9", to: "c1" },
    ],
    ...extra,
  };
}

function action(extra: Partial<ActionMessage> = {}): ActionMessage {
  return {
    type: "action",
    id: 1,
    at: 100_000,
    ms: 40,
    event: {
      type: "click",
      tag: "button",
      src: "routes/todos/index.tsx:14",
      component: "routes/todos/index.tsx#TodoList",
    },
    calls: [{ kind: "rpc", name: "a1b2c3", at: 2, ms: 10, status: 200, trace: "t1" }],
    writes: [
      {
        id: "s1",
        name: "todos",
        component: "routes/todos/index.tsx#TodoList",
        old: [],
        new: ["milk"],
        at: 13,
      },
    ],
    patches: {
      count: 3,
      nodes: [
        { src: "routes/todos/index.tsx:30", component: "routes/todos/index.tsx#TodoItem", at: 15 },
      ],
    },
    ...extra,
  };
}

const TRACE: Trace = {
  id: "t1",
  startedAt: 100_002,
  method: "POST",
  path: "/__fast/rpc",
  kind: "rpc",
  status: 200,
  durationMs: 10,
  attrs: { fn: "server/todos.server.ts#addTodo" },
  spans: [
    {
      id: 1,
      parentId: null,
      name: "insert",
      kind: "sql",
      startMs: 3,
      durationMs: 2,
      attrs: { sql: "insert into todos" },
    },
  ],
};
const TRACES = new Map([[TRACE.id, TRACE]]);

// ---------------------------------------------------------------------------
// The tree
// ---------------------------------------------------------------------------

describe("live-model: layoutsFor", () => {
  it("lists the layouts around a page file, outermost first", () => {
    expect(layoutsFor("routes/todos/index.tsx", ROUTES)).toEqual([
      "routes/_layout.tsx",
      "routes/todos/_layout.tsx",
    ]);
    expect(layoutsFor("routes/index.tsx", ROUTES)).toEqual(["routes/_layout.tsx"]);
  });
});

describe("live-model: buildLiveTree", () => {
  it("nests layouts, then the page, then the component instances of the shown route", () => {
    const rows = flattenTree(buildLiveTree(frameTree(), "routes/todos/index.tsx", ROUTES));
    expect(rows.map((row) => [row.depth, row.kind, row.name])).toEqual([
      [0, "layout", "_layout.tsx"],
      [1, "component", "Nav"],
      [1, "layout", "todos/_layout.tsx"],
      [2, "page", "todos/index.tsx"],
      [3, "component", "TodoList"],
      [4, "component", "TodoItem"],
      [5, "component", "Check"],
    ]);
  });

  it("collapses For rows: one instance with N roots, children merged", () => {
    const rows = flattenTree(buildLiveTree(frameTree(), "routes/todos/index.tsx", ROUTES));
    const item = rows.find((row) => row.name === "TodoItem");
    expect(item?.roots).toBe(3);
    expect(item?.runs).toBe(3);
    expect(item?.bound).toBe(3);
    expect(rows.find((row) => row.name === "Check")?.roots).toBe(2);
  });

  it("gives each component the signals it declares and those its computes read", () => {
    const list = findNode(
      buildLiveTree(frameTree(), "routes/todos/index.tsx", ROUTES),
      "routes/todos/index.tsx#TodoList",
    );
    expect(list?.signals.map((signal) => signal.name)).toEqual(["todos", "left", "theme"]);
  });

  it("gives the page the signals of its file no shown component claims", () => {
    const tree = buildLiveTree(frameTree(), "routes/todos/index.tsx", ROUTES);
    const page = flattenTree(tree).find((row) => row.kind === "page");
    expect(page?.signals.map((signal) => signal.name)).toEqual(["count"]);
  });

  it("a named default export becomes its layout or page row, with its line and signals", () => {
    const routes = ROUTES.map((route) =>
      route.kind === "page"
        ? { ...route, component: "routes/todos/index.tsx#TodosPage" }
        : route.file === "routes/_layout.tsx"
          ? { ...route, component: "routes/_layout.tsx#Root" }
          : route,
    );
    const instance = (component: string, parent: number, src: string) => ({
      component,
      parent,
      src,
      bound: 0,
      boundary: "server" as const,
      runs: 1,
    });
    const tree = frameTree({
      instances: [
        instance("routes/_layout.tsx#Root", -1, "routes/_layout.tsx:4"),
        instance("routes/_layout.tsx#Nav", 0, "routes/_layout.tsx:8"),
        instance("routes/todos/index.tsx#TodosPage", 0, "routes/todos/index.tsx:50"),
        instance("routes/todos/index.tsx#TodoList", 2, "routes/todos/index.tsx:12"),
      ],
    });
    const rows = flattenTree(buildLiveTree(tree, "routes/todos/index.tsx", routes));
    expect(rows.map((row) => [row.depth, row.kind, row.name, row.src])).toEqual([
      [0, "layout", "Root", "routes/_layout.tsx:4"],
      [1, "component", "Nav", "routes/_layout.tsx:8"],
      [1, "layout", "todos/_layout.tsx", "routes/todos/_layout.tsx:1"],
      [2, "page", "TodosPage", "routes/todos/index.tsx:50"],
      [3, "component", "TodoList", "routes/todos/index.tsx:12"],
    ]);
  });

  it("without a route file: the instances alone", () => {
    const rows = flattenTree(buildLiveTree(frameTree(), null, ROUTES));
    expect(rows[0]?.name).toBe("Nav");
    expect(rows.some((row) => row.kind === "page")).toBe(false);
  });

  it("keys are stable across rebuilds, so a selection survives a new tree", () => {
    const a = flattenTree(buildLiveTree(frameTree(), "routes/todos/index.tsx", ROUTES));
    const b = flattenTree(buildLiveTree(frameTree(), "routes/todos/index.tsx", ROUTES));
    expect(a.map((row) => row.key)).toEqual(b.map((row) => row.key));
    expect(new Set(a.map((row) => row.key)).size).toBe(a.length);
  });
});

// ---------------------------------------------------------------------------
// The inspector
// ---------------------------------------------------------------------------

describe("live-model: inspectorModel", () => {
  const tree = buildLiveTree(frameTree(), "routes/todos/index.tsx", ROUTES);

  it("names the component, its file:line, a summary and what it depends on", () => {
    const node = findNode(tree, "routes/todos/index.tsx#TodoList");
    if (node === null) throw new Error("no node");
    const model = inspectorModel(node, [action()], TRACES);
    expect(model.name).toBe("TodoList");
    expect(model.src).toBe("routes/todos/index.tsx:12");
    expect(model.summary).toBe("Hydrated, ran once, reads 3 signals, 2 bound nodes");
    expect(model.depends).toEqual([
      { name: "todos", kind: "state", value: "[]" },
      { name: "left", kind: "compute", value: "0" },
      { name: "theme", kind: "state", value: '"dark"' },
    ]);
    expect(model.bound).toBe(2);
  });

  it("the data path follows the last action that touched it, rpc named from its trace", () => {
    const node = findNode(tree, "routes/todos/index.tsx#TodoList");
    if (node === null) throw new Error("no node");
    const model = inspectorModel(node, [action()], TRACES);
    expect(model.dataPath).toEqual([
      { side: "browser", label: "click button" },
      { side: "server", label: "rpc addTodo" },
      { side: "server", label: "sql insert into todos" },
      { side: "browser", label: 'todos = ["milk"]' },
      { side: "browser", label: "3 DOM patches" },
    ]);
  });

  it("without an action, the data path is the page load", () => {
    const node = findNode(tree, "routes/_layout.tsx#Nav");
    if (node === null) throw new Error("no node");
    const model = inspectorModel(node, [], TRACES);
    expect(model.dataPath).toEqual([
      { side: "server", label: "rendered to HTML" },
      { side: "browser", label: "shown as sent, no JS" },
    ]);
    expect(model.summary).toBe("Server only, ran once, reads no signals, 0 bound nodes");
    expect(model.lastPatch).toBeNull();
  });

  it("the last patch: the newest action that patched its nodes", () => {
    const node = findNode(tree, "routes/todos/index.tsx#TodoItem");
    if (node === null) throw new Error("no node");
    const model = inspectorModel(
      node,
      [action(), action({ id: 2, at: 200_000, patches: { count: 0, nodes: [] } })],
      TRACES,
    );
    expect(model.lastPatch).toEqual({
      at: 100_015,
      src: "routes/todos/index.tsx:30",
      label: "after click button",
      action: 1,
    });
    expect(model.summary).toBe(
      "Hydrated, 3 instances, ran 3 times, reads no signals, 3 bound nodes",
    );
  });
});

// ---------------------------------------------------------------------------
// The last 10 seconds
// ---------------------------------------------------------------------------

describe("live-model: callLabel", () => {
  it("reads the readable name off the trace, falling back to the hashed id", () => {
    expect(callLabel(action().calls[0] as ActionMessage["calls"][number], TRACES)).toBe("addTodo");
    expect(
      callLabel({ kind: "rpc", name: "a1b2c3", at: 0, ms: 1, status: 200, trace: null }, TRACES),
    ).toBe("a1b2c3");
    expect(
      callLabel({ kind: "nav", name: "/todos", at: 0, ms: 1, status: 200, trace: null }, TRACES),
    ).toBe("/todos");
  });
});

describe("live-model: laneLayout", () => {
  it("puts each part of an action on its lane, in time, linked in causal order", () => {
    const now = 100_000 + 5_000;
    const layout = laneLayout([action()], TRACES, now);
    expect(LANES).toEqual(["input", "signals", "dom", "server", "db"]);
    expect(layout.events.map((event) => [event.lane, event.label, event.start])).toEqual([
      ["input", "click button", 100_000],
      ["server", "addTodo", 100_002],
      ["db", "insert into todos", 100_005],
      ["signals", "todos", 100_013],
      ["dom", "3 patches", 100_015],
    ]);
    const first = layout.events[0];
    expect(first?.x).toBeCloseTo(0.5, 5);
    expect(layout.events[1]?.w).toBeCloseTo(10 / 10_000, 5);
    expect(layout.events.every((event) => event.action === 1)).toBe(true);
    expect(layout.events[1]?.trace).toBe("t1");
    const ids = layout.events.map((event) => event.id);
    expect(layout.links).toEqual([
      { from: ids[0], to: ids[1] },
      { from: ids[1], to: ids[2] },
      { from: ids[1], to: ids[3] },
      { from: ids[3], to: ids[4] },
    ]);
  });

  it("an action with no server call links its input straight to its writes and patches", () => {
    const local = action({ calls: [], writes: [], id: 4 });
    const layout = laneLayout([local], TRACES, 100_000 + 1_000);
    const ids = layout.events.map((event) => event.id);
    expect(layout.events.map((event) => event.lane)).toEqual(["input", "dom"]);
    expect(layout.links).toEqual([{ from: ids[0], to: ids[1] }]);
  });

  it("keeps only the last 10 seconds", () => {
    const old = action({ id: 9, at: 1_000 });
    const layout = laneLayout([old, action()], TRACES, 100_000 + 5_000);
    expect(layout.events.some((event) => event.action === 9)).toBe(false);
  });
});
