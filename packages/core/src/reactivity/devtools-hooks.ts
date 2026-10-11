// Reactivity devtools hook holder. This is the ONLY devtools module the reactivity
// primitives import — it is intentionally tiny and dependency-free so that a production
// bundle which never calls _installDevtools() tree-shakes the entire graph subsystem.
//
// When no hooks are installed (the default, and always in production), the only cost on
// the hot path is a single `if (getDevtoolsHooks())` null check. The hooks are pure
// observers: the primitives call them AFTER their existing reactivity logic, so
// installing devtools never changes notification order or content.

export type NodeType = "state" | "store" | "compute" | "query";

export interface DevtoolsHooks {
  // Register a reactive node. `peek` reads the current value without tracking.
  // `name` is the compiler-injected variable name when available, and
  // `component` the id of the component that declared it.
  register(node: {
    id: string;
    type: NodeType;
    name?: string;
    component?: string;
    peek: () => unknown;
  }): void;
  // Record a dependency edge: `consumerId` (a compute/query) depends on `producerId`.
  recordEdge(producerId: string, consumerId: string): void;
  // Drop a consumer's recorded edges before it re-evaluates (deps may change).
  clearEdges(consumerId: string): void;
  // Signal that a node's value may have changed.
  recordChange(id: string): void;
  // Release a node (used by the collector's GC path).
  release(id: string): void;
}

let hooks: DevtoolsHooks | null = null;
let idCounter = 0;
// Suppression depth — lets a primitive (e.g. query) create internal signals without
// registering them as their own graph nodes.
let suppressDepth = 0;
// The compiler emits `(__fastDevName("x", "<file>#<Component>"), state(0))` in dev so
// the name is set immediately before the creator runs; the creator consumes it during
// register.
let pendingName: string | null = null;
let pendingComponent: string | null = null;

export interface PendingDevName {
  name?: string;
  component?: string;
}

/**
 * Compiler-injected (dev-only) — record the name of the next reactive node to be
 * created, and the component that declares it. Public-ish (double-underscore)
 * because the compiler emits calls to it.
 */
export function __fastDevName(name: string, component?: string): void {
  pendingName = name;
  pendingComponent = component ?? null;
}

/** Consume the pending compiler-injected name and component id, if any. */
export function takePendingDevName(): PendingDevName {
  const taken: PendingDevName = {};
  if (pendingName !== null) taken.name = pendingName;
  if (pendingComponent !== null) taken.component = pendingComponent;
  pendingName = null;
  pendingComponent = null;
  return taken;
}

/** Install (or, with null, uninstall) the devtools hooks. Called once at dev bootstrap. */
export function _installDevtools(installed: DevtoolsHooks | null): void {
  hooks = installed;
}

/** The active hooks, or null when devtools is disabled or currently suppressed. */
export function getDevtoolsHooks(): DevtoolsHooks | null {
  return suppressDepth > 0 ? null : hooks;
}

/** Allocate a stable, unique dev id for a node. Only called when devtools is enabled. */
export function nextDevId(type: NodeType): string {
  return `${type}#${++idCounter}`;
}

/** Run `fn` with node registration/tracking suppressed (for internal signals). */
export function withDevtoolsSuppressed<T>(fn: () => T): T {
  suppressDepth++;
  try {
    return fn();
  } finally {
    suppressDepth--;
  }
}

/** Test-only — uninstall hooks and reset the id counter. */
export function _resetDevtools(): void {
  hooks = null;
  idCounter = 0;
  suppressDepth = 0;
  pendingName = null;
  pendingComponent = null;
}
