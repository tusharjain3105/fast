// JSX.Children, the type of a row, is declared by the JSX runtime.
import type {} from "../jsx-runtime";
import {
  buildInCleanupScope,
  type CleanupScope,
  createCleanupScope,
  disposeScope,
  getCleanupScope,
  onScopeDispose,
} from "../reactivity/cleanup";
import { compute } from "../reactivity/compute";
import {
  _getHydrationRoot,
  _getIdCounters,
  _nextControlFlowId,
  _readBootState,
  _setIdCounters,
  _ssrStringMode,
  type IdCounters,
  isHydrating,
  isSSR,
} from "../reactivity/env";
import {
  buildInScope,
  childScope,
  createOwnerScope,
  getErrorOwner,
  type OwnerScope,
  retireScope,
} from "../reactivity/owner";
import { IGNORED_WRITES_KEY } from "../reactivity/server-writes";
import { fireMountLifecycles, fireUnmountLifecycles } from "./events";
import { _freshNode, _getNodeKey, escapeHtml, flattenReactive, Fragment, SafeHtml } from "./h";

// A flow handle installs the step focus code (PRD-150 U15), so a page without a flow
// does not ship it.
let claimStepFocus: ((nodes: readonly Node[]) => void) | null = null;

export function _setStepFocusClaim(claim: (nodes: readonly Node[]) => void): void {
  claimStepFocus = claim;
}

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

// A branching region (<Show>, conditional(), <Switch>) closes with the branch
// the server rendered and the id counters after it: <!--/show:cfN:B:E.S.C-->.
// Hydration compares the branch with the browser's; on a mismatch it skips the
// server's ids instead of binding the wrong branch, and swaps the branch after.
interface BranchAnchors extends CfAnchors {
  // Null for markup written before the branch was recorded.
  branch: string | null;
  endCounters: IdCounters | null;
}

function findBranchMarkers(type: string, id: string): BranchAnchors | null {
  const found = findCfMarkers(type, id);
  if (found === null) return null;
  const close = `/${type}:${id}:`;
  const value = found.end.nodeValue ?? "";
  if (!value.startsWith(close)) return { ...found, branch: null, endCounters: null };
  const rest = value.slice(close.length);
  const at = rest.indexOf(":");
  if (at === -1) return { ...found, branch: null, endCounters: null };
  return { ...found, branch: rest.slice(0, at), endCounters: parseCounters(rest.slice(at + 1)) };
}

function wrapBranchMarkers(type: string, id: string, branch: string, innerHtml: string): SafeHtml {
  const counters = _getIdCounters().join(".");
  return new SafeHtml(
    `<!--${type}:${id}-->${innerHtml}<!--/${type}:${id}:${branch}:${counters}-->`,
  );
}

// Which control flow a mismatch warning is about. `loc` and `expr` come from the
// compiler (`fast dev` only): the source location and the `when` it was given.
type BranchSite = {
  kind: string;
  id: string;
  loc?: string;
  expr?: string;
  describe: (branch: string) => string;
};

function whenText(expr: string): string {
  return `when={${expr}}`;
}

function mismatchMessage(site: BranchSite, server: string, browser: string): string {
  const where =
    site.loc === undefined
      ? `${site.kind} ${site.id}`
      : `${site.kind} at ${site.loc}${site.expr === undefined ? "" : `, ${whenText(site.expr)}`}`;
  const lines = [
    `[fast] hydration mismatch: ${where}`,
    `  server: ${site.describe(server)}, browser: ${site.describe(browser)}; showing the browser's branch.`,
  ];
  const ignored = _readBootState(IGNORED_WRITES_KEY);
  if (Array.isArray(ignored) && ignored.length > 0) {
    lines.push(
      `  Likely cause: the server ignored a write at ${ignored.join(", ")} (state() and store() keep their initial value on the server).`,
    );
  }
  lines.push(
    "  Fix: render the same value on both sides: derive it from url, loader data or a query(), or change it in the browser (onMount, an event handler).",
  );
  return lines.join("\n");
}

/**
 * When the server rendered another branch than the browser would: jump the id
 * counters past the server's branch, warn in dev, and return true so the caller
 * swaps the branch once hydration ends.
 */
function skipMismatchedBranch(
  anchors: BranchAnchors | null,
  clientBranch: string,
  site: BranchSite,
): boolean {
  if (anchors === null || anchors.branch === null || anchors.endCounters === null) return false;
  if (anchors.branch === clientBranch) return false;
  _setIdCounters(anchors.endCounters);
  if (process.env.NODE_ENV !== "production")
    console.warn(mismatchMessage(site, anchors.branch, clientBranch));
  return true;
}

