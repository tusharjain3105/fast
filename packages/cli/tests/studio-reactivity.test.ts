import { describe, expect, it } from "bun:test";

import type { GraphDiff } from "../../core/src/devtools/graph";
import { createReactivityHub } from "../src/studio/reactivity";

// ---------------------------------------------------------------------------
// PRD-29 Task 4: server-side reactivity hub
// ---------------------------------------------------------------------------
describe("createReactivityHub() — snapshot + diffs", () => {
  it("stores an initial snapshot and serves it", () => {
    const hub = createReactivityHub();
    hub.ingest({
      type: "snapshot",
      nodes: [
        { id: "state#1", type: "state", name: "count", value: 0 },
        { id: "compute#1", type: "compute", name: "doubled", value: 0 },
      ],
      edges: [{ from: "state#1", to: "compute#1" }],
    });
    const snap = hub.snapshot();
    expect(snap.nodes).toHaveLength(2);
    expect(snap.edges).toContainEqual({ from: "state#1", to: "compute#1" });
  });

  it("applies change diffs to the stored graph and rebroadcasts to subscribers", () => {
    const hub = createReactivityHub();
    hub.ingest({
      type: "snapshot",
      nodes: [{ id: "state#1", type: "state", name: "count", value: 0 }],
      edges: [],
    });

    const received: GraphDiff[][] = [];
    hub.subscribe((diffs) => received.push(diffs));

    hub.ingest({ type: "diffs", diffs: [{ kind: "change", id: "state#1", value: 5 }] });

    expect(hub.snapshot().nodes[0].value).toBe(5);
    expect(received).toHaveLength(1);
    expect(received[0][0]).toMatchObject({ kind: "change", id: "state#1", value: 5 });
  });

  it("applies add/remove/edges diffs", () => {
    const hub = createReactivityHub();
    hub.ingest({ type: "snapshot", nodes: [], edges: [] });
    hub.ingest({
      type: "diffs",
      diffs: [
        { kind: "add", node: { id: "a", type: "state", value: 1 } },
        { kind: "add", node: { id: "c", type: "compute", value: 2 } },
        { kind: "edges", consumerId: "c", producerIds: ["a"] },
      ],
    });
    let snap = hub.snapshot();
    expect(snap.nodes).toHaveLength(2);
    expect(snap.edges).toContainEqual({ from: "a", to: "c" });

    hub.ingest({ type: "diffs", diffs: [{ kind: "remove", id: "a" }] });
    snap = hub.snapshot();
    expect(snap.nodes.find((n) => n.id === "a")).toBeUndefined();
    expect(snap.edges).toEqual([]);
  });

  it("stops notifying after unsubscribe", () => {
    const hub = createReactivityHub();
    hub.ingest({ type: "snapshot", nodes: [], edges: [] });
    const received: GraphDiff[][] = [];
    const off = hub.subscribe((diffs) => received.push(diffs));
    off();
    hub.ingest({
      type: "diffs",
      diffs: [{ kind: "add", node: { id: "x", type: "state", value: 1 } }],
    });
    expect(received).toEqual([]);
  });
});
