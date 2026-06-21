import { queueNotification } from "./batch";
import { withTracking } from "./context";
import {
  getDevtoolsHooks,
  nextDevId,
  takePendingName,
  withDevtoolsSuppressed,
} from "./devtools-hooks";
import { isSSR } from "./env";
import type { State } from "./state";
import { state } from "./state";

type QueryStatus = "loading" | "success" | "error";

export interface QueryResult<T> {
  // Reactive State<> signals — subscribe to these for live DOM updates
  readonly data: State<T | null>;
  readonly loading: State<boolean>;
  readonly error: State<Error | null>;
  readonly status: State<QueryStatus>;
  refetch(): void;
  mutate(newData: T): void;
  // Internal promise — CLI SSR pipeline awaits this before renderToString
  readonly _ssrPromise: Promise<void> | null;
}

// query<T>(getter) — reactive async data primitive.
//
// Returns reactive State<> signals so Show/For/compute can subscribe to them.
// On the server the getter runs immediately and exposes a _ssrPromise that the
// CLI can await to ensure data is populated before renderToString executes.
export function query<T>(getter: (signal: AbortSignal) => Promise<T>): QueryResult<T> {
  // Internal state signals are suppressed from the devtools graph — query() is a
  // single node, not four. The query node itself is registered below.
  const _data = withDevtoolsSuppressed(() => state<T | null>(null));
  const _loading = withDevtoolsSuppressed(() => state<boolean>(true));
  const _error = withDevtoolsSuppressed(() => state<Error | null>(null));
  const _status = withDevtoolsSuppressed(() => state<QueryStatus>("loading"));

  const __devId = getDevtoolsHooks() ? nextDevId("query") : "";
  getDevtoolsHooks()?.register({
    id: __devId,
    type: "query",
    name: takePendingName(),
    peek: () => _data.peek(),
  });

  // SSR: kick off the fetch now and expose the promise so callers can await it.
  let _ssrPromise: Promise<void> | null = null;
  if (isSSR) {
    _ssrPromise = getter(new AbortController().signal)
      .then((res) => {
        _data.value = res;
        _loading.value = false;
        _status.value = "success";
      })
      .catch((err: unknown) => {
        _error.value = err instanceof Error ? err : new Error(String(err));
        _loading.value = false;
        _status.value = "error";
      });
  }

  let _runId = 0;
  let _controller: AbortController | null = null;

  function _run(): void {
    // Server-side: fetching is handled above via _ssrPromise.
    if (isSSR) return;

    const currentRunId = ++_runId;

    if (_controller) _controller.abort();
    _controller = new AbortController();
    const signal = _controller.signal;

    // Stale-while-revalidate: retain old data while re-fetching.
    _loading.value = true;
    _status.value = "loading";
    _error.value = null;

    // Track reactive deps (e.g. url.query.category) inside the getter call.
    // When a dep changes, scopedEffect re-queues _run.
    let promise: Promise<T> = undefined as unknown as Promise<T>;
    const scopedEffect = () => {
      if (_runId === currentRunId) queueNotification(_run);
    };

    // Devtools: dependency set is rebuilt each run; ownerId attributes the deps
    // read inside getter to this query node.
    getDevtoolsHooks()?.clearEdges(__devId);
    withTracking(
      scopedEffect,
      () => {
        promise = getter(signal);
      },
      __devId,
    );

    promise
      .then((result) => {
        if (_runId !== currentRunId || signal.aborted) return;
        _data.value = result;
        _loading.value = false;
        _error.value = null;
        _status.value = "success";
        getDevtoolsHooks()?.recordChange(__devId);
      })
      .catch((err: unknown) => {
        if (signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (_runId !== currentRunId) return;
        _error.value = err instanceof Error ? err : new Error(String(err));
        _loading.value = false;
        _status.value = "error";
        getDevtoolsHooks()?.recordChange(__devId);
      });
  }

  // Kick off the initial client-side fetch.
  _run();

  return {
    data: _data,
    loading: _loading,
    error: _error,
    status: _status,
    _ssrPromise,

    refetch(): void {
      _run();
    },

    mutate(newData: T): void {
      const prevData = _data.value;

      _data.value = newData;
      _status.value = "success";
      _loading.value = false;
      _error.value = null;

      const mutateRunId = ++_runId;
      if (_controller) _controller.abort();
      _controller = new AbortController();
      const bgSignal = _controller.signal;

      getter(bgSignal)
        .then((result) => {
          if (_runId !== mutateRunId || bgSignal.aborted) return;
          _data.value = result;
          _status.value = "success";
          _loading.value = false;
          _error.value = null;
        })
        .catch((err: unknown) => {
          if (bgSignal.aborted) return;
          if (err instanceof DOMException && err.name === "AbortError") return;
          if (_runId !== mutateRunId) return;
          _data.value = prevData;
          _error.value = err instanceof Error ? err : new Error(String(err));
          _status.value = "error";
          _loading.value = false;
        });
    },
  };
}
