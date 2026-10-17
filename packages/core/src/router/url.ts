import { compute } from "../reactivity/compute";
import { isSSR } from "../reactivity/env";
import { _serverWritable, devWarnOnce } from "../reactivity/server-writes";
import { state } from "../reactivity/state";
import { store } from "../reactivity/store";
import type { RouteUrl } from "../server/context";
import {
  _armHashScroll,
  _cancelHashScroll,
  _hashChanged,
  _queueHashScroll,
  _settleAfterWrite,
} from "./hash-scroll";
import { matchPath, type RouteParams } from "./match-path";
import { matchRoute } from "./routes";

export interface UrlStore {
  href: string; // Writable
  readonly pending: boolean;
  readonly from: string | null;
  readonly to: string | null;
  readonly pathname: string;
  readonly hash: string;
  readonly query: Record<string, string>;
  readonly params: RouteParams;
}

// Internal store for URL state, mutable by the router
export interface InternalUrlState {
  href: string;
  pending: boolean;
  from: string | null;
  to: string | null;
}

// Global active route pattern, set by the router component (PRD-09)
// Written by Fast while it answers a request, so it is not a server constant (PRD-117).
export const _activePattern = _serverWritable(() => state(""));

let _navigationId = 0;

/**
 * Creates a reactive URL store.
 * On the client, this is a singleton that syncs with window.location and popstate.
 * On the server, a new instance should be created per request.
 */
export function createUrlStore(
  initHref?: string,
  isSingleton = false,
): {
  store: UrlStore;
  _state: InternalUrlState;
} {
  // Determine initial href
  // If initHref is explicitly provided, use it (useful for tests).
  // Otherwise, fallback to window.location or localhost based on SSR.
  const initialHref = initHref
    ? initHref
    : !isSSR && typeof window !== "undefined"
      ? window.location.href
      : "http://localhost/";

  // Core state stored in a reactive object
  // The server sets href per page (_setSSRUrl), so it is not a server constant (PRD-117).
  const stateStore = _serverWritable(() =>
    store<InternalUrlState>({
      href: initialHref,
      pending: false,
      from: null,
      to: null,
    }),
  );

  // Derived computed properties
  const pathnameNode = compute(() => {
    try {
      return new URL(stateStore.href, "http://localhost").pathname;
    } catch {
      return "/";
    }
  });

  const hashNode = compute(() => {
    try {
      return new URL(stateStore.href, "http://localhost").hash;
    } catch {
      return "";
    }
  });

  const queryNode = compute(() => {
    try {
      const searchParams = new URL(stateStore.href, "http://localhost").searchParams;
      return Object.fromEntries(searchParams.entries());
    } catch {
      return {};
    }
  });

  const paramsNode = compute(() => {
    return paramsFor(_activePattern.value, pathnameNode.value);
  });

  // Attach popstate listener for browser back/forward buttons
  // Only attach to the singleton to prevent memory leaks in tests
  if (isSingleton && !isSSR && typeof window !== "undefined") {
    // The browser scrolls for history moves and same-page hash links, so a hash
    // scroll still owed to an earlier navigation must not run after them.
    window.addEventListener("popstate", () => {
      _cancelHashScroll();
      stateStore.href = window.location.href; // Sync from browser back/prev
    });
    // A same-page hash link is left to the browser, which reports it here.
    window.addEventListener("hashchange", () => {
      _hashChanged();
      if (stateStore.href !== window.location.href) stateStore.href = window.location.href;
    });
  }

  // Define the public facade mixing state and readonly computeds
  const publicStore: UrlStore = {
    get href() {
      return scopedUrl(isSingleton)?.href ?? stateStore.href;
    },
    set href(val: string) {
      // Direct mutation triggers synchronous navigation without guards
      navigate(val);
    },
    get pending() {
      return stateStore.pending;
    },
    get from() {
      return stateStore.from;
    },
    get to() {
      return stateStore.to;
    },
    get pathname() {
      const scoped = scopedUrl(isSingleton);
      return scoped === null
        ? pathnameNode.value
        : new URL(scoped.href, "http://localhost").pathname;
    },
    get hash() {
      const scoped = scopedUrl(isSingleton);
      return scoped === null ? hashNode.value : new URL(scoped.href, "http://localhost").hash;
    },
    get query() {
      const scoped = scopedUrl(isSingleton);
      if (scoped === null) return queryNode.value;
      return Object.fromEntries(new URL(scoped.href, "http://localhost").searchParams.entries());
    },
    get params() {
      const scoped = scopedUrl(isSingleton);
      if (scoped === null) return paramsNode.value;
      return paramsFor(scoped.pattern, new URL(scoped.href, "http://localhost").pathname);
    },
  };

  return { store: publicStore, _state: stateStore };
}

// Singleton references
let _singletonStore: UrlStore;
let _singletonState: InternalUrlState;

