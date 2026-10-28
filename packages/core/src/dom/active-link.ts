// Active links (PRD-133). An internal <a> whose path is the current page gets
// aria-current="page", and its `activeClass` joins its class list while it matches.
//
// Cheap by design: links stay plain static markup. The server marks the finished
// HTML in one pass over it, and the browser keeps one url.pathname subscription
// that updates every link in the document in one pass. A link built later by a
// client render is marked when it is created.

import { runInCleanupScope } from "../reactivity/cleanup";
import { compute } from "../reactivity/compute";
import { snapshot } from "../reactivity/context";
import { _isDev } from "../reactivity/env";
import { url } from "../router/url";
import { escapeAttr } from "./escape";

let ariaCurrentEnabled = true;

/**
 * Turns automatic `aria-current="page"` on or off; fast.config.ts `routes.ariaCurrent`.
 * The server and the client entry both call it, so their markup agrees.
 */
export function setAriaCurrent(enabled: boolean): void {
  ariaCurrentEnabled = enabled;
}

type Reactive = { readonly value: unknown; subscribe(cb: (v: unknown) => void): () => void };

function isReactive(v: unknown): v is Reactive {
  return (
    v !== null &&
    typeof v === "object" &&
    "value" in v &&
    typeof (v as Record<string, unknown>).subscribe === "function"
  );
}

function current(v: unknown): unknown {
  let value = v;
  while (isReactive(value)) value = value.value;
  return value;
}

