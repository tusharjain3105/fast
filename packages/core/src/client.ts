// Client entry point — import from "@fast/core/client"

export { conditional, ErrorBoundary, For, Match, Show, Switch } from "./dom/control-flow";
export { registerEvent, registerLifecycle } from "./dom/events";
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
export type { LazyDescriptor } from "./lazy";
export { lazy } from "./lazy";
export { batch } from "./reactivity/batch";
export type { ChannelConnection, ChannelOptions } from "./reactivity/channel";
export { channel } from "./reactivity/channel";
export { compute } from "./reactivity/compute";
export type { LiveConnection, ReconnectOptions } from "./reactivity/live";
export { live } from "./reactivity/live";
// Re-export core primitives for client-side use
export { state } from "./reactivity/state";
export { store } from "./reactivity/store";
export { registerRoutes } from "./router/routes";
export { hydrate, hydrateApp } from "./ssr/hydrate";

/**
 * Mount a Fast app client-only (no SSR).
 * Use this when there is no server-rendered HTML to hydrate.
 */
export function mountApp(
  Page: (props: Record<string, unknown>) => Node,
  container?: Element,
): void {
  const root = container || document.getElementById("app") || document.body;
  const result = Page({});
  if (result instanceof Node) {
    root.appendChild(result);
  }
}
