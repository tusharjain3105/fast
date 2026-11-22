// Records what a cache fill reads from the request (PRD-105).
//
// A static, ISR or PPR page is filled once and served to everyone, so a fill
// that read a cookie, a header or the session would hand one visitor's data to
// the next. The fill runs against these wrappers instead of the real request and
// context; any read lands in `reads()` and the result is not cached.
//
// PRD-160: a strict tracking, run to decide a page's render mode, also records
// the url beyond its path (the query, `url.href`, route params, `request.url`)
// and every data load (fetch, query(), rpc(), a database read, Fast.server), each
// with the app file:line it came from when `root` is given.

import { AsyncLocalStorage } from "node:async_hooks";
import { dirname } from "node:path";

import { type FastServerContext, serverStorage } from "../server/context";
import { _setRenderReadProbe, type RenderReadKind } from "./read-probe";
import { TRACKED_FILL } from "./tracked-fill";

/** One read: from the request, or a data load; `at` is the app-relative `file:line`. */
export interface RequestRead {
  kind: RenderReadKind;
  what: string;
  at?: string;
}

export interface TrackOptions {
  /** Also record url, params and data-load reads (PRD-160). */
  strict?: boolean;
  /** The app's root: a read's `at` is the first stack frame under it, relative to it. */
  root?: string;
}

export interface StrictRunOptions {
  /** 10 s by default. */
  timeoutMs?: number;
  /** `fn` imports modules: record what their top-level code reads (see loadingRecorders). */
  moduleLoads?: boolean;
}

export interface TrackedRequest {
  /** The fill's request: its headers, body and clones are tracked. */
  request: Request;
  /** The server context the fill runs in, or undefined outside a request scope. */
  context: FastServerContext | undefined;
  /** The request reads, as strings, in first-read order. */
  reads(): readonly string[];
  /** Every read with its kind and location, data loads included, in first-read order. */
  records(): readonly RequestRead[];
  /**
   * Runs `fn` in the tracked context; under `strict`, also with url, data-load
   * and fetch recording on until what `fn` returns settles, or until `timeoutMs`
   * (10 s by default) passes, when the run rejects with a TrackedRunTimeout.
   */
  run<T>(fn: () => T, options?: StrictRunOptions): T;
  /** Ends the fill: a later read goes to `onLateRead` instead of `reads()`. */
  seal(onLateRead: (what: string) => void): void;
}

const NAMED_HEADER_READS = new Set<PropertyKey>(["get", "has"]);
const HEADER_WRITES = new Set<PropertyKey>(["set", "append", "delete"]);
const BODY_READS = new Set<PropertyKey>([
  "text",
  "json",
  "formData",
  "arrayBuffer",
  "blob",
  "bytes",
]);
// Request fields that cannot carry per-user data: the URL the fill was made for,
// and fetch settings. Anything else (Bun's `cookies` and `params`, the referrer, a
// field some runtime adds later) counts as a read.
// Read from the visitor's request itself: Bun's router sets them on it alone.
const ROUTER_KEYS = new Set<PropertyKey>(["cookies", "params"]);

const SAFE_REQUEST_KEYS = new Set<PropertyKey>([
  "url",
  "method",
  "signal",
  "bodyUsed",
  "cache",
  "credentials",
  "destination",
  "duplex",
  "integrity",
  "keepalive",
  "mode",
  "redirect",
  "referrerPolicy",
]);
// Context keys that cannot carry per-user data: the render's stylesheet set.
// `routeUrl`, `url` and `request` are answered from the fill's own request.
const SAFE_CONTEXT_KEYS = new Set<PropertyKey>(["styles"]);

/** Symbols and `then` are the language probing an object, not data being read. */
function isDataRead(key: PropertyKey): boolean {
  return typeof key !== "symbol" && !Object.is(key, "then");
}

// Fast's own packages where this copy of Fast is installed (the monorepo's packages/,
// or node_modules/@fast/): their frames are never where the app read something. By
// real path, so an app with its own packages/core/src folder is still app code.
const FAST_PACKAGES = toSlashes(dirname(dirname(dirname(import.meta.dir))));
const FAST_DIRS = ["core", "cli", "compiler"].map((name) => `${FAST_PACKAGES}/${name}/src/`);

function toSlashes(path: string): string {
  return path.replaceAll("\\", "/");
}

function isFrameworkFrame(file: string): boolean {
  return file.includes("/node_modules/") || FAST_DIRS.some((dir) => file.startsWith(dir));
}

/** The first stack frame under `root`, as `file:line` relative to it, or undefined. */
export function _appLocation(stack: string | undefined, root: string): string | undefined {
  const slashed = toSlashes(root);
  const base = slashed.endsWith("/") ? slashed : `${slashed}/`;
  for (const line of (stack ?? "").split("\n").slice(1)) {
    // A POSIX path or a drive-letter one, up to its last `:line:col`.
    const match =
      /(?:^|[\s(@])((?:file:\/\/\/?)?(?:[A-Za-z]:[\\/]|\/)(?:(?!:\d+:\d+\)).)*):(\d+):(\d+)\)?\s*$/.exec(
        line,
      );
    if (match === null) continue;
    const file = toSlashes(match[1].replace(/^file:\/\/\/?(?=[A-Za-z]:)|^file:\/\//, "")).replace(
      /\?.*$/,
      "",
    );
    if (!file.startsWith(base) || isFrameworkFrame(file)) continue;
    return `${file.slice(base.length)}:${match[2]}`;
  }
  return undefined;
}

