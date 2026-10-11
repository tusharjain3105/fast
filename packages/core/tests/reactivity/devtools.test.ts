import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute } from "../../src/reactivity/compute";
import {
  __fastDevName,
  _installDevtools,
  _resetDevtools,
  type DevtoolsHooks,
  type NodeType,
} from "../../src/reactivity/devtools-hooks";
import { _setSSR } from "../../src/reactivity/env";
import { query } from "../../src/reactivity/query";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";

// A recording fake that captures every hook call for assertions.
interface RegisteredNode {
  id: string;
  type: NodeType;
  name?: string;
  component?: string;
  peek: () => unknown;
}
function makeRecorder() {
  const nodes: RegisteredNode[] = [];
  const edges: Array<[string, string]> = [];
  const cleared: string[] = [];
  const changes: string[] = [];
  const released: string[] = [];
  const hooks: DevtoolsHooks = {
    register: (n) => nodes.push(n),
    recordEdge: (p, c) => edges.push([p, c]),
    clearEdges: (c) => cleared.push(c),
    recordChange: (id) => changes.push(id),
    release: (id) => released.push(id),
  };
  return { hooks, nodes, edges, cleared, changes, released };
}

// ---------------------------------------------------------------------------
// Task 1: Engine instrumentation hooks
// ---------------------------------------------------------------------------
describe("reactivity devtools hooks — instrumentation", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _resetDevtools();
    _setSSR(true);
  });

  it("registers a node for state() and compute() when devtools is installed", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    const count = state(0);
    const doubled = compute(() => count.value * 2);
    // Force evaluation so compute registers + tracks.
    expect(doubled.value).toBe(0);

    const types = r.nodes.map((n) => n.type);
    expect(types).toContain("state");
    expect(types).toContain("compute");
  });

  it("records a dependency edge from the state node to the compute node", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    const count = state(5);
    const doubled = compute(() => count.value * 2);
    expect(doubled.value).toBe(10);

    const stateNode = r.nodes.find((n) => n.type === "state");
    const computeNode = r.nodes.find((n) => n.type === "compute");
    expect(stateNode).toBeDefined();
    expect(computeNode).toBeDefined();
    // Edge: producer = state, consumer = compute.
    expect(r.edges).toContainEqual([stateNode!.id, computeNode!.id]);
  });

  it("clears a compute's edges before re-evaluating (dynamic deps)", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    const count = state(1);
    const doubled = compute(() => count.value * 2);
    expect(doubled.value).toBe(2);
    const computeNode = r.nodes.find((n) => n.type === "compute")!;

    count.value = 3; // invalidate
    expect(doubled.value).toBe(6); // re-evaluate
    expect(r.cleared).toContain(computeNode.id);
  });

  it("records a change when a state value actually changes", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    const count = state(0);
    const stateNode = r.nodes.find((n) => n.type === "state")!;

    count.value = 1;
    expect(r.changes).toContain(stateNode.id);

    r.changes.length = 0;
    count.value = 1; // no-op (Object.is) → no change recorded
    expect(r.changes).toEqual([]);
  });

  it("exposes the live value via the registered peek()", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    const count = state(42);
    const node = r.nodes.find((n) => n.type === "state")!;
    expect(node.peek()).toBe(42);
    count.value = 99;
    expect(node.peek()).toBe(99);
  });

  it("registers a per-path node and records changes for store()", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    const user = store({ name: "ada", address: { city: "london" } });
    // Track a path so it registers.
    const greeting = compute(() => `Hi ${user.name}`);
    expect(greeting.value).toBe("Hi ada");

    expect(r.nodes.some((n) => n.type === "store")).toBe(true);
    user.name = "grace";
    expect(r.changes.length).toBeGreaterThan(0);
  });

  it("applies a compiler-injected name (__fastDevName) to the next node", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    // Mirrors what the compiler emits: (__fastDevName("count"), state(0)).
    __fastDevName("count");
    state(0);
    // A second signal with no name must not inherit the previous one.
    state(1);

    const named = r.nodes.find((n) => n.name === "count");
    expect(named).toBeDefined();
    expect(named!.type).toBe("state");
    const unnamed = r.nodes.filter((n) => n.type === "state" && n.name === undefined);
    expect(unnamed.length).toBe(1);
  });

  it("registers query() as a single node and suppresses its internal states", async () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    const q = query<number>(() => Promise.resolve(7));
    await Promise.resolve();
    await q._ssrPromise; // no-op on client, but harmless

    const queryNodes = r.nodes.filter((n) => n.type === "query");
    const stateNodes = r.nodes.filter((n) => n.type === "state");
    expect(queryNodes).toHaveLength(1);
    // The four internal states (_data/_loading/_error/_status) must NOT register.
    expect(stateNodes).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Stability guarantees: zero calls when disabled, no behavioural change
// ---------------------------------------------------------------------------
describe("reactivity devtools hooks — stability", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _resetDevtools();
    _setSSR(true);
  });

  it("invokes no hooks when devtools is not installed", () => {
    const r = makeRecorder();
    // Intentionally NOT installed.
    const count = state(0);
    const doubled = compute(() => count.value * 2);
    void doubled.value;
    count.value = 1;
    void doubled.value;

    expect(r.nodes).toEqual([]);
    expect(r.edges).toEqual([]);
    expect(r.changes).toEqual([]);
  });

  it("stops invoking hooks after devtools is reset", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);
    state(0); // registers
    const before = r.nodes.length;
    expect(before).toBeGreaterThan(0);

    _resetDevtools();
    state(0); // must NOT register
    expect(r.nodes.length).toBe(before);
  });

  it("does not change reactive propagation (value correctness) when installed", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    const a = state(2);
    const b = compute(() => a.value + 1);
    const seen: number[] = [];
    b.subscribe((v) => seen.push(v));

    a.value = 10;
    expect(b.value).toBe(11);
    expect(seen).toEqual([11]);
  });
});

