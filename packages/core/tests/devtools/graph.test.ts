import { describe, expect, it } from "bun:test";

import { createReactivityGraph, type GraphDiff } from "../../src/devtools/graph";

// A synchronous scheduler so batched flushes are deterministic in tests.
function syncGraph() {
  const graph = createReactivityGraph();
  return graph;
}

// ---------------------------------------------------------------------------
// Task 2: Graph collector
// ---------------------------------------------------------------------------
describe("createReactivityGraph() — nodes & edges", () => {
  it("registers nodes and surfaces their current value via peek in the snapshot", () => {
    const g = syncGraph();
    let v = 10;
    g.register({ id: "state#1", type: "state", peek: () => v });
    let snap = g.snapshot();
    expect(snap.nodes).toHaveLength(1);
    expect(snap.nodes[0]).toMatchObject({ id: "state#1", type: "state", value: 10 });
    v = 20;
    snap = g.snapshot();
    expect(snap.nodes[0].value).toBe(20);
  });

  it("records edges and reflects them in the snapshot", () => {
    const g = syncGraph();
    g.register({ id: "state#1", type: "state", peek: () => 1 });
    g.register({ id: "compute#1", type: "compute", peek: () => 2 });
    g.recordEdge("state#1", "compute#1");
    expect(g.snapshot().edges).toContainEqual({ from: "state#1", to: "compute#1" });
  });

  it("rebuilds a consumer's edges after clearEdges (dynamic deps)", () => {
    const g = syncGraph();
    g.register({ id: "a", type: "state", peek: () => 1 });
    g.register({ id: "b", type: "state", peek: () => 2 });
    g.register({ id: "c", type: "compute", peek: () => 3 });
    g.recordEdge("a", "c");
    expect(g.snapshot().edges).toContainEqual({ from: "a", to: "c" });

    g.clearEdges("c");
    g.recordEdge("b", "c");
    const edges = g.snapshot().edges;
    expect(edges).toContainEqual({ from: "b", to: "c" });
    expect(edges).not.toContainEqual({ from: "a", to: "c" });
  });

  it("removes a node (and its edges) on release", () => {
    const g = syncGraph();
    g.register({ id: "a", type: "state", peek: () => 1 });
    g.register({ id: "c", type: "compute", peek: () => 2 });
    g.recordEdge("a", "c");
    g.release("a");
    const snap = g.snapshot();
    expect(snap.nodes.find((n) => n.id === "a")).toBeUndefined();
    expect(snap.edges).not.toContainEqual({ from: "a", to: "c" });
  });
});

describe("createReactivityGraph() — change batching", () => {
  it("coalesces multiple changes per node into one diff at flush", () => {
    const g = syncGraph();
    let v = 0;
    g.register({ id: "s", type: "state", peek: () => v });
    const batches: GraphDiff[][] = [];
    g.subscribe((diffs) => batches.push(diffs));

    v = 1;
    g.recordChange("s");
    v = 2;
    g.recordChange("s");
    g._flush();

    const changes = batches.flat().filter((d) => d.kind === "change");
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ id: "s", value: 2 });
  });
});

describe("createReactivityGraph() — cycle detection", () => {
  it("returns no cycles for an acyclic graph", () => {
    const g = syncGraph();
    g.register({ id: "a", type: "state", peek: () => 1 });
    g.register({ id: "b", type: "compute", peek: () => 2 });
    g.recordEdge("a", "b");
    expect(g.detectCycles()).toEqual([]);
  });

  it("detects a dependency cycle and returns its path", () => {
    const g = syncGraph();
    g.register({ id: "a", type: "compute", peek: () => 1 });
    g.register({ id: "b", type: "compute", peek: () => 2 });
    // a depends on b, b depends on a → cycle.
    g.recordEdge("b", "a");
    g.recordEdge("a", "b");
    const cycles = g.detectCycles();
    expect(cycles.length).toBeGreaterThan(0);
    expect(cycles[0]).toEqual(expect.arrayContaining(["a", "b"]));
  });
});

// ---------------------------------------------------------------------------
// PRD-85 Task 1: graph nodes say which component owns them
// ---------------------------------------------------------------------------
describe("createReactivityGraph() - component ids", () => {
  it("keeps a node's component id in the snapshot and the add diff", () => {
    const g = syncGraph();
    const diffs: GraphDiff[] = [];
    g.subscribe((d) => diffs.push(...d));
    g.register({
      id: "state#1",
      type: "state",
      name: "count",
      component: "pages/page.tsx#Counter",
      peek: () => 0,
    });
    g._flush();

    expect(g.snapshot().nodes[0]).toMatchObject({ component: "pages/page.tsx#Counter" });
    const added = diffs.find((d) => d.kind === "add");
    expect(added?.kind === "add" ? added.node.component : undefined).toBe("pages/page.tsx#Counter");
  });

  it("keeps the component id when a node is renamed", () => {
    const g = syncGraph();
    g.register({ id: "a", type: "state", component: "m.tsx#A", peek: () => 1 });
    g.setName("a", "renamed");
    expect(g.snapshot().nodes[0]).toMatchObject({ name: "renamed", component: "m.tsx#A" });
  });

  it("omits the field for a node no component owns", () => {
    const g = syncGraph();
    g.register({ id: "a", type: "state", peek: () => 1 });
    expect(g.snapshot().nodes[0]?.component).toBeUndefined();
  });
});
