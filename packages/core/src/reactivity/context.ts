// The active effect is the re-run function of the currently executing compute().
// When state() is read inside withTracking(), it registers the active effect
// as a subscriber so it is called when the value changes.
export type Effect = () => void;

let activeEffect: Effect | null = null;

// Devtools-only: the id of the node (compute/query) that owns the active effect.
// Lets a signal read identify WHICH logical node depends on it, so the devtools
// graph can record a producer→consumer edge. Null when no owner / devtools off.
let activeOwnerId: string | null = null;

// The subscriber sets the active effect was added to, when its owner keeps them
// (PRD-141): a compute or query that can be disposed removes its effect from
// each of them. Null for everything else, which pays one null check per read.
let activeSources: Set<Set<Effect>> | null = null;

// Run fn inside a tracking scope. Any state() reads inside fn will register
// effect as a subscriber. Restores the previous active effect on exit so
// nested withTracking() calls are fully isolated. `ownerId` (devtools-only)
// tags the active effect with its owning node id.
export function withTracking<T>(
  effect: Effect | null,
  fn: () => T,
  ownerId: string | null = null,
): T {
  return _trackInto(effect, null, fn, ownerId);
}

/** withTracking() that also collects, into `sources`, every subscriber set `effect` joins. Internal. */
export function _trackInto<T>(
  effect: Effect | null,
  sources: Set<Set<Effect>> | null,
  fn: () => T,
  ownerId: string | null = null,
): T {
  const previousEffect = activeEffect;
  const previousOwner = activeOwnerId;
  const previousSources = activeSources;
  activeEffect = effect;
  activeOwnerId = ownerId;
  activeSources = sources;
  try {
    return fn();
  } finally {
    activeEffect = previousEffect;
    activeOwnerId = previousOwner;
    activeSources = previousSources;
  }
}

/** Called by a signal right after it adds the active effect to `subscribers`. */
export function noteSource(subscribers: Set<Effect>): void {
  if (activeSources !== null) activeSources.add(subscribers);
}

/** Removes `effect` from every set collected for it and forgets them. */
export function unlinkEffect(effect: Effect | null, sources: Set<Set<Effect>>): void {
  if (effect !== null) for (const subscribers of sources) subscribers.delete(effect);
  sources.clear();
}

/**
 * Runs `fn` with tracking off and returns its value: reads inside subscribe
 * nothing, so the caller keeps a one-time snapshot. The general form of
 * `.peek()`, for any expression (a store member chain included). The compiler
 * never treats a `const x = snapshot(...)` as a reactive alias (PRD-124).
 */
export function snapshot<T>(fn: () => T): T {
  return withTracking(null, fn);
}

// Called by state() getter to retrieve the currently active effect, if any.
export function getActiveEffect(): Effect | null {
  return activeEffect;
}

// Devtools-only: the owning node id of the active effect, if any.
export function getActiveOwnerId(): string | null {
  return activeOwnerId;
}

// Counts every read of a reactive source, on the server too, where tracking is
// off. An imported read compares it before and after to learn, the same way on
// both sides, whether it read anything reactive (PRD-113).
let reactiveReadCount = 0;

export function noteReactiveRead(): void {
  reactiveReadCount++;
}

export function getReactiveReadCount(): number {
  return reactiveReadCount;
}

// Every state() and compute() object, so a bare import tested in JSX can be told
// apart from a look-alike ({ value, peek, subscribe }) without reading any of its
// properties (PRD-114). A WeakSet rather than a symbol key: object spread copies an
// enumerable symbol onto a plain object, and defineProperty per signal costs more.
const signalObjects = new WeakSet<object>();

export function markSignal<T extends object>(signal: T): T {
  signalObjects.add(signal);
  return signal;
}

export function isSignal(value: unknown): value is { readonly value: unknown } {
  return typeof value === "object" && value !== null && signalObjects.has(value);
}

// Test-only (PRD-141): how many effects and callbacks a signal notifies, so a
// test can assert that what a removed part of the page subscribed is gone. Off
// unless a test turns it on; a signal made while off has no count.
let subscriberCounts: WeakMap<object, () => number> | null = null;

export function _countSubscribers(on: boolean): void {
  subscriberCounts = on ? new WeakMap() : null;
}

export function countingSubscribers(): boolean {
  return subscriberCounts !== null;
}

export function recordSubscriberCount(signal: object, count: () => number): void {
  subscriberCounts?.set(signal, count);
}

export function _subscriberCount(signal: object): number {
  const count = subscriberCounts?.get(signal);
  if (count === undefined)
    throw new Error("[fast] _subscriberCount: signal made while not counting");
  return count();
}
