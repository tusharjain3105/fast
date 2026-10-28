// ---------------------------------------------------------------------------
// events.ts — unified event routing for the Fast DOM layer.
//
// Two dispatch tracks:
//   1. Delegation — a single document-level listener per event type routes
//      events to the registered element via event.composedPath().
//   2. Lifecycle — scheduler-attached callbacks for onMount / onUnmount /
//      onRender / onBeforeRender; never delegated.
//
// Non-bubbling events (focus, blur, mouseenter, …) are attached directly to
// the element rather than delegated, because they cannot be caught at the
// document root.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Task 2: event name normalisation
// ---------------------------------------------------------------------------

// Set of non-bubbling event types that must be attached directly to elements.
import { releaseInstance } from "../hmr/registry";
import { type CleanupScope, getCleanupScope, runInCleanupScope } from "../reactivity/cleanup";

export const NON_BUBBLING_EVENTS = new Set([
  "focus",
  "blur",
  "mouseenter",
  "mouseleave",
  "pointerenter",
  "pointerleave",
  "scroll",
  "load",
  "resize",
]);

// Normalise a JSX prop name to a lowercase DOM event type.
//   "onClick"      → "click"
//   "onMouseEnter" → "mouseenter"
//   "onclick"      → "click"
export function normalizeEventName(prop: string): string {
  if (prop.length > 2 && prop.startsWith("on")) {
    return prop.slice(2).toLowerCase();
  }
  // Already normalised (e.g. "click", "mouseenter").
  return prop.toLowerCase();
}

// ---------------------------------------------------------------------------
// Task 1: root-level event delegation
// ---------------------------------------------------------------------------

// A handler is called as a native listener would be: `this` is the element it
// is declared on. The element is also the last argument, for arrow functions.
export type ElementEventHandler = (this: Element, event: Event, el: Element) => void;

// Map<eventType, WeakMap<Element, handler>> — the delegation registry.
// Using a WeakMap per type means element GC happens naturally without
// requiring explicit cleanup of removed elements.
const _delegationRegistry = new Map<string, WeakMap<Element, ElementEventHandler>>();

// The single document listener shared for all delegated events.
// We register one closure per event type so we can target the right map.
const _documentListeners = new Map<string, EventListener>();

// The browser reports `document` as currentTarget for a delegated event; for the
// length of one handler call it reads as the element the handler is on.
function callDelegated(handler: ElementEventHandler, el: Element, event: Event): void {
  const own = Object.getOwnPropertyDescriptor(event, "currentTarget");
  Object.defineProperty(event, "currentTarget", { configurable: true, get: () => el });
  try {
    handler.call(el, event, el);
  } finally {
    if (own) Object.defineProperty(event, "currentTarget", own);
    else Reflect.deleteProperty(event, "currentTarget");
  }
}

// The event has already reached `document`, so stopPropagation() cannot be
// read back from the browser in time (cancelBubble misses
// stopImmediatePropagation in some DOMs). Wrap both for one dispatch instead.
function trackStopped(event: Event): { stopped: () => boolean; release: () => void } {
  let stopped = false;
  const methods = ["stopPropagation", "stopImmediatePropagation"] as const;
  for (const name of methods) {
    const native = Reflect.get(event, name, event) as () => void;
    Object.defineProperty(event, name, {
      configurable: true,
      writable: true,
      value: () => {
        stopped = true;
        native.call(event);
      },
    });
  }
  return {
    stopped: () => stopped,
    release: () => {
      for (const name of methods) Reflect.deleteProperty(event, name);
    },
  };
}

// A native listener that throws is reported and the event keeps propagating;
// delegated handlers behave the same.
function reportHandlerError(error: unknown): void {
  if (typeof globalThis.reportError === "function") globalThis.reportError(error);
  else console.error(error);
}

function makeDelegationListener(eventType: string): EventListener {
  return (event: Event) => {
    const map = _delegationRegistry.get(eventType);
    if (!map) return;
    let tracker: ReturnType<typeof trackStopped> | null = null;
    try {
      // Bubble from innermost to outermost, as the DOM would.
      for (const target of event.composedPath()) {
        if (!(target instanceof Element)) continue;
        const handler = map.get(target);
        if (!handler) continue;
        // Installed lazily: most events reaching document match no handler.
        tracker ??= trackStopped(event);
        try {
          callDelegated(handler, target, event);
        } catch (error) {
          reportHandlerError(error);
        }
        if (tracker.stopped() || event.cancelBubble) break;
      }
    } finally {
      tracker?.release();
    }
  };
}

export function registerEvent(el: Element, eventType: string, handler: ElementEventHandler): void {
  if (typeof document === "undefined") return; // SSR — no document

  if (NON_BUBBLING_EVENTS.has(eventType)) {
    // Non-bubbling: must attach directly, cannot delegate.
    el.addEventListener(eventType, (event: Event) => handler.call(el, event, el));
    return;
  }

  if (!_delegationRegistry.has(eventType)) {
    _delegationRegistry.set(eventType, new WeakMap());
    const listener = makeDelegationListener(eventType);
    _documentListeners.set(eventType, listener);
    document.addEventListener(eventType, listener);
  }

  _delegationRegistry.get(eventType)?.set(el, handler);
}

export function unregisterEvent(el: Element, eventType: string): void {
  const map = _delegationRegistry.get(eventType);
  if (!map) return;
  map.delete(el);
  // We intentionally leave the document listener in place — it will simply
  // find no handler for the element and be a no-op.
}

