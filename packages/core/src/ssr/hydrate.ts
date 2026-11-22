// ---------------------------------------------------------------------------
// ssr/hydrate.ts — Client-side hydration runtime for Fast.
//
// hydrateApp(Page) is the main entry point called from the client bootstrap.
// It:
//   1. Re-runs the Page component in hydration mode so h() collects event
//      handlers mapped to deterministic IDs (e0, e1, ...)
//   2. Queries the DOM for [data-fast-ev="eN"] elements and attaches handlers
//   3. Locates reactive text boundaries (<!--fast:ID-->...<!--/fast-->) and
//      subscribes to signal changes for live updates
// ---------------------------------------------------------------------------

import { _ensureActiveLinkUpdater, _markAllLinks, _markLink } from "../dom/active-link";
import {
  _resetDynamicIds,
  _takePendingHoles,
  DYNAMIC_PATCHED_EVENT,
  DYNAMIC_READY_ATTRIBUTE,
  type PendingHole,
} from "../dom/dynamic";
import {
  fireMountLifecycles,
  LIFECYCLE_EVENTS,
  type LifecycleType,
  registerEvent,
  registerLifecycle,
} from "../dom/events";
import type { FastComponent } from "../dom/h";
import {
  type DebouncedClickValue,
  registerBlurWithin,
  registerClickOutside,
  registerDebouncedChange,
  registerDebouncedClick,
  registerFocusWithin,
  registerHidden,
  registerResize,
  registerValueChange,
  registerVisible,
  SYNTHETIC_EVENTS,
} from "../dom/synthetic-events";
import { _insideTrustedHtml, TRUSTED_HTML_ATTRIBUTE } from "../dom/trusted-html";
import {
  buildInCleanupScope,
  type CleanupScope,
  createCleanupScope,
  disposeScope,
  isScopeGone,
  onScopeDispose,
  runInCleanupScope,
} from "../reactivity/cleanup";
import {
  _getEventHandlerMap,
  _getHydrationRegistry,
  _getHydrationScopes,
  _resetEventRegistry,
  _resetSSRRegistry,
  _setHydrating,
  _setHydrationData,
  _setHydrationRoot,
  _setSSRStringMode,
} from "../reactivity/env";
import {
  _beginPersistedHydration,
  _restorePersistedAfterHydration,
} from "../reactivity/persist-hook";

// Coerce signal value to display string.
function stringify(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val);
}

// A value a reactive child renders as one text node: neither markup nor nothing.
function isText(val: unknown): boolean {
  return val !== null && val !== undefined && val !== false && typeof val !== "object";
}

// Convert a camelCase style property name to its CSS kebab-case equivalent.
// Used to remove individual style properties via CSSStyleDeclaration.setProperty().
function camelToKebab(s: string): string {
  return s.replace(/([A-Z])/g, (_, c: string) => `-${c.toLowerCase()}`);
}

// Returns the concatenated text currently between two marker comment nodes.
function textBetween(start: ChildNode, end: ChildNode): string {
  let text = "";
  let node: ChildNode | null = start.nextSibling;
  while (node && node !== end) {
    text += node.textContent ?? "";
    node = node.nextSibling;
  }
  return text;
}

// A subscription made after the hydration run, joined to the cleanup scope its
// binding was rendered in, so it goes when that part of the page goes (PRD-141).
function keepUntilScopeDisposed(scope: CleanupScope | null, unsubscribe: unknown): void {
  if (scope === null || typeof unsubscribe !== "function") return;
  runInCleanupScope(scope, () => onScopeDispose(unsubscribe as () => void));
}

/**
 * Low-level hydration: walks the DOM looking for <!--fast:ID--> / <!--/fast-->
 * comment marker pairs and subscribes to the corresponding signal for live
 * text updates. Does NOT create or remove DOM nodes. `scopes` maps an id to the
 * cleanup scope its subscription belongs to; an id without one joins none.
 */