type Recorder = (kind: RenderReadKind, what: string) => void;

// The strict tracking a call runs under, found through the async context so a
// concurrent request's reads never land in it.
const strictRecorders = new AsyncLocalStorage<Recorder>();
let strictRuns = 0;
let untrackedFetch: typeof fetch | null = null;
let trackedFetch: typeof fetch | null = null;

// Bun evaluates an imported module outside the importer's async context, so a run
// that imports modules also takes every read outside any context while it lasts.
// A concurrent request's read can land here too: that errs to ssr, never static.
const loadingRecorders = new Set<Recorder>();

function noteStrict(kind: RenderReadKind, what: string): void {
  const recorder = strictRecorders.getStore();
  if (recorder !== undefined) {
    recorder(kind, what);
    return;
  }
  for (const loading of loadingRecorders) loading(kind, what);
}

// The probe and the fetch wrapper exist only while a strict run is in flight, so
// every other request pays nothing for them.
function beginStrict(): void {
  strictRuns++;
  if (strictRuns > 1) return;
  _setRenderReadProbe(noteStrict);
  const passthrough = globalThis.fetch;
  untrackedFetch = passthrough;
  const wrapper = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    noteStrict("load", "fetch()");
    return passthrough(input, init);
  };
  trackedFetch = Object.assign(wrapper, passthrough) as typeof fetch;
  globalThis.fetch = trackedFetch;
}

function endStrict(): void {
  strictRuns--;
  if (strictRuns > 0) return;
  _setRenderReadProbe(null);
  // Something else replaced fetch meanwhile (a test's mock): leave theirs in place.
  if (untrackedFetch !== null && Object.is(globalThis.fetch, trackedFetch)) {
    globalThis.fetch = untrackedFetch;
  }
  untrackedFetch = null;
  trackedFetch = null;
}

const STRICT_TIMEOUT_MS = 10_000;
const TIMEOUT_CODE = "FAST_TRACKED_RUN_TIMEOUT";

function trackedRunTimeout(ms: number): Error {
  const error = new Error(`the tracked run did not settle within ${ms} ms`);
  (error as Error & { code: string }).code = TIMEOUT_CODE;
  return error;
}

/** True for the error a strict run that outlived its timeout rejects with. */
export function isTrackedRunTimeout(error: unknown): boolean {
  return error instanceof Error && Object.is((error as { code?: unknown }).code, TIMEOUT_CODE);
}

// URL fields that carry more than the path a static page is built for.
const URL_QUERY_KEYS = new Set<PropertyKey>([
  "search",
  "searchParams",
  "href",
  "toString",
  "toJSON",
]);

export { _markTrackedFill, isTrackedFill } from "./tracked-fill";

/**
 * Wraps `request` (the fill's request: for a static page, one without its query)
 * and `context` so every read of per-request data is recorded. A context key
 * counts as a read unless it is on the safe list, so a field a middleware added
 * is covered without being named here.
 *
 * `url`, when given, is the URL the fill sees in place of the request's own: the
 * URL is not a read, so the fill must not see the Host header a visitor sent.
 */
