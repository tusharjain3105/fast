// Client entry point — import from "@fast/core/client"

export { conditional, ErrorBoundary, For, Match, Show, Switch } from "./dom/control-flow";
export { registerEvent, registerLifecycle } from "./dom/events";
export { setAriaCurrent } from "./dom/active-link";
export { Form, type FormProps } from "./dom/form";
export { Fragment, h } from "./dom/h";
export { Outlet } from "./dom/layout-outlet";
export type { LazyProps } from "./dom/lazy-component";
export { Lazy } from "./dom/lazy-component";
export {
  registerBlurWithin,
  registerClickOutside,
  registerDebouncedChange,
  registerDebouncedClick,
  registerFocusWithin,
  registerHidden,
  registerResize,
  registerValueChange,
  registerVisible,
} from "./dom/synthetic-events";
export { sanitizeHtml, type SanitizeHtmlOptions } from "./dom/sanitize-html";
export { trustedHtml, type TrustedHtml } from "./dom/trusted-html";
export type { LazyDescriptor } from "./lazy";
export { lazy } from "./lazy";
export { batch } from "./reactivity/batch";
export type { ChannelConnection, ChannelOptions } from "./reactivity/channel";
export { channel } from "./reactivity/channel";
export { socket, type SocketClient, type SocketStatus } from "./socket/client";
export { compute } from "./reactivity/compute";
export { form } from "./reactivity/form";
export { snapshot } from "./reactivity/context";
export type { LiveConnection, ReconnectOptions } from "./reactivity/live";
export { live } from "./reactivity/live";
// Re-export core primitives for client-side use
export type { DeepReadonly, MutableState, State, StateOptions } from "./reactivity/state";
export { state } from "./reactivity/state";
export { store } from "./reactivity/store";
export { setSeoConfig } from "./router/client-seo";
export { setTitleConfig } from "./router/client-title";
export { _loadRouteFor, registerRoutes } from "./router/routes";
export { resolveTitle } from "./router/title";
export type { SeoConfig } from "./router/seo";
export type { ResolveTitleInput, TitleConfig, TitleModule } from "./router/title";
export { navigate, url } from "./router/url";
export { hydrate, hydrateApp } from "./ssr/hydrate";

import { fireMountLifecycles, fireUnmountLifecycles } from "./dom/events";
import { _hardNavigate } from "./dom/layout-outlet";
import { _fastDataScript } from "./dom/trusted-html";
import {
  buildInCleanupScope,
  type CleanupScope,
  createCleanupScope,
  disposeScope,
} from "./reactivity/cleanup";
import { _isPageLoading } from "./router/hash-scroll";
import { navigationUrl } from "./router/nav-url";
import { triggerPrefetch } from "./router/prefetch";
import { _samePageHashLink, navigate } from "./router/url";
import { _takeHydratedAppScope, hydrateApp } from "./ssr/hydrate";

type ClientComponent = (props: Record<string, unknown>) => Node;

/**
 * Mount a Fast app client-only (no SSR).
 * Use this when there is no server-rendered HTML to hydrate.
 */
export function mountApp(Page: ClientComponent, container?: Element): void {
  const root = container || document.getElementById("app") || document.body;
  // The app root's cleanup scope: everything rendered below belongs to some scope.
  const scope = createCleanupScope(null);
  appScopes.set(root, scope);
  const result = buildInCleanupScope(scope, () => Page({}));
  if (!(result instanceof Node)) return;
  // Captured before appending: appending a DocumentFragment empties it.
  const inserted = result instanceof DocumentFragment ? Array.from(result.childNodes) : [result];
  root.appendChild(result);
  for (const node of inserted) if (node instanceof Element) fireMountLifecycles(node);
}

const appScopes = new WeakMap<Element, CleanupScope>();

/** Removes an app mounted with mountApp() or hydrated with hydrateApp() and disposes everything it made. Internal. */
export function _unmountApp(container: Element): void {
  for (const node of Array.from(container.childNodes)) {
    if (node instanceof Element) fireUnmountLifecycles(node);
  }
  container.replaceChildren();
  disposeScope(appScopes.get(container) ?? _takeHydratedAppScope(container));
  appScopes.delete(container);
}

// Guard so repeated bootstrap()/initRouter() calls attach the click listener once.
let _routerInitialised = false;