// Locate the server-rendered <!--type:id-->/<!--/type:id--> comment pair.
function findCfMarkers(type: string, id: string): CfAnchors | null {
  if (typeof document === "undefined") return null;
  const root = _getHydrationRoot() ?? document.getElementById("root") ?? document.body;
  if (!root) return null;

  const open = `${type}:${id}`;
  const close = `/${type}:${id}`;
  // A partial's template content belongs to the template's own document.
  const walker = (root.ownerDocument ?? document).createTreeWalker(root, NodeFilter.SHOW_COMMENT);

  let start: Comment | null = null;
  let node = walker.nextNode();
  while (node) {
    const value = node.nodeValue;
    if (!start && value === open) {
      start = node as Comment;
    } else if (start && (value === close || value?.startsWith(`${close}:`))) {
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

// Subscribes for the life of the part being rendered: when that part goes, the
// subscription goes with it (PRD-141).
function subscribeWhileRendered<T>(source: Reactive<T>, cb: (v: T) => void): void {
  onScopeDispose(source.subscribe(cb));
}

// A `when` is any value, judged by truthiness. The compiler wraps an expression
// in compute() but passes an arrow through as written, so a function here is a
// getter (as a function in a For row is): read it tracked, never as truthy itself.
function conditionSource(raw: unknown): unknown {
  return flattenReactive(typeof raw === "function" ? compute(raw as () => unknown) : raw);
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
  // Any value, judged by truthiness: a plain value, a signal or compute(), or a
  // getter `() => value`. In JSX `when={errors.email}` is tracked as written.
  when: unknown;
  // Eager Node for direct callers; thunk when emitted by the compiler so the
  // branch can be (re)built lazily as real DOM after hydration.
  fallback?: Node | (() => Node);
  // JSX passes a single Node or an array when multiple children are present;
  // the compiler wraps them in a thunk for lazy/hydration-safe rebuilding.
  children?: Node | Node[] | (() => Node | Node[]);
  // Compiler-recorded in `fast dev` for the hydration mismatch warning.
  __loc?: string;
  __expr?: string;
}

// Normalise ShowProps.children to an array for uniform handling.
function toNodeArray(children: Node | Node[] | undefined | null): Node[] {
  if (!children) return [];
  return Array.isArray(children) ? children : [children];
}

export function Show({ when: rawWhen, fallback, children, __loc, __expr }: ShowProps): Node {
  const when = conditionSource(rawWhen);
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
    return wrapBranchMarkers("show", id, val ? "1" : "0", html) as unknown as Node;
  }

  const id = _nextControlFlowId();
  const adopted = isHydrating ? findBranchMarkers("show", id) : null;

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

  // Each branch build is a region of the subtree this Show sits in; retired when
  // the branch is cleared, so a throw left behind in a hidden branch is dropped.
  const owner = getErrorOwner();
  let branchScope: OwnerScope | null = null;
  // And a cleanup scope: what the branch made goes when it is cleared.
  const parentCleanup = getCleanupScope();
  let branchCleanup: CleanupScope | null = null;
  function buildBranch<B>(build: () => B): B {
    const scope = childScope(owner);
    branchScope = scope;
    branchCleanup = createCleanupScope(parentCleanup);
    return buildInCleanupScope(branchCleanup, () => buildInScope(scope, build));
  }

  function showChildren(): void {
    const nodes = buildBranch(() => toNodeArray(childThunk()).map(_freshNode));
    const rootEl = nodes.find((n) => n instanceof Element) ?? null;
    for (const n of nodes) insertBefore(end, n);
    showing = "children";
    // Detached (the first branch, built into the fragment Show returns), the
    // branch mounts with whatever inserts it: mountApp, Switch, For, Outlet,
    // hydration. A For also discards copies of rows it already shows.
    if (rootEl && start.isConnected) fireMount(rootEl);
  }

  function showFallback(): void {
    if (!fallbackThunk) {
      showing = "none";
      return;
    }
    insertBefore(
      end,
      buildBranch(() => _freshNode(fallbackThunk())),
    );
    showing = "fallback";
  }

  // Remove whatever is currently between the anchors, firing unmount for the
  // displayed children subtree first.
  function clear(): void {
    retireScope(branchScope);
    branchScope = null;
    if (showing === "children") {
      let node = start.nextSibling;
      while (node && node !== end) {
        if (node instanceof Element) fireUnmount(node);
        node = node.nextSibling;
      }
    }
    clearBetween(start, end);
    disposeScope(branchCleanup);
    branchCleanup = null;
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
  const describeShow = (branch: string): string => (branch === "1" ? "true" : "false");
  if (
    isHydrating &&
    skipMismatchedBranch(adopted, initialVal ? "1" : "0", {
      kind: "<Show>",
      id,
      loc: __loc,
      expr: __expr,
      describe: describeShow,
    })
  ) {
    // What the server left between the anchors, so update() clears it.
    showing = adopted?.branch === "1" ? "children" : fallbackThunk ? "fallback" : "none";
    queueMicrotask(() => {
      if (start.isConnected) update(readValue(when));
    });
  } else if (isHydrating) {
    // Re-run the shown branch so nested h() collects event/text ids (bound to
    // the existing server DOM); discard the produced nodes and adopt the
    // server-rendered region in place.
    if (initialVal) buildBranch(childThunk);
    else if (fallbackThunk) buildBranch(fallbackThunk);
    showing = initialVal ? "children" : fallbackThunk ? "fallback" : "none";
  } else if (!adopted) {
    // CSR initial render into the fragment.
    update(initialVal);
  }

  // Subscribe for future reactive changes.
  if (!isSSR && isReactive(when)) {
    subscribeWhileRendered(when, update);
  }

  return frag ?? document.createDocumentFragment();
}

// ---------------------------------------------------------------------------
// Task 2 — <For each={arraySignal}>{(item, i) => <El key={item.id}/>}</For>
// ---------------------------------------------------------------------------

export interface ForProps<T> {
  // Read-only, so a state() array (typed ReadonlyArray, PRD-123) is accepted.
  each: Reactive<readonly T[]> | readonly T[];
  // NoInfer: T comes from each alone, which is what types the render function's item.
  children: (item: NoInfer<T>, index: number) => JSX.Children;
}

// A row that is not a node (text, a number, an array, nothing) renders as a
// fragment of it would, so it still has nodes to key, move and remove.
// A function or signal in it stays live on the client; SSR writes its current value.
function rowNode(rendered: JSX.Children): Node {
  if (rendered instanceof SafeHtml) return rendered as unknown as Node;
  if (!_ssrStringMode && rendered instanceof Node) return rendered;
  let live = false;
  const children = ([rendered] as unknown[]).flat(Infinity).flatMap((child) => {
    if (typeof child !== "function" && !isReactive(child)) return [child];
    live = true;
    if (_ssrStringMode) return [currentChild(child)].flat(Infinity);
    return [compute(() => currentChild(child))];
  });
  const node = Fragment({ children: children as Parameters<typeof Fragment>[0]["children"] });
  if (live) liveRows.add(node);
  return node;
}

// Rows holding a function or signal. The server wrote their text without the
// markers hydration binds to, so hydration rebuilds them instead of adopting it.
const liveRows = new WeakSet<Node>();

function currentChild(child: unknown): unknown {
  let value = child;
  for (;;) {
    if (typeof value === "function") value = (value as () => unknown)();
    else if (isReactive(value)) value = value.value;
    else return value;
  }
}

// Normalise an item key to a string so server-adopted keys compare equal to
// client-derived ones. The compiler wraps reactive keys (key={item.id}) in
// compute(), so a raw key may be a reactive value: unwrap it before
// stringifying.
function nodeKeyString(raw: unknown, fallbackIndex: number): string {
  const resolved = isReactive(raw) ? (raw as Reactive<unknown>).value : raw;
  return String(resolved ?? fallbackIndex);
}

// ---------------------------------------------------------------------------
// <For> row boundaries
//
// SSR writes <!--r:E.S.C--> before each row and once more after the last, where
// E, S and C are the event, reactive-text and control-flow id counters at that
// point; a keyed row adds its key, <!--r:E.S.C:key-->. Hydration needs all
// three: the boundaries say where each row starts (a row may be several nodes,
// a fragment, a <Show>, a nested <For>), the counters let it skip a server row
// the client has no item for without shifting the ids of everything rendered
// after the list, and the key tells it whether a row shows the client's item.
// ---------------------------------------------------------------------------

const ROW_PREFIX = "r:";

function rowBoundaryHtml(counters: IdCounters, key: string | null): string {
  return `<!--${ROW_PREFIX}${counters.join(".")}${encodeRowKey(key)}-->`;
}

function encodeRowKey(key: string | null): string {
  if (key === null) return "";
  try {
    // encodeURIComponent leaves "-" alone, and "--" may not appear in a comment.
    return `:${encodeURIComponent(key).replace(/-/g, "%2D")}`;
  } catch {
    // A lone surrogate (a title cut mid-emoji) cannot be encoded. Without a key
    // the row is adopted by position, which beats failing the whole render.
    return "";
  }
}

function parseRowBoundary(value: string): Omit<ServerRow, "boundary"> | null {
  if (!value.startsWith(ROW_PREFIX)) return null;
  const body = value.slice(ROW_PREFIX.length);
  const keyAt = body.indexOf(":");
  const parts = (keyAt === -1 ? body : body.slice(0, keyAt)).split(".").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) return null;
  let key: string | null = null;
  if (keyAt !== -1) {
    try {
      key = decodeURIComponent(body.slice(keyAt + 1));
    } catch {
      return null;
    }
  }
  return { counters: parts as unknown as IdCounters, key };
}

// An <ErrorBoundary> marker carries a suffix (its outcome and id counters).
const CF_OPEN = /^[a-z]+:cf\d+(?::[a-z0-9.:]*)?$/;
const CF_CLOSE = /^\/[a-z]+:cf\d+(?::[a-z0-9.:]*)?$/;

interface ServerRow {
  boundary: Comment;
  counters: IdCounters;
  key: string | null;
}

// This <For>'s own boundaries, between its markers. A row whose root is a
// nested <For> puts that list's boundaries at the same sibling level, so they
// are told apart by control-flow nesting depth.
function readServerRows(start: Comment, end: Comment): ServerRow[] {
  const rows: ServerRow[] = [];
  let depth = 0;
  for (let node = start.nextSibling; node && node !== end; node = node.nextSibling) {
    if (!(node instanceof Comment)) continue;
    const value = node.nodeValue ?? "";
    if (CF_OPEN.test(value)) depth++;
    else if (CF_CLOSE.test(value)) depth--;
    else if (depth === 0) {
      const row = parseRowBoundary(value);
      if (row) rows.push({ boundary: node, ...row });
    }
  }
  return rows;
}

// The nodes a rendered row contributes, so a fragment row moves as a unit. An
// empty row still needs a node to stand for it.
function rowNodesOf(rendered: Node): Node[] {
  if (!(rendered instanceof DocumentFragment)) return [rendered];
  const nodes = Array.from(rendered.childNodes);
  return nodes.length > 0 ? nodes : [document.createComment("")];
}

// A row's error owner region and its cleanup scope, retired together.
type RowScopes = { owner: OwnerScope | null; cleanup: CleanupScope };

function retireRowScopes(scope: RowScopes | null): void {
  if (scope === null) return;
  retireScope(scope.owner);
  disposeScope(scope.cleanup);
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
    let html = "";
    for (let i = 0; i < items.length; i++) {
      const counters = _getIdCounters();
      const rendered = rowNode(renderFn(items[i] as T, i));
      const rawKey = _getNodeKey(rendered);
      const key = rawKey === null || rawKey === undefined ? null : nodeKeyString(rawKey, i);
      html += rowBoundaryHtml(counters, key) + serializeChild(rendered);
    }
    html += rowBoundaryHtml(_getIdCounters(), null);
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

  // A row is its first node and every sibling up to the next row's first node
  // (or `end`). Tracking only the first node keeps a row whole while what is
  // inside it changes, such as a <Show> root swapping its branch.
  const rowStarts = new Map<string, Node>();
  const startNodes = new Set<Node>();

  // Each row is a region of the subtree this For sits in, retired when the row is
  // removed. update() renders every item to learn its key, so a render whose key
  // is already shown is retired at once: its nodes are thrown away.
  // The same goes for its cleanup scope (PRD-141): a removed row, and every
  // thrown-away render, disposes what it made.
  const owner = getErrorOwner();
  const parentCleanup = getCleanupScope();
  const rowScopes = new Map<string, RowScopes>();
  function renderRow(item: T, index: number): { rendered: Node; scope: RowScopes } {
    const scope: RowScopes = {
      owner: childScope(owner),
      cleanup: createCleanupScope(parentCleanup),
    };
    const rendered = buildInCleanupScope(scope.cleanup, () =>
      buildInScope(scope.owner, () => rowNode(renderFn(item, index))),
    );
    return { rendered, scope };
  }
  function retireRow(key: string): void {
    retireRowScopes(rowScopes.get(key) ?? null);
    rowScopes.delete(key);
  }

  function rowExtent(first: Node): Node[] {
    const nodes = [first];
    let node = first.nextSibling;
    while (node && node !== end && !startNodes.has(node)) {
      nodes.push(node);
      node = node.nextSibling;
    }
    return nodes;
  }

  function update(items: T[]): void {
    const parent = start.parentNode;
    if (!parent) return;

    // Render each item to learn its key; a key already shown keeps its nodes.
    const newKeys: string[] = [];
    const fresh = new Map<string, Node[]>();
    const freshScopes = new Map<string, RowScopes>();
    for (let i = 0; i < items.length; i++) {
      const { rendered, scope } = renderRow(items[i] as T, i);
      const key = nodeKeyString(_getNodeKey(rendered), i);
      newKeys.push(key);
      if (!rowStarts.has(key) && !fresh.has(key)) {
        fresh.set(key, rowNodesOf(rendered));
        freshScopes.set(key, scope);
      } else {
        retireRowScopes(scope);
      }
    }

    // Measure every current row before moving anything: extents are read from
    // sibling order, which the moves below change.
    const extents = new Map<string, Node[]>();
    for (const [key, first] of rowStarts) extents.set(key, rowExtent(first));

    const wanted = new Set(newKeys);
    for (const [key, first] of Array.from(rowStarts)) {
      if (wanted.has(key)) continue;
      removeRow(first, key, extents.get(key));
      extents.delete(key);
    }

    for (const [key, nodes] of fresh) {
      // oxlint-disable-next-line typescript/no-non-null-assertion -- rowNodesOf never returns []
      const first = nodes[0]!;
      rowStarts.set(key, first);
      startNodes.add(first);
      extents.set(key, nodes);
      const scope = freshScopes.get(key);
      if (scope !== undefined) rowScopes.set(key, scope);
    }

    // Walk the desired order backwards, inserting each row before the previous
    // one (starting at `end`): one pass handles insertions and reorders.
    let insertionPoint: Node = end;
    for (let i = newKeys.length - 1; i >= 0; i--) {
      // oxlint-disable-next-line typescript/no-non-null-assertion -- every new key has an extent
      const nodes = extents.get(newKeys[i] as string)!;
      // oxlint-disable-next-line typescript/no-non-null-assertion -- rows are never empty
      const last = nodes[nodes.length - 1]!;
      if (last.nextSibling !== insertionPoint || last.parentNode !== parent) {
        for (const node of nodes) parent.insertBefore(node, insertionPoint);
      }
      // oxlint-disable-next-line typescript/no-non-null-assertion -- rows are never empty
      insertionPoint = nodes[0]!;
    }

    // A list still outside the document mounts with whatever inserts it.
    if (!start.isConnected) return;
    for (const nodes of fresh.values()) for (const node of nodes) fireMount(node);
  }

  if (adopted) {
    adoptServerRows();
  } else {
    update(readValue(each) as T[]);
  }

  // Adopt the server rows in place, matching client items to them by position.
  // Each adopted row re-runs renderFn so its handlers and reactive text collect
  // the server's ids (h() builds no DOM while hydrating; the result is only a
  // placeholder carrying the key). Server rows past the client's items are
  // removed, and the counters are set past them so ids after the list match.
  //
  // A server row whose boundary key differs from the client item's key shows
  // another item, so it is rebuilt after hydration instead of reused. Matching
  // it to the right server row instead would need the key before renderFn
  // runs, and renderFn is what allocates the row's ids.
  function adoptServerRows(): void {
    const items = readValue(each) as T[];
    const serverRows = readServerRows(start, end);
    // The last boundary closes the list rather than opening a row.
    const terminal = serverRows.pop();

    if (!terminal) {
      // Markup without boundaries (cached from before they existed) cannot be
      // split into rows. Rendering every item still advances the counters as
      // the server did, so ids after the list match; the rows are rebuilt once
      // hydration has bound to the old ones.
      for (let i = 0; i < items.length; i++) retireRowScopes(renderRow(items[i] as T, i).scope);
      afterHydration(() => {
        // An update may have landed first and tracked rows this clears.
        for (const node of betweenMarkers()) fireUnmount(node);
        clearBetween(start, end);
        for (const key of Array.from(rowScopes.keys())) retireRow(key);
        rowStarts.clear();
        startNodes.clear();
      });
      return;
    }

    const adoptedCount = Math.min(items.length, serverRows.length);
    const stale: Node[] = [];
    // Every boundary bounds the row before it, the closing one included.
    for (const { boundary } of serverRows) startNodes.add(boundary);
    startNodes.add(terminal.boundary);

    for (let i = 0; i < adoptedCount; i++) {
      // oxlint-disable-next-line typescript/no-non-null-assertion -- i < adoptedCount
      const { boundary, counters, key: serverKey } = serverRows[i]!;
      _setIdCounters(counters);
      const { rendered, scope } = renderRow(items[i] as T, i);
      const key = nodeKeyString(_getNodeKey(rendered), i);
      if ((serverKey !== null && serverKey !== key) || liveRows.has(rendered)) {
        stale.push(boundary);
        retireRowScopes(scope);
      } else {
        rowStarts.set(key, boundary);
        rowScopes.set(key, scope);
      }
    }

    for (const { boundary } of serverRows.slice(adoptedCount)) removeRow(boundary, null);
    startNodes.delete(terminal.boundary);
    terminal.boundary.parentNode?.removeChild(terminal.boundary);
    _setIdCounters(terminal.counters);

    // Client-only and rebuilt items need real DOM, which h() does not build
    // while hydrating.
    if (items.length > adoptedCount || stale.length > 0) {
      afterHydration(() => {
        for (const boundary of stale) removeRow(boundary, null);
      });
    }
  }

  // The one place a row leaves the list. onUnmount fires for every element in
  // the row while it is still attached, then its nodes go and, for a tracked
  // row (`key` set), its scope is retired. `nodes` is the extent measured
  // before any move; without it the extent is read from the DOM now.
  function removeRow(first: Node, key: string | null, nodes: Node[] = rowExtent(first)): void {
    for (const node of nodes) fireUnmount(node);
    for (const node of nodes) node.parentNode?.removeChild(node);
    startNodes.delete(first);
    if (key === null) return;
    rowStarts.delete(key);
    retireRow(key);
  }

  function betweenMarkers(): Node[] {
    const nodes: Node[] = [];
    for (let node = start.nextSibling; node && node !== end; node = node.nextSibling) {
      nodes.push(node);
    }
    return nodes;
  }

  // hydrateApp() and _hydrateInto() are synchronous, so a microtask runs once
  // the handlers are bound and a partial has been inserted into the page.
  function afterHydration(prepare: () => void): void {
    queueMicrotask(() => {
      if (!start.isConnected) return;
      prepare();
      update(readValue(each) as T[]);
    });
  }

  if (!isSSR && isReactive(each)) {
    subscribeWhileRendered(each as Reactive<T[]>, update);
  }

  return frag ?? document.createDocumentFragment();
}

// ---------------------------------------------------------------------------
// Task 3 — <Switch> and <Match when={}>
// ---------------------------------------------------------------------------

// A Match descriptor: its condition (or `is` value) plus a thunk that builds its
// children as real DOM (or SafeHtml in SSR string mode) each time the case
// becomes active.
interface MatchDescriptor {
  when?: unknown;
  // Present only for the value form: `<Match is>`.
  hasIs: boolean;
  is?: unknown;
  isDefault: boolean;
  childrenThunk: () => Node;
  expr?: string;
  loc?: string;
}

// Match returns a comment node tagged in this registry so Switch can detect it.
const _matchRegistry = new WeakMap<Comment, MatchDescriptor>();

interface MatchCommon {
  // Eager Node for direct callers; thunk when emitted by the compiler so the
  // case can be (re)built lazily as real DOM after hydration.
  children?: Node | (() => Node);
  // Compiler-recorded in `fast dev` for the hydration mismatch warning.
  __expr?: string;
  __loc?: string;
}

// One form per Match: a condition, a value, or the catch-all on its own.
export type MatchProps<T = unknown> = MatchCommon &
  (
    | { when: unknown; is?: never; default?: never }
    // Matches when the enclosing <Switch on> value is Object.is-equal to this
    // value, or to any element when an array is given.
    | { is: T | readonly T[]; when?: never; default?: never }
    // Renders when no other case matches, wherever it is written.
    | { default: true; when?: never; is?: never }
  );

export function Match<T = unknown>(props: MatchProps<T>): Node {
  const { when: rawWhen, is, children, __expr, __loc } = props;
  const hasIs = "is" in props;
  if (
    props.default === true &&
    (hasIs || props.when !== undefined) &&
    process.env.NODE_ENV !== "production"
  ) {
    throw new Error(
      `[fast] <Match default> at ${__loc ?? "an unknown location"} also has ${hasIs ? "is" : "when"}; default stands alone.`,
    );
  }
  if (hasIs && props.when !== undefined && process.env.NODE_ENV !== "production") {
    throw new Error(
      `[fast] <Match> at ${__loc ?? "an unknown location"} has both is and when; use is with <Switch on>, or when alone.`,
    );
  }
  const when = conditionSource(rawWhen);
  const childrenThunk = asThunk<Node>(
    children ??
      (_ssrStringMode ? (new SafeHtml("") as unknown as Node) : document.createDocumentFragment()),
  );
  const descriptor: MatchDescriptor = {
    when,
    hasIs,
    is,
    isDefault: props.default === true,
    childrenThunk,
    expr: __expr,
    loc: __loc,
  };

  if (_ssrStringMode) {
    // In SSR string mode we use a Comment-shaped sentinel object so the WeakMap
    // key type is satisfied. SafeHtml is cast through Comment only for registry
    // bookkeeping — the actual HTML is produced by Switch, not this anchor.
    const anchor = new SafeHtml("") as unknown as Comment;
    _matchRegistry.set(anchor, descriptor);
    return anchor as unknown as Node;
  }
  // Return a lightweight comment as a descriptor placeholder.
  // Switch reads back the condition and children thunk from the registry.
  const anchor = document.createComment("match");
  _matchRegistry.set(anchor, descriptor);
  return anchor;
}

export interface SwitchProps<T = unknown> {
  children?: Node | Node[];
  // Value form: the subject every `<Match is>` is compared against. A signal, or
  // an expression the compiler wraps like `when`.
  on?: Reactive<T> | T;
  // Compiler-recorded in `fast dev` for the hydration mismatch warning.
  __loc?: string;
}

function matchesValue(match: MatchDescriptor, on: unknown): boolean {
  if (!match.hasIs) return Boolean(readValue(match.when));
  const { is } = match;
  return Array.isArray(is) ? is.some((value) => Object.is(on, value)) : Object.is(on, is);
}

// The first matching case, else the default, else null. The default is looked up
// last so it can be written anywhere among the cases.
function firstMatch(matches: MatchDescriptor[], on: unknown): MatchDescriptor | null {
  for (const m of matches) {
    if (!m.isDefault && matchesValue(m, on)) return m;
  }
  return matches.find((m) => m.isDefault) ?? null;
}

// Enforces one form per Switch (value: `on` + `is`, or `when`) and one default.
// Dev throws naming the offender; production takes the first form seen (the
// Switch's own `on` comes before its cases) and the first default.
function checkCases(
  matches: MatchDescriptor[],
  hasOn: boolean,
  site: { id: string; loc?: string },
): MatchDescriptor[] {
  const dev = process.env.NODE_ENV !== "production";
  const switchAt = site.loc ?? `<Switch ${site.id}>`;
  const firstForm = matches.find((m) => !m.isDefault);
  const valueForm = hasOn || (!dev && (firstForm?.hasIs ?? false));
  const kept: MatchDescriptor[] = [];
  let seenDefault = false;
  for (const m of matches) {
    const at = m.loc ?? switchAt;
    if (m.isDefault) {
      if (seenDefault && dev) {
        throw new Error(
          `[fast] <Switch> at ${switchAt} has two <Match default> cases (second at ${at}); only one is allowed.`,
        );
      }
      if (seenDefault) continue;
      seenDefault = true;
      kept.push(m);
      continue;
    }
    if (m.hasIs !== valueForm) {
      if (dev) {
        const mismatch = hasOn
          ? `<Match when> at ${at} inside <Switch on> (${switchAt}); use <Match is> with on`
          : `<Match is> at ${at} inside a <Switch> without on (${switchAt}); add on to the Switch or use <Match when>`;
        throw new Error(`[fast] cannot mix on/is with when: ${mismatch}.`);
      }
      continue;
    }
    kept.push(m);
  }
  return kept;
}

export function Switch<T = unknown>(props: SwitchProps<T>): Node {
  const { children, __loc } = props;
  const on = flattenReactive(props.on);
  const hasOn = "on" in props;
  if (_ssrStringMode) {
    // Cast through Comment so the WeakMap key type is satisfied — the same
    // sentinel trick used in Match's SSR path above.
    const childArray: Comment[] = children
      ? Array.isArray(children)
        ? (children as Comment[])
        : [children as unknown as Comment]
      : [];

    const id = _nextControlFlowId();
    const matches = checkCases(
      childArray
        .filter((n): n is Comment => _matchRegistry.has(n))
        .map((n) => {
          // _matchRegistry.has(n) was just checked above, so the entry always exists.
          const entry = _matchRegistry.get(n);
          if (!entry) throw new Error("Invariant: missing Match registry entry");
          return entry;
        }),
      hasOn,
      { id, loc: __loc },
    );
    const matched = firstMatch(matches, readValue(on));
    const html = matched ? serializeChild(matched.childrenThunk()) : "";
    return wrapBranchMarkers(
      "switch",
      id,
      String(matches.indexOf(matched as MatchDescriptor)),
      html,
    ) as unknown as Node;
  }

  const id = _nextControlFlowId();
  const adopted = isHydrating ? findBranchMarkers("switch", id) : null;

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

  const matches = checkCases(
    childArray
      .filter((n): n is Comment => n instanceof Comment && _matchRegistry.has(n))
      // oxlint-disable-next-line typescript/no-non-null-assertion -- match guarantee
      .map((n) => _matchRegistry.get(n)!),
    hasOn,
    { id, loc: __loc },
  );

  // Track the active descriptor (not the node) since each activation builds a
  // fresh subtree via its thunk.
  let activeMatch: MatchDescriptor | null = null;

  // The active case's region; retired when another case replaces it.
  const owner = getErrorOwner();
  let caseScope: OwnerScope | null = null;
  const parentCleanup = getCleanupScope();
  let caseCleanup: CleanupScope | null = null;
  function buildCase(match: MatchDescriptor): Node {
    const scope = childScope(owner);
    caseScope = scope;
    caseCleanup = createCleanupScope(parentCleanup);
    return buildInCleanupScope(caseCleanup, () =>
      buildInScope(scope, () => _freshNode(match.childrenThunk())),
    );
  }

  function evaluate(): void {
    if (!start.parentNode) return;
    const matched = firstMatch(matches, readValue(on));
    if (matched === activeMatch) return;

    for (let node = start.nextSibling; node && node !== end; node = node.nextSibling) {
      fireUnmount(node);
    }
    clearBetween(start, end);
    retireScope(caseScope);
    caseScope = null;
    disposeScope(caseCleanup);
    caseCleanup = null;
    activeMatch = matched;
    if (!matched) return;
    const built = buildCase(matched);
    const inserted = built instanceof DocumentFragment ? Array.from(built.childNodes) : [built];
    insertBefore(end, built);
    // The first case is built into a detached fragment; whoever inserts it mounts it.
    if (start.isConnected) for (const node of inserted) fireMount(node);
    // U15: a flow's step change swapped this branch in; its heading takes focus.
    if (start.isConnected) claimStepFocus?.(inserted);
  }

  const hydrateMatch = isHydrating ? firstMatch(matches, readValue(on)) : null;
  const describeCase = (branch: string): string => {
    if (branch === "-1") return "no case";
    const match = matches[Number(branch)];
    if (match?.isDefault) return `case ${branch} (default)`;
    const expr = match?.expr;
    if (match === undefined || expr === undefined) return `case ${branch}`;
    return `case ${branch} (${match.hasIs ? `is={${expr}}` : whenText(expr)})`;
  };
  if (
    isHydrating &&
    skipMismatchedBranch(adopted, String(matches.indexOf(hydrateMatch as MatchDescriptor)), {
      kind: "<Switch>",
      id,
      loc: __loc,
      describe: describeCase,
    })
  ) {
    // What the server left between the anchors, so evaluate() replaces it.
    activeMatch = matches[Number(adopted?.branch)] ?? null;
    queueMicrotask(evaluate);
  } else if (isHydrating) {
    // Re-run the active case so nested h() collects event/text ids (bound to
    // the existing server DOM); adopt the server-rendered region in place.
    if (hydrateMatch) buildCase(hydrateMatch);
    activeMatch = hydrateMatch;
  } else if (!adopted) {
    evaluate();
  }

  // Subscribe to the `on` value and all reactive Match conditions.
  if (!isSSR) {
    if (isReactive(on)) subscribeWhileRendered(on, () => evaluate());
    for (const m of matches) {
      if (isReactive(m.when)) {
        subscribeWhileRendered(m.when, () => evaluate());
      }
    }
  }

  return frag ?? document.createDocumentFragment();
}

// ---------------------------------------------------------------------------
// Task 4 — <ErrorBoundary fallback={(err) => <El/>}>
//
// SSR writes <!--eb:cfN-->…<!--/eb:cfN:E.S.C--> around the boundary, where
// E.S.C are the id counters after it. A boundary that fell back on the server
// opens with <!--eb:cfN:err:E.S.C-->, the counters before its fallback ran.
// Hydration follows the server's result rather than re-deciding it: the client
// may throw where the server did not, or the reverse, and either way the ids
// after the boundary must still be numbered as the server numbered them.
// ---------------------------------------------------------------------------

export interface ErrorBoundaryProps {
  // The compiler wraps an element fallback in a thunk and leaves (err) => ...,
  // identifiers and calls as written; an eager Node is for direct callers.
  fallback: Node | ((err: Error, reset: () => void) => Node);
  // The compiler wraps JSX children in a thunk so ErrorBoundary can catch
  // synchronous render errors inside a try/catch. Eager children have already
  // run, so a throw from them cannot be caught here.
  children?: Node | (() => Node);
}

const BOUNDARY_TYPE = "eb";

interface BoundaryMarkers extends CfAnchors {
  // Counters before the server's fallback ran, or null when it rendered children.
  fallbackCounters: IdCounters | null;
  endCounters: IdCounters;
}

function renderFallback(
  fallback: ErrorBoundaryProps["fallback"],
  err: unknown,
  reset: () => void,
): Node {
  if (typeof fallback !== "function") return fallback;
  return fallback(err instanceof Error ? err : new Error(String(err)), reset);
}

function buildChildren(children: ErrorBoundaryProps["children"]): Node {
  if (typeof children === "function") return children();
  return children ?? document.createDocumentFragment();
}

function serializeBoundaryContent(res: unknown): string {
  return res instanceof SafeHtml ? res.html : String(res ?? "");
}

function parseCounters(text: string): IdCounters | null {
  const parts = text.split(".").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n))) return null;
  return parts as unknown as IdCounters;
}