export function hydrate(
  root: ParentNode,
  signals: Record<string, unknown>,
  scopes: Record<string, CleanupScope | null> = {},
): void {
  const marked = root.querySelectorAll("[data-fast-hydratable]");
  const hasTrustedHtml = root.querySelector(`[${TRUSTED_HTML_ATTRIBUTE}]`) !== null;

  for (const el of Array.from(marked)) {
    // innerHTML content is the app's markup, never Fast's, whatever it looks like.
    if (hasTrustedHtml && _insideTrustedHtml(el)) continue;
    const children = Array.from(el.childNodes);
    const markers: { id: string; start: ChildNode; end?: ChildNode }[] = [];

    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      if (node.nodeType === Node.COMMENT_NODE && node.nodeValue?.startsWith("fast:")) {
        const id = node.nodeValue.split(":")[1];
        markers.push({ id, start: node });
      } else if (node.nodeType === Node.COMMENT_NODE && node.nodeValue === "/fast") {
        for (let j = markers.length - 1; j >= 0; j--) {
          if (!markers[j].end) {
            markers[j].end = node;
            break;
          }
        }
      }
    }

    for (const marker of markers) {
      if (!marker.end) continue;
      const signal = signals[marker.id] as
        { value?: unknown; subscribe?: (fn: (v: unknown) => void) => unknown } | undefined;
      if (!signal || typeof signal.subscribe !== "function") continue;

      const start = marker.start;
      const end = marker.end;

      // Hydration mismatch (text) self-heal: if the server-rendered text between
      // the markers disagrees with the signal's current value, patch it to the
      // client value and warn in dev. Skip when the value is a Node/array
      // (compute() returning DOM) — only primitive text is self-healed here.
      if ("value" in signal && typeof signal.value !== "object" && signal.value !== undefined) {
        const expected = stringify(signal.value);
        const current = textBetween(start, end);
        if (current !== expected) {
          let node: ChildNode | null = start.nextSibling;
          while (node && node !== end) {
            const next: ChildNode | null = node.nextSibling;
            el.removeChild(node);
            node = next;
          }
          el.insertBefore(document.createTextNode(expected), end);
          if (process.env.NODE_ENV !== "production") {
            console.warn(
              `[fast] hydration mismatch (text ${marker.id}): server "${current}" != client "${expected}" — patched`,
            );
          }
        }
      }

      // The text node this binding owns: the server's, or one it made. Never a Text node
      // the app returned as the value, which is the app's to change.
      const first = start.nextSibling;
      let owned: Text | null = first instanceof Text && first.nextSibling === end ? first : null;

      const unsubscribe = signal.subscribe((val: unknown) => {
        if (
          isText(val) &&
          owned !== null &&
          start.nextSibling === owned &&
          owned.nextSibling === end
        ) {
          owned.data = stringify(val);
          return;
        }
        owned = null;
        // Remove all nodes between the start/end markers.
        let node: ChildNode | null = start.nextSibling;
        while (node && node !== end) {
          const next: ChildNode | null = node.nextSibling;
          el.removeChild(node);
          node = next;
        }
        // Insert new content — may be a primitive, a DOM Node (from JSX
        // conditionals wrapped in compute()), or an array of either.
        if (val === null || val === undefined || val === false) return;
        if (Array.isArray(val)) {
          for (const item of (val as unknown[]).flat(Infinity)) {
            if (item === null || item === undefined || item === false) continue;
            el.insertBefore(
              item instanceof Node ? item : document.createTextNode(stringify(item)),
              end,
            );
          }
        } else if (val instanceof Node) {
          el.insertBefore(val, end);
        } else {
          owned = document.createTextNode(stringify(val));
          el.insertBefore(owned, end);
        }
      });
      keepUntilScopeDisposed(scopes[marker.id] ?? null, unsubscribe);
    }
  }
}

/**
 * Attach a single event binding to a DOM element, routing through the
 * correct registration function (delegation, synthetic, or lifecycle).
 */
