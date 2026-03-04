import { queueNotification } from "./batch";
import { withTracking } from "./context";
import { isSSR } from "./env";

type QueryStatus = "loading" | "success" | "error";

export interface QueryResult<T> {
  readonly data: T | null;
  readonly loading: boolean;
  readonly error: Error | null;
  readonly state: QueryStatus;
  refetch(): void;
  mutate(data: T): void;
}

// query<T>(getter) — async counterpart to compute().
//
// Executes the getter, tracks reactive deps accessed synchronously, and
// re-runs when any dep changes. The getter receives an AbortSignal so it
// can cancel in-flight work when the previous fetch is superseded.
//
// State machine: loading → success | error (with stale-while-revalidate:
// data from the last successful fetch is retained during re-fetches and
// after errors, so UI can always show something useful).
//
// Generation IDs (_runId / currentRunId) ensure only the latest run's
// result is applied — stale Promises from aborted/superseded fetches are
// silently discarded.
export function query<T>(getter: (signal: AbortSignal) => Promise<T>): QueryResult<T> {
  // Mutable internal state — updated synchronously so getters always read
  // the latest value without a proxy layer.
  let _data: T | null = null;
  let _loading = true;
  let _error: Error | null = null;
  let _state: QueryStatus = "loading";

  // Incremented on every _run() / mutate() call. Closures from prior runs
  // capture their own runId; if _runId has advanced, they bail out.
  let _runId = 0;

  // The AbortController for the currently active fetch.
  let _controller: AbortController | null = null;

  // _run is a stable function reference — the Set inside queueNotification
  // deduplicates it, so N dep changes inside one batch() collapse to one fetch.
  function _run(): void {
    if (isSSR) return;

    const currentRunId = ++_runId;

    // Cancel any in-flight request before starting a new one.
    if (_controller) _controller.abort();
    _controller = new AbortController();
    const signal = _controller.signal;

    // Transition to loading while retaining stale data (stale-while-revalidate).
    _loading = true;
    _state = "loading";
    _error = null;

    // Run the getter inside withTracking so that any reactive dep (state/store)
    // read synchronously during the getter registers this scoped effect.
    // Only the synchronous portion of the getter is tracked — any deps inside
    // an await branch must be read before the first await.
    let promise: Promise<T> = undefined as unknown as Promise<T>;
    const scopedEffect = () => {
      // Generation check: stale scoped effects from superseded runs are no-ops.
      if (_runId === currentRunId) queueNotification(_run);
    };

    withTracking(scopedEffect, () => {
      promise = getter(signal);
    });

    promise
      .then((result) => {
        // Discard results from superseded runs or aborted fetches.
        if (_runId !== currentRunId || signal.aborted) return;
        _data = result;
        _loading = false;
        _error = null;
        _state = "success";
      })
      .catch((err: unknown) => {
        // AbortErrors are expected when deps change mid-flight — not an error
        // from the application's perspective.
        if (signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (_runId !== currentRunId) return;
        _error = err instanceof Error ? err : new Error(String(err));
        _loading = false;
        _state = "error";
        // Intentionally retain _data — last successful value stays visible.
      });
  }

  // Kick off the initial fetch immediately.
  _run();

  return {
    get data(): T | null {
      return _data;
    },
    get loading(): boolean {
      return _loading;
    },
    get error(): Error | null {
      return _error;
    },
    get state(): QueryStatus {
      return _state;
    },

    refetch(): void {
      _run();
    },

    mutate(newData: T): void {
      // Snapshot current data for revert on background refetch error.
      const prevData = _data;

      // Apply optimistic update synchronously — no loading flash.
      _data = newData;
      _state = "success";
      _loading = false;
      _error = null;

      // Kick off a background refetch to confirm the change server-side.
      // If it errors, revert to the pre-mutate value.
      const mutateRunId = ++_runId;
      if (_controller) _controller.abort();
      _controller = new AbortController();
      const bgSignal = _controller.signal;

      getter(bgSignal)
        .then((result) => {
          if (_runId !== mutateRunId || bgSignal.aborted) return;
          _data = result;
          _state = "success";
          _loading = false;
          _error = null;
        })
        .catch((err: unknown) => {
          if (bgSignal.aborted) return;
          if (err instanceof DOMException && err.name === "AbortError") return;
          if (_runId !== mutateRunId) return;
          // Revert to the value that was in place before the optimistic update.
          _data = prevData;
          _error = err instanceof Error ? err : new Error(String(err));
          _state = "error";
          _loading = false;
        });
    },
  };
}
