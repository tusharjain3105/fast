// Error owner scope (PRD-95). An <ErrorBoundary> sets the current owner while it
// builds its subtree; compute() and .subscribe() capture it when they are created.
// A compute flush or subscriber callback that throws later reports to that owner
// instead of rethrowing into whatever wrote the signal.
//
// Code with no boundary pays nothing on a write: the owner is read once at
// creation, and only an owned compute or callback gets the guarded variant.

export type ErrorOwner = {
  // Called with an error from a compute or callback created under this owner.
  handle(err: unknown): void;
};

// One build of a region: a boundary's children or fallback, a <Show> branch, a
// <For> row. Marked gone when the region is cleared, so a throw from a compute
// left behind in it is dropped rather than swapping UI it no longer shows.
export type OwnerScope = ErrorOwner & { building: boolean; gone: boolean };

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

export function createOwnerScope(onError: (err: unknown) => void): OwnerScope {
  const scope: OwnerScope = {
    building: true,
    gone: false,
    handle(err: unknown): void {
      // Still building: the throw unwinds through the build, to whatever started it.
      if (scope.building) throw err;
      if (scope.gone) return;
      onError(err);
    },
  };
  return scope;
}

// A region inside owner's subtree. Null when there is no owner, so control flow
// outside every boundary allocates nothing and its computes stay unguarded.
export function childScope(owner: ErrorOwner | null): OwnerScope | null {
  if (owner === null) return null;
  return createOwnerScope((err) => owner.handle(err));
}

// Build a region under scope, or under no owner when scope is null. A build that
// throws leaves nothing on screen, so its scope is gone at once.
export function buildInScope<T>(scope: OwnerScope | null, build: () => T): T {
  if (scope === null) return runWithErrorOwner(null, build);
  try {
    return runWithErrorOwner(scope, build);
  } catch (err) {
    scope.gone = true;
    throw err;
  } finally {
    scope.building = false;
  }
}

export function retireScope(scope: OwnerScope | null): void {
  if (scope !== null) scope.gone = true;
}

// Wrap a callback created under owner. It runs under the owner too: a callback
// that rebuilds part of the subtree creates computes that belong to the same
// boundary as the callback.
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

// Run fn with no current owner. A signal written from inside an owned callback
// notifies unowned subscribers too, and what they build must not join the
// writer's boundary. Callers check getErrorOwner() first so the common case is
// one read and no wrapper.
export function runUnowned(fn: () => void): void {
  const previous = currentOwner;
  currentOwner = null;
  try {
    fn();
  } finally {
    currentOwner = previous;
  }
}
