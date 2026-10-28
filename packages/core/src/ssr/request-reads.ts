// Records what a cache fill reads from the request (PRD-105).
//
// A static, ISR or PPR page is filled once and served to everyone, so a fill
// that read a cookie, a header or the session would hand one visitor's data to
// the next. The fill runs against these wrappers instead of the real request and
// context; any read lands in `reads()` and the result is not cached.

import type { FastServerContext } from "../server/context";

export interface TrackedRequest {
  /** The fill's request: its headers, body and clones are tracked. */
  request: Request;
  /** The server context the fill runs in, or undefined outside a request scope. */
  context: FastServerContext | undefined;
  reads(): readonly string[];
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

// Answered by a tracked context only, so a render can tell a fill from a plain request.
const TRACKED_FILL = Symbol("fast.trackedFill");

/** Symbols and `then` are the language probing an object, not data being read. */
function isDataRead(key: PropertyKey): boolean {
  return typeof key !== "symbol" && !Object.is(key, "then");
}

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
): TrackedRequest {
  // Each read once, in first-read order: spreading the headers reads every key twice.
  const reads = new Set<string>();
  let onLate: ((what: string) => void) | null = null;

  function record(what: string): void {
    if (onLate === null) reads.add(what);
    else onLate(what);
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
          if (isDataRead(key) && !SAFE_REQUEST_KEYS.has(key)) record(String(key));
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
    return new Proxy(real, {
      get(target, key) {
        if (key === TRACKED_FILL) return true;
        if (key === "cookies") return cookies;
        if (key === "headers") return headers;
        if (key === "request") return trackedRequest;
        if (key === "url") return new URL(fillUrl);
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

  return {
    request: trackedRequest,
    context: context === undefined ? undefined : trackContext(context),
    reads: () => [...reads],
    seal(onLateRead) {
      onLate = onLateRead;
    },
  };
}
