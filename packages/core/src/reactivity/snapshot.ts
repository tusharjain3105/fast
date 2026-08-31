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
 * A per-site scratch buffer gives the same guarantee without the per-write
 * allocation. The buffer is owned by one call site and never shared, so the only
 * hazard is reentrancy: a callback that re-enters the same site would otherwise
 * clobber the buffer the outer loop is still walking. That case takes an
 * allocating fallback, which keeps correctness identical and costs nothing in
 * the common path.
 */
export function createSnapshotIterator<T>(): (set: Set<T>, fn: (item: T) => void) => void {
  const buf: T[] = [];
  let busy = false;

  return function forEachSnapshot(set: Set<T>, fn: (item: T) => void): void {
    if (set.size === 0) return;

    // Reentrant call: the buffer is mid-walk, so snapshot into a fresh array.
    if (busy) {
      const copy = Array.from(set);
      for (let i = 0; i < copy.length; i++) fn(copy[i] as T);
      return;
    }

    busy = true;
    try {
      for (const item of set) buf.push(item);
      // Length is read once: callbacks may push to the Set, never to the buffer.
      const n = buf.length;
      for (let i = 0; i < n; i++) fn(buf[i] as T);
    } finally {
      // Cleared on the way out so a throwing callback cannot leak references
      // or leave a stale snapshot for the next notification.
      buf.length = 0;
      busy = false;
    }
  };
}
