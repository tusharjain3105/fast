// ---------------------------------------------------------------------------
// TrustedHtml: the only value the innerHTML prop inserts as markup (PRD-163).
// ---------------------------------------------------------------------------

// Symbol.for, so a second copy of this module (a dev server and a bundle side by
// side) still recognises the brand.
const TRUSTED_HTML: unique symbol = Symbol.for("fast.trustedHtml");

/**
 * An HTML string someone vouched for. Only `trustedHtml()` (and, later,
 * `sanitizeHtml()`) make one, so a plain string can never reach `innerHTML`.
 */
export interface TrustedHtml {
  readonly [TRUSTED_HTML]: string;
}

/** The attribute every render path writes on an element whose content is innerHTML. */
export const TRUSTED_HTML_ATTRIBUTE = "data-fast-html";

/**
 * Marks `html` as trusted, unchanged, for the `innerHTML` prop. Use it for HTML
 * the app produced itself; scripts in it never run, but anything else does.
 */
export function trustedHtml(html: string): TrustedHtml {
  if (typeof html !== "string") {
    throw new TypeError(`[fast] trustedHtml() takes a string, got ${typeof html}.`);
  }
  return Object.freeze({
    [TRUSTED_HTML]: html,
    // Shown as text where markup is not expected, such as a JSX child.
    toString: (): string => html,
  });
}

export function isTrustedHtml(value: unknown): value is TrustedHtml {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<symbol, unknown>)[TRUSTED_HTML] === "string"
  );
}

function isDev(): boolean {
  return process.env.NODE_ENV !== "production";
}

/**
 * The markup an innerHTML value inserts. Nullish inserts nothing. Anything else
 * that is not TrustedHtml throws in dev and inserts nothing in production, so a
 * plain string is never parsed as HTML.
 */
export function _trustedHtmlText(value: unknown, tag: string): string {
  if (isTrustedHtml(value)) return inertMarkers(value[TRUSTED_HTML]);
  if (value === null || value === undefined) return "";
  if (isDev()) {
    const hint =
      typeof value === "object"
        ? " TrustedHtml does not survive JSON (rpc, loaders): return the string and wrap it" +
          " with trustedHtml() where you render it."
        : " Wrap HTML you trust in trustedHtml(); a plain string is never inserted as markup.";
    throw new TypeError(
      `[fast] <${tag} innerHTML> takes a TrustedHtml, got ${typeof value}.${hint}`,
    );
  }
  return "";
}

// Fast's marker comments all start with a letter or a slash (fast:, /fast,
// dynamic-hole:, outlet-N-start, show:, r:, ...). A space after `<!--` keeps such
// a comment a comment, invisible as before, but no server-side scan for Fast's
// markers can match it. Every other comment, and all text, is left as given.
const MARKER_COMMENT = /<!--(?=[a-zA-Z/])/g;

function inertMarkers(html: string): string {
  return html.includes("<!--") ? html.replace(MARKER_COMMENT, "<!-- ") : html;
}

// Elements whose content a browser reads as raw text, runs as code or keeps
// inert: innerHTML on them is never what the developer meant.
const NO_INNER_HTML = new Set([
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "noscript",
  "plaintext",
  "template",
]);

/**
 * The checks on an element given innerHTML. In dev, children, a void element or
 * a bind: prop throw. In production innerHTML wins over children, while a void
 * element and a bound field ignore it (the binding owns a field's content), the
 * same on every render path. Returns whether the element takes the content.
 */
export function _checkInnerHtml(
  tag: string,
  hasChildren: boolean,
  isVoid: boolean,
  hasBinding = false,
): boolean {
  if (NO_INNER_HTML.has(tag)) {
    if (isDev()) {
      throw new Error(
        `[fast] <${tag}> cannot take innerHTML: its content is raw text, code or inert, ` +
          "never inserted HTML.",
      );
    }
    return false;
  }
  if (isVoid) {
    if (isDev()) throw new Error(`[fast] <${tag}> is a void element and cannot take innerHTML.`);
    return false;
  }
  if (hasBinding) {
    if (isDev()) {
      throw new Error(
        `[fast] <${tag}> has both innerHTML and a bind: prop. The binding sets the field's ` +
          "content, so give it one or the other.",
      );
    }
    return false;
  }
  if (hasChildren && isDev()) {
    throw new Error(
      `[fast] <${tag}> has both innerHTML and children. innerHTML replaces the element's ` +
        "content, so give it one or the other.",
    );
  }
  return true;
}

