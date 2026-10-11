import { componentId, componentSignature, withInstance } from "../hmr/registry";
import { compute } from "../reactivity/compute";
import { _nextEventId, _nextSSRId, _ssrStringMode, isHydrating, isSSR } from "../reactivity/env";
import { bindControl, boundProp, renderBoundSSR, validateBinding, type BoundProp } from "./binding";
import {
  LIFECYCLE_EVENTS,
  type LifecycleType,
  makeGuardedUpdate,
  normalizeEventName,
  registerEvent,
  registerLifecycle,
} from "./events";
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
} from "./synthetic-events";

// ---------------------------------------------------------------------------
// SPA link interceptor hook — registered by layout-outlet.ts on module load.
// h() calls this for same-origin <a> elements to wire up SPA navigation.
// ---------------------------------------------------------------------------
type SpaLinkHandler = (el: HTMLAnchorElement, href: string, dataActive?: string) => void;
let _spaLinkHandler: SpaLinkHandler | null = null;

export function _registerSpaLinkHandler(fn: SpaLinkHandler): void {
  _spaLinkHandler = fn;
}

// ---------------------------------------------------------------------------
// Prefetch hook — populated lazily to avoid circular imports.
// layout-outlet or the router calls _registerPrefetchHandler once at startup.
// h() invokes this for <a prefetch> elements on pointerenter / focus.
// ---------------------------------------------------------------------------
type PrefetchHandler = (href: string) => void;
let _prefetchHandler: PrefetchHandler | null = null;

export function _registerPrefetchHandler(fn: PrefetchHandler): void {
  _prefetchHandler = fn;
}

// Registry that maps DOM nodes to their `key` prop value.
// Used by <For> for keyed reconciliation without DOM attributes.
const _nodeKeyMap = new WeakMap<Node, unknown>();

export function _getNodeKey(node: Node): unknown {
  return _nodeKeyMap.get(node);
}

// Child value accepted by h() and Fragment.
// undefined / null / false are silently skipped (like React).
// Arrays are accepted at runtime via flat() — not reflected in the recursive
// type to avoid excessive instantiation depth in tsc.
type Child = string | number | boolean | null | undefined | Node | ReactiveChild;

// Duck-type for Computed<T> and State<T> — both have .value and .subscribe().
// Avoids importing compute/state to prevent circular dependency chains.
type ReactiveChild = {
  readonly value: unknown;
  subscribe(cb: (v: unknown) => void): () => void;
};

function isReactive(v: unknown): v is ReactiveChild {
  return (
    v !== null &&
    typeof v === "object" &&
    "value" in v &&
    typeof (v as Record<string, unknown>).subscribe === "function"
  );
}

// Resolve a (possibly nested) reactive to its primitive value + the innermost
// reactive to subscribe to. Reactives can nest when a reactive prop is forwarded
// through a component: the compiler wraps `value={x.value}` at the call site AND
// `value={props.value}` inside the component, producing compute(() => compute(...)).
// Reading `.value` once yields another reactive; we must unwrap to the bottom and
// track the innermost signal so updates still propagate.
export function deepResolveReactive(v: unknown): {
  value: unknown;
  innermost: ReactiveChild | null;
} {
  let innermost: ReactiveChild | null = null;
  while (isReactive(v)) {
    innermost = v;
    v = v.value;
  }
  return { value: v, innermost };
}

function peekValue(v: ReactiveChild): unknown {
  const peek = (v as { peek?: unknown }).peek;
  return typeof peek === "function" ? (peek as () => unknown).call(v) : v.value;
}

// The compiler wraps a member of a query() or channel() result, which is itself a
// signal, so {q.loading} arrives as compute(() => q.loading). Readers that follow
// only the outer layer would render the inner signal and never see it change.
// Collapsing into one compute that reads through every layer tracks them all, and
// costs nothing for a reactive whose value is already plain.
export function flattenReactive<T>(v: T): T {
  if (!isReactive(v) || !isReactive(peekValue(v))) return v;
  return compute(() => deepResolveReactive(v).value) as unknown as T;
}

// Coerce a reactive value to a string for text node content.
export function stringify(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val);
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// SSR string-mode helpers — used when _ssrStringMode is true.
// ---------------------------------------------------------------------------

