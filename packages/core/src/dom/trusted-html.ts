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
  if (isTrustedHtml(value)) return value[TRUSTED_HTML];
  if (value === null || value === undefined) return "";
  if (isDev()) {
    throw new TypeError(
      `[fast] <${tag} innerHTML> takes a TrustedHtml, got ${typeof value}. ` +
        "Wrap HTML you trust in trustedHtml(); a plain string is never inserted as markup.",
    );
  }
  return "";
}

/**
 * The checks on an element given innerHTML. In dev, children or a void element
 * throw; in production innerHTML wins and a void element ignores it, the same on
 * every render path. Returns whether the element takes the content.
 */
export function _checkInnerHtml(tag: string, hasChildren: boolean, isVoid: boolean): boolean {
  if (isVoid) {
    if (isDev()) throw new Error(`[fast] <${tag}> is a void element and cannot take innerHTML.`);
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

/**
 * A walker over the comments under `root`, skipping innerHTML content. The plain
 * comment walker when `root` holds none, so pages without innerHTML pay one
 * querySelector.
 */
export function _hydrationCommentWalker(root: Node): TreeWalker {
  const doc = root.ownerDocument ?? document;
  const parent = root as ParentNode;
  if (
    typeof parent.querySelector !== "function" ||
    !parent.querySelector(`[${TRUSTED_HTML_ATTRIBUTE}]`)
  ) {
    return doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  }
  return doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(node: Node): number {
      if (node.nodeType === Node.COMMENT_NODE) return NodeFilter.FILTER_ACCEPT;
      return (node as Element).hasAttribute(TRUSTED_HTML_ATTRIBUTE)
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_SKIP;
    },
  });
}