function attachEvent(el: Element, eventType: string, handler: EventListener): void {
  if (LIFECYCLE_EVENTS.has(eventType)) {
    registerLifecycle(el, eventType as LifecycleType, handler as () => void);
  } else if (SYNTHETIC_EVENTS.has(eventType)) {
    switch (eventType) {
      case "valuechange":
        registerValueChange(el as HTMLElement, handler as unknown as (v: string) => void);
        break;
      case "debouncedchange":
        registerDebouncedChange(el as HTMLElement, handler as unknown as (v: string) => void, 300);
        break;
      case "debouncedclick":
        registerDebouncedClick(el as HTMLElement, handler as unknown as DebouncedClickValue);
        break;
      case "clickoutside":
        registerClickOutside(el as HTMLElement, handler as (e: Event) => void);
        break;
      case "visible":
        registerVisible(
          el as HTMLElement,
          handler as unknown as (e: IntersectionObserverEntry) => void,
        );
        break;
      case "hidden":
        registerHidden(
          el as HTMLElement,
          handler as unknown as (e: IntersectionObserverEntry) => void,
        );
        break;
      case "resize":
        registerResize(el as HTMLElement, handler as unknown as (e: ResizeObserverEntry) => void);
        break;
      case "focuswithin":
        registerFocusWithin(el as HTMLElement, handler as (e: FocusEvent) => void);
        break;
      case "blurwithin":
        registerBlurWithin(el as HTMLElement, handler as (e: FocusEvent) => void);
        break;
    }
  } else {
    registerEvent(el, eventType, handler);
  }
}

type HydrationBindingsOf = ReturnType<typeof _getEventHandlerMap>[string];

// Phase 2 + 3: attach the event handlers / reactive props collected during the
// hydration run to the server-rendered DOM under `root`, then wire reactive text
// subscriptions. Shared by hydrateApp() (whole document) and _hydrateInto() (a
// fetched nav partial). `root` is scoped so a partial's deterministic ids (eN,
// cN — reset and re-allocated per render) never collide with the rest of the page.
function attachCollectedBindings(root: ParentNode): void {
  const eventMap = _getEventHandlerMap();
  const hasTrustedHtml = root.querySelector(`[${TRUSTED_HTML_ATTRIBUTE}]`) !== null;
  for (const [id, bindings] of Object.entries(eventMap)) {
    const selector = `[data-fast-ev="${id}"]`;
    const el = hasTrustedHtml
      ? findOutsideTrustedHtml(root, selector)
      : root.querySelector(selector);
    if (!el) {
      // Hydration mismatch (structural): the client expected an interactive
      // element the server DOM doesn't contain. Warn in dev and skip.
      if (process.env.NODE_ENV !== "production") {
        console.warn(
          `[fast] hydration mismatch: expected element [data-fast-ev="${id}"] not found in server DOM`,
        );
      }
      continue;
    }
    // Attached in the scope the element rendered in: onMount runs there and a
    // bind: or reactive prop unsubscribes when it goes (PRD-141).
    runInCleanupScope(bindings.scope, () => attachBindings(el, bindings));
  }

  // Phase 3: Wire reactive text subscriptions.
  hydrate(root, _getHydrationRegistry(), _getHydrationScopes());
}

// The first match that is not inside innerHTML content, which may carry the same marker.
function findOutsideTrustedHtml(root: ParentNode, selector: string): Element | null {
  const first = root.querySelector(selector);
  if (first === null || !_insideTrustedHtml(first)) return first;
  for (const el of root.querySelectorAll(selector)) if (!_insideTrustedHtml(el)) return el;
  return null;
}