// HTML void elements — no closing tag.
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

// Internal wrapper that distinguishes already-serialized HTML strings from
// raw text content. When h() runs in string mode, it returns a SafeHtml
// object (cast as Node). Parent h() calls detect SafeHtml in the child list
// and insert it verbatim — no double-escaping.
export class SafeHtml {
  constructor(readonly html: string) {}
  toString(): string {
    return this.html;
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

function camelToKebab(s: string): string {
  return s.replace(/([A-Z])/g, (_, c: string) => `-${c.toLowerCase()}`);
}

/**
 * Adds data-fast-key to the single root element of a component's SSR output.
 *
 * Returns null when there is nothing to key: text-only output, more than one
 * root, or a root that already carries a key. In those cases the row does not
 * take part in keyed adoption, which is where it stood before and better than
 * corrupting the markup.
 */
function withFastKey(html: string, key: unknown): string | null {
  if (key === null || key === undefined) return null;

  const open = /^\s*<([a-zA-Z][^\s/>]*)/.exec(html);
  if (open === null) return null;
  const rootTag = (open[1] as string).toLowerCase();

  // Only the root's own attributes count. A row component almost always renders
  // a <For> inside, so scanning the whole subtree for an existing key would
  // find a child's and skip the row itself.
  const rootTagEnd = html.indexOf(">", open.index);
  if (rootTagEnd === -1) return null;
  if (html.slice(open.index, rootTagEnd).includes("data-fast-key=")) return null;

  // Walk the tags, tracking depth, to find where the first root closes. A
  // component returning two siblings has no element that stands for the row.
  const tagPattern = /<(\/?)([a-zA-Z][^\s/>]*)([^>]*?)(\/?)>/g;
  let depth = 0;
  let rootEnd = -1;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(html)) !== null) {
    const isClose = match[1] === "/";
    const name = (match[2] as string).toLowerCase();
    const selfClosing = match[4] === "/" || VOID_TAGS.has(name);
    if (isClose) {
      depth--;
    } else if (!selfClosing) {
      depth++;
    } else if (depth === 0) {
      // A self-closing root: it opens and closes in one tag.
      rootEnd = tagPattern.lastIndex;
      break;
    }
    if (depth === 0 && (isClose || selfClosing)) {
      rootEnd = tagPattern.lastIndex;
      break;
    }
  }
  if (rootEnd === -1) return null;
  if (html.slice(rootEnd).trim() !== "") return null;
  if (VOID_TAGS.has(rootTag) && html.trim().length === 0) return null;

  const insertAt = open.index + open[0].length;
  return `${html.slice(0, insertAt)} data-fast-key="${escapeAttr(String(key))}"${html.slice(insertAt)}`;
}

// Adds `selected` to each <option> whose value is in `values`, so a bound
// <select> arrives from the server showing what the client will bind.
function markSelectedOptions(html: string, values: string[]): string {
  const wanted = new Set(values.map(escapeAttr));
  return html.replace(/<option(\s[^>]*)?>/g, (whole: string, attrs: string | undefined) => {
    const match = /\svalue="([^"]*)"/.exec(attrs ?? "");
    if (match === null || !wanted.has(match[1] as string)) return whole;
    return `<option${attrs ?? ""} selected>`;
  });
}

// <For> writes a server row's key into its boundary comment, which covers rows
// that cannot carry data-fast-key (fragments, a <Show> or <For> at the root).
function withSSRKey(html: SafeHtml, key: unknown): string {
  _nodeKeyMap.set(html as unknown as Node, key);
  return html as unknown as string;
}