function findBoundaryMarkers(id: string): BoundaryMarkers | null {
  if (typeof document === "undefined") return null;
  const root = _getHydrationRoot() ?? document.getElementById("root") ?? document.body;
  if (!root) return null;

  const open = `${BOUNDARY_TYPE}:${id}`;
  const failedOpen = `${open}:err:`;
  const close = `/${BOUNDARY_TYPE}:${id}:`;
  const walker = (root.ownerDocument ?? document).createTreeWalker(root, NodeFilter.SHOW_COMMENT);

  let start: Comment | null = null;
  let fallbackCounters: IdCounters | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value = node.nodeValue ?? "";
    if (!start && (value === open || value.startsWith(failedOpen))) {
      start = node as Comment;
      if (value !== open) fallbackCounters = parseCounters(value.slice(failedOpen.length));
    } else if (start && value.startsWith(close)) {
      const endCounters = parseCounters(value.slice(close.length));
      if (!endCounters) return null;
      return { start, end: node as Comment, fallbackCounters, endCounters };
    }
  }
  return null;
}

export function ErrorBoundary({ fallback, children }: ErrorBoundaryProps): Node {
  const id = _nextControlFlowId();
  // The boundary around this one: where a throwing fallback goes.
  const parent = getErrorOwner();

  if (_ssrStringMode) {
    let open = `${BOUNDARY_TYPE}:${id}`;
    let html: string;
    try {
      html = serializeBoundaryContent(typeof children === "function" ? children() : children);
    } catch (err) {
      open += `:err:${_getIdCounters().join(".")}`;
      html = serializeBoundaryContent(renderFallback(fallback, err, () => {}));
    }
    const close = `/${BOUNDARY_TYPE}:${id}:${_getIdCounters().join(".")}`;
    return new SafeHtml(`<!--${open}-->${html}<!--${close}-->`) as unknown as Node;
  }

  const markers = isHydrating ? findBoundaryMarkers(id) : null;
  const start = markers?.start ?? document.createComment("error-boundary");
  const end = markers?.end ?? document.createComment("/error-boundary");

  // The scope of whatever is between the anchors now: the children, or the
  // fallback. Each build gets a fresh one, retired when it is replaced.
  let contentScope: OwnerScope | null = null;
  const parentCleanup = getCleanupScope();
  let contentCleanup: CleanupScope | null = null;
  function newContentCleanup(): CleanupScope {
    contentCleanup = createCleanupScope(parentCleanup);
    return contentCleanup;
  }

  function buildChildrenScoped(): Node {
    const scope = createOwnerScope(showFallback);
    contentScope = scope;
    return buildInCleanupScope(newContentCleanup(), () =>
      buildInScope(scope, () => buildChildren(children)),
    );
  }

  // A throw from the fallback, now or from a compute inside it later, goes to
  // the boundary around this one, or to the trigger when there is none.
  function buildFallback(err: unknown): Node {
    const scope = createOwnerScope(escalate);
    contentScope = scope;
    return buildInCleanupScope(newContentCleanup(), () =>
      buildInScope(scope, () => renderFallback(fallback, err, reset)),
    );
  }

  function escalate(err: unknown): void {
    if (parent === null) throw err;
    parent.handle(err);
  }

  function buildChildrenOrFallback(): Node {
    try {
      return buildChildrenScoped();
    } catch (err) {
      return buildFallback(err);
    }
  }

  function replaceContent(build: () => Node): void {
    if (!start.parentNode) return;
    retireScope(contentScope);
    for (let node = start.nextSibling; node && node !== end; node = node.nextSibling) {
      fireUnmount(node);
    }
    clearBetween(start, end);
    disposeScope(contentCleanup);
    contentCleanup = null;
    let content: Node;
    try {
      content = build();
    } catch (err) {
      escalate(err);
      return;
    }
    const roots = content instanceof DocumentFragment ? Array.from(content.childNodes) : [content];
    insertBefore(end, content);
    for (const node of roots) fireMount(node);
  }

  function showFallback(err: unknown): void {
    // Retired now, not at the swap: a second throw before a deferred swap is dropped.
    retireScope(contentScope);
    // h() builds no real DOM while hydrating, so the swap waits until it ends.
    if (isHydrating) queueMicrotask(() => replaceContent(() => buildFallback(err)));
    else replaceContent(() => buildFallback(err));
  }

  function reset(): void {
    replaceContent(buildChildrenOrFallback);
  }

  // Hydrate over the server's result. Nodes built here are discarded: running a
  // branch only collects its ids, which bind to the server's DOM.
  function hydrateBoundary({ fallbackCounters, endCounters }: BoundaryMarkers): void {
    if (fallbackCounters) {
      _setIdCounters(fallbackCounters);
      // The server's error never reaches the client, only what its fallback rendered.
      buildFallback(new Error("ErrorBoundary: the server rendered the fallback"));
      _setIdCounters(endCounters);
      return;
    }

    let clientError: { err: unknown } | null = null;
    try {
      buildChildrenScoped();
    } catch (err) {
      clientError = { err };
    }
    _setIdCounters(endCounters);
    if (clientError === null) return;

    const { err } = clientError;
    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "[fast] hydration mismatch: ErrorBoundary children threw on the client but not on the server; showing the fallback",
        err,
      );
    }
    queueMicrotask(() => {
      if (start.isConnected) replaceContent(() => buildFallback(err));
    });
  }

  if (markers) {
    hydrateBoundary(markers);
    return document.createDocumentFragment();
  }

  const frag = document.createDocumentFragment();
  frag.append(start, buildChildrenOrFallback(), end);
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
    return wrapBranchMarkers("if", id, val ? "1" : "0", serializeChild(n)) as unknown as Node;
  }

  const id = _nextControlFlowId();
  const adopted = isHydrating ? findBranchMarkers("if", id) : null;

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

  // The shown branch's region; retired when the branch is cleared.
  const owner = getErrorOwner();
  let branchScope: OwnerScope | null = null;
  const parentCleanup = getCleanupScope();
  let branchCleanup: CleanupScope | null = null;
  function buildBranch(val: unknown): Node | null {
    const render = val ? renderThen : renderElse;
    if (!render) return null;
    const scope = childScope(owner);
    branchScope = scope;
    branchCleanup = createCleanupScope(parentCleanup);
    return buildInCleanupScope(branchCleanup, () =>
      buildInScope(scope, () => {
        const node = render();
        return node === null ? null : _freshNode(node);
      }),
    );
  }

  // Rebuild the active branch as real DOM between the anchors (post-hydration /
  // CSR reactive update).
  function update(val: unknown): void {
    if (!start.parentNode) return;
    clearBetween(start, end);
    retireScope(branchScope);
    branchScope = null;
    disposeScope(branchCleanup);
    branchCleanup = null;
    current = buildBranch(val);
    if (current) insertBefore(end, current);
  }

  const initialVal = readValue(condition);
  const describeIf = (branch: string): string => (branch === "1" ? "true" : "false");
  if (
    isHydrating &&
    skipMismatchedBranch(adopted, initialVal ? "1" : "0", {
      kind: "conditional",
      id,
      describe: describeIf,
    })
  ) {
    queueMicrotask(() => update(readValue(condition)));
  } else if (isHydrating) {
    // Re-run the active branch so nested h() collects event/text ids (bound to
    // the existing server DOM by hydrateApp); the produced node is discarded.
    buildBranch(initialVal);
  } else if (!adopted) {
    current = buildBranch(initialVal);
    if (current) insertBefore(end, current);
  }

  if (!isSSR && isReactive(condition)) {
    subscribeWhileRendered(condition, update);
  }

  return frag ?? document.createDocumentFragment();
}
