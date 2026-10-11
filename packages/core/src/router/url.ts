import { compute } from "../reactivity/compute";
import { isSSR } from "../reactivity/env";
import { state } from "../reactivity/state";
import { store } from "../reactivity/store";
import type { RouteUrl } from "../server/context";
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
    return paramsFor(_activePattern.value, pathnameNode.value);
  });

  // Attach popstate listener for browser back/forward buttons
  // Only attach to the singleton to prevent memory leaks in tests
  if (isSingleton && !isSSR && typeof window !== "undefined") {
    window.addEventListener("popstate", () => {
      stateStore.href = window.location.href; // Sync from browser back/prev
    });
    // A same-page hash link is left to the browser, which reports it here.
    window.addEventListener("hashchange", () => {
      if (stateStore.href !== window.location.href) stateStore.href = window.location.href;
    });
  }

  // Define the public facade mixing state and readonly computeds
  const publicStore: UrlStore = {
    get href() {
      return scopedUrl()?.href ?? stateStore.href;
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
      const scoped = scopedUrl();
      return scoped === null
        ? pathnameNode.value
        : new URL(scoped.href, "http://localhost").pathname;
    },
    get hash() {
      const scoped = scopedUrl();
      return scoped === null ? hashNode.value : new URL(scoped.href, "http://localhost").hash;
    },
    get query() {
      const scoped = scopedUrl();
      if (scoped === null) return queryNode.value;
      return Object.fromEntries(new URL(scoped.href, "http://localhost").searchParams.entries());
    },
    get params() {
      const scoped = scopedUrl();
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

function scopedUrl(): RouteUrl | null {
  if (!isSSR || serverUrlSource === null) return null;
  return serverUrlSource();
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
    // The href write renders a client page synchronously, so the target may already exist.
    scrollToHash(targetHref, currentId);
  });
}

// Long enough for a loader or server-nav page's fetch; a target that never shows is dropped.
const HASH_WAIT_MS = 5000;

function hashTargetId(href: string): string {
  let hash = "";
  try {
    hash = new URL(href, "http://localhost").hash;
  } catch {
    return "";
  }
  if (hash.length < 2) return "";
  try {
    return decodeURIComponent(hash.slice(1));
  } catch {
    return hash.slice(1);
  }
}

function scrollToId(id: string): boolean {
  const target = document.getElementById(id);
  if (target === null) return false;
  target.scrollIntoView();
  return true;
}

/**
 * After a navigation, scrolls to the element its hash names, as a page load would.
 * A page that renders after a fetch gets its target once it appears; until then,
 * and if it never does, the new page starts at the top.
 */
function scrollToHash(href: string, navigationId: number): void {
  const id = hashTargetId(href);
  if (id === "") return;
  if (scrollToId(id)) return;
  window.scrollTo(0, 0);
  if (typeof MutationObserver === "undefined") return;

  const observer = new MutationObserver(() => {
    if (_navigationId !== navigationId || scrollToId(id)) stop();
  });
  const timer = setTimeout(stop, HASH_WAIT_MS);
  function stop(): void {
    observer.disconnect();
    clearTimeout(timer);
  }
  observer.observe(document.body, { childList: true, subtree: true });
}

// The same matcher that fills the page's params prop, so the two never disagree.
function paramsFor(pattern: string, pathname: string): RouteParams {
  if (!pattern) return {};
  return matchPath(pattern, pathname) ?? {};
}
