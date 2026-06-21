import { _ssrStringMode, isSSR } from "../reactivity/env";
import { fireMountLifecycles, fireUnmountLifecycles } from "./events";
import { _getNodeKey, escapeHtml, SafeHtml } from "./h";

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

// Insert `node` immediately after `anchor`.
function insertAfter(anchor: Node, node: Node): void {
  // oxlint-disable-next-line typescript/no-non-null-assertion -- DOM structure guarantee
  const parent = anchor.parentNode!;
  const next = anchor.nextSibling;
  if (next) {
    parent.insertBefore(node, next);
  } else {
    parent.appendChild(node);
  }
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
  fallback?: Node;
  // JSX passes a single Node or an array when multiple children are present.
  children?: Node | Node[];
}

// Normalise ShowProps.children to an array for uniform handling.
function toNodeArray(children: Node | Node[] | undefined): Node[] {
  if (!children) return [];
  return Array.isArray(children) ? children : [children];
}

export function Show({ when, fallback, children }: ShowProps): Node {
  if (_ssrStringMode) {
    const val = readValue(when);
    const nodes = toNodeArray(val ? children : fallback);
    const html = nodes
      .map((n) => {
        if (n instanceof SafeHtml) return (n as SafeHtml).html;
        if (typeof n === "string" || typeof n === "number") return escapeHtml(String(n));
        if (n === null || n === undefined || Boolean(n) === false) return "";
        return escapeHtml(String(n));
      })
      .join("");
    return new SafeHtml(html) as unknown as Node;
  }

  const start = document.createComment("show-start");
  const end = document.createComment("show-end");

  const frag = document.createDocumentFragment();
  frag.appendChild(start);
  frag.appendChild(end);

  const childNodes = toNodeArray(children);
  // Root element for lifecycle events — the first Element child, if any.
  const rootEl = childNodes.find((n) => n instanceof Element) ?? null;

  type State = "children" | "fallback" | "none";
  let showing: State = "none";

  function showChildren(): void {
    for (const n of childNodes) insertBefore(end, n);
    showing = "children";
    if (rootEl) fireMount(rootEl);
  }

  function hideChildren(): void {
    if (rootEl) fireUnmount(rootEl);
    clearBetween(start, end);
    showing = "none";
  }

  function showFallback(): void {
    if (!fallback) return;
    insertBefore(end, fallback);
    showing = "fallback";
  }

  function hideFallback(): void {
    clearBetween(start, end);
    showing = "none";
  }

  function update(val: unknown): void {
    if (val) {
      if (showing === "children") return;
      if (showing === "fallback") hideFallback();
      showChildren();
    } else {
      if (showing === "fallback") return;
      if (showing === "children") hideChildren();
      showFallback();
    }
  }

  // Render initial state into the fragment (parentNode = the fragment itself).
  update(readValue(when));

  // Subscribe for future reactive changes.
  if (!isSSR && isReactive(when)) {
    when.subscribe(update);
  }

  return frag;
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

export function For<T>({ each, children: renderFn }: ForProps<T>): Node {
  if (typeof renderFn !== "function") {
    if (_ssrStringMode) return new SafeHtml("") as unknown as Node;
    // Guard against malformed usage — return an empty fragment.
    return document.createDocumentFragment();
  }

  if (_ssrStringMode) {
    const items = (readValue(each) ?? []) as T[];
    const html = items
      .map((item, i) => {
        const n = renderFn(item, i);
        if (n instanceof SafeHtml) return (n as SafeHtml).html;
        if (typeof n === "string" || typeof n === "number") return escapeHtml(String(n));
        if (n === null || n === undefined || n === false) return "";
        return escapeHtml(String(n));
      })
      .join("");
    return new SafeHtml(html) as unknown as Node;
  }

  const start = document.createComment("for-start");
  const end = document.createComment("for-end");

  const frag = document.createDocumentFragment();
  frag.appendChild(start);
  frag.appendChild(end);

  // Map from item key → current DOM node.
  const nodeMap = new Map<unknown, Node>();

  function update(items: T[]): void {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- DOM structure guarantee
    const parent = start.parentNode!;

    // Build the ordered list of keys for this update.
    // We render each item to obtain its key, then reuse the cached node if
    // the key already exists — this preserves node identity for unchanged items.
    const newKeys: unknown[] = [];

    for (let i = 0; i < items.length; i++) {
      const tmpNode = renderFn(items[i], i);
      const key = _getNodeKey(tmpNode) ?? i;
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

  update(readValue(each) as T[]);

  if (!isSSR && isReactive(each)) {
    (each as Reactive<T[]>).subscribe(update);
  }

  return frag;
}

// ---------------------------------------------------------------------------
// Task 3 — <Switch> and <Match when={}>
// ---------------------------------------------------------------------------

// Match returns a comment node tagged in this registry so Switch can detect it.
const _matchRegistry = new WeakMap<
  Comment,
  { when: Reactive<unknown> | boolean; children: Node }
>();

export interface MatchProps {
  when: Reactive<unknown> | boolean;
  children?: Node;
}

export function Match({ when, children }: MatchProps): Node {
  if (_ssrStringMode) {
    // In SSR string mode we use a Comment-shaped sentinel object so the WeakMap
    // key type is satisfied. SafeHtml is cast through Comment only for registry
    // bookkeeping — the actual HTML is produced by Switch, not this anchor.
    const anchor = new SafeHtml("") as unknown as Comment;
    _matchRegistry.set(anchor, {
      when,
      children: children ?? (new SafeHtml("") as unknown as Node),
    });
    return anchor as unknown as Node;
  }
  // Return a lightweight comment as a descriptor placeholder.
  // Switch reads back the `when` condition and children from the registry.
  const anchor = document.createComment("match");
  _matchRegistry.set(anchor, {
    when,
    // Default to an empty fragment when no children provided (edge case).
    children: children ?? document.createDocumentFragment(),
  });
  return anchor;
}

export interface SwitchProps {
  children?: Node | Node[];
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

    let matched: Node | null = null;
    for (const m of matches) {
      if (readValue(m.when)) {
        matched = m.children;
        break;
      }
    }

    let html = "";
    if (matched) {
      html = matched instanceof SafeHtml ? (matched as SafeHtml).html : escapeHtml(String(matched));
    }
    return new SafeHtml(html) as unknown as Node;
  }

  const start = document.createComment("switch-start");
  const end = document.createComment("switch-end");

  const frag = document.createDocumentFragment();
  frag.appendChild(start);
  frag.appendChild(end);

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

  let activeChildren: Node | null = null;

  function evaluate(): void {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- DOM structure guarantee
    const parent = start.parentNode!;

    // Find the first truthy match.
    let matched: Node | null = null;
    for (const m of matches) {
      if (readValue(m.when)) {
        matched = m.children;
        break;
      }
    }

    if (matched === activeChildren) return;

    // Remove current content.
    clearBetween(start, end);

    // Insert new content.
    if (matched) {
      parent.insertBefore(matched, end);
    }

    activeChildren = matched;
  }

  evaluate();

  // Subscribe to all reactive Match conditions.
  if (!isSSR) {
    for (const m of matches) {
      if (isReactive(m.when)) {
        m.when.subscribe(() => evaluate());
      }
    }
  }

  return frag;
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
  condition: Reactive<unknown> | boolean,
  renderThen: () => Node | null,
  renderElse?: () => Node | null,
): Node {
  if (_ssrStringMode) {
    const val = readValue(condition);
    const n = val ? renderThen() : renderElse ? renderElse() : null;
    if (!n) return new SafeHtml("") as unknown as Node;
    if (n instanceof SafeHtml) return n as unknown as Node;
    return new SafeHtml(escapeHtml(String(n))) as unknown as Node;
  }

  const anchor = document.createComment("if");
  const frag = document.createDocumentFragment();
  frag.appendChild(anchor);

  let current: Node | null = null;

  function update(val: unknown): void {
    // After initial render the anchor is in the real DOM; use its parentNode.
    const parent = anchor.parentNode;
    if (!parent) return;

    if (val) {
      if (current?.parentNode) parent.removeChild(current);
      current = renderThen();
      if (current) insertAfter(anchor, current);
    } else {
      if (current?.parentNode) parent.removeChild(current);
      current = renderElse ? renderElse() : null;
      if (current) insertAfter(anchor, current);
    }
  }

  // Initial render — anchor is still in the fragment so parentNode = frag.
  const initialVal = readValue(condition);
  if (initialVal) {
    current = renderThen();
    if (current) frag.appendChild(current);
  } else if (renderElse) {
    current = renderElse();
    if (current) frag.appendChild(current);
  }

  if (!isSSR && isReactive(condition)) {
    condition.subscribe(update);
  }

  return frag;
}