// Build an HTML string from tag + props + children in SSR string mode.
// Returns a string cast as Node to satisfy TypeScript call sites.
function _hSSR(tag: Tag, props: Props, children: Child[]): string {
  if (typeof tag === "function") {
    // Component path — call once, children already processed by outer h() calls.
    const flat = (children as unknown[]).flat(Infinity) as Child[];
    const childProp = flat.length === 1 ? flat[0] : flat;
    const result = tag({ ...(props ?? {}), children: childProp });
    // A key on the call site reaches the markup as data-fast-key (documented
    // markup; <For> itself reads the key from its row boundary, see
    // withSSRKey). Only the component path needed this: the intrinsic path
    // emits data-fast-key in the attribute loop below, which a component
    // return never reaches.
    if (props?.key !== undefined) {
      // The compiler wraps every non-literal JSX attribute in compute(), so a
      // key arrives as a signal; String() on that is "[object Object]" and
      // every row would share one key.
      const rawKey = isReactive(props.key) ? deepResolveReactive(props.key).value : props.key;
      const keyed = withFastKey(String(result), rawKey);
      if (keyed !== null) return withSSRKey(new SafeHtml(keyed), rawKey);
      // Preserve the SafeHtml instance when a component already returns one.
      // Re-wrapping in a fresh SafeHtml would break identity-based registries
      // (e.g. <Match> sentinels keyed in a WeakMap that <Switch> looks up).
      // SafeHtml is immutable, so sharing the instance is safe.
      return withSSRKey(result instanceof SafeHtml ? result : new SafeHtml(String(result)), rawKey);
    }
    if (result instanceof SafeHtml) return result as unknown as string;
    return new SafeHtml(String(result)) as unknown as string;
  }

  // Build attribute string.
  let attrStr = "";
  let hasEvents = false;
  let hasProactiveProps = false;
  let boundContent: string | undefined;
  let boundSelected: string[] | undefined;
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (key === "children") continue;
      const binding = boundProp(tag, key, value);
      if (binding !== null) {
        const bound = renderBoundSSR(tag, binding.attribute, binding.box, props, escapeAttr);
        attrStr += bound.attr;
        boundContent = bound.content ?? boundContent;
        boundSelected = bound.selected ?? boundSelected;
        // The marker is how hydration finds the element to bind.
        hasProactiveProps = true;
        continue;
      }
      if (key === "key") {
        // Emit the key as data-fast-key, the documented marker for a keyed row
        // (<For> reads its row boundary instead). (`key` itself is not a real
        // HTML attribute and is never serialized as-is.) The compiler wraps
        // reactive keys (e.g. key={item.id}) in compute(), so unwrap to the
        // current value before serializing.
        const keyVal = isReactive(value) ? deepResolveReactive(value).value : value;
        if (keyVal !== null && keyVal !== undefined) {
          attrStr += ` data-fast-key="${escapeAttr(String(keyVal))}"`;
        }
        continue;
      }

      let val = value;
      if (isReactive(value)) {
        hasProactiveProps = true;
        // Fully unwrap — a reactive prop forwarded through a component nests
        // (compute(() => compute(...))); a single unwrap would leave an object.
        val = deepResolveReactive(value).value;
      }

      // Skip event handlers and data-active (client-only).
      if (key.startsWith("on") && typeof value === "function") {
        hasEvents = true;
        continue;
      }
      if (key === "data-active") continue;

      if (key === "className") {
        attrStr += ` class="${escapeAttr(String(val))}"`;
      } else if (key === "style" && typeof val === "object" && val !== null) {
        const styleStr = Object.entries(val as Record<string, unknown>)
          .map(([k, v]) => `${camelToKebab(k)}:${v}`)
          .join(";");
        attrStr += ` style="${escapeAttr(styleStr)}"`;
      } else if (key === "style" && typeof val === "string") {
        // String style — sanitise and emit as-is; no camelCase conversion.
        attrStr += ` style="${escapeAttr(val)}"`;
      } else {
        attrStr += ` ${key}="${escapeAttr(String(val))}"`;
      }
    }
  }

  // Add event/prop marker so hydration can find this element and attach handlers.
  if (hasEvents || hasProactiveProps) {
    const eventId = _nextEventId();
    attrStr += ` data-fast-ev="${eventId}"`;
  }

  // Build child HTML string.
  let childHtml = "";
  let hasReactive = false;
  const flat = (children as unknown[]).flat(Infinity) as Child[];

  for (const child of flat) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof SafeHtml) {
      // Result of a nested h() call in SSR mode — already serialized HTML.
      childHtml += child.html;
    } else if (isReactive(child)) {
      hasReactive = true;
      const flat = flattenReactive(child);
      const id = _nextSSRId(flat);
      const val = flat.value;
      if (val instanceof SafeHtml) {
        // JSX conditional wrapped in compute() — already-serialized HTML.
        childHtml += `<!--fast:${id}-->${val.html}<!--/fast-->`;
      } else if (val === false || val === null || val === undefined) {
        // Falsy conditional — empty marker pair for hydration.
        childHtml += `<!--fast:${id}--><!--/fast-->`;
      } else if (Array.isArray(val)) {
        // Array of JSX elements (e.g., items.map() wrapped in compute).
        const arrHtml = (val as unknown[])
          .flat(Infinity)
          .map((item) => {
            if (item instanceof SafeHtml) return (item as SafeHtml).html;
            if (item === null || item === undefined || item === false) return "";
            return escapeHtml(stringify(item));
          })
          .join("");
        childHtml += `<!--fast:${id}-->${arrHtml}<!--/fast-->`;
      } else {
        childHtml += `<!--fast:${id}-->${escapeHtml(stringify(val))}<!--/fast-->`;
      }
    } else if (typeof child === "string" || typeof child === "number") {
      // Raw text content — must be HTML-escaped.
      childHtml += escapeHtml(String(child));
    } else {
      childHtml += String(child);
    }
  }

  if (boundContent !== undefined) childHtml = escapeHtml(boundContent);
  if (boundSelected !== undefined) childHtml = markSelectedOptions(childHtml, boundSelected);

  // Assign a data-fast-id if this element contains reactive children.
  if (hasReactive) {
    attrStr += ' data-fast-hydratable="true"';
  }

  const html = VOID_TAGS.has(tag)
    ? new SafeHtml(`<${tag}${attrStr}>`)
    : new SafeHtml(`<${tag}${attrStr}>${childHtml}</${tag}>`);
  if (props?.key === undefined) return html as unknown as string;
  return withSSRKey(html, isReactive(props.key) ? deepResolveReactive(props.key).value : props.key);
}

