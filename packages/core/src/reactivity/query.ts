import { queueNotification } from "./batch";
import { onScopeDispose } from "./cleanup";
import { _trackInto, type Effect, markSignal, unlinkEffect } from "./context";
import {
  getDevtoolsHooks,
  nextDevId,
  takePendingDevName,
  withDevtoolsSuppressed,
} from "./devtools-hooks";
import { _readBootState, isSSR } from "./env";
import { currentRequestKey, insideRequest } from "./request-scope";
import { _serverWritable } from "./server-writes";
import type { DeepReadonly, State } from "./state";
import { state } from "./state";

type QueryStatus = "loading" | "success" | "error";

export interface QueryResult<T> {
  // Reactive State<> signals — subscribe to these for live DOM updates
  readonly data: State<T | null>;
  readonly loading: State<boolean>;
  readonly error: State<Error | null>;
  readonly status: State<QueryStatus>;
  /** Runs the getter again. After `dispose()` it does nothing. */
  refetch(): void;
  /** Sets `data` now and refetches in the background. After `dispose()` it only sets `data`. */
  mutate(newData: T): void;
  /**
   * Stops the query: no more re-runs, the request in flight is aborted and a
   * late result is ignored. The signals keep their last values, and `loading`
   * settles to false. Safe to call twice; a no-op on the server. A query made
   * while a part of the page rendered is disposed when that part goes.
   */
  dispose(): void;
  // Internal promise - CLI SSR pipeline awaits this before renderToString
  readonly _ssrPromise: Promise<void> | null;
  /**
   * Hydration key, when one was given. The route pipeline reads it to serialise
   * this query's server result into the page's hydration state.
   */
  readonly _ssrKey: string | undefined;
}

export interface QueryOptions {
  /**
   * Stable name for transferring the server's result to the browser.
   *
   * Without it the client starts at null and fetches, so its hydrating render
   * produces a different tree than the server's. Hydration ids are allocated in
   * render order, so every id after the divergence shifts, and the layout,
   * rendered last, takes the whole accumulated drift: its event handlers bind
   * to nothing.
   *
   * Keys must be unique across the pages a single document loads.
   */
  key?: string;
}