// Real children: anything h() would render. JSX passes one undefined child for none.
export function _hasRenderedChildren(children: unknown[]): boolean {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) {
      if (_hasRenderedChildren(child)) return true;
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Whether `node` lies inside an element whose content came from innerHTML.
 * Hydration's lookups use it to skip that content, which is the app's markup,
 * not Fast's, even when it holds Fast-looking markers.
 */
export function _insideTrustedHtml(node: Node): boolean {
  return (node.parentElement?.closest(`[${TRUSTED_HTML_ATTRIBUTE}]`) ?? null) !== null;
}

// During a hydration pass, whether each root holds innerHTML content is asked
// once: a page without any pays one query per root, not one per lookup.
let passDepth = 0;
const passAnswers = new Map<Node, boolean>();

/** Starts a hydration pass; nested passes share the outer one's answers. Internal. */
export function _beginTrustedHtmlPass(): void {
  passDepth++;
}

/** Ends a hydration pass. Internal. */
export function _endTrustedHtmlPass(): void {
  passDepth = Math.max(0, passDepth - 1);
  if (passDepth === 0) passAnswers.clear();
}

/** The client just wrote innerHTML content, so cached answers may be stale. Internal. */
export function _trustedHtmlWritten(): void {
  passAnswers.clear();
}

/** Whether `root` holds an element whose content came from innerHTML. */
export function _holdsTrustedHtml(root: Node): boolean {
  const known = passAnswers.get(root);
  if (known !== undefined) return known;
  const parent = root as ParentNode;
  const holds =
    typeof parent.querySelector === "function" &&
    parent.querySelector(`[${TRUSTED_HTML_ATTRIBUTE}]`) !== null;
  if (passDepth > 0) passAnswers.set(root, holds);
  return holds;
}

/** root.querySelector(selector), never matching inside innerHTML content. */
export function _queryOutsideTrustedHtml(root: ParentNode, selector: string): Element | null {
  const first = root.querySelector(selector);
  if (first === null || !_holdsTrustedHtml(root as Node) || !_insideTrustedHtml(first)) {
    return first;
  }
  for (const el of root.querySelectorAll(selector)) if (!_insideTrustedHtml(el)) return el;
  return null;
}

/**
 * The element with Fast's own id `id` (fast-step-announcer, __fast-mini-studio),
 * never one inside innerHTML content: content that forged the id comes first in
 * the document, so getElementById would return it.
 */
export function _fastElementById(id: string): Element | null {
  if (typeof document === "undefined") return null;
  return _queryOutsideTrustedHtml(document, `[id="${id}"]`);
}

/**
 * Fast's own JSON data script `id` (fast-state, fast-flow-state): a
 * `<script type="application/json">`, never an element of another tag that
 * borrowed the id and never one inside innerHTML content.
 */
export function _fastDataScript(id: string): HTMLScriptElement | null {
  if (typeof document === "undefined") return null;
  const selector = `script[id="${id}"][type="application/json"]`;
  return _queryOutsideTrustedHtml(document, selector) as HTMLScriptElement | null;
}

/** root.querySelectorAll(selector), leaving out matches inside innerHTML content. */
export function _queryAllOutsideTrustedHtml(root: ParentNode, selector: string): Element[] {
  const all = Array.from(root.querySelectorAll(selector));
  if (all.length === 0 || !_holdsTrustedHtml(root as Node)) return all;
  return all.filter((el) => !_insideTrustedHtml(el));
}

/**
 * A walker over the comments under `root`, skipping innerHTML content. The plain
 * comment walker, with its early exit, when `root` holds none.
 */
export function _hydrationCommentWalker(root: Node): TreeWalker {
  const doc = root.ownerDocument ?? document;
  if (!_holdsTrustedHtml(root)) return doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  return doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node: Node): number {
      if (node.nodeType === Node.COMMENT_NODE) return NodeFilter.FILTER_ACCEPT;
      return (node as Element).hasAttribute(TRUSTED_HTML_ATTRIBUTE)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_SKIP;
    },
  });
}
