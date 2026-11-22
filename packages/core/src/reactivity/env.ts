import { _fastDataScript } from "../dom/trusted-html";
import type { CleanupScope } from "./cleanup";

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

// One render's hydration ids, binding values and PPR mode. A server render runs
// with its own ids (installed by ssr/render.ts), so two renders interleaving at
// an await never number each other's elements or embed each other's bindings: the
// same page always renders the same bytes. Outside a render, and in the browser,
// the ambient ids below are used.
export type PPRMode = "shell" | "holes" | null;

export interface RenderIds {
  /** Reactive text ids ("cN"). */
  ssr: number;
  /**
   * Control-flow region ids ("cfN") for <Show>, <For>, <Switch> and conditional()
   * anchor pairs. Apart from "cN" so the two never collide; hydration re-runs the
   * tree in the same order, so each component finds its own pair.
   */
  cf: number;
  /** Event ids ("eN"). */
  event: number;
  /** <Dynamic> hole ids ("dN"). */
  dynamic: number;
  /** The values behind this render's "cN" ids, embedded as hydration state. */
  registry: Record<string, unknown>;
  /** Set when the render is a PPR shell or holes pass. */
  ppr: PPRMode;
  /**
   * Rewrites of the finished markup, by name, which something rendered asked for (a
   * flow's forms). Absent until one is added, so a render without one pays nothing.
   */
  htmlPasses?: Map<string, (html: string) => string>;
}

export function _newRenderIds(ppr: PPRMode = null): RenderIds {
  return { ssr: 0, cf: 0, event: 0, dynamic: 0, registry: {}, ppr };
}

const ambientIds = _newRenderIds();
let renderIdsProbe: () => RenderIds | undefined = () => undefined;

/** Installed by ssr/render.ts, which owns the async context a render runs in. */
export function _setRenderIdsProbe(probe: () => RenderIds | undefined): void {
  renderIdsProbe = probe;
}

/** The running server render's ids; undefined outside one. */
export function _scopedRenderIds(): RenderIds | undefined {
  return renderIdsProbe();
}

export function _currentRenderIds(): RenderIds {
  return renderIdsProbe() ?? ambientIds;
}

const _hydrationRegistry: Record<string, unknown> = {};

// The cleanup scope each reactive text id was collected in during the current
// hydration run. hydrate() subscribes after the run, so it subscribes into the
// scope recorded here (PRD-141).
let _hydrationScopes: Record<string, CleanupScope | null> = {};

export function _nextControlFlowId(): string {
  return `cf${_currentRenderIds().cf++}`;
}

export function _nextSSRId(value: unknown, cleanup: CleanupScope | null = null): string {
  const scope = _currentRenderIds();
  const id = `c${scope.ssr++}`;
  if (isSSR) {
    scope.registry[id] = value;
  } else if (isHydrating) {
    _hydrationRegistry[id] = value;
    _hydrationScopes[id] = cleanup;
  }
  return id;
}

/**
 * Drop a binding's value from the server render's state. The value is markup the
 * page already carries, which the client adopts from the DOM (PRD-143).
 */
export function _forgetSSRValue(id: string): void {
  if (!isSSR) return;
  delete _currentRenderIds().registry[id];
}

/** True when the current render has registered no binding, so its state needs no copy. */
export function _ssrRegistryIsEmpty(): boolean {
  for (const _ in _currentRenderIds().registry) return false;
  return true;
}

export function _getSSRRegistry(): Record<string, unknown> {
  return { ..._currentRenderIds().registry };
}

export function _getHydrationRegistry(): Record<string, unknown> {
  return { ..._hydrationRegistry };
}

/** One value of the hydration state: the page's, or the last navigation partial's. */
export function _readHydrationValue(key: string): unknown {
  return Object.hasOwn(_hydrationRegistry, key) ? _hydrationRegistry[key] : undefined;
}

export function _getHydrationScopes(): Record<string, CleanupScope | null> {
  return _hydrationScopes;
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
      const el = _fastDataScript("fast-state");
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
  const scope = _currentRenderIds();
  scope.ssr = 0;
  scope.cf = 0;
  scope.registry = {};
  _hydrationScopes = {};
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
  // The cleanup scope the element was rendered in: its bindings are attached
  // after the run, into this scope (PRD-141).
  scope: CleanupScope | null;
}

const _eventHandlerMap: Record<string, HydrationBindings> = {};

/**
 * Allocate the next event ID. During SSR, returns the ID to embed in HTML.
 * During hydration, stores the event/prop bindings for later DOM attachment.
 */
export function _nextEventId(
  events?: EventBinding[],
  props?: PropBinding[],
  binders?: ElementBinder[],
  scope: CleanupScope | null = null,
): string {
  const id = `e${_currentRenderIds().event++}`;
  if (isHydrating && (events || props || binders)) {
    _eventHandlerMap[id] = {
      events: events ?? [],
      props: props ?? [],
      binders: binders ?? [],
      scope,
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
  const scope = _currentRenderIds();
  return [scope.event, scope.ssr, scope.cf];
}

export function _setIdCounters(counters: IdCounters): void {
  const scope = _currentRenderIds();
  [scope.event, scope.ssr, scope.cf] = counters;
}

export function _resetEventRegistry(): void {
  _currentRenderIds().event = 0;
  for (const k in _eventHandlerMap) delete _eventHandlerMap[k];
}

// Dev-only warnings ask this. Written as a plain `process.env.NODE_ENV` read
// because every client build defines that expression ("development" for `fast
// dev`, "production" for `fast build`), so a browser bundle gets a constant; on
// the server it is read at call time. With no `process` and no build that
// defined it, the environment can't be determined, so it says dev (warn).
// Client-reachable code writes the read in place instead: Bun drops a dev branch
// only when the check is the defined expression itself, not a call to this.
export function _isDev(): boolean {
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    return true;
  }
}
