// Reactivity graph collector — the concrete DevtoolsHooks implementation behind the
// Studio Reactivity Graph panel. Imported only when devtools is enabled (the primitives
// reference the tiny devtools-hooks holder, never this module), so it is fully
// tree-shaken from production builds.
//
// Stability guarantees this module upholds:
//   - Node value readers are held via WeakRef + a FinalizationRegistry auto-releases
//     collected nodes, so observing the graph never pins signals that would otherwise
//     be garbage-collected (no leaks, no dead nodes).
//   - Change events are coalesced into one batched flush per frame so a high-frequency
//     update storm cannot starve the main thread.

import type { DevtoolsHooks, NodeType } from "../reactivity/devtools-hooks";

export interface GraphNode {
  id: string;
  type: NodeType;
  name?: string;
  // The id of the component that declared it ("pages/page.tsx#Counter"), when known.
  component?: string;
  value: unknown;
}

export interface GraphEdge {
  from: string; // producer
  to: string; // consumer
}

export interface GraphSnapshot {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type GraphDiff =
  | { kind: "add"; node: GraphNode }
  | { kind: "remove"; id: string }
  | { kind: "change"; id: string; value: unknown }
  | { kind: "edges"; consumerId: string; producerIds: string[] };

export interface ReactivityGraph extends DevtoolsHooks {
  snapshot(): GraphSnapshot;
  subscribe(listener: (diffs: GraphDiff[]) => void): () => void;
  detectCycles(): string[][];
  setName(id: string, name: string): void;
  // Force a synchronous flush of pending diffs (used in tests).
  _flush(): void;
}

interface InternalNode {
  type: NodeType;
  name?: string;
  component?: string;
  ref: WeakRef<{ peek: () => unknown }>;
}

export interface GraphOptions {
  // Schedules a batched flush. Defaults to queueMicrotask. Real usage passes
  // requestAnimationFrame; tests can drive it synchronously via _flush().
  scheduleFlush?: (cb: () => void) => void;
}

export function createReactivityGraph(options: GraphOptions = {}): ReactivityGraph {
  const nodes = new Map<string, InternalNode>();
  const edges = new Map<string, Set<string>>(); // consumerId → producerIds
  const listeners = new Set<(diffs: GraphDiff[]) => void>();

  // Diff accumulation between flushes.
  const pending: GraphDiff[] = [];
  const dirtyValues = new Set<string>();
  const dirtyEdges = new Set<string>();
  let flushScheduled = false;

  const scheduleFlush =
    options.scheduleFlush ??
    ((cb: () => void) => {
      queueMicrotask(cb);
    });

  // FinalizationRegistry is available in Bun and modern browsers. Guard for older
  // environments where it is absent — GC-based release simply won't fire there.
  const FinalizationRegistryCtor =
    typeof FinalizationRegistry !== "undefined" ? FinalizationRegistry : null;
  const finalizers = FinalizationRegistryCtor
    ? new FinalizationRegistryCtor((id: string) => release(id))
    : null;

  function readValue(id: string): unknown {
    const node = nodes.get(id);
    const target = node?.ref.deref();
    return target ? target.peek() : undefined;
  }

  function requestFlush(): void {
    if (flushScheduled) return;
    flushScheduled = true;
    scheduleFlush(() => {
      flushScheduled = false;
      flush();
    });
  }

  function flush(): void {
    const diffs: GraphDiff[] = pending.splice(0);
    for (const consumerId of dirtyEdges) {
      if (!nodes.has(consumerId)) continue;
      diffs.push({
        kind: "edges",
        consumerId,
        producerIds: Array.from(edges.get(consumerId) ?? []),
      });
    }
    dirtyEdges.clear();
    for (const id of dirtyValues) {
      if (!nodes.has(id)) continue;
      diffs.push({ kind: "change", id, value: readValue(id) });
    }
    dirtyValues.clear();
    if (diffs.length === 0) return;
    for (const listener of listeners) listener(diffs);
  }

  // Leaves `component` off entirely when unknown, so a snapshot of an unowned
  // node serializes exactly as it did before component ids existed.
  function graphNode(id: string, node: InternalNode, value: unknown): GraphNode {
    const out: GraphNode = { id, type: node.type, name: node.name, value };
    if (node.component !== undefined) out.component = node.component;
    return out;
  }

  function register(node: {
    id: string;
    type: NodeType;
    name?: string;
    component?: string;
    peek: () => unknown;
  }): void {
    const target = { peek: node.peek };
    const internal: InternalNode = {
      type: node.type,
      name: node.name,
      component: node.component,
      ref: new WeakRef(target),
    };
    nodes.set(node.id, internal);
    finalizers?.register(target, node.id);
    pending.push({ kind: "add", node: graphNode(node.id, internal, node.peek()) });
    requestFlush();
  }

  function recordEdge(producerId: string, consumerId: string): void {
    let set = edges.get(consumerId);
    if (!set) {
      set = new Set();
      edges.set(consumerId, set);
    }
    if (!set.has(producerId)) {
      set.add(producerId);
      dirtyEdges.add(consumerId);
      requestFlush();
    }
  }

  function clearEdges(consumerId: string): void {
    if (edges.has(consumerId)) {
      edges.delete(consumerId);
      dirtyEdges.add(consumerId);
      requestFlush();
    }
  }

  function recordChange(id: string): void {
    dirtyValues.add(id);
    requestFlush();
  }

  function release(id: string): void {
    if (!nodes.has(id)) return;
    nodes.delete(id);
    edges.delete(id);
    // Drop this id from any consumer's producer set.
    for (const [consumerId, producers] of edges) {
      if (producers.delete(id)) dirtyEdges.add(consumerId);
    }
    dirtyValues.delete(id);
    pending.push({ kind: "remove", id });
    requestFlush();
  }

  function setName(id: string, name: string): void {
    const node = nodes.get(id);
    if (!node) return;
    node.name = name;
    // Re-emit as an upsert so live consumers pick up the name.
    pending.push({ kind: "add", node: graphNode(id, node, readValue(id)) });
    requestFlush();
  }

  function snapshot(): GraphSnapshot {
    const snapNodes: GraphNode[] = [];
    for (const [id, node] of nodes) {
      snapNodes.push(graphNode(id, node, readValue(id)));
    }
    const snapEdges: GraphEdge[] = [];
    for (const [consumerId, producers] of edges) {
      if (!nodes.has(consumerId)) continue;
      for (const producerId of producers) {
        if (nodes.has(producerId)) snapEdges.push({ from: producerId, to: consumerId });
      }
    }
    return { nodes: snapNodes, edges: snapEdges };
  }

  // DFS over consumer→producer edges, collecting any cycle paths.
  function detectCycles(): string[][] {
    const cycles: string[][] = [];
    const state = new Map<string, "visiting" | "done">();
    const stack: string[] = [];

    function visit(id: string): void {
      const s = state.get(id);
      if (s === "done") return;
      if (s === "visiting") {
        // Found a back-edge — slice the stack from the first occurrence.
        const start = stack.indexOf(id);
        if (start !== -1) cycles.push(stack.slice(start));
        return;
      }
      state.set(id, "visiting");
      stack.push(id);
      for (const producer of edges.get(id) ?? []) {
        if (nodes.has(producer)) visit(producer);
      }
      stack.pop();
      state.set(id, "done");
    }

    for (const id of nodes.keys()) {
      if (!state.has(id)) visit(id);
    }
    return cycles;
  }

  return {
    register,
    recordEdge,
    clearEdges,
    recordChange,
    release,
    setName,
    snapshot,
    subscribe(listener: (diffs: GraphDiff[]) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    detectCycles,
    _flush: flush,
  };
}
