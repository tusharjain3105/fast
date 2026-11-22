import { componentId, componentSignature, withInstance } from "../hmr/registry";
import { getCleanupScope, onScopeDispose } from "../reactivity/cleanup";
import { compute } from "../reactivity/compute";
import {
  _forgetSSRValue,
  _nextEventId,
  _nextSSRId,
  _ssrStringMode,
  isHydrating,
  isSSR,
} from "../reactivity/env";
import { fieldNameOf } from "../reactivity/form-post";
import {
  _ensureActiveLinkUpdater,
  _hasLink,
  _hintOldDataActive,
  _markLink,
  _serverActiveClass,
  _setActiveClass,
  _setAuthoredAriaCurrent,
  _ssrLinkEmitted,
} from "./active-link";
import { bindControl, type BoundProp, boundProp, renderBoundSSR, validateBinding } from "./binding";
import { escapeAttr, escapeHtml } from "./escape";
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
import {
  _checkInnerHtml,
  _hasRenderedChildren,
  _trustedHtmlText,
  _trustedHtmlWritten,
  TRUSTED_HTML_ATTRIBUTE,
} from "./trusted-html";

// ---------------------------------------------------------------------------
// SPA link interceptor hook — registered by layout-outlet.ts on module load.
// h() calls this for same-origin <a> elements to wire up SPA navigation.
// ---------------------------------------------------------------------------
type SpaLinkHandler = (el: HTMLAnchorElement, href: string) => void;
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

// Hydration returns an empty placeholder for every h() call. A placeholder that
// outlives hydration (a component's children, held by a branch the server did not
// render) would insert nothing, so each one remembers how to build itself (PRD-118).
const _placeholderBuilds = new WeakMap<Node, () => Node>();

