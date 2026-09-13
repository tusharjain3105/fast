// Dev-only registry of mounted component instances (PRD-46).
//
// Fast components run once. A component builds DOM, binds it to signals, and is
// then finished forever, so nothing in the framework records that a particular
// component produced a particular stretch of DOM. Hot replacement needs exactly
// that, plus the signals it created, so their values can be carried into the
// replacement.
//
// Nothing here is constructed unless the dev flag is on. The registry is not an
// empty map in production; it does not exist.

/** A signal as the registry cares about it: something with a readable value. */
export interface RecordedSignal {
  value: unknown;
  peek(): unknown;
}

export interface Instance {
  /** Component id, supplied by the compiler as `__fastId`. */
  readonly id: string;
  /**
   * The state signature this instance was built from, or null when the
   * compiler marked the component unswappable.
   *
   * Kept per instance rather than looked up from the current module, because
   * after an edit the module already holds the new signature and the question
   * is what the mounted copy was built with.
   */
  readonly signature: string | null;
  /**
   * Signals created during this component's single run, in creation order.
   *
   * Order is the whole matching scheme: a replacement's nth signal receives the
   * nth old value. It is only sound while the component's state signature is
   * unchanged, which is why the compiler emits one and the client bails when it
   * differs.
   */
  readonly signals: RecordedSignal[];
  /**
   * The props this component was called with.
   *
   * A replacement has to be rebuilt with them. A page is called with its route
   * params and a JSX component with whatever the parent passed, so rebuilding
   * with empty props renders a different thing than the one on screen: a blog
   * post loses its slug, a card loses its title.
   */
  readonly props: Record<string, unknown>;
  /**
   * The top-level nodes this component produced, in document order.
   *
   * Comment markers were the obvious alternative and are worse: they add DOM,
   * and h() returns a component's result untouched on the hydration path, so a
   * hydrated component would never receive them. Recording the nodes costs
   * nothing and behaves the same in both paths.
   */
  readonly nodes: Node[];
}

let enabled = false;
let registry: Map<string, Set<Instance>> | undefined;
let building: Instance | null = null;

/** Turns instance recording on. Called by the dev client entry only. */
export function _setHmrEnabled(next: boolean): void {
  enabled = next;
  if (!next) registry = undefined;
  else registry ??= new Map();
}

export function _resetHmrRegistry(): void {
  registry = enabled ? new Map() : undefined;
  building = null;
}

/** The registry, or undefined when disabled. */
export function hmrRegistry(): Map<string, Set<Instance>> | undefined {
  return registry;
}

export function getInstances(componentId: string): Instance[] {
  const set = registry?.get(componentId);
  return set === undefined ? [] : Array.from(set);
}

/**
 * Records a signal into the instance currently being built.
 *
 * A no-op when disabled or when no component is on the stack, which covers
 * every signal created at module scope or inside an event handler.
 */
export function recordSignal(signal: RecordedSignal): void {
  if (!enabled || building === null) return;
  building.signals.push(signal);
}

/**
 * Runs a component call with instance recording around it.
 *
 * Nested components each get their own instance: the stack is saved and
 * restored so a child's signals are not attributed to its parent.
 */
export function withInstance(
  componentId: string,
  run: () => Node,
  signature: string | null = null,
  props: Record<string, unknown> = {},
): Node {
  if (!enabled || registry === undefined) return run();

  const previous = building;
  const instance: Instance = { id: componentId, signature, signals: [], nodes: [], props };
  building = instance;
  let result: Node;
  try {
    result = run();
  } finally {
    building = previous;
  }

  // A fragment's children are moved out when it is inserted, so capture them
  // now, while they are still reachable and in order.
  if (result.nodeType === 11 /* DocumentFragment */) {
    instance.nodes.push(...Array.from(result.childNodes));
  } else {
    instance.nodes.push(result);
  }

  let set = registry.get(componentId);
  if (set === undefined) {
    set = new Set();
    registry.set(componentId, set);
  }
  set.add(instance);
  nodeOwner.set(result.nodeType === 11 ? (instance.nodes[0] ?? result) : result, instance);
  return result;
}

// Maps a component's first node to its instance, so unmount can find what to
// remove without scanning every instance in the registry.
const nodeOwner = new WeakMap<Node, Instance>();

/** Removes the instance owning `node`, if there is one. Called on unmount. */
export function releaseInstance(node: Node): void {
  if (!enabled || registry === undefined) return;
  const instance = nodeOwner.get(node);
  if (instance === undefined) return;
  registry.get(instance.id)?.delete(instance);
  nodeOwner.delete(node);
}

/** Reads the compiler-supplied component id from a component function. */
export function componentId(fn: unknown): string | undefined {
  return (fn as { __fastId?: string } | undefined)?.__fastId;
}

/** Reads the compiler-supplied state signature. null means never swappable. */
export function componentSignature(fn: unknown): string | null {
  return (fn as { __fastSig?: string | null } | undefined)?.__fastSig ?? null;
}

/** Registers an already-built instance. Used when a swap replaces one. */
export function adoptInstance(instance: Instance): void {
  if (!enabled || registry === undefined) return;
  let set = registry.get(instance.id);
  if (set === undefined) {
    set = new Set();
    registry.set(instance.id, set);
  }
  set.add(instance);
  const first = instance.nodes[0];
  if (first !== undefined) nodeOwner.set(first, instance);
}

/**
 * Registers `instance`, taking its node boundaries from the live document
 * rather than from whatever the component returned.
 *
 * Two paths need this. Hydration builds no DOM, so the returned value is a
 * fragment the caller discards. And a page component's output is inserted
 * between anchors the router owns, so the nodes that matter are the ones
 * actually sitting between them.
 */
export function adoptInstanceAt(instance: Instance, nodes: readonly Node[]): void {
  if (!enabled || registry === undefined) return;
  instance.nodes.length = 0;
  instance.nodes.push(...nodes);
  adoptInstance(instance);
}

/** Removes an instance directly, without going through the DOM. */
export function forgetInstance(instance: Instance): void {
  registry?.get(instance.id)?.delete(instance);
}

/** Builds an instance record by running `run` with recording active. */
export function buildInstance(
  componentIdValue: string,
  signature: string | null,
  run: () => Node,
  props: Record<string, unknown> = {},
): { instance: Instance; result: Node } {
  const previous = building;
  const instance: Instance = {
    id: componentIdValue,
    signature,
    signals: [],
    nodes: [],
    props,
  };
  building = instance;
  let result: Node;
  try {
    result = run();
  } finally {
    building = previous;
  }
  if (result.nodeType === 11) instance.nodes.push(...Array.from(result.childNodes));
  else instance.nodes.push(result);
  return { instance, result };
}
