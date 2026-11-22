// Whether a context belongs to a cache fill that records request reads (PRD-105).
// Apart from request-reads.ts so the render, which reaches browser bundles, never
// pulls the tracker itself in.

// Answered by a tracked context only, so a render can tell a fill from a plain request.
export const TRACKED_FILL = Symbol.for("fast.trackedFill");

/** True for the context of a cache fill that records request reads. */
export function isTrackedFill(context: unknown): boolean {
  if (typeof context !== "object" || context === null) return false;
  return Object.is((context as Record<symbol, unknown>)[TRACKED_FILL], true);
}

/**
 * Marks a context derived from a tracked fill's (a render's own copy) as part of that
 * fill, so code reading the ambient scope inside the render still sees a fill.
 */
export function _markTrackedFill<T extends object>(context: T): T {
  Object.defineProperty(context, TRACKED_FILL, { value: true });
  return context;
}