type Props = Record<string, unknown> | null;
// Component functions may declare any specific props shape — using `any` here
// intentionally to allow narrow component signatures at call sites.
// oxlint-disable-next-line typescript/no-explicit-any -- Intentional to support generic component signatures
export type FastComponent<T = any> = (props: T) => Node;
export type Tag = string | FastComponent;

// h(tag, props, ...children) — the Fast JSX factory.
//
// - String tag → creates a real DOM element (HTMLElement).
// - Function tag → calls the component function ONCE with its props and
//   returns whatever DOM node the component produces. Components are
//   deliberately non-reactive at the component level; reactivity lives
//   inside signal subscriptions within the produced DOM.
const SVG_NS = "http://www.w3.org/2000/svg";

// h() builds children before their parent, so a shape cannot inherit the SVG
// namespace from an enclosing <svg>: it is chosen by tag name. Tags that also
// exist in HTML (a, title, style, script) stay HTML.
const SVG_TAGS = new Set([
  "svg",
  "path",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "rect",
  "g",
  "defs",
  "use",
  "symbol",
  "clipPath",
  "mask",
  "pattern",
  "linearGradient",
  "radialGradient",
  "stop",
  "text",
  "tspan",
  "foreignObject",
]);

// An SVG element's className is a read-only SVGAnimatedString.
function setClassName(el: Element, isSvg: boolean, value: string): void {
  if (isSvg) el.setAttribute("class", value);
  else (el as HTMLElement).className = value;
}

