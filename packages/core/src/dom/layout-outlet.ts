// ---------------------------------------------------------------------------
// layout-outlet.ts — Layout + Outlet system for Fast.
//
// <Outlet> is a reactive component that subscribes to Fast.url.pathname and
// swaps the matched page (or layout → page pair) without re-executing the
// surrounding layout component.
//
// Layout persistence: a layout component is mounted once and stays mounted
// across navigations within its route group. Only the inner <Outlet> swaps.
//
// <a> SPA interception: same-origin <a href="/..."> elements are wired at
// runtime via _registerSpaLinkHandler so clicks call navigate() instead of
// triggering a full page reload.
//
// <ProgressBar> subscribes to Fast.url.pending and shows/hides a top bar.
// ---------------------------------------------------------------------------

import { adoptInstanceAt, buildInstance, componentId, componentSignature } from "../hmr/registry";
import { MIDDLEWARE_PREFIXES_KEY } from "../middleware/prefixes";
import { isCoveredPath } from "../middleware/resolve";
import {
  type CleanupScope,
  createCleanupScope,
  disposeScope,
  getCleanupScope,
  runInCleanupScope,
} from "../reactivity/cleanup";
import { compute } from "../reactivity/compute";
import { _readBootState, isHydrating, isSSR } from "../reactivity/env";
import { applyPartialSeo } from "../router/client-seo";
import { applyRouteTitle } from "../router/client-title";
import { _pageSettled, _registerOutletAnchor, _setPageLoading } from "../router/hash-scroll";
import { fetchLoaderData, LOADER_STATE_KEY, pageProps, takeBootLoaderData } from "../router/loader";
import type { RouteParams } from "../router/match-path";
import { navigationUrl } from "../router/nav-url";
import { loadRoute, type MatchedRoute, matchRoute, routeLoaded } from "../router/routes";
import { _routeKey, navigate, setActivePattern, url } from "../router/url";
import { _hydrateInto } from "../ssr/hydrate";
import { _renderMarkingLinks } from "./active-link";
import { fireMountLifecycles, fireUnmountLifecycles } from "./events";
import { _registerSpaLinkHandler, SafeHtml } from "./h";
import { pageResultHtml, pageResultNode } from "./page-result";
import { _hydrationCommentWalker } from "./trusted-html";

// ---------------------------------------------------------------------------
// SPA <a> interception — register once at module load.
// h() checks !isSSR before calling this, so it only fires on the client.
// ---------------------------------------------------------------------------

_registerSpaLinkHandler((el: HTMLAnchorElement, href: string): void => {
  // Prevent full page reload; delegate to Fast navigation.
  el.addEventListener("click", (e: Event) => {
    e.preventDefault();
    navigate(href);
  });
});

// ---------------------------------------------------------------------------
// Middleware-covered paths (PRD-48)
// ---------------------------------------------------------------------------

// Read at load rather than on first navigation: a client-mounted production
// page empties #root, and the state script inside it, before anyone asks.
if (typeof document !== "undefined") _readBootState(MIDDLEWARE_PREFIXES_KEY);
// Read at load for the same reason: a production client mount empties #root first.
if (typeof document !== "undefined") _readBootState(LOADER_STATE_KEY);

/** True when the server said a middleware covers `pathname`. */
function isCoveredByMiddleware(pathname: string): boolean {
  const shipped = _readBootState(MIDDLEWARE_PREFIXES_KEY);
  if (!Array.isArray(shipped)) return false;
  const prefixes = shipped.filter((prefix): prefix is string => typeof prefix === "string");
  return isCoveredPath(prefixes, pathname);
}

// A page's data or server partial requested while its route's modules load (PRD-69), so
// the two arrive together. One at a time: a navigation elsewhere drops it unread.
let earlyPageFetch: { href: string; kind: "data" | "nav"; response: Promise<Response> } | null =
  null;

function startPageFetch(href: string, kind: "data" | "nav"): void {
  if (earlyPageFetch?.href === href && earlyPageFetch.kind === kind) return;
  const response = fetch(navigationUrl(href, kind));
  // Read by whichever Outlet renders the page; a failure is answered there.
  response.catch(() => {});
  earlyPageFetch = { href, kind, response };
}

function takePageFetch(href: string, kind: "data" | "nav"): Promise<Response> | undefined {
  const early = earlyPageFetch;
  if (early === null || early.href !== href || early.kind !== kind) return undefined;
  earlyPageFetch = null;
  return early.response;
}

