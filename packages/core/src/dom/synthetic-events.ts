// ---------------------------------------------------------------------------
// synthetic-events.ts — framework-provided synthetic event handlers.
//
// Wraps native browser APIs (IntersectionObserver, ResizeObserver) and common
// interaction patterns (debounce, value diffing, click outside) into synthetic
// event props that integrate with the Fast event system.
//
// All synthetic events automatically clean up on element unmount via the
// lifecycle system (PRD-06).
// ---------------------------------------------------------------------------

import { registerLifecycle } from "./events";

// ---------------------------------------------------------------------------
// Compile-time constant set of synthetic event names (after "on" prefix strip
// and lowercase). Used by the compiler and h() to route synthetic event props
// to the correct registration function instead of delegation.
// ---------------------------------------------------------------------------
// Every synthetic handler is called with `this` as its element and the element
// as the last argument, the same contract as a delegated DOM handler.
export type SyntheticHandler<A> = (this: Element, arg: A, el: Element) => void;

export const SYNTHETIC_EVENTS = new Set([
  "valuechange",
  "debouncedchange",
  "debouncedclick",
  "clickoutside",
  "visible",
  "hidden",
  "resize",
  "focuswithin",
  "blurwithin",
]);

// ---------------------------------------------------------------------------
// 1. onValueChange — fires only when element.value differs from previous
// ---------------------------------------------------------------------------

const _previousValues = new WeakMap<Element, string>();

export function registerValueChange(el: Element, handler: SyntheticHandler<string>): void {
  const input = el as HTMLInputElement;
  _previousValues.set(el, input.value ?? "");

  const listener = () => {
    const prev = _previousValues.get(el) ?? "";
    const current = input.value;
    if (current !== prev) {
      _previousValues.set(el, current);
      handler.call(el, current, el);
    }
  };

  el.addEventListener("input", listener);

  // Cleanup on unmount
  registerLifecycle(el, "unmount", () => {
    el.removeEventListener("input", listener);
    _previousValues.delete(el);
  });
}

// ---------------------------------------------------------------------------
// 2. onDebouncedChange — configurable delay, fires after typing stops
// ---------------------------------------------------------------------------

export function registerDebouncedChange(
  el: Element,
  handler: SyntheticHandler<string>,
  delayMs: number,
): void {
  const input = el as HTMLInputElement;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const listener = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      handler.call(el, input.value, el);
    }, delayMs);
  };

  el.addEventListener("input", listener);

  // Cleanup on unmount — cancel pending timer and remove listener
  registerLifecycle(el, "unmount", () => {
    if (timer !== null) clearTimeout(timer);
    el.removeEventListener("input", listener);
  });
}

// ---------------------------------------------------------------------------
// 3. onDebouncedClick — fires once after rapid clicks settle
// ---------------------------------------------------------------------------

export type DebouncedClickValue =
  | SyntheticHandler<MouseEvent>
  | [SyntheticHandler<MouseEvent>, number];

export function registerDebouncedClick(
  el: Element,
  handlerOrTuple: DebouncedClickValue,
  delayMs = 300,
): void {
  // Tuple form: [handler, delay] — delay is embedded in the value itself.
  // This lets JSX consumers write onDebouncedClick={[fn, 500]} without a
  // separate modifier prop or compiler magic.
  const handler = Array.isArray(handlerOrTuple) ? handlerOrTuple[0] : handlerOrTuple;
  const delay = Array.isArray(handlerOrTuple) ? handlerOrTuple[1] : delayMs;

  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastEvent: MouseEvent | null = null;

  const listener = (event: Event) => {
    lastEvent = event as MouseEvent;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      // lastEvent is guaranteed non-null here — the timeout was started by a click
      handler.call(el, lastEvent as MouseEvent, el);
      lastEvent = null;
    }, delay);
  };

  el.addEventListener("click", listener);

  // Cleanup on unmount — cancel pending timer and remove listener
  registerLifecycle(el, "unmount", () => {
    if (timer !== null) clearTimeout(timer);
    el.removeEventListener("click", listener);
  });
}

// ---------------------------------------------------------------------------
// 4. onClickOutside — fires when click target is outside element's subtree
// ---------------------------------------------------------------------------