// ---------------------------------------------------------------------------
// Task 3 & 4: lifecycle registry
// ---------------------------------------------------------------------------

export type LifecycleType = "mount" | "unmount" | "render" | "beforerender";

// Compile-time constant set used by the JSX compiler to route lifecycle
// event props to scheduler registration calls instead of delegation calls.
export const LIFECYCLE_EVENTS = new Set<string>(["mount", "unmount", "render", "beforerender"]);

const _mountHandlers = new WeakMap<Element, (el: Element) => void>();
// The cleanup scope an element with onMount was created in: its handler runs in
// it, so a query() or compute() made there goes with the element's part (PRD-141).
const _mountScopes = new WeakMap<Element, CleanupScope>();
const _unmountHandlers = new WeakMap<Element, () => void>();
const _renderHandlers = new WeakMap<Element, () => void>();
const _beforeRenderHandlers = new WeakMap<Element, () => boolean | undefined>();

export function registerLifecycle(
  el: Element,
  type: LifecycleType,
  handler: (...args: unknown[]) => unknown,
): void {
  switch (type) {
    case "mount": {
      _mountHandlers.set(el, handler as (el: Element) => void);
      const scope = getCleanupScope();
      if (scope !== null) _mountScopes.set(el, scope);
      break;
    }
    case "unmount":
      _unmountHandlers.set(el, handler as () => void);
      break;
    case "render":
      _renderHandlers.set(el, handler as () => void);
      break;
    case "beforerender":
      _beforeRenderHandlers.set(el, handler as () => boolean | undefined);
      break;
  }
}

// Elements whose onMount has run and not been unmounted since. Hydration and
// layout navigation walk subtrees that hold elements already mounted.
const _mounted = new WeakSet<Element>();
// Elements collected by a mount pass and not yet fired. An earlier handler in
// the pass can unmount a later one (hide its Show branch, drop its For row).
const _pendingMount = new WeakSet<Element>();

// Scan the subtree rooted at `root` for elements with registered onMount
// handlers and fire them in bottom-up order (children before parents).
// This ensures a child's onMount fires before its parent's, matching the
// principle that child components are considered "ready" first.
export function fireMountLifecycles(root: Element): void {
  const queue: Element[] = [];

  function collect(el: Element): void {
    // Children first — depth-first traversal gives us bottom-up order when
    // we push *after* recursing into children.
    for (const child of Array.from(el.children)) {
      collect(child);
    }
    if (_mountHandlers.has(el) && !_mounted.has(el)) {
      queue.push(el);
      _pendingMount.add(el);
    }
  }

  collect(root);
  for (const el of queue) {
    // Unmounted earlier in this pass, or mounted by a pass nested in a handler.
    if (!_pendingMount.has(el) || _mounted.has(el)) continue;
    _pendingMount.delete(el);
    _mounted.add(el);
    try {
      const handler = _mountHandlers.get(el);
      if (handler !== undefined) runInCleanupScope(_mountScopes.get(el) ?? null, () => handler(el));
    } catch (error) {
      // One component's failure must not leave its siblings and ancestors unmounted.
      console.error("[fast] onMount handler threw:", error);
    }
  }
}

// Fast's own cleanups for an element (a bind: debounce), kept apart from the
// element's onUnmount so neither replaces the other.
const _internalUnmountHandlers = new WeakMap<Element, (() => void)[]>();

/** Runs `cleanup` when `el` leaves the document, beside any onUnmount it has. Internal. */
export function _onElementUnmount(el: Element, cleanup: () => void): void {
  const list = _internalUnmountHandlers.get(el);
  if (list === undefined) _internalUnmountHandlers.set(el, [cleanup]);
  else list.push(cleanup);
}

// Fire onUnmount synchronously before the element is removed from the DOM.
// Walks the subtree bottom-up (children before parents) for consistency with
// onMount ordering.
export function fireUnmountLifecycles(root: Element): void {
  const queue: Element[] = [];

  function collect(el: Element): void {
    for (const child of Array.from(el.children)) {
      collect(child);
    }
    // Leaving the document: a later reinsertion of the same node mounts again.
    _mounted.delete(el);
    _pendingMount.delete(el);
    if (_unmountHandlers.has(el) || _internalUnmountHandlers.has(el)) queue.push(el);
  }

  collect(root);
  for (const el of queue) {
    for (const cleanup of _internalUnmountHandlers.get(el) ?? []) cleanup();
    _unmountHandlers.get(el)?.();
  }

  // Dev-only (PRD-46): drop registry entries for anything leaving the document,
  // or a hot update would try to swap nodes that are no longer mounted.
  releaseSubtree(root);
}

function releaseSubtree(el: Element): void {
  releaseInstance(el);
  for (const child of Array.from(el.children)) releaseSubtree(child);
}

// ---------------------------------------------------------------------------
// Task 4: onRender / onBeforeRender — guarded DOM patch
// ---------------------------------------------------------------------------

// Returns a zero-argument thunk that:
//   1. Calls onBeforeRender (if registered on `el`); if it returns `false`,
//      skips the DOM patch entirely.
//   2. Calls the `update` function (the actual DOM patch).
//   3. Calls onRender (if registered on `el`) after the patch.
//
// When `el` is null (e.g. inside a DocumentFragment) the update is called
// directly with no guard.
export function makeGuardedUpdate(el: Element | null, update: () => void): () => void {
  if (!el) return update;

  return () => {
    const beforeRender = _beforeRenderHandlers.get(el);
    if (beforeRender !== undefined && beforeRender() === false) return;
    update();
    _renderHandlers.get(el)?.();
  };
}