export function h(tag: Tag, props: Props, ...children: Child[]): Node {
  // In SSR string mode, delegate to the string builder instead of DOM APIs.
  if (_ssrStringMode) return _hSSR(tag, props, children) as unknown as Node;

  if (isHydrating) {
    // Marker-based hydration: we DON'T walk the DOM here. Instead we
    // re-run the component tree to collect event handlers and reactive
    // subscriptions mapped to deterministic IDs. hydrateApp() later
    // queries the DOM for [data-fast-ev] and attaches them.

    if (typeof tag === "function") {
      const flat = (children as unknown[]).flat(Infinity) as Child[];
      const childProp = flat.length === 1 ? flat[0] : flat;
      const result = tag({ ...(props ?? {}), children: childProp });
      // <For> keys adopted server rows by what the client renders, so the key
      // has to reach hydration's placeholder nodes too.
      if (props?.key !== undefined) _nodeKeyMap.set(result, props.key);
      return result;
    }

    // Collect event handlers and reactive props for this element.
    const eventBindings: { eventType: string; handler: EventListener }[] = [];
    const propBindings: { propName: string; value: ReactiveChild }[] = [];
    const binders: ((el: Element) => void)[] = [];
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (key === "children" || key === "key") continue;
        const binding = boundProp(tag, key, value);
        if (binding !== null) {
          binders.push((el) => bindControl(el, binding.attribute, binding.box, props));
        } else if (key.startsWith("on") && key.length > 2 && typeof value === "function") {
          eventBindings.push({
            eventType: normalizeEventName(key),
            handler: value as EventListener,
          });
        } else if (isReactive(value)) {
          propBindings.push({
            propName: key,
            value: value,
          });
        }
      }
    }

    // If this element had events or reactive props, allocate the next ID and store bindings.
    if (eventBindings.length > 0 || propBindings.length > 0 || binders.length > 0) {
      _nextEventId(eventBindings, propBindings, binders);
    }

    // Process children to advance ID counters and collect nested handlers.
    const flat = (children as unknown[]).flat(Infinity) as Child[];
    for (const child of flat) {
      if (child === null || child === undefined || child === false) continue;
      if (isReactive(child)) {
        _nextSSRId(flattenReactive(child));
      }
    }

    // Return a dummy fragment — we don't touch the real DOM during this phase.
    const placeholder = document.createDocumentFragment();
    if (props?.key !== undefined) _nodeKeyMap.set(placeholder, props.key);
    return placeholder;
  }

  if (typeof tag === "function") {
    // Pass children as part of props. Flatten to a single value if exactly one.
    const flat = (children as unknown[]).flat(Infinity) as Child[];
    const childProp = flat.length === 1 ? flat[0] : flat;
    // Dev-only (PRD-46): record the instance so hot replacement can find it.
    // withInstance is the identity function when the flag is off, so this costs
    // one call and nothing else in production.
    const id = componentId(tag);
    const componentProps = { ...(props ?? {}), children: childProp };
    const invoke = (): Node => tag(componentProps);
    // Not while hydrating. This path builds no DOM and returns a fragment the
    // caller discards, so an instance recorded here holds node boundaries that
    // are not in the document. A later swap would replace detached nodes and
    // report success while the screen never changed.
    const result =
      id === undefined || isHydrating
        ? invoke()
        : withInstance(id, invoke, componentSignature(tag), componentProps);
    // Propagate `key` from the call site to the returned node so <For> can
    // retrieve it via _getNodeKey without needing to know the component type.
    if (props?.key !== undefined) _nodeKeyMap.set(result, props.key);
    return result;
  }

  const isSvg = SVG_TAGS.has(tag);
  const el: HTMLElement = isSvg
    ? (document.createElementNS(SVG_NS, tag) as unknown as HTMLElement)
    : document.createElement(tag);

  // Track <a>-specific props for SPA link interception and prefetch.
  let _anchorHref: string | null = null;
  let _anchorDataActive: string | undefined;
  let _anchorPrefetch = false;
  // Bound after children exist: a <select> cannot select options it has not got yet.
  const pendingBindings: BoundProp[] = [];

  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (key === "children") continue;
      if (key === "key") {
        // Framework-level keyed-list identity (<For>) — never a DOM attribute.
        // Must be handled before the reactive-prop branch: the compiler wraps
        // reactive keys (key={item.id}) in compute(), which would otherwise be
        // written as a literal `key` attribute and skip _nodeKeyMap. Store the
        // current value so _getNodeKey returns a stable primitive.
        _nodeKeyMap.set(el, isReactive(value) ? (value as { value: unknown }).value : value);
        continue;
      }

      const binding = boundProp(tag as string, key, value);
      if (key.startsWith("on") && key.length > 2 && typeof value === "function") {
        const eventType = normalizeEventName(key);

        if (LIFECYCLE_EVENTS.has(eventType)) {
          // Lifecycle events (onMount, onUnmount, onRender, onBeforeRender) are
          // registered with the scheduler, never delegated through the DOM.
          if (!isSSR) registerLifecycle(el, eventType as LifecycleType, value as () => void);
        } else if (SYNTHETIC_EVENTS.has(eventType)) {
          // Synthetic events — route to the appropriate registration function.
          if (!isSSR) {
            switch (eventType) {
              case "valuechange":
                registerValueChange(el, value as (v: string) => void);
                break;
              case "debouncedchange":
                // Modifier (delay) is handled by the compiler, which passes it
                // as a numeric prop. At runtime through h() without compiler,
                // default to 300ms.
                registerDebouncedChange(el, value as (v: string) => void, 300);
                break;
              case "debouncedclick":
                registerDebouncedClick(el, value as DebouncedClickValue);
                break;
              case "clickoutside":
                registerClickOutside(el, value as (e: Event) => void);
                break;
              case "visible":
                registerVisible(el, value as (e: IntersectionObserverEntry) => void);
                break;
              case "hidden":
                registerHidden(el, value as (e: IntersectionObserverEntry) => void);
                break;
              case "resize":
                registerResize(el, value as (e: ResizeObserverEntry) => void);
                break;
              case "focuswithin":
                registerFocusWithin(el, value as (e: FocusEvent) => void);
                break;
              case "blurwithin":
                registerBlurWithin(el, value as (e: FocusEvent) => void);
                break;
            }
          }
        } else {
          // All other onX props go through the delegation system.
          if (!isSSR) registerEvent(el, eventType, value as EventListener);
        }
      } else if (binding !== null) {
        validateBinding(tag, binding.attribute, binding.box, props);
        pendingBindings.push(binding);
      } else if (isReactive(value)) {
        // Reactive prop value — apply immediately and re-apply on every signal change.
        // This covers reactive style strings, className, and generic attributes.
        // Unwrap nested reactives (reactive prop forwarded through a component) and
        // subscribe to the INNERMOST signal so updates still fire.
        const { innermost } = deepResolveReactive(value);
        const reactiveVal = innermost ?? (value as ReactiveChild);
        let prevStyleKeys = new Set<string>();

        function applyReactiveProp(v: unknown): void {
          if (key === "className") {
            setClassName(el, isSvg, String(v ?? ""));
          } else if (key === "style") {
            if (typeof v === "string") {
              el.setAttribute("style", v);
              prevStyleKeys.clear();
            } else if (typeof v === "object" && v !== null) {
              // Reconcile style keys: remove old keys not present in new value
              const nextKeys = new Set(Object.keys(v));
              for (const k of prevStyleKeys) {
                if (!nextKeys.has(k)) {
                  // CSSStyleDeclaration supports index access with string keys at runtime;
                  // TypeScript's type does not expose it so we go through setProperty.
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
            (key === "value" && (tag === "input" || tag === "textarea" || tag === "select"))
          ) {
            // Boolean properties and input values must be set as DOM properties,
            // not attributes, to ensure correct UI state and reactivity.
            (el as HTMLElement & Record<string, unknown>)[key] = v;
          } else if (v == null) {
            el.removeAttribute(key);
          } else {
            el.setAttribute(key, String(v));
          }
        }
        applyReactiveProp(reactiveVal.value);
        reactiveVal.subscribe(applyReactiveProp);
      } else if (key === "className") {
        setClassName(el, isSvg, String(value));
      } else if (key === "style" && typeof value === "object" && value !== null) {
        Object.assign(el.style, value);
      } else if (key === "style" && typeof value === "string") {
        // String style — replace the full style attribute in one call.
        el.setAttribute("style", value);
      } else if (tag === "a" && key === "data-active") {
        // Handled by the SPA link handler below — do not set as DOM attribute.
        if (typeof value === "string") _anchorDataActive = value;
      } else if (tag === "a" && key === "prefetch") {
        // Framework-level attribute — triggers chunk prefetch on hover/focus.
        // Do not write to the DOM; it has no meaning as an HTML attribute.
        if (value) _anchorPrefetch = true;
      } else if (
        key === "checked" ||
        key === "disabled" ||
        key === "readonly" ||
        (key === "value" && (tag === "input" || tag === "textarea" || tag === "select"))
      ) {
        // These must be set as DOM properties (not attributes) for correct behaviour.
        (el as HTMLElement & Record<string, unknown>)[key] = value;
      } else {
        el.setAttribute(key, String(value));
        // Track href for <a> SPA interception.
        if (tag === "a" && key === "href" && typeof value === "string") {
          _anchorHref = value;
        }
      }
    }

    // Wire up SPA navigation for same-origin <a> elements.
    if (tag === "a" && !isSSR && _spaLinkHandler !== null && _anchorHref?.startsWith("/")) {
      _spaLinkHandler(el as HTMLAnchorElement, _anchorHref, _anchorDataActive);
    }

    // Wire up chunk prefetching for <a prefetch> elements.
    // pointerenter / focus are early-intent signals — by click time the chunk
    // is already cached in memory. Set-based deduplication in triggerPrefetch
    // ensures no duplicate network requests across multiple hover/focus events.
    if (tag === "a" && !isSSR && _anchorPrefetch && _anchorHref !== null) {
      const hrefToFetch = _anchorHref;
      function _doPrefetch(): void {
        if (_prefetchHandler !== null) _prefetchHandler(hrefToFetch);
      }
      el.addEventListener("pointerenter", _doPrefetch);
      el.addEventListener("focus", _doPrefetch);
    }
  }

  for (const child of (children as unknown[]).flat(Infinity) as Child[]) {
    appendChildNode(el, child);
  }

  for (const { attribute, box } of pendingBindings) bindControl(el, attribute, box, props);

  return el;
}

