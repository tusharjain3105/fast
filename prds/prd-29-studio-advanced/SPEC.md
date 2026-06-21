# PRD-29: Fast Studio — Reactivity Graph (reimagined)

## Overview

The Reactivity Graph is Fast Studio's marquee, framework-unique panel: a live diagram
of every `state()`, `store()`, `compute()`, and `query()` node, the dependency edges
between them, their current values updating in real time, and circular-dependency
diagnostics.

It cannot be built as "a UI over existing data" because **the reactivity engine has no
introspection today** — signals are anonymous closures with no id, no name, no global
registry, and no change events. This PRD therefore has two halves:

1. **Engine instrumentation** (core) — make the reactivity engine observable, at zero
   production cost and with no change to the fine-grained-reactivity contract.
2. **Bridge + panel** (studio) — ship the browser-side graph to Studio and render it.

The original PRD-29 also bundled Real-time Monitor, Session/Auth Inspector, Component
Inspector, and Form Inspector. Those are **deferred** to a later tier — they are
introspection over already-existing infra (like PRD-28 panels) and do not carry the
engine-instrumentation risk that justifies a dedicated PRD. This PRD is scoped to the
Reactivity Graph and the engine work it requires.

## Design principles (non-negotiable)

- **Zero production cost.** Instrumentation tree-shakes out of production builds; not
  even a branch remains on the hot path.
- **No public API breakage.** `state()/store()/compute()/query()` signatures are unchanged.
- **No reactivity regression.** The stable `notify` references and propagation logic in
  `state.ts`/`store.ts`/`compute.ts`/`batch.ts` are untouched. Devtools hooks are pure
  observers invoked *after* existing logic; they never alter notification order or content.
- **No memory leaks.** Observing the graph must not pin signals that would otherwise be
  garbage-collected.

## Architecture — three layers

```
app page (instrumented)  ──WebSocket──▶  dev server /__studio/reactivity
                                              │
                                              └── SSE (existing Studio events) ──▶  Studio UI: Reactivity Graph panel
```

### Layer 1 — Engine instrumentation (`packages/core/src/reactivity/`)

**`devtools-hooks.ts`** — a tiny hook holder imported by the primitives:

```ts
export type NodeType = "state" | "store" | "compute" | "query";
export interface DevtoolsHooks {
  register(node: { id: string; type: NodeType; peek: () => unknown }): void;
  recordEdge(producerId: string, consumerId: string): void;
  clearEdges(consumerId: string): void;
  recordChange(id: string): void;
  release(id: string): void;
}
let hooks: DevtoolsHooks | null = null;
export function _installDevtools(h: DevtoolsHooks): void { hooks = h; }
export function getDevtoolsHooks(): DevtoolsHooks | null { return hooks; }
```

The primitives import only this module (no heavy graph logic). The real collector
(Layer 2) is imported **only** when `_installDevtools` is called, so a production bundle
that never installs it tree-shakes the whole subsystem. Hot-path cost when not installed
is a single `if (hooks)` null check (and in production, `hooks` is permanently null).

**`context.ts`** gains an internal active-owner id — the only signature touch:

```ts
let activeOwnerId: string | null = null;
export function withTracking<T>(effect, fn, ownerId?: string): T { /* save/restore both */ }
export function getActiveOwnerId(): string | null { return activeOwnerId; }
```

`withTracking` is the single chokepoint where a consumer (compute/query) establishes
itself as the active dependency-collector, so it is exactly where the consumer end of an
edge is known.

**Each primitive** allocates a dev id at creation and calls the guarded hooks:
- On creation: `hooks?.register({ id, type, peek })`.
- In the `.value` getter, after the existing `effects.add(effect)`:
  `const h = getDevtoolsHooks(); if (h) { const o = getActiveOwnerId(); if (o) h.recordEdge(myId, o); }`
- `compute.evaluate()` / `query._run()` pass their own id as `ownerId` to `withTracking`
  and call `hooks?.clearEdges(myId)` first (dependency set may change between evaluations).
- `notify()` / `flushSubscribers()` / store notifier call `hooks?.recordChange(myId)`
  **after** the existing notification path runs.
- `store()` ids are per-path (e.g. `store#2:address.city`), matching its property-level model.

### Layer 2 — Graph collector (`packages/core/src/devtools/graph.ts`)

Implements `DevtoolsHooks`. Imported only when devtools is enabled.

- `nodes: Map<id, { type; name?; valueRef: WeakRef<{ peek }> }>`
- `edges: Map<consumerId, Set<producerId>>`
- **GC safety**: value-readers held via `WeakRef`; a `FinalizationRegistry` calls
  `release(id)` when a node is collected — unmounted components drop out automatically,
  no leaks, no dead nodes.
- **Change batching**: `recordChange` marks dirty and coalesces to one flush per
  animation frame (satisfies the "1000+ events/s without jank" constraint).
- **Cycle detection**: DFS over `edges` returns cycle paths for the UI to highlight.
- **Snapshot/diff API**: `snapshot()` → `{ nodes, edges }`; a subscription emits batched
  diffs (`change` / `add` / `remove` / `edges`).

DOM bindings (reactive text/attributes from `h()`) are **not** individual nodes — each
signal carries a collapsed `domSubscribers` count instead, so a real page's hundreds of
text bindings don't swamp the graph.

### Layer 3 — Bridge + Studio panel

- **Client bootstrap** (PRD-33) calls `_installDevtools()` and opens a WebSocket to
  `/__studio/reactivity` **only** when dev + Studio are enabled (gated by an injected
  `window.__FAST_DEVTOOLS__` flag). Sends an initial snapshot, then batched diffs.
- **Dev server** accepts the WS, retains the latest snapshot, and rebroadcasts diffs over
  the **existing** Studio events SSE channel (reuses PRD-28 Layer-3 infra).
- **Studio panel**: SVG/canvas graph with viewport culling (500+ nodes), node = type
  badge + name + current value, edges = dependency arrows, click-to-highlight
  dependents/dependencies, circular deps drawn in red with the cycle path.

## Naming (compiler-injected)

Anonymous closures make `state#1 → compute#4` useless, so names come from the compiler:

- The Fast compiler, **in dev only**, detects `const count = state(0)` (and `store`/
  `compute`/`query`) and wraps the call: `const count = __tag(state(0), "count")`, where
  `__tag` is a dev-only identity that names the registered node. Automatic, zero API
  surface, **not emitted in production** → no cost.
- **Fallback**: when a name can't be inferred (e.g. a signal returned from a factory),
  the node shows its `type#seq` id.
- **Escape hatch**: a dev-only explicit name for cases the compiler can't reach.

## Phasing

1. **Engine hooks** (Layer 1) — provable in isolation with a fake `DevtoolsHooks`.
2. **Graph collector** (Layer 2) — nodes/edges/GC/cycles/diffs, unit-tested.
3. **Compiler naming** — dev-only `__tag` pass + fallback.
4. **Bridge** (Layer 3 transport) — app→server→Studio over WS+SSE.
5. **Reactivity Graph panel** — the Fast-authored Studio UI.

## Constraints

- Disabling devtools (the default) must result in **zero** hook invocations — asserted by test.
- Graph must render 500+ nodes without browser jank (viewport culling).
- Change stream must absorb 1000+ events/s via per-frame batched rendering.
- Instrumentation must not change app memory behaviour (WeakRef + FinalizationRegistry).

## Out of scope (this PRD)

- Real-time Monitor, Session/Auth Inspector, Component Inspector, Form Inspector
  (later Studio tier — introspection over existing infra, no engine work).
- Time-travel / signal-history debugging.
- Production monitoring (Studio is dev-only).