export function registerClickOutside(el: Element, handler: SyntheticHandler<Event>): void {
  if (typeof document === "undefined") return; // SSR guard

  const listener = (event: Event) => {
    const target = event.target as Node | null;
    if (target && !el.contains(target)) {
      handler.call(el, event, el);
    }
  };

  // Use capture phase to fire before the element's own click handlers
  document.addEventListener("click", listener, true);

  registerLifecycle(el, "unmount", () => {
    document.removeEventListener("click", listener, true);
  });
}

// ---------------------------------------------------------------------------
// 4a. onVisible / onHidden — shared IntersectionObserver pool
// ---------------------------------------------------------------------------

type VisibilityHandlers = {
  visible?: SyntheticHandler<IntersectionObserverEntry>;
  hidden?: SyntheticHandler<IntersectionObserverEntry>;
};

// Pool of IntersectionObservers keyed by threshold string.
const _observerPool = new Map<string, IntersectionObserver>();
const _visibilityHandlers = new WeakMap<Element, VisibilityHandlers>();

function getOrCreateObserver(threshold: number): IntersectionObserver {
  const key = String(threshold);
  if (!_observerPool.has(key)) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const handlers = _visibilityHandlers.get(entry.target);
          if (!handlers) continue;
          if (entry.isIntersecting) {
            handlers.visible?.call(entry.target, entry, entry.target);
          } else {
            handlers.hidden?.call(entry.target, entry, entry.target);
          }
        }
      },
      { threshold },
    );
    _observerPool.set(key, observer);
  }
  const entry = _observerPool.get(key);
  if (!entry) throw new Error(`Observer not found for key: ${key}`);
  return entry;
}

export function _resetObserverPoolForTesting(): void {
  _observerPool.clear();
}

export function registerVisible(
  el: Element,
  handler: SyntheticHandler<IntersectionObserverEntry>,
  threshold = 0,
): void {
  const existing = _visibilityHandlers.get(el) ?? {};
  existing.visible = handler;
  _visibilityHandlers.set(el, existing);

  const observer = getOrCreateObserver(threshold);
  observer.observe(el);

  registerLifecycle(el, "unmount", () => {
    observer.unobserve(el);
    _visibilityHandlers.delete(el);
  });
}

export function registerHidden(
  el: Element,
  handler: SyntheticHandler<IntersectionObserverEntry>,
  threshold = 0,
): void {
  const existing = _visibilityHandlers.get(el) ?? {};
  existing.hidden = handler;
  _visibilityHandlers.set(el, existing);

  const observer = getOrCreateObserver(threshold);
  observer.observe(el);

  registerLifecycle(el, "unmount", () => {
    observer.unobserve(el);
    _visibilityHandlers.delete(el);
  });
}

// ---------------------------------------------------------------------------
// 4b. onResize — per-element ResizeObserver
// ---------------------------------------------------------------------------

export function registerResize(el: Element, handler: SyntheticHandler<ResizeObserverEntry>): void {
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      handler.call(el, entry, el);
    }
  });

  observer.observe(el);

  registerLifecycle(el, "unmount", () => {
    observer.disconnect();
  });
}

// ---------------------------------------------------------------------------
// 5. onFocusWithin / onBlurWithin — subtree focus tracking
// ---------------------------------------------------------------------------

const _focusWithinFlags = new WeakMap<Element, boolean>();

export function registerFocusWithin(el: Element, handler: SyntheticHandler<FocusEvent>): void {
  _focusWithinFlags.set(el, false);

  const listener = (event: Event) => {
    const hasFocus = _focusWithinFlags.get(el);
    if (!hasFocus) {
      _focusWithinFlags.set(el, true);
      handler.call(el, event as FocusEvent, el);
    }
  };

  el.addEventListener("focusin", listener);

  registerLifecycle(el, "unmount", () => {
    el.removeEventListener("focusin", listener);
    _focusWithinFlags.delete(el);
  });
}

export function registerBlurWithin(el: Element, handler: SyntheticHandler<FocusEvent>): void {
  const listener = (event: Event) => {
    const focusEvent = event as FocusEvent;
    const related = focusEvent.relatedTarget as Node | null;

    // If relatedTarget is null or outside the subtree, focus has left entirely.
    if (related === null || !el.contains(related)) {
      _focusWithinFlags.set(el, false);
      handler.call(el, focusEvent, el);
    }
  };

  el.addEventListener("focusout", listener);

  registerLifecycle(el, "unmount", () => {
    el.removeEventListener("focusout", listener);
  });
}