// Insert a reactive value (which may be a Node, array, or primitive) into the
// DOM before `ref`. Collects inserted nodes into `out` for later removal.
function insertReactiveContent(
  parent: Node,
  ref: Node | null,
  val: unknown,
  out: ChildNode[],
): void {
  if (val === null || val === undefined || val === false) return;
  if (Array.isArray(val)) {
    for (const item of (val as unknown[]).flat(Infinity)) {
      insertReactiveContent(parent, ref, item, out);
    }
    return;
  }
  const node: ChildNode =
    val instanceof Node ? (val as ChildNode) : document.createTextNode(stringify(val));
  parent.insertBefore(node, ref);
  out.push(node);
}

function appendChildNode(parent: HTMLElement | DocumentFragment, child: Child): void {
  // Skip falsy non-zero values — mirrors React's convention
  if (child === null || child === undefined || child === false) return;

  if (typeof child === "string" || typeof child === "number") {
    parent.appendChild(document.createTextNode(String(child)));
    return;
  }

  if (child instanceof Node) {
    parent.appendChild(child);
    return;
  }

  if (isReactive(child)) {
    const source = flattenReactive(child);
    // Reactive child — may produce a primitive (string/number) for simple
    // interpolations, or a DOM Node / array of Nodes when the compiler wraps
    // JSX conditionals in compute(). Use a comment anchor as a stable
    // reference point so we can swap between text, Nodes, and empty output.
    const anchor = document.createComment("");
    parent.appendChild(anchor);

    let currentNodes: ChildNode[] = [];

    function apply(val: unknown): void {
      for (const n of currentNodes) n.parentNode?.removeChild(n);
      currentNodes = [];
      if (val === null || val === undefined || val === false) return;
      const p = anchor.parentNode;
      if (!p) return;
      const ref = anchor.nextSibling;
      insertReactiveContent(p, ref, val, currentNodes);
    }

    apply(source.value);

    const parentEl = parent instanceof Element ? parent : null;
    source.subscribe(makeGuardedUpdate(parentEl, () => apply(source.value)));
    return;
  }

  if (Array.isArray(child)) {
    for (const item of (child as unknown[]).flat(Infinity)) appendChildNode(parent, item as Child);
  }
}

// Fragment renders its children into a DocumentFragment with no wrapper element.
// Used by JSX's <></> shorthand and by the jsx-runtime for fragment support.
export function Fragment({ children }: { children?: Child | Child[] }): DocumentFragment {
  if (_ssrStringMode) {
    const items = Array.isArray(children) ? children : [children];
    const html = items
      .map((c) => {
        if (c == null || c === false) return "";
        if (c instanceof SafeHtml) return c.html;
        if (typeof c === "string" || typeof c === "number") return escapeHtml(String(c));
        return String(c); // fallback
      })
      .join("");
    return new SafeHtml(html) as unknown as DocumentFragment;
  }

  const frag = document.createDocumentFragment();
  const items = Array.isArray(children) ? children : [children];
  for (const child of items) appendChildNode(frag, child as Child);
  return frag;
}