function attachBindings(el: Element, bindings: HydrationBindingsOf): void {
  const { events, props, binders } = bindings;

  // Attach native/synthetic events
  for (const { eventType, handler } of events) {
    attachEvent(el, eventType, handler);
  }

  for (const bindElement of binders) bindElement(el);

  // Subscribe to reactive props (proactive hydration)
  for (const { propName, value: reactiveVal } of props) {
    let prevStyleKeys = new Set<string>();

    function applyReactiveProp(v: unknown): void {
      const key = propName;
      // The tag name is not directly available here in the loop, but we can
      // infer it from the element for value-property special casing.
      const tagName = el instanceof Element ? el.tagName.toLowerCase() : "";

      if (key === "className") {
        // An SVG element's className is a read-only SVGAnimatedString.
        if (el instanceof HTMLElement) el.className = String(v ?? "");
        else el.setAttribute("class", String(v ?? ""));
      } else if (key === "style") {
        if (typeof v === "string") {
          el.setAttribute("style", v);
          prevStyleKeys.clear();
        } else if (typeof v === "object" && v !== null) {
          // Reconcile style keys
          const nextKeys = new Set(Object.keys(v));
          for (const k of prevStyleKeys) {
            if (!nextKeys.has(k)) {
              // CSSStyleDeclaration supports string-keyed property removal via setProperty.
              (el as HTMLElement).style.setProperty(camelToKebab(k), "");
            }
          }
          Object.assign((el as HTMLElement).style, v);
          prevStyleKeys = nextKeys;
        } else {
          el.removeAttribute("style");
          prevStyleKeys.clear();
        }
      } else if (
        key === "checked" ||
        key === "disabled" ||
        key === "readonly" ||
        (key === "value" && (tagName === "input" || tagName === "textarea" || tagName === "select"))
      ) {
        // Boolean properties and input values must be set as DOM properties.
        (el as HTMLElement & Record<string, unknown>)[key] = v;
      } else if (v == null) {
        el.removeAttribute(key);
      } else {
        el.setAttribute(key, String(v));
      }
    }
    // Unwrap nested reactives — a reactive prop forwarded through a component
    // nests (compute(() => compute(...))). Resolve to the innermost signal so the
    // applied value is a primitive (not "[object Object]") and updates still fire.
    let signal: { readonly value: unknown; subscribe(cb: (v: unknown) => void): () => void } =
      reactiveVal;
    while (
      signal.value !== null &&
      typeof signal.value === "object" &&
      "value" in signal.value &&
      typeof (signal.value as { subscribe?: unknown }).subscribe === "function"
    ) {
      signal = signal.value as typeof signal;
    }
    // Apply initial value + subscribe to the innermost signal.
    applyReactiveProp(signal.value);
    // A link's new class list or href may change its active marks.
    const isLinkProp =
      el instanceof HTMLAnchorElement && (propName === "className" || propName === "href");
    onScopeDispose(
      signal.subscribe(
        isLinkProp
          ? (v: unknown) => {
              applyReactiveProp(v);
              _markLink(el);
            }
          : applyReactiveProp,
      ),
    );
  }
}

// A PPR hole's content is numbered from zero and hydrated on its own, so the
// run around it must not find its elements. Its children are set aside for
// that run (the marked element stays, so <Dynamic> finds it) and put back.
function setHolesAside(root: ParentNode): () => void {
  const holes = Array.from(root.querySelectorAll("[data-dynamic-id]"));
  if (holes.length === 0) return () => {};
  const contents = holes.map((el) => {
    const content = el.ownerDocument.createDocumentFragment();
    while (el.firstChild) content.appendChild(el.firstChild);
    return content;
  });
  return () => {
    // Innermost first: a nested hole sits in its parent's set-aside content.
    for (let i = holes.length - 1; i >= 0; i--) holes[i].appendChild(contents[i]);
  };
}

// A hole's content belongs to the part of the page its <Dynamic> sits in. One
// whose part is already gone is off the page and is not hydrated.
function hydrateHole(hole: PendingHole): void {
  if (isScopeGone(hole.scope)) return;
  _hydrateInto(hole.el, () => runInCleanupScope(hole.scope, hole.render), {});
}

// A hole is hydrated once its content is patched in: now, or when the patch
// script says it has run (a page's pprPatchDelay holds it back).
function hydrateHoles(holes: PendingHole[]): void {
  const waiting = holes.filter((hole) => {
    if (!hole.el.hasAttribute(DYNAMIC_READY_ATTRIBUTE)) return true;
    hydrateHole(hole);
    return false;
  });
  if (waiting.length === 0) return;
  const doc = waiting[0].el.ownerDocument;
  function onPatched(): void {
    for (let i = waiting.length - 1; i >= 0; i--) {
      const hole = waiting[i];
      if (!hole.el.hasAttribute(DYNAMIC_READY_ATTRIBUTE)) continue;
      waiting.splice(i, 1);
      hydrateHole(hole);
    }
    if (waiting.length === 0) doc.removeEventListener(DYNAMIC_PATCHED_EVENT, onPatched);
  }
  doc.addEventListener(DYNAMIC_PATCHED_EVENT, onPatched);
}

/**
 * Hydrates an existing server-rendered Fast app.
 *
 * This is the main client entry point for SSR apps. It:
 * 1. Re-executes the Page component in hydration mode — h() collects event
 *    handlers mapped to deterministic IDs without touching the DOM
 * 2. Queries the real DOM for [data-fast-ev="eN"] elements and attaches
 *    the collected handlers
 * 3. Wires reactive text subscriptions so signal changes update the DOM
 */