export function trackRequestReads(
  request: Request,
  context: FastServerContext | undefined,
  url?: string,
  options: TrackOptions = {},
): TrackedRequest {
  const strict = options.strict === true;
  const root = options.root;
  // Each read once, in first-read order: spreading the headers reads every key twice.
  const reads = new Map<string, RequestRead>();
  let onLate: ((what: string) => void) | null = null;

  function recordAs(kind: RenderReadKind, what: string): void {
    if (onLate !== null) {
      onLate(what);
      return;
    }
    const key = `${kind}:${what}`;
    if (reads.has(key)) return;
    const read: RequestRead = { kind, what };
    if (root !== undefined) {
      const at = _appLocation(new Error().stack, root);
      if (at !== undefined) read.at = at;
    }
    reads.set(key, read);
  }

  function record(what: string): void {
    recordAs("request", what);
  }

  function trackHeaders(headers: Headers): Headers {
    return new Proxy(headers, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        const method = value as (...args: unknown[]) => unknown;
        if (NAMED_HEADER_READS.has(key)) {
          return (name: string) => {
            record(`header "${String(name).toLowerCase()}"`);
            return method.call(target, name);
          };
        }
        if (HEADER_WRITES.has(key)) return method.bind(target);
        // Iteration, entries(), forEach(): what fetch() and new Request() use to copy them.
        return (...args: unknown[]) => {
          record("headers");
          return method.apply(target, args);
        };
      },
    });
  }

  function trackRequest(real: Request): Request {
    const headers = trackHeaders(real.headers);
    return new Proxy(real, {
      get(target, key) {
        if (key === "headers") return headers;
        if (key === "clone") return () => trackRequest(target.clone());
        if (key === "body") record("body");
        // A copy made for a fill URL lacks what Bun's router put on the request.
        const source = ROUTER_KEYS.has(key) ? request : target;
        const value: unknown = Reflect.get(source, key, source);
        if (typeof value !== "function") {
          // A static page is one page for every query: under strict, the URL counts.
          if (strict && key === "url") record("request.url");
          else if (isDataRead(key) && !SAFE_REQUEST_KEYS.has(key)) record(String(key));
          return value;
        }
        const method = value as (...args: unknown[]) => unknown;
        if (BODY_READS.has(key)) {
          return (...args: unknown[]) => {
            record("body");
            return method.apply(target, args);
          };
        }
        return method.bind(target);
      },
    });
  }

  // A real Request for the fill URL, so fetch(request) and new Request(request)
  // go where request.url says, not to the host the visitor named.
  const trackedRequest = trackRequest(url === undefined ? request : new Request(url, request));

  function trackContext(real: FastServerContext): FastServerContext {
    const cookies: FastServerContext["cookies"] = {
      get(name) {
        record(`cookie "${name}"`);
        return real.cookies.get(name);
      },
      // A write is per visitor too: a cached page would hand one visitor's cookie to all.
      set(name, value, options) {
        record(`cookie write "${name}"`);
        real.cookies.set(name, value, options);
      },
      delete(name) {
        record(`cookie write "${name}"`);
        real.cookies.delete(name);
      },
    };
    function recordHeader(key: PropertyKey): void {
      if (typeof key === "string") record(`header "${key.toLowerCase()}"`);
    }
    const headers = new Proxy(real.headers, {
      get(target, key) {
        recordHeader(key);
        return Reflect.get(target, key);
      },
      has(target, key) {
        recordHeader(key);
        return Reflect.has(target, key);
      },
      getOwnPropertyDescriptor(target, key) {
        recordHeader(key);
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
      ownKeys(target) {
        record("headers");
        return Reflect.ownKeys(target);
      },
    });
    // What the fill put there itself is its own data, not the request's.
    const written = new Set<PropertyKey>();
    const fillUrl = new URL(url ?? request.url);
    function contextUrl(): URL {
      const copy = new URL(fillUrl);
      if (!strict) return copy;
      return new Proxy(copy, {
        get(target, key) {
          if (URL_QUERY_KEYS.has(key)) record("url.search");
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    }
    return new Proxy(real, {
      get(target, key) {
        if (key === TRACKED_FILL) return true;
        if (key === "cookies") return cookies;
        if (key === "headers") return headers;
        if (key === "request") return trackedRequest;
        if (key === "url") return contextUrl();
        if (key === "routeUrl") {
          const routeUrl = target.routeUrl;
          if (routeUrl === undefined) return undefined;
          return { href: fillUrl.pathname + fillUrl.search, pattern: routeUrl.pattern };
        }
        // Symbols (util.inspect.custom among them) and `then` are the language
        // probing the object, not data being read.
        const counts =
          typeof key !== "symbol" &&
          key !== "then" &&
          !SAFE_CONTEXT_KEYS.has(key) &&
          !written.has(key);
        if (counts) record(key);
        return Reflect.get(target, key);
      },
      set(target, key, value) {
        // A refused write (a read-only key) leaves the request's value in place.
        const done = Reflect.set(target, key, value);
        if (done) written.add(key);
        return done;
      },
    });
  }

  const trackedContext = context === undefined ? undefined : trackContext(context);

  function inScope<T>(fn: () => T): T {
    return trackedContext === undefined ? fn() : serverStorage.run(trackedContext, fn);
  }

  return {
    request: trackedRequest,
    context: trackedContext,
    reads: () => [...reads.values()].filter((r) => r.kind === "request").map((r) => r.what),
    records: () => [...reads.values()],
    run<T>(fn: () => T, runOptions: StrictRunOptions = {}): T {
      if (!strict) return inScope(fn);
      beginStrict();
      if (runOptions.moduleLoads === true) loadingRecorders.add(recordAs);
      // Once per run, whichever comes first: the result settling or the timeout.
      let ended = false;
      const end = (): void => {
        if (ended) return;
        ended = true;
        loadingRecorders.delete(recordAs);
        endStrict();
      };
      let result: T;
      try {
        result = strictRecorders.run(recordAs, () => inScope(fn));
      } catch (failure) {
        end();
        throw failure;
      }
      if (!(result instanceof Promise)) {
        end();
        return result;
      }
      const timeoutMs = runOptions.timeoutMs ?? STRICT_TIMEOUT_MS;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          end();
          reject(trackedRunTimeout(timeoutMs));
        }, timeoutMs);
      });
      const settled = result.finally(end);
      // A run that never settles still restores fetch and the probe at the timeout.
      return Promise.race([settled, timeout]).finally(() => clearTimeout(timer)) as T;
    },
    seal(onLateRead) {
      onLate = onLateRead;
    },
  };
}
