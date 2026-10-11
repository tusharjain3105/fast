/**
 * Allocation-free snapshot iteration over a Set.
 *
 * Every notify() in the reactivity core has to iterate its subscriber Set
 * against a *stable snapshot*, because callbacks mutate the Set while we are
 * iterating it: compute()'s evaluate() re-registers a scoped effect on the very
 * node being notified, and iterating the live Set would revisit that addition
 * and loop forever. `Array.from(set).forEach(...)` gives that guarantee, but it
 * allocates an array on every write, on the hottest path in the framework.
 *
 * The buffers are pooled by nesting depth rather than owned per signal. A
 * reactive cascade is re-entrant by nature (notifying one signal runs effects
 * that notify others), so a single shared buffer would collide constantly, and
 * a buffer per signal would add a few hundred bytes to every state(), store()
 * and compute() ever created. Indexing by depth costs nothing per instance and
 * still never allocates: the pool grows once, to the deepest cascade the app
 * actually reaches, and is reused from then on.
 */
const pool: unknown[][] = [];
let depth = 0;

export function forEachSnapshot<T>(set: Set<T> | Iterator<T>, fn: (item: T) => void): void {
  // A Map's keys() iterator has no size; it still gets the same snapshot guarantee.
  if (set instanceof Set && set.size === 0) return;

  const buf = (pool[depth] ??= []) as T[];
  depth++;
  try {
    for (const item of set as Iterable<T>) buf.push(item);
    // Read the length once: callbacks may add to the Set, but the snapshot they
    // see must not grow underneath them.
    const n = buf.length;
    for (let i = 0; i < n; i++) fn(buf[i] as T);
  } finally {
    // Cleared on the way out so a throwing callback cannot leak references or
    // leave a stale snapshot for the next notification at this depth.
    buf.length = 0;
    depth--;
  }
}

/** Test seam: the pool is process-wide, so tests that assert on it need a reset. */
export function _resetSnapshotPool(): void {
  pool.length = 0;
  depth = 0;
}
