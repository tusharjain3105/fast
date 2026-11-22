import { _noteRenderRead } from "../ssr/read-probe";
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
  /**
   * Runs the getter again. On a query sharing its key, re-runs the shared request
   * and every query on the key updates. After `dispose()` it does nothing.
   */
  refetch(): void;
  /**
   * Sets `data` now and refetches in the background. On a query sharing its key,
   * every query on the key sees both. After `dispose()` it only sets `data`, and
   * that write still reaches the queries still live on the key.
   */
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
   * A key names one piece of data. Queries with the same key share one request
   * and one result (PRD-139): in the browser while at least one of them is live,
   * on the server within one request. Data that depends on a param puts it in
   * the key, as in `article:${id}`.
   */
  key?: string;
  /**
   * `false` keeps `key` for the server-to-browser handoff only: this query
   * fetches on its own and shares nothing with others on its key.
   */
  share?: boolean;
}

type Getter<T> = (signal: AbortSignal) => Promise<T>;

// query<T>(getter) — reactive async data primitive.
//
// Returns reactive State<> signals so Show/For/compute can subscribe to them.
// On the server the getter runs immediately and exposes a _ssrPromise that the
// CLI can await to ensure data is populated before renderToString executes.
export function query<T>(getter: Getter<T>, options?: QueryOptions): QueryResult<T> {
  const ssrKey = options?.key;
  const madeOnServer = isSSR;
  // Noted wherever it is made: a module-level query() may be imported before isSSR is set.
  _noteRenderRead("load", "query()");
  const shareable = ssrKey !== undefined && options?.share !== false;
  // Browser queries with a key share one entry (PRD-139); the rest pay no lookup.
  const sharedKey = !madeOnServer && shareable ? ssrKey : undefined;
  // Dev only: where this query was made, to name it if its key's getter differs.
  // `process.env.NODE_ENV` read in place: a production client build defines it,
  // so the bundle drops the stack capture (and the warning below) altogether.
  const origin: QueryOrigin = {
    getter,
    site: process.env.NODE_ENV !== "production" && shareable ? callSite() : null,
  };

  const __devId = getDevtoolsHooks() ? nextDevId("query") : "";
  let peekData: () => unknown = () => null;
  getDevtoolsHooks()?.register({
    id: __devId,
    type: "query",
    ...takePendingDevName(),
    peek: () => peekData(),
  });

  let base: QuerySignals<T>;
  let control: QueryControl<T>;
  if (sharedKey === undefined) {
    base = makeSignals<T>();
    const runner = createRunner(base, () => getter, __devId);
    control = {
      refetch: runner.run,
      mutate: runner.mutate,
      // Each request's run ends with the request (PRD-117): nothing to stop here.
      dispose: (): void => {
        if (!isSSR) runner.stop();
      },
    };
    // Client: adopt the server's result before anything renders. This has to be
    // synchronous - a promise that resolves a tick later is already too late, the
    // hydrating render has run by then.
    if (!adoptBootState(base, ssrKey)) runner.run();
  } else {
    const member = joinShared(sharedKey, getter, origin, __devId);
    base = member.signals;
    control = member;
  }
  peekData = () => base.data.peek();

  // Server (PRD-117): one run per request, held apart from every other
  // request's, so a module-level query is per request in `fast start` as it is
  // in `fast dev`. Made inside a request it starts at once; made outside one
  // (a module imported at startup) it waits until a request awaits it.
  const runs = new WeakMap<object, ServerRun<T>>();
  let baseRun = false;

  function serverRun(): ServerRun<T> {
    const key = currentRequestKey();
    let run = runs.get(key);
    if (run === undefined) {
      if (shareable && insideRequest()) {
        run = sharedServerRun(key, ssrKey, getter, origin);
      } else {
        // The first run outside a request writes the query's own signals.
        const signals = insideRequest() || baseRun ? makeSignals<T>() : base;
        baseRun ||= signals === base;
        run = { signals, promise: startServerRun(getter, signals) };
      }
      runs.set(key, run);
    }
    return run;
  }

  function current(): QuerySignals<T> {
    return runs.get(currentRequestKey())?.signals ?? base;
  }

  if (madeOnServer && insideRequest()) serverRun();

  // Made while a part of the page rendered: goes with that part.
  onScopeDispose(control.dispose);

  return {
    data: madeOnServer ? perRequest(() => current().data) : base.data,
    loading: madeOnServer ? perRequest(() => current().loading) : base.loading,
    error: madeOnServer ? perRequest(() => current().error) : base.error,
    status: madeOnServer ? perRequest(() => current().status) : base.status,
    get _ssrPromise(): Promise<void> | null {
      return isSSR ? serverRun().promise : null;
    },
    _ssrKey: ssrKey,
    dispose: control.dispose,
    refetch: control.refetch,
    mutate: control.mutate,
  };
}

interface QueryControl<T> {
  refetch(): void;
  mutate(newData: T): void;
  dispose(): void;
}

