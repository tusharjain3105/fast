import { compute } from "../reactivity/compute";
import { isSSR } from "../reactivity/env";
import { state } from "../reactivity/state";
import { store } from "../reactivity/store";
import { matchRoute } from "./routes";

export interface UrlStore {
  href: string; // Writable
  readonly pending: boolean;
  readonly from: string | null;
  readonly to: string | null;
  readonly pathname: string;
  readonly hash: string;
  readonly query: Record<string, string>;
  readonly params: Record<string, string>;
}

// Internal store for URL state, mutable by the router
export interface InternalUrlState {
  href: string;
  pending: boolean;
  from: string | null;
  to: string | null;
}

// Global active route pattern, set by the router component (PRD-09)
export const _activePattern = state("");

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
  const stateStore = store<InternalUrlState>({
    href: initialHref,
    pending: false,
    from: null,
    to: null,
  });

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
    return matchPattern(_activePattern.value, pathnameNode.value);
  });

  // Attach popstate listener for browser back/forward buttons
  // Only attach to the singleton to prevent memory leaks in tests
  if (isSingleton && !isSSR && typeof window !== "undefined") {
    window.addEventListener("popstate", () => {
      stateStore.href = window.location.href; // Sync from browser back/prev
    });
  }

  // Define the public facade mixing state and readonly computeds
  const publicStore: UrlStore = {
    get href() {
      return stateStore.href;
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
      return pathnameNode.value;
    },
    get hash() {
      return hashNode.value;
    },
    get query() {
      return queryNode.value;
    },
    get params() {
      return paramsNode.value;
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
    s.href = targetHref;
    s.from = null;
    s.to = null;
    s.pending = false;
  });
}

/**
 * Matches a URL pathname against a parameterized route pattern (e.g., /users/:id).
 * Supports standard named parameters.
 */
export function matchPattern(pattern: string, pathname: string): Record<string, string> {
  if (!pattern) return {};

  const paramNames: string[] = [];

  // Convert /users/:id/posts/:postId into a RegExp
  let regexPattern = pattern.replace(/:([a-zA-Z0-9_]+)/g, (_, paramName) => {
    paramNames.push(paramName);
    return "([^/]+)";
  });

  // Ensure exact matching
  regexPattern = `^${regexPattern}$`;
  const regex = new RegExp(regexPattern);
  const match = pathname.match(regex);

  if (!match) return {};

  // Map capture groups to param names
  const params: Record<string, string> = {};
  for (let i = 0; i < paramNames.length; i++) {
    params[paramNames[i]] = match[i + 1];
  }

  return params;
}
