// Server-side reactivity hub. The instrumented app page streams its graph here over a
// WebSocket (initial snapshot, then batched diffs); the hub keeps the current graph by
// applying the diffs and rebroadcasts them to Studio UI clients over SSE. A late-joining
// Studio client fetches the current snapshot, then follows the live diff stream.

import type { GraphDiff, GraphNode, GraphSnapshot } from "../../../core/src/devtools/graph";

// Messages the app-page bridge sends over the WebSocket.
export type BridgeMessage =
  | { type: "snapshot"; nodes: GraphNode[]; edges: GraphSnapshot["edges"] }
  | { type: "diffs"; diffs: GraphDiff[] };

export interface ReactivityHub {
  // Ingest a message from the app-page bridge; broadcasts diffs to SSE subscribers.
  ingest(message: BridgeMessage): void;
  // Current graph for initial paint.
  snapshot(): GraphSnapshot;
  // Subscribe a Studio UI client to live diffs; returns an unsubscribe fn.
  subscribe(listener: (diffs: GraphDiff[]) => void): () => void;
  // Drop the graph (e.g. when the app page disconnects).
  clear(): void;
}

export function createReactivityHub(): ReactivityHub {
  let nodes = new Map<string, GraphNode>();
  let edges = new Map<string, Set<string>>(); // consumerId → producerIds
  const subscribers = new Set<(diffs: GraphDiff[]) => void>();

  function reset(snapshot: { nodes: GraphNode[]; edges: GraphSnapshot["edges"] }): void {
    nodes = new Map(snapshot.nodes.map((n) => [n.id, n]));
    edges = new Map();
    for (const edge of snapshot.edges) {
      let set = edges.get(edge.to);
      if (!set) {
        set = new Set();
        edges.set(edge.to, set);
      }
      set.add(edge.from);
    }
  }

  function applyDiff(diff: GraphDiff): void {
    switch (diff.kind) {
      case "add":
        nodes.set(diff.node.id, diff.node);
        break;
      case "remove":
        nodes.delete(diff.id);
        edges.delete(diff.id);
        for (const producers of edges.values()) producers.delete(diff.id);
        break;
      case "change": {
        const node = nodes.get(diff.id);
        if (node) nodes.set(diff.id, { ...node, value: diff.value });
        break;
      }
      case "edges":
        edges.set(diff.consumerId, new Set(diff.producerIds));
        break;
    }
  }

  function ingest(message: BridgeMessage): void {
    if (message.type === "snapshot") {
      reset(message);
      return;
    }
    for (const diff of message.diffs) applyDiff(diff);
    for (const listener of subscribers) listener(message.diffs);
  }

  function snapshot(): GraphSnapshot {
    const snapEdges: GraphSnapshot["edges"] = [];
    for (const [consumerId, producers] of edges) {
      if (!nodes.has(consumerId)) continue;
      for (const producerId of producers) {
        if (nodes.has(producerId)) snapEdges.push({ from: producerId, to: consumerId });
      }
    }
    return { nodes: Array.from(nodes.values()), edges: snapEdges };
  }

  function subscribe(listener: (diffs: GraphDiff[]) => void): () => void {
    subscribers.add(listener);
    return () => subscribers.delete(listener);
  }

  function clear(): void {
    nodes = new Map();
    edges = new Map();
  }

  return { ingest, snapshot, subscribe, clear };
}