/** The node to insert for `node`: a hydration placeholder is built fresh, anything else is itself. */
export function _freshNode(node: Node): Node {
  if (isHydrating || node.nodeType !== 11 || node.firstChild !== null) return node;
  const build = _placeholderBuilds.get(node);
  return build === undefined ? node : build();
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

export { escapeAttr, escapeHtml };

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

// Set by ssrAttribute and ssrChild for the caller to read straight after the
// call. A module flag instead of a returned pair keeps the per-element path free
// of allocations. Each call assigns it last, after any nested render a reactive
// value may run, so a nested element never leaks its flag into its parent.
let _ssrFlag = false;

// One attribute in string mode. Sets _ssrFlag when the element needs a
// data-fast-ev marker: an event handler, or a reactive value hydration must
// re-subscribe.
// What the HTML tokenizer reads as one attribute name. Anything else written into
// the markup as given could close the tag or add attributes of its own, and the
// browser's setAttribute throws on it. The server and the client both leave it out.
const ATTRIBUTE_NAME = /^[^\s"'>/=\u0000-\u001f\u007f-\u009f]+$/;
// Each distinct name is tested once. Bounded: past the limit a name is just tested.
const nameVerdicts = new Map<string, boolean>();
const NAME_CACHE_LIMIT = 1000;
const warnedNames = new Set<string>();
const WARNED_LIMIT = 100;

function refusedName(key: string): boolean {
  let refused = nameVerdicts.get(key);
  if (refused === undefined) {
    refused = !ATTRIBUTE_NAME.test(key);
    if (nameVerdicts.size < NAME_CACHE_LIMIT) nameVerdicts.set(key, refused);
  }
  if (
    refused &&
    warnedNames.size < WARNED_LIMIT &&
    !warnedNames.has(key) &&
    process.env.NODE_ENV !== "production"
  ) {
    warnedNames.add(key);
    console.warn(
      `[fast] ${JSON.stringify(key)} is not a valid attribute name, so Fast left it out.`,
    );
  }
  return refused;
}

// HTML boolean attributes: their presence is the value, so `disabled="false"` disables.
export const _BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set([
  "allowfullscreen",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disabled",
  "formnovalidate",
  "hidden",
  "inert",
  "ismap",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
]);

function ssrAttribute(key: string, value: unknown): string {
  if (refusedName(key)) {
    _ssrFlag = false;
    return "";
  }
  let val = value;
  let reactive = false;
  if (isReactive(value)) {
    // Fully unwrap: a reactive prop forwarded through a component nests
    // (compute(() => compute(...))); a single unwrap would leave an object.
    val = deepResolveReactive(value).value;
    reactive = true;
  }

  // Event handlers are client-only.
  if (typeof value === "function" && key.startsWith("on")) {
    _ssrFlag = true;
    return "";
  }
  _ssrFlag = reactive;
  if ((val === null || val === undefined) && omitsNullish(key)) return "";
  if (isAbsentHandler(key, val)) return "";
  if (_BOOLEAN_ATTRIBUTES.has(key.toLowerCase())) {
    // A forwarded optional prop (disabled={props.disabled}) with none given is off, as the
    // client's `el.disabled = undefined` is.
    if (val === null || val === undefined || val === false) return "";
    if (val === true) return ` ${key}`;
  }

  if (key === "className") return ` class="${escapeAttr(String(val))}"`;
  if (key === "style") {
    if (typeof val === "object" && val !== null) {
      let styleStr = "";
      let first = true;
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        styleStr += `${first ? "" : ";"}${camelToKebab(k)}:${v}`;
        first = false;
      }
      return ` style="${escapeAttr(styleStr)}"`;
    }
    // String style: emitted as written, no camelCase conversion.
    if (typeof val === "string") return ` style="${escapeAttr(val)}"`;
  }
  return ` ${key}="${escapeAttr(String(val))}"`;
}

// data-* and aria-* with no value are left out, as a reactive one is removed on the client.
function omitsNullish(key: string): boolean {
  return key.startsWith("data-") || key.startsWith("aria-");
}

// A forwarded optional handler (onClick={props.onClick}) with none given. Written out it
// would be an inline handler, onclick="undefined", which the CSP refuses on every event.
function isAbsentHandler(key: string, value: unknown): boolean {
  return key.startsWith("on") && key.length > 2 && (value == null || value === false);
}

function ssrReactiveChild(child: ReactiveChild): string {
  const flat = flattenReactive(child);
  const id = _nextSSRId(flat);
  const val = flat.value;
  // Hydration adopts a conditional's branch or a list's rows from the DOM, never
  // from the state, so a second copy of their HTML would only cost bytes.
  if (carriesMarkup(val)) _forgetSSRValue(id);
  // JSX conditional wrapped in compute(): already-serialized HTML.
  if (val instanceof SafeHtml) return `<!--fast:${id}-->${val.html}<!--/fast-->`;
  // Falsy conditional: an empty marker pair for hydration.
  if (val === false || val === null || val === undefined) return `<!--fast:${id}--><!--/fast-->`;
  if (Array.isArray(val)) {
    // Array of JSX elements (e.g., items.map() wrapped in compute).
    const arrHtml = (val as unknown[])
      .flat(Infinity)
      .map((item) => {
        if (item instanceof SafeHtml) return (item as SafeHtml).html;
        if (item === null || item === undefined || item === false) return "";
        return escapeHtml(stringify(item));
      })
      .join("");
    return `<!--fast:${id}-->${arrHtml}<!--/fast-->`;
  }
  return `<!--fast:${id}-->${escapeHtml(stringify(val))}<!--/fast-->`;
}

function carriesMarkup(value: unknown): boolean {
  if (value instanceof SafeHtml) return true;
  return Array.isArray(value) && value.some(carriesMarkup);
}

// One child in string mode, arrays walked depth first as flat(Infinity) would.
// Sets _ssrFlag when the child, or anything in it, is reactive.
function ssrChild(child: unknown): string {
  if (child === null || child === undefined || child === false) {
    _ssrFlag = false;
    return "";
  }
  if (child instanceof SafeHtml) {
    _ssrFlag = false;
    return child.html;
  }
  if (typeof child === "string") {
    _ssrFlag = false;
    return escapeHtml(child);
  }
  if (typeof child === "number") {
    _ssrFlag = false;
    return escapeHtml(String(child));
  }
  if (Array.isArray(child)) {
    let html = "";
    let reactive = false;
    for (let i = 0; i < child.length; i++) {
      html += ssrChild(child[i]);
      if (_ssrFlag) reactive = true;
    }
    _ssrFlag = reactive;
    return html;
  }
  if (isReactive(child)) {
    const html = ssrReactiveChild(child);
    _ssrFlag = true;
    return html;
  }
  _ssrFlag = false;
  // Any other value (an Error, an object with toString) is text. Only SafeHtml,
  // which a render produced, is markup.
  return escapeHtml(String(child));
}

// Children arrive as h()'s own rest array, so it is only copied when a child is
// itself an array that needs flattening.
function flatChildren(children: Child[]): Child[] {
  for (let i = 0; i < children.length; i++) {
    if (Array.isArray(children[i])) return (children as unknown[]).flat(Infinity) as Child[];
  }
  return children;
}

// Set on the server (ssr/inline-sources.ts): the attribute that puts a <script src>
// the app wrote under the page's CSP, or "" when its URL is not trusted. Kept out
// of this module so it needs nothing from Node.
let scriptTrust: ((src: string) => string) | null = null;

/** Installs the CSP trust decision for JSX `<script src>`; null removes it. Internal. */
export function _setScriptTrust(decide: ((src: string) => string) | null): void {
  scriptTrust = decide;
}

// How many marks scriptTrust has handed out in this process. A render during which it did not
// change rendered none, so the server need not search its markup for them (PRD-153).
let trustMarks = 0;

/** The count of `<script src>` marks rendered so far. Internal. */
export function _scriptTrustMarks(): number {
  return trustMarks;
}

function scriptTrustAttribute(props: Props): string {
  if (scriptTrust === null || props === null || props === undefined) return "";
  if (props.nonce !== undefined) return "";
  // The browser keeps the first of duplicate attributes, whatever their case, so a
  // second spelling of src could load another URL under this mark.
  const spellings = Object.keys(props).filter((key) => Object.is(key.toLowerCase(), "src"));
  if (spellings.length !== 1 || !Object.is(spellings[0], "src")) return "";
  const src = isReactive(props.src) ? deepResolveReactive(props.src).value : props.src;
  if (src === null || src === undefined) return "";
  const mark = scriptTrust(String(src));
  if (mark !== "") trustMarks++;
  return mark;
}

// Build an HTML string from tag + props + children in SSR string mode.
// Returns a string cast as Node to satisfy TypeScript call sites.
function _hSSR(tag: Tag, props: Props, children: Child[]): string {
  if (typeof tag === "function") {
    // Component path — call once, children already processed by outer h() calls.
    const flat = flatChildren(children);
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

  if (tag === "a") _ssrLinkEmitted();

  // Build attribute string.
  let attrStr = "";
  let needsMarker = false;
  let boundContent: string | undefined;
  let boundSelected: string[] | undefined;
  let innerHtml: string | undefined;
  if (props) {
    for (const key of Object.keys(props)) {
      if (key === "children") continue;
      const value = props[key];
      if (key === "innerHTML") {
        if (value === null || value === undefined) continue;
        if (!takesInnerHtml(tag, props, children)) continue;
        const reactive = isReactive(value);
        innerHtml = _trustedHtmlText(reactive ? deepResolveReactive(value).value : value, tag);
        attrStr += ` ${TRUSTED_HTML_ATTRIBUTE}`;
        // Hydration binds a reactive value to the element it finds by this marker.
        if (reactive) needsMarker = true;
        continue;
      }
      // boundProp is null for every key but bind:value and bind:checked.
      const binding = key.startsWith("bind:") ? boundProp(tag, key, value) : null;
      if (binding !== null) {
        const bound = renderBoundSSR(tag, binding.attribute, binding.box, props, escapeAttr);
        attrStr += bound.attr;
        // PRD-49: a field of a form with an action posts under its name without JavaScript.
        const fieldName = props.name === undefined ? fieldNameOf(binding.box) : null;
        if (fieldName !== null) attrStr += ` name="${escapeAttr(fieldName)}"`;
        boundContent = bound.content ?? boundContent;
        boundSelected = bound.selected ?? boundSelected;
        // The marker is how hydration finds the element to bind.
        needsMarker = true;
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
      if (key === "activeClass" && tag === "a") {
        // Never an attribute; the marker tells hydration which link owns the class.
        needsMarker = true;
        continue;
      }
      attrStr += ssrAttribute(key, value);
      if (_ssrFlag) needsMarker = true;
    }
  }

  // Add event/prop marker so hydration can find this element and attach handlers.
  if (needsMarker) attrStr += ` data-fast-ev="${_nextEventId()}"`;
  if (tag === "script") attrStr += scriptTrustAttribute(props);

  // Build child HTML string.
  let childHtml = innerHtml ?? "";
  let hasReactive = false;
  for (let i = 0; innerHtml === undefined && i < children.length; i++) {
    childHtml += ssrChild(children[i]);
    if (_ssrFlag) hasReactive = true;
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

/**
 * An intrinsic element the compiler's SSR target split into static and dynamic
 * parts (@fast/compiler, ssr-templates.ts).
 *
 * `open` holds the static markup around the dynamic attributes: open[0] starts
 * with `<tag`, and open[i + 1] follows dynamic attribute i. `kids` does the
 * same for the children, kids[0] following the opening tag's `>`.
 */
export interface SSRTemplate {
  open: string[];
  names: string[];
  kids: string[];
  close: string;
  /** Set on first render: whether the static markup holds an `<a`. */
  links?: boolean;
}

/**
 * Renders a compiled element in string mode, byte-identical to _hSSR for the
 * same tag, props and children. `values` holds the dynamic attribute values,
 * then the dynamic children, which the caller evaluated in source order, as
 * jsx() would have evaluated its props.
 */
export function _hSSRTemplate(template: SSRTemplate, values: unknown[]): Node {
  const { open, names, kids } = template;
  template.links ??= _hasLink(open.join("") + kids.join(""));
  if (template.links) _ssrLinkEmitted();
  const attrCount = names.length;
  let attrStr = open[0] as string;
  let needsMarker = false;
  let innerHtml: string | undefined;
  for (let i = 0; i < attrCount; i++) {
    const name = names[i] as string;
    if (name === "innerHTML") {
      innerHtml = templateInnerHtml(template, values, values[i]);
      if (innerHtml !== undefined) attrStr += ` ${TRUSTED_HTML_ATTRIBUTE}`;
      if (innerHtml !== undefined && isReactive(values[i])) needsMarker = true;
    } else {
      attrStr += ssrAttribute(name, values[i]);
      if (_ssrFlag) needsMarker = true;
    }
    attrStr += open[i + 1] as string;
  }
  if (needsMarker) attrStr += ` data-fast-ev="${_nextEventId()}"`;
  if (innerHtml !== undefined) {
    return new SafeHtml(attrStr + ">" + innerHtml + template.close) as unknown as Node;
  }

  let childHtml = kids[0] as string;
  let hasReactive = false;
  for (let i = 1; i < kids.length; i++) {
    childHtml += ssrChild(values[attrCount + i - 1]);
    if (_ssrFlag) hasReactive = true;
    childHtml += kids[i] as string;
  }
  if (hasReactive) attrStr += ' data-fast-hydratable="true"';
  return new SafeHtml(attrStr + ">" + childHtml + template.close) as unknown as Node;
}

// An element takes innerHTML unless it has children, is void or is bound (dev
// errors; see _checkInnerHtml for production).
function takesInnerHtml(tag: string, props: Record<string, unknown>, children: Child[]): boolean {
  const hasBinding = Object.keys(props).some((key) => key.startsWith("bind:"));
  return _checkInnerHtml(tag, _hasRenderedChildren(children), VOID_TAGS.has(tag), hasBinding);
}

// The compiler compiles innerHTML only on an element with no children, but a
// template is checked as h() checks the element, so both render the same.
function templateInnerHtml(
  template: SSRTemplate,
  values: unknown[],
  value: unknown,
): string | undefined {
  if (value === null || value === undefined) return undefined;
  const tag = (template.open[0] as string).slice(1);
  const { kids } = template;
  const hasChildren =
    kids.join("") !== "" || _hasRenderedChildren(values.slice(template.names.length));
  if (!_checkInnerHtml(tag, hasChildren, VOID_TAGS.has(tag))) return undefined;
  return _trustedHtmlText(isReactive(value) ? deepResolveReactive(value).value : value, tag);
}

// The compiler's per-element renderers (ssr-templates.ts) concatenate an
// element's markup in one expression when every value is plain, which is what
// _hSSRTemplate would produce with no marker. These return null for anything
// that could be reactive or need a marker, and the renderer then hands the same
// values to _hSSRTemplate. They read nothing but the value, so the fallback
// renders exactly what it would have.

/** A dynamic attribute value, for an attribute name ssrAttribute treats as plain. */
export function _ssrAttrText(value: unknown): string | null {
  if (typeof value === "string") return escapeAttr(value);
  // Nullish may leave the attribute out, which only ssrAttribute can do.
  if (value === null || value === undefined) return null;
  // A number's text has no & and no quote.
  if (typeof value === "number") return `${value}`;
  // A boolean attribute may be left out, which only ssrAttribute can do.
  if (typeof value === "boolean") return null;
  if (typeof value === "object" ? value !== null : typeof value === "function") return null;
  return escapeAttr(String(value));
}

/** A dynamic child, as ssrChild renders it when nothing in it is reactive. */
export function _ssrChildText(child: unknown): string | null {
  if (typeof child === "string") return escapeHtml(child);
  if (typeof child === "object") {
    if (child === null) return "";
    if (child instanceof SafeHtml) return child.html;
    if (!Array.isArray(child)) return null;
    let html = "";
    for (let i = 0; i < child.length; i++) {
      const part = _ssrChildText(child[i]);
      if (part === null) return null;
      html += part;
    }
    return html;
  }
  if (typeof child === "function") return null;
  if (child === undefined || child === false) return "";
  return escapeHtml(String(child));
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

function classPart(value: unknown): string {
  const resolved = deepResolveReactive(value).value;
  if (resolved === null || resolved === undefined || resolved === false) return "";
  return String(resolved);
}

function joinClassParts(classValue: unknown, classNameValue: unknown): string {
  const first = classPart(classValue);
  const second = classPart(classNameValue);
  if (first === "") return second;
  if (second === "") return first;
  return `${first} ${second}`;
}

// class and className on one element become a single className, class first, so
// every render path (client, string mode, hydration) writes one class list.
function mergeClassProps(props: Record<string, unknown>): Record<string, unknown> {
  const { class: classValue, className: classNameValue, ...rest } = props;
  rest.className =
    isReactive(classValue) || isReactive(classNameValue)
      ? compute(() => joinClassParts(classValue, classNameValue))
      : joinClassParts(classValue, classNameValue);
  return rest;
}

export function h(tag: Tag, props: Props, ...children: Child[]): Node {
  if (typeof tag === "string" && props !== null && "class" in props && "className" in props) {
    props = mergeClassProps(props);
  }
  if (tag === "a" && props !== null) {
    _hintOldDataActive(props);
    if (_ssrStringMode && "activeClass" in props) props = _serverActiveClass(props);
  }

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
      if (result instanceof Node) _placeholderBuilds.set(result, () => h(tag, props, ...children));
      return result;
    }

    // Collect event handlers and reactive props for this element, with the
    // cleanup scope they are attached into once the run ends (PRD-141).
    const cleanup = getCleanupScope();
    const eventBindings: { eventType: string; handler: EventListener }[] = [];
    const propBindings: { propName: string; value: ReactiveChild }[] = [];
    const binders: ((el: Element) => void)[] = [];
    let ownsContent = false;
    if (props) {
      for (const [key, value] of Object.entries(props)) {
        if (key === "children" || key === "key") continue;
        if (refusedName(key)) continue;
        if (key === "innerHTML") {
          if (value === null || value === undefined) continue;
          if (!takesInnerHtml(tag, props, children)) continue;
          ownsContent = true;
          // The server's content is adopted as it is: a static value has nothing to bind.
          if (isReactive(value)) binders.push((el) => _bindInnerHtml(el, tag, value, true));
          else _trustedHtmlText(value, tag);
          continue;
        }
        if (key === "activeClass" && tag === "a") {
          binders.push((el) => _setActiveClass(el, value));
          continue;
        }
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
      _nextEventId(eventBindings, propBindings, binders, cleanup);
    }

    // Process children to advance ID counters and collect nested handlers. The
    // server rendered none beside innerHTML, so they number nothing.
    const flat = ownsContent ? [] : ((children as unknown[]).flat(Infinity) as Child[]);
    for (const child of flat) {
      if (child === null || child === undefined || child === false) continue;
      if (isReactive(child)) {
        _nextSSRId(flattenReactive(child), cleanup);
      }
    }

    // Return a dummy fragment — we don't touch the real DOM during this phase.
    const placeholder = document.createDocumentFragment();
    if (props?.key !== undefined) _nodeKeyMap.set(placeholder, props.key);
    _placeholderBuilds.set(placeholder, () => h(tag, props, ...children));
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
  let _anchorPrefetch = false;
  // Bound after children exist: a <select> cannot select options it has not got yet.
  const pendingBindings: BoundProp[] = [];
  let ownsContent = false;

  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (key === "children") continue;
      // As the server does: a name setAttribute would throw on is left out.
      if (refusedName(key)) continue;
      if (key === "innerHTML") {
        if (value === null || value === undefined) continue;
        if (!takesInnerHtml(tag, props, children)) continue;
        ownsContent = true;
        el.setAttribute(TRUSTED_HTML_ATTRIBUTE, "");
        _trustedHtmlWritten();
        _bindInnerHtml(el, tag, value, false);
        continue;
      }
      if (key === "key") {
        // Framework-level keyed-list identity (<For>) — never a DOM attribute.
        // Must be handled before the reactive-prop branch: the compiler wraps
        // reactive keys (key={item.id}) in compute(), which would otherwise be
        // written as a literal `key` attribute and skip _nodeKeyMap. Store the
        // current value so _getNodeKey returns a stable primitive.
        _nodeKeyMap.set(el, isReactive(value) ? (value as { value: unknown }).value : value);
        continue;
      }

      if (tag === "a" && key === "activeClass") {
        if (!isSSR) _setActiveClass(el, value);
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
        const fieldName = props.name === undefined ? fieldNameOf(binding.box) : null;
        if (fieldName !== null) el.setAttribute("name", fieldName);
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
        // A new class list or href may change what the link's active marks should be.
        const isLinkProp = tag === "a" && !isSSR && (key === "className" || key === "href");
        applyReactiveProp(reactiveVal.value);
        // The innermost signal may outlive this element: unsubscribe when the
        // part of the page it renders in goes (PRD-141).
        onScopeDispose(
          reactiveVal.subscribe(
            isLinkProp
              ? (v: unknown) => {
                  applyReactiveProp(v);
                  _markLink(el as unknown as HTMLAnchorElement);
                }
              : applyReactiveProp,
          ),
        );
      } else if (key === "className") {
        setClassName(el, isSvg, String(value));
      } else if (key === "style" && typeof value === "object" && value !== null) {
        Object.assign(el.style, value);
      } else if (key === "style" && typeof value === "string") {
        // String style — replace the full style attribute in one call.
        el.setAttribute("style", value);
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
      } else if ((value === null || value === undefined) && omitsNullish(key)) {
        continue;
      } else if (isAbsentHandler(key, value)) {
        continue;
      } else {
        el.setAttribute(key, String(value));
        // Track href for <a> SPA interception.
        if (tag === "a" && key === "href" && typeof value === "string") {
          _anchorHref = value;
        }
      }
    }

    if (tag === "a" && !isSSR) {
      if ("aria-current" in props) _setAuthoredAriaCurrent(el);
      _ensureActiveLinkUpdater();
      _markLink(el as unknown as HTMLAnchorElement);
    }

    // Wire up SPA navigation for same-origin <a> elements.
    if (tag === "a" && !isSSR && _spaLinkHandler !== null && _anchorHref?.startsWith("/")) {
      _spaLinkHandler(el as HTMLAnchorElement, _anchorHref);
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

  for (const child of ownsContent ? [] : ((children as unknown[]).flat(Infinity) as Child[])) {
    appendChildNode(el, child);
  }

  for (const { attribute, box } of pendingBindings) bindControl(el, attribute, box, props);

  return el;
}

/**
 * Gives `el` the content of an innerHTML value, or, when `adopt` is set, keeps
 * the server's. A reactive value replaces it on change, one write per new
 * string, through onBeforeRender and onRender. Internal.
 */
export function _bindInnerHtml(el: Element, tag: string, value: unknown, adopt: boolean): void {
  if (!isReactive(value)) {
    if (!adopt) el.innerHTML = _trustedHtmlText(value, tag);
    return;
  }
  const source = flattenReactive(value);
  const current = (): string => _trustedHtmlText(deepResolveReactive(source).value, tag);
  // Adopting never writes, so the server's nodes keep their identity; reading
  // still refuses a plain string in dev.
  let written = current();
  if (!adopt) el.innerHTML = written;
  function apply(): void {
    const html = current();
    if (Object.is(html, written)) return;
    written = html;
    el.innerHTML = html;
  }
  onScopeDispose(source.subscribe(makeGuardedUpdate(el, apply)));
}

// A reactive value rendered as one text node: neither markup nor nothing.
function isTextValue(val: unknown): boolean {
  return val !== null && val !== undefined && val !== false && typeof val !== "object";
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
    val instanceof Node ? (_freshNode(val) as ChildNode) : document.createTextNode(stringify(val));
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
    parent.appendChild(_freshNode(child));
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
    // The text node Fast made for a primitive value: the only kind edited in place. A Text
    // node the app returned as the value is the app's.
    let owned: Text | null = null;

    function apply(val: unknown): void {
      if (owned !== null && isTextValue(val)) {
        owned.data = stringify(val);
        return;
      }
      for (const n of currentNodes) n.parentNode?.removeChild(n);
      currentNodes = [];
      owned = null;
      if (val === null || val === undefined || val === false) return;
      const p = anchor.parentNode;
      if (!p) return;
      const ref = anchor.nextSibling;
      insertReactiveContent(p, ref, val, currentNodes);
      const made = currentNodes[0];
      if (isTextValue(val) && made instanceof Text) owned = made;
    }

    apply(source.value);

    const parentEl = parent instanceof Element ? parent : null;
    onScopeDispose(source.subscribe(makeGuardedUpdate(parentEl, () => apply(source.value))));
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
        // Anything that is not rendered markup is text, as in ssrChild.
        return escapeHtml(String(c));
      })
      .join("");
    return new SafeHtml(html) as unknown as DocumentFragment;
  }

  const frag = document.createDocumentFragment();
  const items = Array.isArray(children) ? children : [children];
  for (const child of items) appendChildNode(frag, child as Child);
  return frag;
}