// Failed route loads already answered with a full load.
const failedLoadsAnswered = new WeakSet<Promise<void>>();

let hardNavigateOverride: ((href: string) => void) | null = null;

/** Test seam: records full navigations instead of performing them. */
export function _setHardNavigate(fn: ((href: string) => void) | null): void {
  hardNavigateOverride = fn;
}

/** A full page load, which only the server can answer. Internal. */
export function _hardNavigate(href: string): void {
  if (hardNavigateOverride !== null) {
    hardNavigateOverride(href);
    return;
  }
  window.location.assign(href);
}

// ---------------------------------------------------------------------------
// Outlet
// ---------------------------------------------------------------------------

export interface OutletProps {
  depth?: number;
}

// oxlint-disable-next-line typescript/no-explicit-any -- page components receive dynamic params
type AnyComponent = (props: any) => unknown;

// findOutletAnchors — locate the server-rendered <!--outlet-N-start/end-->
// comment pair so a hydrating Outlet can adopt the existing DOM region in place
// instead of building a detached fragment that navigation can never reach.
function findOutletAnchors(depth: number): { start: ChildNode; end: ChildNode } | null {
  const root = document.getElementById("root") ?? document.body;
  if (!root) return null;

  const startName = `outlet-${depth}-start`;
  const endName = `outlet-${depth}-end`;
  const walker = _hydrationCommentWalker(root);

  let start: ChildNode | null = null;
  let end: ChildNode | null = null;
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue;
    if (!start && value === startName) {
      start = node as ChildNode;
    } else if (start && value === endName) {
      // First end marker after the matching start — anchors are well-nested and
      // unique per depth, so this is our pair.
      end = node as ChildNode;
      break;
    }
    node = walker.nextNode();
  }

  return start && end ? { start, end } : null;
}

// What a layout's Outlet tells the Outlet that mounted the layout.
type ChildOutlet = { dispose: () => void; busy: () => boolean };

// The child Outlets created while an Outlet mounts a layout. When that layout
// leaves the screen its Outlets are stopped, or each would keep answering
// navigations by rendering pages into a detached tree.
let collectingOutlets: ChildOutlet[] | null = null;

