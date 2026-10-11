// Error owner scope (PRD-95). An <ErrorBoundary> sets the current owner while it
// builds its subtree; compute() and .subscribe() capture it when they are created.
// A compute flush or subscriber callback that throws later reports to that owner
// instead of rethrowing into whatever wrote the signal.
//
// Code with no boundary pays nothing on a write: the owner is read once at
// creation, and only an owned compute or callback gets the guarded variant.

export type ErrorOwner = {
  // Called with an error from a compute or callback created under this owner.
  // Rethrows while the owner is still building, so the boundary's own try sees it.
  handle(err: unknown): void;
};

let currentOwner: ErrorOwner | null = null;

export function getErrorOwner(): ErrorOwner | null {
  return currentOwner;
}

// Run fn with owner as the current owner, so anything fn creates records it.
export function runWithErrorOwner<T>(owner: ErrorOwner | null, fn: () => T): T {
  const previous = currentOwner;
  currentOwner = owner;
  try {
    return fn();
  } finally {
    currentOwner = previous;
  }
}

// Wrap a callback created under owner. It runs under the owner too: a callback
// that rebuilds part of the subtree (a <Show> swapping branches) creates new
// computes, and they belong to the same boundary as the callback.
export function guardWithOwner<A>(owner: ErrorOwner, fn: (arg: A) => void): (arg: A) => void {
  return (arg: A) => {
    const previous = currentOwner;
    currentOwner = owner;
    try {
      fn(arg);
    } catch (err) {
      owner.handle(err);
    } finally {
      currentOwner = previous;
    }
  };
}
