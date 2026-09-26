import { _nextControlFlowId, _ssrStringMode, isHydrating, isSSR } from "../reactivity/env";
import { fireMountLifecycles, fireUnmountLifecycles } from "./events";
import { _getNodeKey, escapeHtml, flattenReactive, SafeHtml } from "./h";

// ---------------------------------------------------------------------------
// Reactive duck-type — matches both State<T> and Computed<T>.
// Avoids importing those modules to prevent circular dependency chains.
// ---------------------------------------------------------------------------

interface Reactive<T> {
  readonly value: T;
  subscribe(cb: (v: T) => void): () => void;
}

function isReactive<T>(v: unknown): v is Reactive<T> {
  return (
    v !== null &&
    typeof v === "object" &&
    "value" in v &&
    typeof (v as Record<string, unknown>).subscribe === "function"
  );
}

function readValue<T>(v: Reactive<T> | T): T {
  return isReactive<T>(v) ? v.value : v;
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

// Insert `node` immediately before `ref` (sibling insertion).
function insertBefore(ref: Node, node: Node): void {
  ref.parentNode?.insertBefore(node, ref);
}

// Remove all nodes between `start` and `end` (exclusive) from the DOM.
function clearBetween(start: Comment, end: Comment): void {
  // oxlint-disable-next-line typescript/no-non-null-assertion -- DOM structure guarantee
  const parent = start.parentNode!;
  let node = start.nextSibling;
  while (node && node !== end) {
    const next = node.nextSibling;
    parent.removeChild(node);
    node = next;
  }
}

// ---------------------------------------------------------------------------
// Hydration adoption helpers
//
// SSR wraps each reactive control-flow region in a comment marker pair
// (<!--type:cfN-->…<!--/type:cfN-->). During hydration the matching component
// re-runs in the same order, allocates the same id, and adopts the existing
// server DOM between those markers instead of building a detached fragment that
// reactive updates could never reach (same class of bug as the Outlet).
// ---------------------------------------------------------------------------

interface CfAnchors {
  start: Comment;
  end: Comment;
}

// Locate the server-rendered <!--type:id-->/<!--/type:id--> comment pair.
function findCfMarkers(type: string, id: string): CfAnchors | null {
  if (typeof document === "undefined") return null;
  const root = document.getElementById("root") ?? document.body;
  if (!root) return null;

  const open = `${type}:${id}`;
  const close = `/${type}:${id}`;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);

  let start: Comment | null = null;
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue;
    if (!start && value === open) {
      start = node as Comment;
    } else if (start && value === close) {
      return { start, end: node as Comment };
    }
    node = walker.nextNode();
  }
  return null;
}

// Wrap already-serialized inner HTML in a control-flow marker pair for SSR.
function wrapCfMarkers(type: string, id: string, innerHtml: string): SafeHtml {
  return new SafeHtml(`<!--${type}:${id}-->${innerHtml}<!--/${type}:${id}-->`);
}

// Serialize a single rendered child (SafeHtml / primitive / nullish) to HTML.
function serializeChild(n: unknown): string {
  if (n instanceof SafeHtml) return (n as SafeHtml).html;
  if (n === null || n === undefined || n === false) return "";
  if (typeof n === "string" || typeof n === "number") return escapeHtml(String(n));
  return escapeHtml(String(n));
}

// Normalize an eager-or-thunk child value into a thunk. The compiler emits
// thunks for <Show>/<Match> children so they can be (re)built lazily as real
// DOM after hydration; direct/eager callers (tests, hand-written usage) pass a
// Node and are wrapped transparently.
function asThunk<T>(value: T | (() => T)): () => T {
  return typeof value === "function" ? (value as () => T) : () => value;
}

// ---------------------------------------------------------------------------
// Lifecycle helpers
// ---------------------------------------------------------------------------

// Walk the subtree and fire onMount handlers bottom-up (children first).
// Delegates to the events.ts lifecycle registry — h() registers handlers
// there when it processes onMount/onUnmount props.
function fireMount(node: Node): void {
  if (node instanceof Element) fireMountLifecycles(node);
}

// Walk the subtree and fire onUnmount handlers bottom-up *before* removal.
function fireUnmount(node: Node): void {
  if (node instanceof Element) fireUnmountLifecycles(node);
}

// ---------------------------------------------------------------------------
// Task 1 — <Show when={signal} fallback={<El/>}>
// ---------------------------------------------------------------------------

