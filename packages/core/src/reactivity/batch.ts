// Batch depth counter. Notifications are deferred while depth > 0.
let batchDepth = 0;

// Pending notification functions keyed by their stable reference.
// Using a Set deduplicates: if the same state notifies multiple times in one
// batch, its notify function is queued only once.
const pendingNotifications = new Set<() => void>();

// Queue a notification. If inside a batch, defer until the outermost batch
// ends. Otherwise flush immediately.
export function queueNotification(notify: () => void): void {
  if (batchDepth > 0) {
    pendingNotifications.add(notify);
  } else {
    notify();
  }
}

// ---------------------------------------------------------------------------
// Propagation depth — separates stale-marking from subscriber notification.
//
// When state().value is written, the invalidation cascade runs synchronously
// depth-first. In a diamond graph (a→b, a→c, b+c→d), d.notify() is triggered
// by b before c has been re-evaluated, producing an intermediate stale value.
//
// runPropagation() wraps the effect-cascade portion of a notify() call.
// compute.notify() defers its subscriber flush via scheduleSubscriberFlush()
// so all upstream deps settle before subscribers see the new value.
// ---------------------------------------------------------------------------
let propagationDepth = 0;

// Pending subscriber flush functions — stable references, deduplicated by Set.
const pendingSubscriberFlushes = new Set<() => void>();

// Wrap the effect-propagation phase of a notify() call. Subscriber flushes
// scheduled during the propagation are deferred and run once after the full
// cascade completes (when depth returns to 0).
export function runPropagation(fn: () => void): void {
  propagationDepth++;
  try {
    fn();
  } finally {
    propagationDepth--;
    if (propagationDepth === 0) {
      // Snapshot and clear before flushing to tolerate re-entrant writes
      // inside subscribers.
      const pending = Array.from(pendingSubscriberFlushes);
      pendingSubscriberFlushes.clear();
      for (const flush of pending) flush();
    }
  }
}

// Schedule a compute subscriber flush. If called during a propagation cascade
// the flush is deferred until the cascade completes (preventing glitches).
// Otherwise it runs immediately, preserving synchronous semantics for
// non-reactive callers.
export function scheduleSubscriberFlush(fn: () => void): void {
  if (propagationDepth > 0) {
    pendingSubscriberFlushes.add(fn);
  } else {
    fn();
  }
}

// Run fn with notifications deferred. All pending notifications are flushed
// once the outermost batch completes. Supports nested batch() calls safely.
export function batch(fn: () => void): void {
  batchDepth++;
  try {
    fn();
  } finally {
    batchDepth--;
    if (batchDepth === 0) {
      // Snapshot and clear before flushing to handle writes triggered inside
      // a subscriber correctly. One propagation scope around every notify marks
      // all dependents stale before any subscriber runs, so a subscriber reached
      // through the first signal never reads a compute over a later one that
      // has not caught up (PRD-137).
      const pending = Array.from(pendingNotifications);
      pendingNotifications.clear();
      runPropagation(() => {
        for (const notify of pending) notify();
      });
    }
  }
}
