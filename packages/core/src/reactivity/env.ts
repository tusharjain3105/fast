// Runtime environment flag. True when running on the server (no DOM).
// Exported so tests can override it to exercise both code paths.
export let isSSR: boolean = typeof globalThis.document === "undefined";

// Test-only helper — not intended for production use.
export function _setSSR(value: boolean): void {
  isSSR = value;
}

// ---------------------------------------------------------------------------
// SSR string-mode rendering — set by renderToString() in ssr/render.ts.
// When true, h() produces HTML strings instead of DOM nodes.
// ---------------------------------------------------------------------------
export let _ssrStringMode = false;
export let isHydrating = false;

export function _setSSRStringMode(value: boolean): void {
  _ssrStringMode = value;
}

export function _setHydrating(value: boolean): void {
  isHydrating = value;
}

// Per-render counter for deterministic data-fast-id attributes.
// Reset at the start of each renderToString() call.
let _ssrIdCounter = 0;
const _ssrRegistry: Record<string, unknown> = {};
const _hydrationRegistry: Record<string, unknown> = {};

// Per-render counter for control-flow region markers (<Show>, <For>, <Switch>,
// conditional()). SSR emits <!--type:cfN-->…<!--/type:cfN--> anchor pairs; the
// client re-runs the same component tree in identical order during hydration,
// so the counter stays aligned and each component finds its own marker pair.
// Separate from _ssrIdCounter so control-flow ids never collide with reactive
// text ids ("cN").
let _cfIdCounter = 0;

export function _nextControlFlowId(): string {
  return `cf${_cfIdCounter++}`;
}

export function _nextSSRId(value: unknown): string {
  const id = `c${_ssrIdCounter++}`;
  if (isSSR) {
    _ssrRegistry[id] = value;
  } else if (isHydrating) {
    _hydrationRegistry[id] = value;
  }
  return id;
}

/** True when the current render has registered no binding, so its state needs no copy. */
export function _ssrRegistryIsEmpty(): boolean {
  for (const _ in _ssrRegistry) return false;
  return true;
}

export function _getSSRRegistry(): Record<string, unknown> {
  return { ..._ssrRegistry };
}

export function _getHydrationRegistry(): Record<string, unknown> {
  return { ..._hydrationRegistry };
}

export function _setHydrationData(data: Record<string, unknown>): void {
  for (const k in data) {
    _hydrationRegistry[k] = data[k];
  }
}

// ---------------------------------------------------------------------------
// Boot state — the server's hydration JSON, read before hydrateApp() runs.
//
// hydrateApp() parses <script id="fast-state"> and calls _setHydrationData(),
// but that happens after the route modules have been imported, and a
// module-level query() needs its server result at construction time. The
// script tag sits earlier in the document than the bootstrap module, so it is
// already in the DOM and can be read directly. Parsed once and cached.
// ---------------------------------------------------------------------------

let _bootState: Record<string, unknown> | null = null;

export function _readBootState(key: string): unknown {
  if (_bootState === null) {
    _bootState = {};
    if (typeof document !== "undefined") {
      const el = document.getElementById("fast-state");
      const text = el?.textContent;
      if (text) {
        try {
          const parsed: unknown = JSON.parse(text);
          if (parsed !== null && typeof parsed === "object") {
            _bootState = parsed as Record<string, unknown>;
          }
        } catch {
          // Truncated or malformed state is not worth failing boot over; every
          // consumer falls back to fetching.
        }
      }
    }
  }
  return Object.hasOwn(_bootState, key) ? _bootState[key] : undefined;
}

/** Test seam: the parse is cached for the life of the page. */
export function _resetBootState(): void {
  _bootState = null;
}

export function _resetSSRRegistry(): void {
  _ssrIdCounter = 0;
  _cfIdCounter = 0;
  for (const k in _ssrRegistry) delete _ssrRegistry[k];
  // Note: we do NOT reset _hydrationRegistry here because it's populated once
  // at the start of hydration and must persist until all components have run.
}

// ---------------------------------------------------------------------------
// Event hydration registry — marker-based approach.
//
// During SSR, _hSSR assigns `data-fast-ev="eN"` to elements with event
// handlers. During client hydration, h() re-runs and collects the same
// event handlers mapped to the same deterministic IDs. hydrateApp() then
// queries the DOM for `[data-fast-ev="eN"]` and attaches the handlers.
// ---------------------------------------------------------------------------

interface EventBinding {
  eventType: string;
  handler: EventListener;
}

interface PropBinding {
  propName: string;
  // Reactive value (compute/state) — typed as a duck-type to avoid importing
  // compute/state here and creating circular dependency chains.
  value: { readonly value: unknown; subscribe(cb: (v: unknown) => void): () => void };
}

// Attaches a two way binding (PRD-59) to the adopted server element.
type ElementBinder = (el: Element) => void;

interface HydrationBindings {
  events: EventBinding[];
  props: PropBinding[];
  binders: ElementBinder[];
}

let _eventIdCounter = 0;
const _eventHandlerMap: Record<string, HydrationBindings> = {};

/**
 * Allocate the next event ID. During SSR, returns the ID to embed in HTML.
 * During hydration, stores the event/prop bindings for later DOM attachment.
 */
export function _nextEventId(
  events?: EventBinding[],
  props?: PropBinding[],
  binders?: ElementBinder[],
): string {
  const id = `e${_eventIdCounter++}`;
  if (isHydrating && (events || props || binders)) {
    _eventHandlerMap[id] = {
      events: events ?? [],
      props: props ?? [],
      binders: binders ?? [],
    };
  }
  return id;
}

export function _getEventHandlerMap(): Record<string, HydrationBindings> {
  return _eventHandlerMap;
}

// The subtree a hydration run adopts. A nav partial hydrates a detached
// fragment whose ids restart at zero, so searching the whole document for its
// markers would find the live layout's instead.
let _hydrationRoot: ParentNode | null = null;

export function _setHydrationRoot(root: ParentNode | null): void {
  _hydrationRoot = root;
}

export function _getHydrationRoot(): ParentNode | null {
  return _hydrationRoot;
}

// The hydration id counters (event, reactive text, control flow), in that
// order. <For> writes them at each server row so hydration can skip a row the
// client does not render and still number everything after the list as the
// server did.
export type IdCounters = readonly [number, number, number];

export function _getIdCounters(): IdCounters {
  return [_eventIdCounter, _ssrIdCounter, _cfIdCounter];
}

export function _setIdCounters(counters: IdCounters): void {
  [_eventIdCounter, _ssrIdCounter, _cfIdCounter] = counters;
}

export function _resetEventRegistry(): void {
  _eventIdCounter = 0;
  for (const k in _eventHandlerMap) delete _eventHandlerMap[k];
}

// Hydration-mismatch warnings are development-only. Defaults to dev (warn) when
// the environment can't be determined — safe in the browser where `process` is
// usually absent.
export function _isDev(): boolean {
  try {
    // oxlint-disable-next-line typescript/no-explicit-any -- optional process global in the browser
    return (globalThis as any).process?.env?.NODE_ENV !== "production";
  } catch {
    return true;
  }
}
