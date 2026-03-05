// Client entry point — import from "@fast/core/client"

export { Fragment, h } from "./dom/h";
export type { LazyProps } from "./dom/lazy-component";
export { Lazy } from "./dom/lazy-component";
export type { LazyDescriptor } from "./lazy";
export { lazy } from "./lazy";
export { batch } from "./reactivity/batch";
export { compute } from "./reactivity/compute";
// Re-export core primitives for client-side use
export { state } from "./reactivity/state";
export { store } from "./reactivity/store";
export { hydrate, hydrateApp } from "./ssr/hydrate";
export type { LiveConnection, ReconnectOptions } from "./reactivity/live";
export { live } from "./reactivity/live";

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