export interface ShowProps {
  when: Reactive<unknown> | boolean;
  // Eager Node for direct callers; thunk when emitted by the compiler so the
  // branch can be (re)built lazily as real DOM after hydration.
  fallback?: Node | (() => Node);
  // JSX passes a single Node or an array when multiple children are present;
  // the compiler wraps them in a thunk for lazy/hydration-safe rebuilding.
  children?: Node | Node[] | (() => Node | Node[]);
}

// Normalise ShowProps.children to an array for uniform handling.
function toNodeArray(children: Node | Node[] | undefined | null): Node[] {
  if (!children) return [];
  return Array.isArray(children) ? children : [children];
}

export function Show({ when: rawWhen, fallback, children }: ShowProps): Node {
  const when = flattenReactive(rawWhen);
  const childThunk = asThunk(children);
  const fallbackThunk = fallback != null ? asThunk(fallback) : null;

  if (_ssrStringMode) {
    const id = _nextControlFlowId();
    const val = readValue(when);
    const nodes = val
      ? toNodeArray(childThunk())
      : fallbackThunk
        ? toNodeArray(fallbackThunk())
        : [];
    const html = nodes.map(serializeChild).join("");
    return wrapCfMarkers("show", id, html) as unknown as Node;
  }

  const id = _nextControlFlowId();
  const adopted = isHydrating ? findCfMarkers("show", id) : null;

  let start: Comment;
  let end: Comment;
  let frag: DocumentFragment | null = null;
  if (adopted) {
    start = adopted.start;
    end = adopted.end;
  } else {
    start = document.createComment(`show:${id}`);
    end = document.createComment(`/show:${id}`);
    frag = document.createDocumentFragment();
    frag.appendChild(start);
    frag.appendChild(end);
  }

  type State = "children" | "fallback" | "none";
  let showing: State = "none";

  function showChildren(): void {
    const nodes = toNodeArray(childThunk());
    const rootEl = nodes.find((n) => n instanceof Element) ?? null;
    for (const n of nodes) insertBefore(end, n);
    showing = "children";
    if (rootEl) fireMount(rootEl);
  }

  function showFallback(): void {
    if (!fallbackThunk) {
      showing = "none";
      return;
    }
    insertBefore(end, fallbackThunk());
    showing = "fallback";
  }

  // Remove whatever is currently between the anchors, firing unmount for the
  // displayed children subtree first.
  function clear(): void {
    if (showing === "children") {
      let node = start.nextSibling;
      while (node && node !== end) {
        if (node instanceof Element) fireUnmount(node);
        node = node.nextSibling;
      }
    }
    clearBetween(start, end);
    showing = "none";
  }

  function update(val: unknown): void {
    if (val) {
      if (showing === "children") return;
      clear();
      showChildren();
    } else {
      if (showing === "fallback" || (!fallbackThunk && showing === "none")) return;
      clear();
      showFallback();
    }
  }

  const initialVal = readValue(when);
  if (isHydrating) {
    // Re-run the shown branch so nested h() collects event/text ids (bound to
    // the existing server DOM); discard the produced nodes and adopt the
    // server-rendered region in place.
    if (initialVal) childThunk();
    else if (fallbackThunk) fallbackThunk();
    showing = initialVal ? "children" : fallbackThunk ? "fallback" : "none";
  } else if (!adopted) {
    // CSR initial render into the fragment.
    update(initialVal);
  }

  // Subscribe for future reactive changes.
  if (!isSSR && isReactive(when)) {
    when.subscribe(update);
  }

  return frag ?? document.createDocumentFragment();
}

// ---------------------------------------------------------------------------
// Task 2 — <For each={arraySignal}>{(item, i) => <El key={item.id}/>}</For>
// ---------------------------------------------------------------------------

export interface ForProps<T> {
  each: Reactive<T[]> | T[];
  // children is the render function; h() passes it through as a Child.
  // oxlint-disable-next-line typescript/no-explicit-any -- children is the render function; h() passes it through as a Child.
  children: ((item: T, index: number) => Node) | any;
}

// Normalise an item key to a string so server-adopted keys (read from the
// data-fast-key attribute, always strings) compare equal to client-derived
// keys. The compiler wraps reactive keys (key={item.id}) in compute(), so a raw
// key may be a reactive value — unwrap it before stringifying.
function nodeKeyString(raw: unknown, fallbackIndex: number): string {
  const resolved = isReactive(raw) ? (raw as Reactive<unknown>).value : raw;
  return String(resolved ?? fallbackIndex);
}