export function Outlet({ depth = 0 }: OutletProps = {}): Node {
  // During hydration, adopt the server-rendered anchors so that subsequent
  // navigation mutates the live DOM. Otherwise (fresh CSR mount, or no server
  // anchors found) create a new anchor pair inside a fragment for the caller
  // to insert.
  const adopted = isHydrating ? findOutletAnchors(depth) : null;

  let start: ChildNode;
  let end: ChildNode;
  let frag: DocumentFragment | null = null;

  if (adopted) {
    start = adopted.start;
    end = adopted.end;
  } else {
    start = document.createComment(`outlet-${depth}-start`);
    end = document.createComment(`outlet-${depth}-end`);
    frag = document.createDocumentFragment();
    frag.appendChild(start);
    frag.appendChild(end);
  }

  if (!isSSR) _registerOutletAnchor(start);

  // Tells the router the current href's page is in the DOM, so a hash scroll can
  // find its target. A detached Outlet (a layout still being built, or one just
  // swapped out) holds nothing on screen.
  function reportSettled(): void {
    if (start.isConnected && !pageInFlight) _pageSettled();
  }

  // True while a server-nav partial or loader data is on its way. The old page is
  // still on screen then, and an update for the same href must not report it.
  let pageInFlight = false;
  function setPageInFlight(inFlight: boolean): void {
    pageInFlight = inFlight;
    _setPageLoading(start, inFlight);
  }

  // The page or layout between the anchors renders in a cleanup scope inside
  // the part of the page this Outlet sits in, disposed when it is cleared (PRD-141).
  const parentCleanup = getCleanupScope();
  let contentCleanup: CleanupScope | null = null;
  function newContentScope(): CleanupScope {
    disposeScope(contentCleanup);
    contentCleanup = createCleanupScope(parentCleanup);
    return contentCleanup;
  }

  const childOutlets: ChildOutlet[] = [];
  let disposed = false;
  let unsubscribe: (() => void) | null = null;
  function disposeChildren(): void {
    for (const child of childOutlets.splice(0)) child.dispose();
  }
  function busy(): boolean {
    return pageInFlight || childOutlets.some((child) => child.busy());
  }
  collectingOutlets?.push({
    dispose: () => {
      disposed = true;
      // Drops any partial or loader fetch still on its way.
      renderToken++;
      unsubscribe?.();
      disposeChildren();
    },
    busy,
  });

  // Loader data a hydration run without server markers took for its page (PRD-118).
  let deferredBoot: { href: string; data: unknown } | null = null;

  // Track the currently rendered component to detect layout / page changes.
  let currentComponent: AnyComponent | undefined;

  // The path and query on screen. A page remounts when it changes, so two URLs
  // of one route never share a page instance or its loader data.
  let currentKey: string | null = null;

  // Bumped by every render decision. A load that finishes after a newer
  // navigation began sees a stale token and drops its result.
  let renderToken = 0;

  // Depth-1 Outlets skip mount firing on initial render: the outer Outlet's
  // fireMountLifecycles call walks the entire layout subtree (including the
  // inner Outlet's page content) and fires mount for everything in one pass.
  // On subsequent page swaps, depth-1 must fire mount for the new page itself.
  let isFirstRender = true;

  // ---------------------------------------------------------------------------
  // clearContent — fire onUnmount for Elements, then remove all nodes between
  // start and end anchors. Two-pass approach: unmount first (element still in
  // DOM), then remove.
  // ---------------------------------------------------------------------------
  function clearContent(): void {
    const parent = start.parentNode;
    if (!parent) return;

    // Pass 1: fire unmount for any element subtrees between anchors.
    let node = start.nextSibling;
    while (node && node !== end) {
      if (node instanceof Element) fireUnmountLifecycles(node);
      node = node.nextSibling;
    }

    // Pass 2: remove all nodes between anchors.
    node = start.nextSibling;
    while (node && node !== end) {
      const next = node.nextSibling;
      parent.removeChild(node);
      node = next;
    }

    disposeScope(contentCleanup);
    contentCleanup = null;
  }

  // ---------------------------------------------------------------------------
  // applyServerNav — fetch a server-rendered partial for an opted-in route and
  // swap it into this outlet region, hydrating the new content. The layout (an
  // outer Outlet) is untouched, so its state persists across the navigation.
  // Falls back to a client render if the fetch/parse fails.
  // ---------------------------------------------------------------------------
  async function applyServerNav(
    href: string,
    route: MatchedRoute,
    params: RouteParams,
    token: number,
    viaStep = false,
  ): Promise<void> {
    const page = route.page as AnyComponent;
    const hasLoader = route.loader === true;
    if (!start.parentNode) return;
    // A flow step path (PRD-150 urls) the server may refuse: only its answer will do.
    const covered = isCoveredByMiddleware(url.pathname) || viaStep;
    try {
      const res = await (takePageFetch(href, "nav") ?? fetch(navigationUrl(href, "nav")));
      // A middleware refusal carries no partial. For a covered path the
      // browser has to see the server's own answer, not a client render of
      // the page the middleware just refused.
      // A loader route's refusal ({ error } with a 4xx) has no partial to render either.
      if ((covered || hasLoader) && !res.ok)
        throw new Error(`Navigation refused with ${res.status}`);
      const partial = (await res.json()) as {
        html?: string;
        head?: { title?: string; description?: unknown; image?: unknown };
        state?: Record<string, unknown>;
        redirect?: string;
      };
      if (token !== renderToken) return;
      setPageInFlight(false);

      // A full load rather than a client navigate(): the destination may sit
      // behind different middleware, and only the server can answer for it.
      if (typeof partial.redirect === "string") {
        _hardNavigate(partial.redirect);
        return;
      }
      if (partial.head?.title && typeof document !== "undefined") {
        document.title = partial.head.title;
      }
      if (partial.head !== undefined) applyPartialSeo(partial.head);

      const loaded = partial.state?.[LOADER_STATE_KEY] as { data?: unknown } | undefined;
      // Parse the partial HTML, then hydrate it scoped to the detached fragment
      // (so its deterministic ids never collide with the live document) before
      // swapping it into the outlet region.
      const tpl = document.createElement("template");
      tpl.innerHTML = partial.html ?? "";
      const frag = tpl.content;
      // The partial's page gets the content scope a client render would. The
      // page on screen keeps its own until the partial replaces it (PRD-141).
      const pageCleanup = createCleanupScope(parentCleanup);
      try {
        _hydrateInto(
          frag,
          () => {
            runInCleanupScope(pageCleanup, () => page(pageProps(params, loaded?.data)));
          },
          partial.state ?? {},
          () => {
            clearContent();
            contentCleanup = pageCleanup;
            start.parentNode?.insertBefore(frag, end);
          },
        );
      } catch (err) {
        if (contentCleanup !== pageCleanup) disposeScope(pageCleanup);
        throw err;
      }
      reportSettled();
    } catch {
      // A newer navigation owns the screen; this one's failure must not move it.
      if (token !== renderToken) return;
      setPageInFlight(false);
      // A loader route has no data to render with on the client, so only the server can answer.
      if (covered || hasLoader) {
        _hardNavigate(href);
        return;
      }
      // Fallback: render the page client-side so navigation never dead-ends.
      clearContent();
      applyRouteTitle(route, params, undefined);
      mount(page, pageProps(params, undefined), true);
    }
  }

  // ---------------------------------------------------------------------------
  // update - called on initial render and on each href change.
  // ---------------------------------------------------------------------------

  /** Builds `component` with `props` between the anchors, or adopts the server DOM while hydrating. */
  function mount(
    component: AnyComponent,
    props: Record<string, unknown>,
    isPage: boolean,
    scope: CleanupScope = newContentScope(),
  ): void {
    // A page never reaches h(), so this is the only place it can be recorded for
    // hot replacement. Layouts are left out: rebuilding one rebuilds the whole page.
    const hotId = isPage ? componentId(component) : undefined;
    let hot: ReturnType<typeof buildInstance> | null = null;
    let node: Node;
    if (hotId === undefined) {
      node = runInCleanupScope(scope, () => pageResultNode(component(props)));
    } else {
      const build = (): Node => pageResultNode(component(props));
      hot = runInCleanupScope(scope, () =>
        buildInstance(hotId, componentSignature(component), build, props),
      );
      node = hot.result;
    }

    // Taken from the document: while hydrating the component returns a throwaway
    // fragment, and the server-rendered nodes are the ones on screen.
    const registerHot = (): void => {
      if (hot === null) return;
      const live: Node[] = [];
      for (let n = start.nextSibling; n !== null && n !== end; n = n.nextSibling) live.push(n);
      adoptInstanceAt(hot.instance, live);
    };

    if (isHydrating) {
      registerHot();
      isFirstRender = false;
      return;
    }
    const parent = start.parentNode;
    if (!parent) return;
    // A page returning an array or a fragment inserts several top-level nodes.
    const inserted = node.nodeType === Node.DOCUMENT_FRAGMENT_NODE ? [...node.childNodes] : [node];
    parent.insertBefore(node, end);
    registerHot();
    // Depth-1 skips its first render: the outer Outlet's pass covers it.
    if (depth === 0 || !isFirstRender) {
      for (const top of inserted) if (top instanceof Element) fireMountLifecycles(top);
    }
    isFirstRender = false;
    // A layout settles too: its inner Outlet built the page while still detached.
    // One whose inner page is still fetching leaves it to that Outlet to report.
    if (isPage || !childOutlets.some((child) => child.busy())) reportSettled();
  }

  // A lazy route (PRD-69) renders once its modules load. The page on screen stays until
  // then, as it does while a loader's data is on its way.
  function awaitRoute(route: MatchedRoute, href: string, serverNav: boolean): void {
    const token = ++renderToken;
    setPageInFlight(true);
    if (serverNav) startPageFetch(href, "nav");
    else if (route.loader === true) startPageFetch(href, "data");
    const load = loadRoute(route);
    load.then(
      () => {
        if (disposed || token !== renderToken) return;
        setPageInFlight(false);
        update();
      },
      () => {
        if (disposed || token !== renderToken) return;
        setPageInFlight(false);
        // Every Outlet on the route waited on this load; one full load answers them all.
        if (failedLoadsAnswered.has(load)) return;
        failedLoadsAnswered.add(load);
        // Most often a deploy replaced the chunk: a full load gets the new build.
        _hardNavigate(href);
      },
    );
  }

  function update(): void {
    const match = matchRoute(url.pathname);
    // A searchParam() write moves the URL but not this key (PRD-132).
    const href = _routeKey();
    // A fetch started for a page the visitor has since left is never read.
    if (earlyPageFetch !== null && earlyPageFetch.href !== href) earlyPageFetch = null;
    // Server-driven navigation, forced for middleware-covered paths (PRD-48).
    const serverNav =
      match?.route.serverNav === true || (match !== null && isCoveredByMiddleware(url.pathname));
    if (match !== null && !routeLoaded(match.route)) {
      awaitRoute(match.route, href, serverNav && !isSSR && !isHydrating);
      return;
    }
    // A loader or a server render may read the query on the page's behalf; any
    // other page keeps its instance across a query-only change.
    const key = match?.route.loader === true || serverNav ? href : url.pathname;

    let nextComponent: AnyComponent | undefined;
    let isLayout = false;
    const layouts = match?.route.layouts;
    if (layouts && layouts.length > depth) {
      nextComponent = layouts[depth] as AnyComponent;
      isLayout = true;
    } else if (depth === 0 && !layouts && match?.route.layout) {
      nextComponent = match.route.layout as AnyComponent;
      isLayout = true;
    } else {
      nextComponent = match?.route.page as AnyComponent | undefined;
    }

    if (!isLayout && serverNav && match !== null && !isSSR && !isHydrating) {
      if (nextComponent === currentComponent && key === currentKey) {
        reportSettled();
        return;
      }
      currentComponent = nextComponent;
      currentKey = key;
      disposeChildren();
      const token = ++renderToken;
      setActivePattern(match.route.path);
      setPageInFlight(true);
      void applyServerNav(
        href,
        match.route,
        match.params as RouteParams,
        token,
        match.step !== undefined,
      );
      return;
    }

    // Layouts persist across navigations; a page remounts whenever its URL changes.
    if (nextComponent === currentComponent && (isLayout || key === currentKey)) {
      if (match) setActivePattern(match.route.path);
      // A kept layout leaves the page to its inner Outlet, which reports for itself.
      if (!isLayout) reportSettled();
      return;
    }

    currentComponent = nextComponent;
    currentKey = key;
    disposeChildren();
    const token = ++renderToken;
    setPageInFlight(false);
    if (match) setActivePattern(match.route.path);

    if (!nextComponent) {
      if (!isHydrating) clearContent();
      reportSettled();
      return;
    }
    if (isLayout) {
      if (!isHydrating) clearContent();
      const outer = collectingOutlets;
      collectingOutlets = childOutlets;
      try {
        // The inner Outlet is made before the layout runs, and belongs to it.
        const scope = newContentScope();
        const inner = runInCleanupScope(scope, () => Outlet({ depth: depth + 1 }));
        mount(nextComponent, { children: inner }, false, scope);
      } finally {
        collectingOutlets = outer;
      }
      return;
    }

    const params = match ? (match.params as RouteParams) : {};
    // Hydration leaves the title the server wrote; every other page render sets it.
    const setTitle = (data: unknown): void => {
      if (match !== null && !isHydrating && !isSSR) applyRouteTitle(match.route, params, data);
    };
    if (match?.route.loader === true && !isSSR) {
      // The first render uses what the server rendered with, hydrating or not
      // (production mounts client-side over the same state).
      const boot = takeBootLoaderData(href);
      // A hydration run outside the server's DOM took the boot data; its real
      // render after hydration uses the same data instead of fetching again.
      if (boot.found && isHydrating && !adopted) deferredBoot = { href, data: boot.data };
      else if (!boot.found && !isHydrating && deferredBoot?.href === href) {
        const kept = deferredBoot;
        deferredBoot = null;
        clearContent();
        setTitle(kept.data);
        mount(nextComponent, pageProps(params, kept.data), true);
        return;
      }
      if (boot.found) {
        if (!isHydrating) clearContent();
        setTitle(boot.data);
        mount(nextComponent, pageProps(params, boot.data), true);
        return;
      }
      const page = nextComponent;
      // Guarded: a stale load that fails or redirects must not unload the newer page.
      const guardedHardNavigate = (target: string): void => {
        if (token === renderToken) _hardNavigate(target);
      };
      setPageInFlight(true);
      void fetchLoaderData(href, guardedHardNavigate, takePageFetch(href, "data")).then(
        (outcome) => {
          if (!outcome.ok || token !== renderToken) return;
          setPageInFlight(false);
          clearContent();
          setTitle(outcome.data);
          mount(page, pageProps(params, outcome.data), true);
        },
      );
      return;
    }

    if (!isHydrating) clearContent();
    setTitle(undefined);
    mount(nextComponent, pageProps(params, undefined), true);
  }

  // href rather than pathname, so a query-only change reaches a loader that reads it.
  if (!isSSR) {
    // The route key too: a navigation to the URL a searchParam() write moved to
    // leaves href alone but changes what the page must be rendered for.
    const hrefSignal = compute(() => `${url.href}\n${_routeKey()}`);
    // Checked as well as unsubscribed: a dispose during this same flush may
    // come after the flush took its list of subscribers.
    unsubscribe = hrefSignal.subscribe(() => {
      if (!disposed) update();
    });
  }

  // Initial render.
  update();

  // No server anchors while hydrating: this Outlet sits in a branch the server did
  // not render, which is swapped in once hydration ends. Hydration only ran the
  // page to number ids as the server did, so the page is built for real now (PRD-118).
  // Two hops: the swaps are queued as microtasks during hydration too, after this
  // Outlet was made, and one of them inserts it. An Outlet no swap inserted never
  // renders its page, so a page off screen runs no effects.
  if (isHydrating && !adopted) {
    queueMicrotask(() =>
      queueMicrotask(() => {
        if (disposed || !start.isConnected) return;
        currentComponent = undefined;
        currentKey = null;
        isFirstRender = false;
        update();
      }),
    );
  }

  // When adopting server DOM the anchors already live in the document, so
  // there is no fragment to return — the caller's insert is a no-op during
  // hydration anyway.
  return frag ?? document.createDocumentFragment();
}