export function hydrateApp(Page: FastComponent): void {
  const root = document.getElementById("root") || document.body;

  // Phase 0: Parse SSR state for hydration
  const stateEl = document.getElementById("fast-state");
  _beginPersistedHydration({});
  if (stateEl) {
    try {
      const data = JSON.parse(stateEl.textContent || "{}");
      _setHydrationData(data);
      _beginPersistedHydration(data);
    } catch (e) {
      console.error("[fast] Failed to parse SSR hydration state:", e);
    }
  }

  // The page's root cleanup scope, as mountApp() gives an app: everything
  // hydration makes belongs to it or to a part inside it. Hydrating the same
  // root again replaces what the last run made (PRD-141).
  disposeScope(_takeHydratedAppScope(root));
  const scope = createCleanupScope(null);
  hydratedApps.set(root, scope);

  // Phase 1: Re-run the component tree in hydration mode.
  _resetSSRRegistry();
  _resetEventRegistry();
  _resetDynamicIds();
  _setSSRStringMode(false);
  const restoreHoles = setHolesAside(root);
  try {
    _setHydrating(true);
    _setHydrationRoot(root);
    try {
      buildInCleanupScope(scope, () => Page({}));
    } finally {
      _setHydrating(false);
      _setHydrationRoot(null);
    }

    attachCollectedBindings(root);
  } finally {
    restoreHoles();
  }
  const holes = _takePendingHoles();

  // Cleanup registries.
  _resetSSRRegistry();
  _resetEventRegistry();

  // One pass marks every link the server rendered; navigation keeps them current.
  _ensureActiveLinkUpdater();
  _markAllLinks(root);

  // Last, so every handler sees its subtree's events and reactive props attached.
  fireMountLifecycles(root);
  hydrateHoles(holes);
  // Stored values the server could not render, applied now that the DOM matches (PRD-140).
  _restorePersistedAfterHydration(true);
}

const hydratedApps = new WeakMap<ParentNode, CleanupScope>();

/** The root cleanup scope of the app hydrated into `root`, forgotten as it is returned. Internal. */
export function _takeHydratedAppScope(root: ParentNode): CleanupScope | null {
  const scope = hydratedApps.get(root) ?? null;
  hydratedApps.delete(root);
  return scope;
}

/**
 * Hydrate a server-rendered nav partial (PRD-33.4) into a scoped container.
 *
 * Unlike hydrateApp() this takes the SSR state directly (from the JSON partial),
 * runs the supplied factory (the page component for the new route) in hydration
 * mode with registries reset, and binds events/reactive text to `container`.
 * `container` is scoped so the partial's deterministic ids do not collide with
 * the rest of the already-hydrated document.
 *
 * `insert` puts a detached `container` into the document; onMount handlers fire
 * after it returns, so they see a connected, fully bound tree.
 */
export function _hydrateInto(
  container: ParentNode,
  factory: () => void,
  state: Record<string, unknown>,
  insert?: () => void,
): void {
  _setHydrationData(state);
  _beginPersistedHydration(state);

  _resetSSRRegistry();
  _resetEventRegistry();
  _resetDynamicIds();
  _setSSRStringMode(false);
  const restoreHoles = setHolesAside(container);
  try {
    _setHydrating(true);
    // Control-flow markers are looked up inside `container` only: the partial's
    // ids restart at zero and would otherwise match the live layout's.
    _setHydrationRoot(container);
    try {
      factory();
    } finally {
      _setHydrating(false);
      _setHydrationRoot(null);
    }

    attachCollectedBindings(container);
  } finally {
    restoreHoles();
  }
  const holes = _takePendingHoles();

  _resetSSRRegistry();
  _resetEventRegistry();

  // Captured before `insert` runs: inserting a DocumentFragment empties it.
  const mountRoots = container instanceof Element ? [container] : Array.from(container.children);
  insert?.();
  // The partial's links arrive after the navigation's own pass.
  for (const el of mountRoots) _markAllLinks(el);
  for (const el of mountRoots) fireMountLifecycles(el);
  hydrateHoles(holes);
  _restorePersistedAfterHydration(false);
}
