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
import { compute } from "../reactivity/compute";
import { _readBootState, isHydrating, isSSR } from "../reactivity/env";
import { matchRoute } from "../router/routes";
import { navigate, setActivePattern, url } from "../router/url";
import { _hydrateInto } from "../ssr/hydrate";
import { fireMountLifecycles, fireUnmountLifecycles } from "./events";
import { _registerSpaLinkHandler, SafeHtml } from "./h";

// ---------------------------------------------------------------------------
// SPA <a> interception — register once at module load.
// h() checks !isSSR before calling this, so it only fires on the client.
// ---------------------------------------------------------------------------

_registerSpaLinkHandler((el: HTMLAnchorElement, href: string, dataActive?: string): void => {
  // Prevent full page reload; delegate to Fast navigation.
  el.addEventListener("click", (e: Event) => {
    e.preventDefault();
    navigate(href);
  });

  // data-active="cls" — apply cls when url.pathname matches href, remove otherwise.
  if (dataActive !== undefined) {
    const activeClass = dataActive;
    const pathnameSignal = compute(() => url.pathname);

    function updateActiveClass(pathname: string): void {
      el.className = pathname === href ? activeClass : "";
    }

    pathnameSignal.subscribe(updateActiveClass);
    updateActiveClass(pathnameSignal.value);
  }
});

// ---------------------------------------------------------------------------
// Middleware-covered paths (PRD-48)
// ---------------------------------------------------------------------------

// Read at load rather than on first navigation: a client-mounted production
// page empties #root, and the state script inside it, before anyone asks.
if (typeof document !== "undefined") _readBootState(MIDDLEWARE_PREFIXES_KEY);

/** True when the server said a middleware covers `pathname`. */
function isCoveredByMiddleware(pathname: string): boolean {
  const shipped = _readBootState(MIDDLEWARE_PREFIXES_KEY);
  if (!Array.isArray(shipped)) return false;
  const prefixes = shipped.filter((prefix): prefix is string => typeof prefix === "string");
  return isCoveredPath(prefixes, pathname);
}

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
type AnyComponent = (props: any) => Node;