/**
 * Wires SPA link interception: same-origin <a> clicks call navigate() instead of
 * a full page load. Back/forward (popstate) and initial href are already handled
 * by the url store, so this only adds click interception.
 */
export function initRouter(): void {
  if (typeof window === "undefined" || _routerInitialised) return;
  _routerInitialised = true;

  document.addEventListener("click", (event: MouseEvent) => {
    // Respect modified clicks and already-handled events.
    if (
      event.defaultPrevented ||
      (event.button ?? 0) !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target as Element | null;
    const anchor = (target?.closest?.("a") ?? null) as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    // Skip new-tab/download links.
    const targetAttr = anchor.getAttribute("target");
    if (targetAttr && targetAttr !== "_self") return;
    if (anchor.hasAttribute("download")) return;
    // Same-origin only — let the browser handle external links. Guard the parse:
    // an unparseable base/href means we can't be sure it's same-origin, so defer
    // to the browser rather than intercept.
    let resolved: URL;
    try {
      resolved = new URL(href, window.location.href);
    } catch {
      return;
    }
    if (resolved.origin !== window.location.origin) return;
    // A hash on this same page is the browser's job: it scrolls, adds a history
    // entry and fires hashchange, which the url store follows. Not while a page
    // loads: the address bar then shows the new URL over the old page.
    if (!_isPageLoading() && isSamePageHash(resolved, href)) {
      _samePageHashLink(resolved.href);
      return;
    }

    event.preventDefault();
    navigate(resolved.pathname + resolved.search + resolved.hash);
  });

  // A server-rendered <a prefetch> is adopted by hydration, not built by h(), so its
  // hover and focus are heard here (PRD-69). One h() builds wires itself.
  const prefetchFrom = (event: Event): void => {
    const target = event.target as Element | null;
    const anchor = target?.closest?.("a[prefetch]") ?? null;
    if (anchor === null || Object.is(anchor.getAttribute("prefetch"), "false")) return;
    const href = anchor.getAttribute("href");
    if (href !== null) triggerPrefetch(href);
  };
  document.addEventListener("pointerover", prefetchFrom);
  document.addEventListener("focusin", prefetchFrom);
}

function isSamePageHash(resolved: URL, href: string): boolean {
  // `new URL("#", base).hash` is "", so the raw href is what says a fragment is there.
  if (!href.includes("#")) return false;
  return (
    Object.is(resolved.pathname, window.location.pathname) &&
    Object.is(resolved.search, window.location.search)
  );
}

/**
 * Client entry: hydrate when the server embedded state, otherwise client-mount.
 * Returns the chosen mode (useful for tests/instrumentation).
 */
export function bootstrap(Page: ClientComponent, container?: Element): "hydrate" | "mount" {
  initRouter();
  if (typeof document !== "undefined" && _fastDataScript("fast-state") !== null) {
    hydrateApp(Page);
    return "hydrate";
  }
  mountApp(Page, container);
  return "mount";
}

export interface NavPartial {
  html: string;
  head?: { title?: string; description?: string; image?: string; meta?: unknown[] };
  state?: Record<string, unknown>;
  /** Set when a server middleware redirected the navigation (PRD-48). */
  redirect?: string;
}

/**
 * Fetches a route as a Fast navigation (its `/__fast/nav` URL) so the server returns a
 * JSON partial (PRD-25 dual-response) rather than a full HTML document.
 *
 * A middleware redirect is followed with a full page load, because the
 * destination may sit behind different middleware and only the server can
 * answer for it. The partial is still returned so a caller can see why.
 */
export async function navFetch(href: string): Promise<NavPartial> {
  const res = await fetch(navigationUrl(href, "nav"));
  const partial = (await res.json()) as NavPartial;
  if (typeof partial.redirect === "string") _hardNavigate(partial.redirect);
  return partial;
}

export interface FastErrorInfo {
  message: string;
  error?: unknown;
}

/**
 * Installs global handlers for uncaught errors and unhandled promise rejections,
 * routing them to the provided handler (e.g. a root ErrorBoundary fallback).
 */
export function installErrorHandlers(onError: (info: FastErrorInfo) => void): void {
  if (typeof window === "undefined") return;
  window.addEventListener("error", (event: ErrorEvent) => {
    onError({ message: event.message || "Uncaught error", error: event.error });
  });
  window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
    const reason = event.reason as { message?: string } | undefined;
    onError({ message: reason?.message ?? String(event.reason), error: event.reason });
  });
}
