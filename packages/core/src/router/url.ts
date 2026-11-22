import { batch } from "../reactivity/batch";
import { compute } from "../reactivity/compute";
import { noteReactiveRead } from "../reactivity/context";
import { isSSR } from "../reactivity/env";
import { _serverWritable, devWarnOnce } from "../reactivity/server-writes";
import { type State, state } from "../reactivity/state";
import { store } from "../reactivity/store";
import type { RouteUrl } from "../server/context";
import { _noteRenderRead } from "../ssr/read-probe";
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

// The pathname + search a page is rendered for, which its loader ran with, is
// the "route key". A shallow write moves the URL but not the route key, so the
// Outlet keeps the page. Held with the pathname + search it applies to: any
// other URL (a navigation, a Back to a different entry) falls back to its own.
// A signal, so the Outlet also hears a navigation that only clears it (the href
// a write moved to is the one a link then navigates to).
// Made with each url store (_reinitUrlStore), as its href is.
let shallowKey: State<{ at: string; key: string } | null>;

// The history call shallow writes owe (PRD-135): one per window however many
// params wrote in it. Throttled writes join the earliest window; typing pushes
// its own deadline back on each keystroke; a 0 throttle flushes on the tick.
const ROUTE_KEY_STATE = "__fastRouteKey";
type PendingHistory = {
  push: boolean;
  reload: boolean;
  throttleDue: number | null;
  typingDue: number | null;
  onTick: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  // The address of the entry the call is owed to. Once history stands anywhere
  // else the entry is not the current one, and replacing it would rewrite another.
  entry: string;
};
let pendingHistory: PendingHistory | null = null;

// The URL a same-page hash link left to the browser goes to while a call waits:
// the popstate and hashchange that follow are that link, not a Back or Forward.
let hashLinkTarget: string | null = null;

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
      // A store an earlier _reinitUrlStore() replaced (tests) still listens; only the live one follows.
      if (stateStore !== _singletonState) return;
      _cancelHashScroll();
      // Browsers report a fragment link with a popstate before its hashchange.
      if (carryPendingToHashLink(false)) return;
      hashLinkTarget = null;
      // Back and Forward cannot write the entry they left: the waiting call is dropped.
      dropPendingHistory();
      const key = routeKeyForEntry(window.location.href, window.history.state);
      // href first: see the same order in navigate().
      batch(() => {
        stateStore.href = window.location.href; // Sync from browser back/prev
        shallowKey.value = key;
      });
    });
    // A same-page hash link is left to the browser, which reports it here.
    window.addEventListener("hashchange", () => {
      if (stateStore !== _singletonState) return;
      _hashChanged();
      const carried = carryPendingToHashLink(true);
      hashLinkTarget = null;
      if (carried) return;
      // The browser moved to a URL without the unflushed query: it is a navigation too.
      dropPendingHistory();
      if (stateStore.href !== window.location.href) stateStore.href = window.location.href;
    });
  }

  // Define the public facade mixing state and readonly computeds
  const publicStore: UrlStore = {
    get href() {
      const scoped = scopedUrl(isSingleton);
      if (scoped === null) return stateStore.href;
      _noteRenderRead("request", "url.href");
      return scoped.href;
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
      _noteRenderRead("request", "url.query");
      return Object.fromEntries(new URL(scoped.href, "http://localhost").searchParams.entries());
    },
    get params() {
      const scoped = scopedUrl(isSingleton);
      if (scoped === null) return paramsNode.value;
      _noteRenderRead("request", "url.params");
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
  shallowKey = _serverWritable(() => state<{ at: string; key: string } | null>(null));
  dropPendingHistory();
  hashLinkTarget = null;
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

// What `url` reads on the server outside any request scope (a socket, module init
// in `fast start`, a bare renderToString):
// never the singleton, which holds whatever page request ran last (PRD-117).
const NO_REQUEST_URL: RouteUrl = { href: "http://localhost/", pattern: "" };

function scopedUrl(neutralOutsideRequest: boolean): RouteUrl | null {
  if (!isSSR || serverUrlSource === null) return null;
  // Counted as the browser's read of the url store is, so a compiled read of url
  // is reactive on both sides and hydration finds the same elements (PRD-113).
  noteReactiveRead();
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
  hashLinkTarget = null;
  // Owed to the page being left, so Back returns to it as typed.
  flushHistoryBeforeLeaving();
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

    // A write made while a guard ran is owed to the page being left too.
    flushHistoryBeforeLeaving();
    window.history.pushState({}, "", targetHref);
    // Armed before the href write: a client page renders inside it and settles at once.
    _armHashScroll();
    const hrefChanged = !Object.is(s.href, targetHref);
    // One notification: the Outlet compares the new href's own key with the
    // rendered one, so a URL a searchParam() write already showed still loads.
    // href before the route key: belt-and-braces since PRD-137, as batch() now
    // marks every write stale before any reader runs. Before that, a route-key
    // reader flushed first read a url.pathname not yet marked stale (PRD-135).
    batch(() => {
      s.href = targetHref;
      shallowKey.value = null;
      s.from = null;
      s.to = null;
      s.pending = false;
    });
    _settleAfterWrite(hrefChanged);
  });
}

// ---------------------------------------------------------------------------
// Shallow writes (PRD-132): searchParam() changes the query without navigating.
// ---------------------------------------------------------------------------

function pathAndSearch(href: string): string {
  try {
    const parsed = new URL(href, "http://localhost");
    return parsed.pathname + parsed.search;
  } catch {
    return href;
  }
}

/** What the Outlet keys a loader or server-nav page by: the URL its data was rendered for. */
export function _routeKey(): string {
  const current = pathAndSearch(url.href);
  if (isSSR) return current;
  const shallow = shallowKey.value;
  if (shallow === null || shallow.at !== current) return current;
  return shallow.key;
}