// query<T>(getter) — reactive async data primitive.
//
// Returns reactive State<> signals so Show/For/compute can subscribe to them.
// On the server the getter runs immediately and exposes a _ssrPromise that the
// CLI can await to ensure data is populated before renderToString executes.
export function query<T>(
  getter: (signal: AbortSignal) => Promise<T>,
  options?: QueryOptions,
): QueryResult<T> {
  const ssrKey = options?.key;
  const base = makeSignals<T>();
  const { data: _data, loading: _loading, error: _error, status: _status } = base;

  const __devId = getDevtoolsHooks() ? nextDevId("query") : "";
  getDevtoolsHooks()?.register({
    id: __devId,
    type: "query",
    ...takePendingDevName(),
    peek: () => _data.peek(),
  });

  // Client: adopt the server's result before anything renders. This has to be
  // synchronous - a promise that resolves a tick later is already too late, the
  // hydrating render has run by then.
  let _hydratedFromServer = false;
  if (!isSSR && ssrKey !== undefined) {
    const seeded = _readBootState(`q:${ssrKey}`);
    if (seeded !== undefined) {
      _data.value = seeded as T;
      _loading.value = false;
      _status.value = "success";
      _hydratedFromServer = true;
    }
  }

  // Server (PRD-117): one run per request, held apart from every other
  // request's, so a module-level query is per request in `fast start` as it is
  // in `fast dev`. Made inside a request it starts at once; made outside one
  // (a module imported at startup) it waits until a request awaits it.
  const madeOnServer = isSSR;
  const runs = new WeakMap<object, ServerRun<T>>();
  let baseRun = false;

  function serverRun(): ServerRun<T> {
    const key = currentRequestKey();
    let run = runs.get(key);
    if (run === undefined) {
      // The first run outside a request writes the query's own signals.
      const signals = insideRequest() || baseRun ? makeSignals<T>() : base;
      baseRun ||= signals === base;
      run = { signals, promise: startServerRun(getter, signals) };
      runs.set(key, run);
    }
    return run;
  }

  function current(): QuerySignals<T> {
    return runs.get(currentRequestKey())?.signals ?? base;
  }

  if (madeOnServer && insideRequest()) serverRun();

  let _runId = 0;
  let _controller: AbortController | null = null;

  // The subscriber sets the current run's effect joined, so a disposed query
  // leaves every one of them (PRD-141).
  const sources = new Set<Set<Effect>>();
  let linkedEffect: Effect | null = null;
  let disposed = false;
  // The status and error before the run in flight, restored together if that
  // run is dropped, so status "error" always comes with its error.
  let settledStatus: QueryStatus = "loading";
  let settledError: Error | null = null;

  function dispose(): void {
    // Each request's run ends with the request (PRD-117): nothing to stop here.
    if (disposed || isSSR) return;
    disposed = true;
    // A run still on its way sees a newer id and drops its result.
    _runId++;
    _controller?.abort();
    _controller = null;
    unlinkEffect(linkedEffect, sources);
    linkedEffect = null;
    // A dropped run never finishes loading: show the last settled outcome.
    if (_loading.peek()) {
      _loading.value = false;
      _status.value = settledStatus;
      _error.value = settledError;
    }
  }

  // Made while a part of the page rendered: goes with that part.
  onScopeDispose(dispose);

  function _run(): void {
    // Server-side: fetching is handled above via _ssrPromise.
    if (isSSR || disposed) return;

    const currentRunId = ++_runId;

    if (_controller) _controller.abort();
    _controller = new AbortController();
    const signal = _controller.signal;

    // Stale-while-revalidate: retain old data while re-fetching.
    const previous = _status.peek();
    if (previous !== "loading") {
      settledStatus = previous;
      settledError = _error.peek();
    }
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
    unlinkEffect(linkedEffect, sources);
    linkedEffect = scopedEffect;
    _trackInto(
      scopedEffect,
      sources,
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

  // Kick off the initial client-side fetch, unless the server already answered.
  if (!_hydratedFromServer) _run();

  return {
    data: madeOnServer ? perRequest(() => current().data) : _data,
    loading: madeOnServer ? perRequest(() => current().loading) : _loading,
    error: madeOnServer ? perRequest(() => current().error) : _error,
    status: madeOnServer ? perRequest(() => current().status) : _status,
    get _ssrPromise(): Promise<void> | null {
      return isSSR ? serverRun().promise : null;
    },
    _ssrKey: ssrKey,
    dispose,

    refetch(): void {
      _run();
    },

    mutate(newData: T): void {
      const prevData = _data.value;

      _data.value = newData;
      _status.value = "success";
      _loading.value = false;
      _error.value = null;

      // Disposed: the new value is kept, nothing refetches it.
      if (disposed) return;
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

interface QuerySignals<T> {
  data: State<T | null>;
  loading: State<boolean>;
  error: State<Error | null>;
  status: State<QueryStatus>;
}

interface ServerRun<T> {
  signals: QuerySignals<T>;
  promise: Promise<void>;
}

// Fast writes these itself, on the server too, so they are not server
// constants. Suppressed from the devtools graph: query() is one node, not four.
function makeSignals<T>(): QuerySignals<T> {
  return _serverWritable(() =>
    withDevtoolsSuppressed(() => ({
      data: state<T | null>(null),
      loading: state<boolean>(true),
      error: state<Error | null>(null),
      status: state<QueryStatus>("loading"),
    })),
  );
}

function startServerRun<T>(
  getter: (signal: AbortSignal) => Promise<T>,
  signals: QuerySignals<T>,
): Promise<void> {
  return getter(new AbortController().signal)
    .then((res) => {
      signals.data.value = res;
      signals.loading.value = false;
      signals.status.value = "success";
    })
    .catch((err: unknown) => {
      signals.error.value = err instanceof Error ? err : new Error(String(err));
      signals.loading.value = false;
      signals.status.value = "error";
    });
}

// A server query's signal: reads the current request's run.
function perRequest<V>(pick: () => State<V>): State<V> {
  return markSignal({
    get value(): DeepReadonly<V> {
      return pick().value;
    },
    set value(next: V | DeepReadonly<V>) {
      pick().value = next;
    },
    peek(): DeepReadonly<V> {
      return pick().peek();
    },
    subscribe(cb: (value: DeepReadonly<V>) => void): () => void {
      return pick().subscribe(cb);
    },
  });
}