// ---------------------------------------------------------------------------
// PRD-85 Task 1: a named node carries its owning component id
// ---------------------------------------------------------------------------
describe("reactivity devtools hooks - component ids", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _resetDevtools();
    _setSSR(true);
  });

  it("passes the compiler's component id through register()", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    __fastDevName("count", "pages/page.tsx#Counter");
    state(0);
    __fastDevName("doubled", "pages/page.tsx#Counter");
    compute(() => 1).value;
    __fastDevName("theme");
    state("light");

    expect(r.nodes.find((n) => n.name === "count")?.component).toBe("pages/page.tsx#Counter");
    expect(r.nodes.find((n) => n.name === "doubled")?.component).toBe("pages/page.tsx#Counter");
    expect(r.nodes.find((n) => n.name === "theme")?.component).toBeUndefined();
  });

  it("gives every path node of a store the store's component id", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    __fastDevName("user", "pages/page.tsx#Profile");
    const user = store({ name: "ada", age: 3 });
    compute(() => `${user.name}${user.age}`).value;

    const paths = r.nodes.filter((n) => n.type === "store");
    expect(paths.length).toBeGreaterThan(1);
    for (const node of paths) expect(node.component).toBe("pages/page.tsx#Profile");
  });

  it("passes the component id through to a query() node", async () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    __fastDevName("posts", "pages/page.tsx#Feed");
    const q = query<number>(() => Promise.resolve(7));
    await Promise.resolve();
    await q._ssrPromise;

    const node = r.nodes.find((n) => n.type === "query");
    expect(node?.name).toBe("posts");
    expect(node?.component).toBe("pages/page.tsx#Feed");
  });

  it("does not leak a component id onto the next unnamed node", () => {
    const r = makeRecorder();
    _installDevtools(r.hooks);

    __fastDevName("count", "pages/page.tsx#Counter");
    state(0);
    state(1);

    expect(r.nodes.filter((n) => n.component !== undefined)).toHaveLength(1);
  });
});