// findOutletAnchors — locate the server-rendered <!--outlet-N-start/end-->
// comment pair so a hydrating Outlet can adopt the existing DOM region in place
// instead of building a detached fragment that navigation can never reach.
function findOutletAnchors(depth: number): { start: ChildNode; end: ChildNode } | null {
  const root = document.getElementById("root") ?? document.body;
  if (!root) return null;

  const startName = `outlet-${depth}-start`;
  const endName = `outlet-${depth}-end`;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);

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

  // Track the currently rendered component to detect layout / page changes.
  let currentComponent: AnyComponent | undefined;

  // For server-driven (nav-fetch) routes: the href currently displayed, so a
  // param-only change to the same server-nav page still re-fetches.
  let currentHref: string | null = null;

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
  }

  // ---------------------------------------------------------------------------
  // applyServerNav — fetch a server-rendered partial for an opted-in route and
  // swap it into this outlet region, hydrating the new content. The layout (an
  // outer Outlet) is untouched, so its state persists across the navigation.
  // Falls back to a client render if the fetch/parse fails.
  // ---------------------------------------------------------------------------
  async function applyServerNav(
    href: string,
    page: AnyComponent,
    params: Record<string, unknown>,
  ): Promise<void> {
    if (!start.parentNode) return;
    const covered = isCoveredByMiddleware(url.pathname);
    try {
      const res = await fetch(href, { headers: { "X-Fast-Nav": "1" } });
      // A middleware refusal carries no partial. For a covered path the
      // browser has to see the server's own answer, not a client render of
      // the page the middleware just refused.
      if (covered && !res.ok) throw new Error(`Navigation refused with ${res.status}`);
      const partial = (await res.json()) as {
        html?: string;
        head?: { title?: string };
        state?: Record<string, unknown>;
        redirect?: string;
      };

      // A full load rather than a client navigate(): the destination may sit
      // behind different middleware, and only the server can answer for it.
      if (typeof partial.redirect === "string") {
        _hardNavigate(partial.redirect);
        return;
      }

      if (partial.head?.title && typeof document !== "undefined") {
        document.title = partial.head.title;
      }

      // Parse the partial HTML, then hydrate it scoped to the detached fragment
      // (so its deterministic ids never collide with the live document) before
      // swapping it into the outlet region.
      const tpl = document.createElement("template");
      tpl.innerHTML = partial.html ?? "";
      const frag = tpl.content;
      _hydrateInto(
        frag,
        () => {
          page(params);
        },
        partial.state ?? {},
      );

      clearContent();
      start.parentNode?.insertBefore(frag, end);
    } catch {
      if (covered) {
        _hardNavigate(href);
        return;
      }
      // Fallback: render the page client-side so navigation never dead-ends.
      clearContent();
      const node = page(params);
      start.parentNode?.insertBefore(node, end);
    }
  }

  // ---------------------------------------------------------------------------
  // update — called on initial render and on each pathname change.
  // ---------------------------------------------------------------------------
  function update(): void {
    const match = matchRoute(url.pathname);

    // Determine which component to render at this depth.
    // With nested layouts: layouts[0] is outermost, layouts[N] innermost.
    // At each depth, render the layout at that index if present,
    // otherwise render the page. Falls back to single `layout` for compat.
    let nextComponent: AnyComponent | undefined;
    let isLayout = false;

    const layouts = match?.route.layouts;
    if (layouts && layouts.length > depth) {
      // Nested layouts array — pick the layout at this depth
      nextComponent = layouts[depth] as AnyComponent;
      isLayout = true;
    } else if (depth === 0 && !layouts && match?.route.layout) {
      // Legacy single layout (backwards compat)
      nextComponent = match.route.layout as AnyComponent;
      isLayout = true;
    } else {
      // No layout at this depth — render the page
      nextComponent = match?.route.page as AnyComponent | undefined;
    }

    // Server-driven navigation (PRD-33.4): an opted-in page route fetches its
    // server-rendered partial and swaps it in, instead of running the page in
    // the browser (enables server-only data without a full reload). Only at
    // page depth, post-hydration, on the client — layouts always render
    // client-side, and the initial load adopts the server DOM via hydration.
    //
    // A path a server middleware covers takes the same route whatever the page
    // declared (PRD-48): a client render would never reach the middleware.
    const serverNav =
      match?.route.serverNav === true || (match !== null && isCoveredByMiddleware(url.pathname));
    if (!isLayout && serverNav && match !== null && !isSSR && !isHydrating) {
      const href = url.pathname + (typeof location === "undefined" ? "" : location.search);
      if (nextComponent === currentComponent && href === currentHref) return;
      currentComponent = nextComponent;
      currentHref = href;
      setActivePattern(match.route.path);
      void applyServerNav(
        href,
        nextComponent as AnyComponent,
        match.params as Record<string, unknown>,
      );
      return;
    }
    currentHref = null;

    // Layout / page persistence: if the same component is already mounted,
    // skip a full remount. The inner Outlet handles page swaps.
    // Still update the active pattern so url.params stays current.
    if (nextComponent === currentComponent) {
      if (match) setActivePattern(match.route.path);
      return;
    }

    // During hydration the matching server DOM already exists between the
    // adopted anchors — never clear it. Otherwise tear down the old content.
    if (!isHydrating) clearContent();
    currentComponent = nextComponent;

    if (match) setActivePattern(match.route.path);
    if (!nextComponent) return;

    // Build the subtree. During hydration this re-runs the component tree so
    // h() collects event handlers / reactive subscriptions and inner Outlets
    // adopt their own anchors; the produced node is a dummy fragment (h() does
    // not touch the DOM while hydrating) and is intentionally discarded.
    let node: Node;
    // A page component never reaches h(), so this is the only place it can be
    // recorded for hot replacement. Layouts are deliberately left out: rebuilding
    // one means rebuilding the children prop that carries the whole page beneath
    // it, and getting that wrong empties the screen.
    //
    // In production componentId() is a stub returning undefined, so this branch
    // is never taken and nothing extra is built.
    const hotId = isLayout ? undefined : componentId(nextComponent);
    let hot: ReturnType<typeof buildInstance> | null = null;

    if (isLayout) {
      node = (nextComponent as AnyComponent)({ children: Outlet({ depth: depth + 1 }) });
    } else {
      const params = match ? (match.params as Record<string, unknown>) : {};
      if (hotId === undefined) {
        node = (nextComponent as AnyComponent)(params);
      } else {
        hot = buildInstance(
          hotId,
          componentSignature(nextComponent),
          () => (nextComponent as AnyComponent)(params),
          params,
        );
        node = hot.result;
      }
    }

    /**
     * The nodes between the anchors, which is what this component owns.
     *
     * Taken from the document rather than from what the component returned:
     * while hydrating it returns a fragment that is thrown away, and the
     * server-rendered nodes are the ones actually on screen.
     */
    const registerHot = (): void => {
      if (hot === null) return;
      const live: Node[] = [];
      for (let n = start.nextSibling; n !== null && n !== end; n = n.nextSibling) live.push(n);
      adoptInstanceAt(hot.instance, live);
    };

    if (isHydrating) {
      // Adoption only — the server already rendered this content in place.
      registerHot();
      isFirstRender = false;
      return;
    }

    const parent = start.parentNode;
    if (!parent) return;

    parent.insertBefore(node, end);
    registerHot();

    // Fire onMount lifecycle for the newly inserted subtree.
    // Depth-1 skips on its first render because the outer Outlet's
    // fireMountLifecycles(layoutDiv) recursively covers all descendants
    // (including this page) in a single bottom-up pass. On subsequent
    // page swaps the outer Outlet returns early, so depth-1 must fire
    // mount itself.
    if (node instanceof Element && (depth === 0 || !isFirstRender)) {
      fireMountLifecycles(node);
    }
    isFirstRender = false;
  }

  // Subscribe to pathname changes so Outlet reactively swaps content.
  if (!isSSR) {
    const pathnameSignal = compute(() => url.pathname);
    pathnameSignal.subscribe(() => update());
  }

  // Initial render.
  update();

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
}): Node {
  const { layouts, page, params } = opts;
  const pageDepth = layouts.length;

  const pageHtml = page ? unwrapHtml(page(params)) : "";
  let inner = new SafeHtml(
    `<!--outlet-${pageDepth}-start-->${pageHtml}<!--outlet-${pageDepth}-end-->`,
  );

  // Wrap from innermost layout outward so each layout receives the already
  // anchor-wrapped inner content as its `children`.
  for (let depth = layouts.length - 1; depth >= 0; depth--) {
    const layoutHtml = unwrapHtml(layouts[depth]({ children: inner as unknown as Node }));
    inner = new SafeHtml(`<!--outlet-${depth}-start-->${layoutHtml}<!--outlet-${depth}-end-->`);
  }

  return inner as unknown as Node;
}

function unwrapHtml(node: unknown): string {
  return node instanceof SafeHtml ? node.html : String(node);
}