export function For<T>({ each: rawEach, children: renderFn }: ForProps<T>): Node {
  const each = flattenReactive(rawEach);
  if (typeof renderFn !== "function") {
    if (_ssrStringMode) return new SafeHtml("") as unknown as Node;
    // Guard against malformed usage — return an empty fragment.
    return document.createDocumentFragment();
  }

  if (_ssrStringMode) {
    const id = _nextControlFlowId();
    const items = (readValue(each) ?? []) as T[];
    const html = items.map((item, i) => serializeChild(renderFn(item, i))).join("");
    return wrapCfMarkers("for", id, html) as unknown as Node;
  }

  const id = _nextControlFlowId();
  const adopted = isHydrating ? findCfMarkers("for", id) : null;

  let start: Comment;
  let end: Comment;
  let frag: DocumentFragment | null = null;
  if (adopted) {
    start = adopted.start;
    end = adopted.end;
  } else {
    start = document.createComment(`for:${id}`);
    end = document.createComment(`/for:${id}`);
    frag = document.createDocumentFragment();
    frag.appendChild(start);
    frag.appendChild(end);
  }

  // Map from item key (stringified) → current DOM node.
  const nodeMap = new Map<string, Node>();

  function update(items: T[]): void {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- DOM structure guarantee
    const parent = start.parentNode!;

    // Build the ordered list of keys for this update.
    // We render each item to obtain its key, then reuse the cached node if
    // the key already exists — this preserves node identity for unchanged items.
    const newKeys: string[] = [];

    for (let i = 0; i < items.length; i++) {
      const tmpNode = renderFn(items[i], i);
      const key = nodeKeyString(_getNodeKey(tmpNode), i);
      newKeys.push(key);

      if (!nodeMap.has(key)) {
        // Brand-new key — adopt the freshly rendered node.
        nodeMap.set(key, tmpNode);
      }
      // If key already exists the tmpNode is discarded; we keep the cached one.
    }

    // Remove nodes whose keys no longer appear in the new array.
    for (const [key, node] of Array.from(nodeMap.entries())) {
      if (!newKeys.includes(key)) {
        if (node.parentNode) node.parentNode.removeChild(node);
        nodeMap.delete(key);
      }
    }

    // Reorder / insert all nodes in the correct order.
    // Walk the desired order backwards, inserting each node before the
    // previous insertion point (starts at `end`). This correctly handles
    // both new insertions and reorders with a single pass.
    let insertionPoint: Node = end;
    for (let i = newKeys.length - 1; i >= 0; i--) {
      const key = newKeys[i];
      // oxlint-disable-next-line typescript/no-non-null-assertion -- map guarantee
      const node = nodeMap.get(key)!;
      if (node.nextSibling !== insertionPoint || node.parentNode !== parent) {
        parent.insertBefore(node, insertionPoint);
      }
      insertionPoint = node;
    }
  }

  if (adopted) {
    // Adopt the server-rendered list items in place. Two things must happen:
    //   1. Invoke renderFn(item, i) for each item IN ORDER so the shared
    //      reactive-text / event id counters advance exactly as they did during
    //      SSR — otherwise ids assigned after this <For> (e.g. in the layout)
    //      shift and bind to the wrong markers. The produced dummy nodes (h()
    //      does not build DOM while hydrating) are discarded.
    //   2. Match each item to its live server node positionally and key it by
    //      data-fast-key, so the first post-hydration mutation reuses the
    //      adopted nodes rather than re-rendering the whole list.
    const domNodes: Element[] = [];
    let node = start.nextSibling;
    while (node && node !== end) {
      if (node instanceof Element) domNodes.push(node);
      node = node.nextSibling;
    }
    const items = readValue(each) as T[];
    for (let i = 0; i < items.length; i++) {
      renderFn(items[i], i);
      const el = domNodes[i];
      if (!el) continue;
      const key = el.getAttribute("data-fast-key") ?? String(i);
      nodeMap.set(key, el);
    }
  } else {
    update(readValue(each) as T[]);
  }

  if (!isSSR && isReactive(each)) {
    (each as Reactive<T[]>).subscribe(update);
  }

  return frag ?? document.createDocumentFragment();
}

