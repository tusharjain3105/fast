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

import { compute } from "../reactivity/compute";
import { isSSR } from "../reactivity/env";
import { matchRoute } from "../router/routes";
import { navigate, setActivePattern, url } from "../router/url";
import { fireMountLifecycles, fireUnmountLifecycles } from "./events";
import { _registerSpaLinkHandler } from "./h";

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
// Outlet
// ---------------------------------------------------------------------------

export interface OutletProps {
  depth?: number;
}

// oxlint-disable-next-line typescript/no-explicit-any -- page components receive dynamic params
type AnyComponent = (props: any) => Node;

export function Outlet({ depth = 0 }: OutletProps = {}): Node {
  const start = document.createComment(`outlet-${depth}-start`);
  const end = document.createComment(`outlet-${depth}-end`);

  const frag = document.createDocumentFragment();
  frag.appendChild(start);
  frag.appendChild(end);

  // Track the currently rendered component to detect layout / page changes.
  let currentComponent: AnyComponent | undefined;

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

    // Layout / page persistence: if the same component is already mounted,
    // skip a full remount. The inner Outlet handles page swaps.
    // Still update the active pattern so url.params stays current.
    if (nextComponent === currentComponent) {
      if (match) setActivePattern(match.route.path);
      return;
    }

    clearContent();
    currentComponent = nextComponent;

    if (match) setActivePattern(match.route.path);
    if (!nextComponent) return;

    const parent = start.parentNode;
    if (!parent) return;

    // If rendering a layout, pass an inner Outlet as the children prop
    // so the layout can host a reactive page-swap zone.
    let node: Node;
    if (isLayout) {
      node = (nextComponent as AnyComponent)({ children: Outlet({ depth: depth + 1 }) });
    } else {
      const params = match ? (match.params as Record<string, unknown>) : {};
      node = (nextComponent as AnyComponent)(params);
    }

    parent.insertBefore(node, end);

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

  return frag;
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