// ---------------------------------------------------------------------------
// ProgressBar — subscribes to Fast.url.pending, shows during navigation.
// ---------------------------------------------------------------------------

export function ProgressBar(): Node {
  const container = document.createElement("div");
  container.className = "fast-progress";
  container.style.display = "none";

  const bar = document.createElement("div");
  bar.className = "fast-progress-bar";
  bar.style.width = "0%";
  container.appendChild(bar);

  if (!isSSR) {
    const pendingSignal = compute(() => url.pending);

    function update(pending: boolean): void {
      if (pending) {
        container.style.display = "block";
        bar.style.width = "70%";
      } else {
        bar.style.width = "100%";
        container.style.display = "none";
      }
    }

    pendingSignal.subscribe(update);
    update(pendingSignal.value);
  }

  return container;
}

// ---------------------------------------------------------------------------
// _renderOutletSSR — SSR string-mode only.
//
// Renders the matched layout/page chain wrapped in <!--outlet-N-start/end-->
// anchor comments so the client Outlet can adopt the server DOM during
// hydration rather than building a detached fragment. The nesting mirrors the
// client Outlet exactly (depth 0 = outermost layout, depth N = page), and the
// page is rendered before any layout so event/text hydration IDs line up with
// the client's re-run order. The anchors carry no IDs, so they don't perturb
// alignment.
// ---------------------------------------------------------------------------
export function _renderOutletSSR(opts: {
  layouts: AnyComponent[];
  page: AnyComponent | undefined;
  params: Record<string, unknown>;
  data?: unknown;
}): Node {
  // Links stay static markup and are marked for the request's page here (PRD-133).
  return new SafeHtml(_renderMarkingLinks(() => renderOutletHtml(opts))) as unknown as Node;
}

function renderOutletHtml(opts: {
  layouts: AnyComponent[];
  page: AnyComponent | undefined;
  params: Record<string, unknown>;
  data?: unknown;
}): string {
  const { layouts, page, params, data } = opts;
  const pageDepth = layouts.length;

  const pageHtml = page ? pageResultHtml(page(pageProps(params as RouteParams, data))) : "";
  let inner = new SafeHtml(
    `<!--outlet-${pageDepth}-start-->${pageHtml}<!--outlet-${pageDepth}-end-->`,
  );

  // Wrap from innermost layout outward so each layout receives the already
  // anchor-wrapped inner content as its `children`.
  for (let depth = layouts.length - 1; depth >= 0; depth--) {
    const layoutHtml = pageResultHtml(layouts[depth]({ children: inner as unknown as Node }));
    inner = new SafeHtml(`<!--outlet-${depth}-start-->${layoutHtml}<!--outlet-${depth}-end-->`);
  }

  return inner.html;
}