// ---------------------------------------------------------------------------
// Task 3 — <Switch> and <Match when={}>
// ---------------------------------------------------------------------------

// A Match descriptor: its condition plus a thunk that builds its children as
// real DOM (or SafeHtml in SSR string mode) each time the case becomes active.
interface MatchDescriptor {
  when: Reactive<unknown> | boolean;
  childrenThunk: () => Node;
}

// Match returns a comment node tagged in this registry so Switch can detect it.
const _matchRegistry = new WeakMap<Comment, MatchDescriptor>();

export interface MatchProps {
  when: Reactive<unknown> | boolean;
  // Eager Node for direct callers; thunk when emitted by the compiler so the
  // case can be (re)built lazily as real DOM after hydration.
  children?: Node | (() => Node);
}

export function Match({ when: rawWhen, children }: MatchProps): Node {
  const when = flattenReactive(rawWhen);
  const childrenThunk = asThunk<Node>(
    children ??
      (_ssrStringMode ? (new SafeHtml("") as unknown as Node) : document.createDocumentFragment()),
  );

  if (_ssrStringMode) {
    // In SSR string mode we use a Comment-shaped sentinel object so the WeakMap
    // key type is satisfied. SafeHtml is cast through Comment only for registry
    // bookkeeping — the actual HTML is produced by Switch, not this anchor.
    const anchor = new SafeHtml("") as unknown as Comment;
    _matchRegistry.set(anchor, { when, childrenThunk });
    return anchor as unknown as Node;
  }
  // Return a lightweight comment as a descriptor placeholder.
  // Switch reads back the `when` condition and children thunk from the registry.
  const anchor = document.createComment("match");
  _matchRegistry.set(anchor, { when, childrenThunk });
  return anchor;
}

export interface SwitchProps {
  children?: Node | Node[];
}

// Resolve the first truthy Match descriptor, or null.
function firstTruthyMatch(matches: MatchDescriptor[]): MatchDescriptor | null {
  for (const m of matches) {
    if (readValue(m.when)) return m;
  }
  return null;
}

export function Switch({ children }: SwitchProps): Node {
  if (_ssrStringMode) {
    // Cast through Comment so the WeakMap key type is satisfied — the same
    // sentinel trick used in Match's SSR path above.
    const childArray: Comment[] = children
      ? Array.isArray(children)
        ? (children as Comment[])
        : [children as unknown as Comment]
      : [];

    const matches = childArray
      .filter((n): n is Comment => _matchRegistry.has(n))
      .map((n) => {
        // _matchRegistry.has(n) was just checked above, so the entry always exists.
        const entry = _matchRegistry.get(n);
        if (!entry) throw new Error("Invariant: missing Match registry entry");
        return entry;
      });

    const id = _nextControlFlowId();
    const matched = firstTruthyMatch(matches);
    const html = matched ? serializeChild(matched.childrenThunk()) : "";
    return wrapCfMarkers("switch", id, html) as unknown as Node;
  }

  const id = _nextControlFlowId();
  const adopted = isHydrating ? findCfMarkers("switch", id) : null;

  let start: Comment;
  let end: Comment;
  let frag: DocumentFragment | null = null;
  if (adopted) {
    start = adopted.start;
    end = adopted.end;
  } else {
    start = document.createComment(`switch:${id}`);
    end = document.createComment(`/switch:${id}`);
    frag = document.createDocumentFragment();
    frag.appendChild(start);
    frag.appendChild(end);
  }

  // Collect Match descriptors from children.
  const childArray: Node[] = children
    ? Array.isArray(children)
      ? (children as Node[])
      : [children as Node]
    : [];

  const matches = childArray
    .filter((n): n is Comment => n instanceof Comment && _matchRegistry.has(n))
    // oxlint-disable-next-line typescript/no-non-null-assertion -- match guarantee
    .map((n) => _matchRegistry.get(n)!);

  // Track the active descriptor (not the node) since each activation builds a
  // fresh subtree via its thunk.
  let activeMatch: MatchDescriptor | null = null;

  function evaluate(): void {
    if (!start.parentNode) return;
    const matched = firstTruthyMatch(matches);
    if (matched === activeMatch) return;

    clearBetween(start, end);
    if (matched) insertBefore(end, matched.childrenThunk());
    activeMatch = matched;
  }

  if (isHydrating) {
    // Re-run the active case so nested h() collects event/text ids (bound to
    // the existing server DOM); adopt the server-rendered region in place.
    const matched = firstTruthyMatch(matches);
    if (matched) matched.childrenThunk();
    activeMatch = matched;
  } else if (!adopted) {
    evaluate();
  }

  // Subscribe to all reactive Match conditions.
  if (!isSSR) {
    for (const m of matches) {
      if (isReactive(m.when)) {
        m.when.subscribe(() => evaluate());
      }
    }
  }

  return frag ?? document.createDocumentFragment();
}