/** `/x/` and `/x` are one page; the root stays `/`. */
function normalizePath(path: string): string {
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

/** The path an internal href points at, without query or hash; null for any other href. */
export function internalPath(href: unknown): string | null {
  if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//")) return null;
  const end = href.search(/[?#]/);
  return normalizePath(end === -1 ? href : href.slice(0, end));
}

function classTokens(value: unknown): string[] {
  const resolved = current(value);
  if (resolved === null || resolved === undefined || resolved === false) return [];
  return String(resolved)
    .split(/\s+/)
    .filter((token) => token !== "");
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

let serverPath: (() => string | null) | null = null;

/** Installed by the SSR layer: the request's path without going through `url`. */
export function _setServerPathSource(source: () => string | null): void {
  serverPath = source;
}

function pathname(): string {
  return serverPath?.() ?? snapshot(() => url.pathname);
}

/**
 * Server props for an <a> with `activeClass`: the class joined while the link is the
 * current page, as a plain value. `activeClass` stays in the props, so the element
 * gets the hydration marker that tells the browser which class is its own.
 */
export function _serverActiveClass(props: Record<string, unknown>): Record<string, unknown> {
  const path = internalPath(current(props.href));
  if (path === null || path !== normalizePath(pathname())) return props;
  const { class: classValue, className, ...rest } = props;
  rest.className = [
    ...classTokens(classValue),
    ...classTokens(className),
    ...classTokens(props.activeClass),
  ].join(" ");
  return rest;
}

const HREF = ' href="';

/**
 * Marks the links to `path` in rendered markup with aria-current="page": an `<a>`
 * whose href path (query and hash ignored, a trailing slash either way) is `path`,
 * unless it carries an aria-current of its own. One indexOf scan of the markup.
 */
export function markActiveLinksHtml(html: string, path: string = pathname()): string {
  if (!ariaCurrentEnabled) return html;
  const page = normalizePath(path);
  // "/" alone would match every internal href; the root needs its closing quote.
  const needle = page === "/" ? `${HREF}/` : HREF + escapeAttr(page);
  let out = "";
  let from = 0;
  let at = html.indexOf(needle);
  while (at !== -1) {
    let end = at + needle.length;
    // A trailing slash is the same page, unless this is the root.
    if (page !== "/" && html.charCodeAt(end) === 47) end++;
    const next = html.charCodeAt(end);
    // `"`, `?` or `#`: the href is this path, not a longer one.
    if (next === 34 || next === 63 || next === 35) {
      const open = html.lastIndexOf("<", at);
      const close = html.indexOf(">", end);
      const aria = html.indexOf(" aria-current=", open);
      if (
        html.startsWith("<a", open) &&
        (html.charCodeAt(open + 2) === 32 || html.charCodeAt(open + 2) === 10) &&
        (aria === -1 || aria > close)
      ) {
        out += `${html.slice(from, close)} aria-current="page"`;
        from = close;
      }
    }
    at = html.indexOf(needle, end);
  }
  return from === 0 ? html : out + html.slice(from);
}

// A page render marks only what needs it. A static template marks its own markup
// once per path and caches it; any other markup with a link sets `pending`, and the
// page's finished markup gets one pass. Outside a page render nothing is marked.
const ssrLinks = { marking: false, pending: false, page: null as string | null };

/** Whether `html` holds an `<a` tag. */
export function _hasLink(html: string): boolean {
  return html.includes("<a ") || html.includes("<a\n");
}

/** Called by a server render path that wrote an `<a>` without marking it. */
export function _ssrLinkEmitted(): void {
  ssrLinks.pending = true;
}

/** Runs a page render with link marking on; returns its markup marked. */
export function _renderMarkingLinks(render: () => string): string {
  const { marking, pending, page } = ssrLinks;
  ssrLinks.marking = ariaCurrentEnabled;
  ssrLinks.pending = false;
  ssrLinks.page = null;
  try {
    const html = render();
    return ssrLinks.marking && ssrLinks.pending ? markActiveLinksHtml(html, renderPage()) : html;
  } finally {
    ssrLinks.marking = marking;
    ssrLinks.pending = pending;
    ssrLinks.page = page;
  }
}

// The request's page, read once per page render.
function renderPage(): string {
  ssrLinks.page ??= normalizePath(pathname());
  return ssrLinks.page;
}

const staticMarked = new WeakMap<object, Map<string, string> | null>();
const STATIC_CACHE_PATHS = 64;

/** A static template's markup for this page render, its links marked. */
export function _markedStaticHtml(template: { html: string }): string {
  if (!ssrLinks.marking) return template.html;
  let cache = staticMarked.get(template);
  if (cache === undefined) {
    cache = _hasLink(template.html) ? new Map() : null;
    staticMarked.set(template, cache);
  }
  if (cache === null) return template.html;
  const page = renderPage();
  let html = cache.get(page);
  if (html === undefined) {
    html = markActiveLinksHtml(template.html, page);
    if (cache.size >= STATIC_CACHE_PATHS) cache.clear();
    cache.set(page, html);
  }
  return html;
}

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------

// aria-current values Fast wrote, so a later pass may remove them.
const marked = new WeakSet<Element>();
// Links whose aria-current the app set; Fast never touches them.
const authored = new WeakSet<Element>();
const activeClassOf = new WeakMap<Element, unknown>();
const appliedClass = new WeakMap<Element, string[]>();

/** Records the `activeClass` of a link built or hydrated in the browser. */
export function _setActiveClass(el: Element, value: unknown): void {
  activeClassOf.set(el, value);
}

/** Records that the app set this link's aria-current itself. */
export function _setAuthoredAriaCurrent(el: Element): void {
  authored.add(el);
}

function linkPath(a: HTMLAnchorElement): string | null {
  const raw = a.getAttribute("href");
  if (raw === null || raw === "" || raw.startsWith("#")) return null;
  let target: URL;
  try {
    target = new URL(raw, location.href);
  } catch {
    return null;
  }
  if (target.origin !== location.origin) return null;
  return normalizePath(target.pathname);
}

/** Brings one link's aria-current and activeClass up to date with `page`. */
export function _markLink(a: HTMLAnchorElement, page: string = normalizePath(pathname())): void {
  const active = linkPath(a) === page;
  if (ariaCurrentEnabled && !authored.has(a)) {
    const value = a.getAttribute("aria-current");
    if (value !== null && value !== "page" && !marked.has(a)) {
      // Rendered by the server with the app's own value.
      authored.add(a);
    } else if (active) {
      if (value !== "page") a.setAttribute("aria-current", "page");
      marked.add(a);
    } else if (value !== null) {
      a.removeAttribute("aria-current");
    }
  }
  if (!activeClassOf.has(a)) return;
  const wanted = active ? classTokens(activeClassOf.get(a)) : [];
  for (const token of appliedClass.get(a) ?? []) {
    if (!wanted.includes(token)) a.classList.remove(token);
  }
  for (const token of wanted) a.classList.add(token);
  appliedClass.set(a, wanted);
}

/** Updates every link under `root` in one pass. */
export function _markAllLinks(root: ParentNode = document): void {
  const page = normalizePath(pathname());
  for (const a of root.querySelectorAll("a[href]")) _markLink(a as HTMLAnchorElement, page);
}

let stopUpdater: (() => void) | null = null;

/** The one url.pathname subscription that keeps every link current. */
export function _ensureActiveLinkUpdater(): void {
  if (stopUpdater !== null || typeof document === "undefined") return;
  // Made by the first link rendered, it serves every link: never part of a scope.
  stopUpdater = runInCleanupScope(null, () =>
    compute(() => url.pathname).subscribe(() => _markAllLinks()),
  );
}

/** Test seam: drops the subscription, for a test that replaced the url store. */
export function _resetActiveLinkUpdater(): void {
  stopUpdater?.();
  stopUpdater = null;
}

let warnedDataActive = false;

/**
 * data-active used to name a class to apply on the active link. It is a plain
 * attribute now, so a class name there silently stops working without this.
 */
export function _hintOldDataActive(props: Record<string, unknown>): void {
  if (warnedDataActive || !("data-active" in props) || !_isDev()) return;
  const value = current(props["data-active"]);
  if (typeof value !== "string" || value === "true" || value === "false") return;
  warnedDataActive = true;
  console.warn(
    `[fast] <a href="${String(current(props.href))}" data-active="${value}">: data-active is a plain ` +
      `attribute now and no longer applies a class. Write activeClass="${value}" for that, or style ` +
      `[aria-current="page"], which Fast sets on the link to the current page.`,
  );
}