// Client-side global singleton instance
export const url = new Proxy({} as UrlStore, {
  get(_, prop) {
    // oxlint-disable-next-line typescript/no-explicit-any -- dynamic proxy
    return (_singletonStore as any)[prop];
  },
  set(_, prop, value) {
    // oxlint-disable-next-line typescript/no-explicit-any -- dynamic proxy
    (_singletonStore as any)[prop] = value;
    return true;
  },
});

// Internal mutable re-init for tests and module setup
export function _reinitUrlStore() {
  const newStore = createUrlStore(undefined, true);
  _singletonStore = newStore.store;
  _singletonState = newStore._state;
}

// Initialize on module load
_reinitUrlStore();

/**
 * Sets the active route pattern for populating url.params.
 * Called internally by the Router component when a route matches.
 */
export function setActivePattern(pattern: string): void {
  _activePattern.value = pattern;
}

/**
 * Server-only: set the current href + route pattern directly (bypassing navigate(),
 * which is a no-op on the server). The SSR pipeline calls this before evaluating a page
 * module so module-level query()/url reads see the request's path, params, and query.
 */
export function _setSSRUrl(href: string, pattern: string): void {
  _singletonState.href = href;
  _activePattern.value = pattern;
}

let serverUrlSource: (() => RouteUrl | null) | null = null;

/**
 * Installed by the SSR layer. On the server, `url` then reads the current
 * request's scope rather than the process-wide singleton, whose computes never
 * re-run under SSR and so froze on their first read.
 */
export function _setServerUrlSource(source: (() => RouteUrl | null) | null): void {
  serverUrlSource = source;
}

// What `url` reads on the server outside any request scope (an API handler with
// no middleware, a socket, module init in `fast start`, a bare renderToString):
// never the singleton, which holds whatever page request ran last (PRD-117).
const NO_REQUEST_URL: RouteUrl = { href: "http://localhost/", pattern: "" };

function scopedUrl(neutralOutsideRequest: boolean): RouteUrl | null {
  if (!isSSR || serverUrlSource === null) return null;
  const scoped = serverUrlSource();
  // A store made with its own href (createUrlStore) is that href; only the
  // process-wide `url` must not answer with another request's.
  if (scoped !== null || !neutralOutsideRequest) return scoped;
  devWarnOnce(
    (site) =>
      `[fast] url read on the server outside a page request: it is ${NO_REQUEST_URL.href} here.\n` +
      `  read at ${site ?? "(unknown)"}\n` +
      `  In an API handler use the handler's ctx.url; in a socket, the upgrade context's url.`,
  );
  return NO_REQUEST_URL;
}

/**
 * Initiates a pushState navigation sequence.
 * Updates Fast.url pending, from, and to states.
 */
export function navigate(targetHref: string): void {
  if (isSSR || typeof window === "undefined") {
    // Navigate is a no-op on the server.
    return;
  }

  const currentId = ++_navigationId;
  // Queued before any route guard runs, so input during a slow guard counts too.
  _queueHashScroll(targetHref);
  const s = _singletonState;
  s.from = s.href;
  s.to = targetHref;
  s.pending = true;

  // In PRD-09 this becomes an async process to evaluate guards.
  Promise.resolve().then(async () => {
    try {
      // Extract target pathname purely for routing lookup
      let targetPathname = targetHref;
      try {
        targetPathname = new URL(targetHref, "http://localhost").pathname;
      } catch {
        /* ignore */
      }

      const match = matchRoute(targetPathname);
      if (match?.route.guard) {
        const ctx = {
          pathname: targetPathname,
          query: _singletonStore.query,
          params: match.params as Record<string, string>,
        };
        const result = await match.route.guard(ctx);
        if (result?._isRedirect) {
          // Guard initiated a redirect.
          // We immediately cancel this navigation sequence and start anew.
          if (_navigationId === currentId) {
            // Reset state cleanly before re-navigating
            s.from = null;
            s.to = null;
            s.pending = false;
            navigate(result.url); // kick off new loop
          }
          return;
        }
      }
    } catch (err) {
      console.error("Navigation error during guard execution:", err);
    }

    // If a new navigation started while this was yielding/guarding, cancel this one
    if (_navigationId !== currentId) return;

    window.history.pushState({}, "", targetHref);
    // Armed before the href write: a client page renders inside it and settles at once.
    _armHashScroll();
    const hrefChanged = !Object.is(s.href, targetHref);
    s.href = targetHref;
    s.from = null;
    s.to = null;
    s.pending = false;
    _settleAfterWrite(hrefChanged);
  });
}

// The same matcher that fills the page's params prop, so the two never disagree.
function paramsFor(pattern: string, pathname: string): RouteParams {
  if (!pattern) return {};
  return matchPath(pattern, pathname) ?? {};
}