// ---------------------------------------------------------------------------
// Task 4 — <ErrorBoundary fallback={(err) => <El/>}>
// ---------------------------------------------------------------------------

export interface ErrorBoundaryProps {
  fallback: (err: Error) => Node;
  // The compiler wraps JSX children in a thunk so ErrorBoundary can catch
  // synchronous render errors inside a try/catch.
  children?: Node | (() => Node);
}

export function ErrorBoundary({ fallback, children }: ErrorBoundaryProps): Node {
  if (_ssrStringMode) {
    try {
      const res = typeof children === "function" ? children() : children;
      if (res instanceof SafeHtml) return res as unknown as Node;
      return new SafeHtml(String(res ?? "")) as unknown as Node;
    } catch (err) {
      const res = fallback(err instanceof Error ? err : new Error(String(err)));
      if (res instanceof SafeHtml) return res as unknown as Node;
      return new SafeHtml(String(res ?? "")) as unknown as Node;
    }
  }

  const anchor = document.createComment("error-boundary");
  const frag = document.createDocumentFragment();
  frag.appendChild(anchor);

  let content: Node;
  try {
    content =
      typeof children === "function" ? children() : (children ?? document.createDocumentFragment());
  } catch (err) {
    content = fallback(err instanceof Error ? err : new Error(String(err)));
  }

  frag.appendChild(content);
  return frag;
}

// ---------------------------------------------------------------------------
// Task 5 — conditional() — compiler runtime helper for {cond && <El/>}
// ---------------------------------------------------------------------------

// The Fast JSX compiler transforms:
//   {condition && <El/>}   → conditional(condition, () => <El/>)
//   {condition ? <A/> : <B/>} → conditional(condition, () => <A/>, () => <B/>)
//
// Returns a DocumentFragment containing a comment anchor followed by the
// conditionally rendered node (if truthy). The anchor is the stable reference
// point used by the subscriber to insert/remove the node on future changes.
export function conditional(
  rawCondition: Reactive<unknown> | boolean,
  renderThen: () => Node | null,
  renderElse?: () => Node | null,
): Node {
  const condition = flattenReactive(rawCondition);
  if (_ssrStringMode) {
    const id = _nextControlFlowId();
    const val = readValue(condition);
    const n = val ? renderThen() : renderElse ? renderElse() : null;
    return wrapCfMarkers("if", id, serializeChild(n)) as unknown as Node;
  }

  const id = _nextControlFlowId();
  const adopted = isHydrating ? findCfMarkers("if", id) : null;

  let start: Comment;
  let end: Comment;
  let frag: DocumentFragment | null = null;
  if (adopted) {
    start = adopted.start;
    end = adopted.end;
  } else {
    start = document.createComment(`if:${id}`);
    end = document.createComment(`/if:${id}`);
    frag = document.createDocumentFragment();
    frag.appendChild(start);
    frag.appendChild(end);
  }

  let current: Node | null = null;

  // Rebuild the active branch as real DOM between the anchors (post-hydration /
  // CSR reactive update).
  function update(val: unknown): void {
    if (!start.parentNode) return;
    clearBetween(start, end);
    current = val ? renderThen() : renderElse ? renderElse() : null;
    if (current) insertBefore(end, current);
  }

  const initialVal = readValue(condition);
  if (isHydrating) {
    // Re-run the active branch so nested h() collects event/text ids (bound to
    // the existing server DOM by hydrateApp); the produced node is discarded.
    if (initialVal) renderThen();
    else if (renderElse) renderElse();
  } else if (!adopted) {
    current = initialVal ? renderThen() : renderElse ? renderElse() : null;
    if (current) insertBefore(end, current);
  }

  if (!isSSR && isReactive(condition)) {
    condition.subscribe(update);
  }

  return frag ?? document.createDocumentFragment();
}