// A Back or Forward onto an entry rendered for the route key on screen moves
// no data, so the page stays; any other entry renders for its own URL.
function routeKeyForEntry(href: string, entryState: unknown): { at: string; key: string } | null {
  const recorded =
    entryState !== null && typeof entryState === "object"
      ? Reflect.get(entryState, ROUTE_KEY_STATE)
      : undefined;
  const target = pathAndSearch(href);
  const entryKey = typeof recorded === "string" ? recorded : target;
  return entryKey === _routeKey() ? { at: target, key: entryKey } : null;
}

export type ShallowWriteOptions = {
  push: boolean;
  reload: boolean;
  /** Milliseconds the history call may wait; 0 writes it on this tick. */
  throttle: number;
  /** Typing: the history call waits this long after the last keystroke. */
  typing?: number;
};

/**
 * Moves the URL without a navigation: every url and searchParam() reader updates
 * at once and the Outlet keeps its page. The history call waits for the write's
 * throttle (or for typing to stop). `reload` moves the route key when that call
 * is made, so a loader page re-runs its loader once, not per write.
 */
export function _writeShallowHref(href: string, options: ShallowWriteOptions): void {
  if (isSSR || typeof window === "undefined") return;
  const s = _singletonState;
  if (Object.is(s.href, href)) return;
  // The route key stays where it was until the history call, reload or not.
  const key = { at: pathAndSearch(href), key: _routeKey() };
  scheduleHistory(options);
  batch(() => {
    s.href = href;
    shallowKey.value = key;
  });
}

function scheduleHistory(options: ShallowWriteOptions): void {
  const now = Date.now();
  const pending: PendingHistory = pendingHistory ?? {
    push: false,
    reload: false,
    throttleDue: null,
    typingDue: null,
    onTick: false,
    timer: null,
    entry: window.location.href,
  };
  pendingHistory = pending;
  pending.push ||= options.push;
  pending.reload ||= options.reload;
  if (options.typing !== undefined && options.typing > 0) {
    pending.typingDue = now + options.typing;
  } else if (options.throttle > 0) {
    pending.throttleDue = Math.min(pending.throttleDue ?? Infinity, now + options.throttle);
  } else if (!pending.onTick) {
    pending.onTick = true;
    queueMicrotask(() => {
      if (pendingHistory === pending) flushHistory();
    });
  }
  if (pending.onTick) return;
  const due = Math.min(pending.throttleDue ?? Infinity, pending.typingDue ?? Infinity);
  if (pending.timer !== null) clearTimeout(pending.timer);
  pending.timer = setTimeout(
    () => {
      if (pendingHistory === pending) flushHistory();
    },
    Math.max(0, due - now),
  );
}

// A navigation leaves the page without the loader a reload write asked for: the
// entry keeps the route key the page was rendered for, and Back renders it afresh.
function flushHistoryBeforeLeaving(): void {
  const pending = pendingHistory;
  if (pending === null) return;
  dropPendingHistory();
  if (pending.entry !== window.location.href) return;
  writeHistoryEntry(pending.push, _routeKey());
}

/**
 * Called by the link handler when it leaves a same-page hash link to the browser.
 * The browser's new entry has the recorded query, not the typed one, so the
 * waiting call moves to that entry and writes the typed query there.
 */
export function _samePageHashLink(target: string): void {
  // The hash already shown: the browser fires neither popstate nor hashchange to clear it.
  const moves = pendingHistory !== null && target !== window.location.href;
  hashLinkTarget = moves ? target : null;
}

// `onEntry`: a hashchange that finds history still on the entry the call is owed
// to (the popstate before it already carried it) has not left that entry.
function carryPendingToHashLink(onEntry: boolean): boolean {
  const pending = pendingHistory;
  if (pending === null) return false;
  const landed = window.location.href;
  if (landed !== hashLinkTarget && !(onEntry && landed === pending.entry)) return false;
  pending.entry = landed;
  // The hash link already made the new entry: a push would add a second one.
  pending.push = false;
  const next = new URL(_singletonState.href, landed);
  next.hash = new URL(landed).hash;
  if (_singletonState.href !== next.href) _singletonState.href = next.href;
  return true;
}

function dropPendingHistory(): void {
  if (pendingHistory?.timer != null) clearTimeout(pendingHistory.timer);
  pendingHistory = null;
}

/** Makes the history call shallow writes owe now: blur and Enter on a bound input. */
export function _flushShallowHistory(): void {
  if (pendingHistory !== null) flushHistory();
}

function flushHistory(): void {
  const pending = pendingHistory;
  if (pending === null) return;
  dropPendingHistory();
  if (pending.entry !== window.location.href) return;
  writeHistoryEntry(
    pending.push,
    pending.reload ? pathAndSearch(_singletonState.href) : _routeKey(),
  );
  // A reload re-runs the loader once, for the URL the history now records.
  if (pending.reload) shallowKey.value = null;
}

function writeHistoryEntry(push: boolean, routeKey: string): void {
  const href = _singletonState.href;
  if (href === window.location.href) return;
  const entry = { [ROUTE_KEY_STATE]: routeKey };
  if (push) {
    window.history.pushState(entry, "", href);
    return;
  }
  const kept: unknown = window.history.state;
  const merged = kept !== null && typeof kept === "object" ? { ...kept, ...entry } : entry;
  window.history.replaceState(merged, "", href);
}

// The same matcher that fills the page's params prop, so the two never disagree.
function paramsFor(pattern: string, pathname: string): RouteParams {
  if (!pattern) return {};
  return matchPath(pattern, pathname) ?? {};
}