interface Runner<T> extends QueryControl<T> {
  run(): void;
  stop(): void;
}

// The fetching half of a query on the client: one per unshared query, one per
// shared entry. Its getter is read at each run, so a shared entry can hand the
// job to its next live query.
function createRunner<T>(
  signals: QuerySignals<T>,
  currentGetter: () => Getter<T>,
  devId: string,
): Runner<T> {
  const { data: _data, loading: _loading, error: _error, status: _status } = signals;
  let _runId = 0;
  let _controller: AbortController | null = null;

  // The subscriber sets the current run's effect joined, so a stopped runner
  // leaves every one of them (PRD-141).
  const sources = new Set<Set<Effect>>();
  let linkedEffect: Effect | null = null;
  let stopped = false;
  // The status and error before the run in flight, restored together if that
  // run is dropped, so status "error" always comes with its error.
  let settledStatus: QueryStatus = "loading";
  let settledError: Error | null = null;

  function stop(): void {
    if (stopped) return;
    stopped = true;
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

  function run(): void {
    // Server-side: fetching is handled by the query's per-request runs.
    if (isSSR || stopped) return;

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
    // When a dep changes, scopedEffect re-queues run.
    const getter = currentGetter();
    let promise: Promise<T> = undefined as unknown as Promise<T>;
    const scopedEffect = (): void => {
      if (_runId === currentRunId) queueNotification(run);
    };

    // Devtools: dependency set is rebuilt each run; ownerId attributes the deps
    // read inside getter to this query node.
    getDevtoolsHooks()?.clearEdges(devId);
    unlinkEffect(linkedEffect, sources);
    linkedEffect = scopedEffect;
    _trackInto(
      scopedEffect,
      sources,
      () => {
        promise = getter(signal);
      },
      devId,
    );

    promise
      .then((result) => {
        if (_runId !== currentRunId || signal.aborted) return;
        _data.value = result;
        _loading.value = false;
        _error.value = null;
        _status.value = "success";
        getDevtoolsHooks()?.recordChange(devId);
      })
      .catch((err: unknown) => {
        if (signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (_runId !== currentRunId) return;
        _error.value = err instanceof Error ? err : new Error(String(err));
        _loading.value = false;
        _status.value = "error";
        getDevtoolsHooks()?.recordChange(devId);
      });
  }

  function mutate(newData: T): void {
    const prevData = _data.value;
    writeData(signals, newData);

    // Stopped: the new value is kept, nothing refetches it.
    if (stopped) return;
    const mutateRunId = ++_runId;
    if (_controller) _controller.abort();
    _controller = new AbortController();
    const bgSignal = _controller.signal;

    currentGetter()(bgSignal)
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
  }

  return { run, refetch: run, mutate, stop, dispose: stop };
}

function writeData<T>(signals: QuerySignals<T>, value: T): void {
  signals.data.value = value;
  signals.status.value = "success";
  signals.loading.value = false;
  signals.error.value = null;
}

function adoptBootState<T>(signals: QuerySignals<T>, key: string | undefined): boolean {
  if (isSSR || key === undefined) return false;
  const seeded = _readBootState(`q:${key}`);
  if (seeded === undefined) return false;
  signals.data.value = seeded as T;
  signals.loading.value = false;
  signals.status.value = "success";
  return true;
}

// ---------------------------------------------------------------------------
// Sharing by key in the browser (PRD-139): one entry per key while at least one
// query with that key is live. The first live query's getter runs for all.
// ---------------------------------------------------------------------------

interface SharedMember<T> {
  readonly getter: Getter<T>;
}

interface SharedEntry<T> {
  readonly origin: QueryOrigin;
  readonly signals: QuerySignals<T>;
  readonly members: SharedMember<T>[];
  runner: Runner<T>;
}

const sharedEntries = new Map<string, SharedEntry<unknown>>();
const adoptedKeys = new Set<string>();

interface SharedHandle<T> extends QueryControl<T> {
  readonly signals: QuerySignals<T>;
}

function joinShared<T>(
  key: string,
  getter: Getter<T>,
  origin: QueryOrigin,
  devId: string,
): SharedHandle<T> {
  const member: SharedMember<T> = { getter };
  let entry = sharedEntries.get(key) as SharedEntry<T> | undefined;
  if (entry === undefined) {
    const signals = makeSignals<T>();
    const created: SharedEntry<T> = {
      origin,
      signals,
      members: [member],
      runner: undefined as never,
    };
    created.runner = createRunner(signals, () => (created.members[0] ?? member).getter, devId);
    sharedEntries.set(key, created as SharedEntry<unknown>);
    // The server's result is this page load's first answer for the key, not a
    // cache: once its entry is dropped, the next query fetches fresh.
    if (!adoptedKeys.has(key) && adoptBootState(signals, key)) adoptedKeys.add(key);
    else created.runner.run();
    entry = created;
  } else {
    warnOnDifferentGetter(key, entry.origin, origin);
    entry.members.push(member);
  }

  const joined = entry;
  let left = false;
  return {
    signals: joined.signals,
    refetch(): void {
      if (!left) joined.runner.run();
    },
    mutate(newData: T): void {
      // Left: a plain write, as a disposed query's mutate() is.
      if (left) writeData(joined.signals, newData);
      else joined.runner.mutate(newData);
    },
    dispose(): void {
      if (left || isSSR) return;
      left = true;
      joined.members.splice(joined.members.indexOf(member), 1);
      if (joined.members.length > 0) return;
      // The last one gone: abort what is in flight and forget the key.
      joined.runner.stop();
      if (Object.is(sharedEntries.get(key), joined)) sharedEntries.delete(key);
    },
  };
}

/** Test seam: how many shared query entries the browser holds. */
export function _sharedQueryCount(): number {
  return sharedEntries.size;
}

/** Test seam: forgets every shared entry and which keys adopted boot state. */
export function _resetSharedQueries(): void {
  for (const entry of sharedEntries.values()) entry.runner.stop();
  sharedEntries.clear();
  adoptedKeys.clear();
  warnedPairs.clear();
}

// On the server (PRD-139): per request, one run per key, so a request's
// queries with one key make one call and write one hydration entry. Keyed by
// the request object, so a finished request's runs go with it.
const serverSharedRuns = new WeakMap<object, Map<string, ServerRun<unknown>>>();

function sharedServerRun<T>(
  requestKey: object,
  key: string,
  getter: Getter<T>,
  origin: QueryOrigin,
): ServerRun<T> {
  let byKey = serverSharedRuns.get(requestKey);
  if (byKey === undefined) {
    byKey = new Map();
    serverSharedRuns.set(requestKey, byKey);
  }
  const existing = byKey.get(key) as ServerRun<T> | undefined;
  if (existing !== undefined) {
    if (existing.origin !== undefined) warnOnDifferentGetter(key, existing.origin, origin);
    return existing;
  }
  const signals = makeSignals<T>();
  const run: ServerRun<T> = { signals, promise: startServerRun(getter, signals), origin };
  byKey.set(key, run as ServerRun<unknown>);
  return run;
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
  /** Set on a run shared by key, for the dev warning. */
  origin?: QueryOrigin;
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

// ---------------------------------------------------------------------------
// Dev warning (PRD-139): one key, two different getters. Same key means same
// data, so only the first getter runs; a second, different one is a bug. Two
// copies of one component (one call site) or the same source text never warn.
// ---------------------------------------------------------------------------

interface QueryOrigin {
  readonly getter: Getter<unknown>;
  readonly site: string | null;
}

const warnedPairs = new Set<string>();

function warnOnDifferentGetter(key: string, first: QueryOrigin, next: QueryOrigin): void {
  if (process.env.NODE_ENV === "production" || Object.is(first.getter, next.getter)) return;
  if (first.site !== null && Object.is(first.site, next.site)) return;
  if (Object.is(String(first.getter), String(next.getter))) return;
  const pair = `${key}\n${first.site}\n${next.site}`;
  if (warnedPairs.has(pair)) return;
  warnedPairs.add(pair);
  console.warn(
    `[fast] Two queries share the key "${key}" but fetch with different getters.\n` +
      `  first made at ${first.site ?? "(unknown)"}\n` +
      `  then at ${next.site ?? "(unknown)"}\n` +
      `  Queries with one key share one request and one result, so only the first getter runs.\n` +
      `  Give each its own key, or pass share: false to fetch on its own.`,
  );
}

// Called by query() itself: the frames are this function, query(), then the
// code that made the query. A fixed depth rather than skipping Fast's own files,
// because a browser bundle puts Fast and the app in one file.
function callSite(): string | null {
  const frames = (new Error().stack ?? "")
    .split("\n")
    .filter((line) => /:\d+:\d+\)?\s*$/.test(line));
  const frame = frames[2];
  return frame === undefined ? null : frameLocation(frame);
}

// `at fn (/abs/file.ts:1:2)`, `at /abs/file.ts:1:2` (Bun, Chrome) or
// `fn@http://host/file.js:1:2` (Safari, Firefox).
function frameLocation(frame: string): string | null {
  const text = frame.trim();
  const match =
    /\(([^()]*):(\d+):(\d+)\)$/.exec(text) ??
    /^at (.*):(\d+):(\d+)$/.exec(text) ??
    /^[^@]*@(.*):(\d+):(\d+)$/.exec(text);
  if (match === null) return null;
  return `${displayFile(match[1] ?? "")}:${match[2]}:${match[3]}`;
}

function displayFile(file: string): string {
  const path = file.replace(/^file:\/\//, "").replace(/\?.*$/, "");
  if (/^https?:\/\//.test(path)) {
    try {
      return new URL(path).pathname;
    } catch {
      return path;
    }
  }
  const cwd = typeof process === "undefined" ? "" : `${process.cwd()}/`;
  return cwd !== "/" && path.startsWith(cwd) ? path.slice(cwd.length) : path;
}
