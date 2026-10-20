// What a page or layout may return (PRD-134): anything a JSX child may be.
// The router, the server render and hot replacement all need a Node or a string
// of markup, so every place a route component's result is used goes through here.

import { markActiveLinksHtml } from "./active-link";
import { escapeHtml, SafeHtml } from "./h";

/** One value a page or layout may return. Booleans, null and undefined render nothing. */
export type PageResultItem = Node | string | number | bigint | boolean | null | undefined;

/** A page or layout's return value: one item, or arrays of them, nested to any depth. */
export type PageResult = PageResultItem | readonly PageResult[];

function rendersNothing(value: unknown): boolean {
  return value === null || value === undefined || typeof value === "boolean";
}

function appendResult(parent: DocumentFragment, value: unknown): void {
  if (rendersNothing(value)) return;
  if (Array.isArray(value)) {
    for (const item of value) appendResult(parent, item);
    return;
  }
  parent.appendChild(value instanceof Node ? value : document.createTextNode(String(value)));
}

/** A route component's result as one Node for the client Outlet and hot replacement. */
export function pageResultNode(value: unknown): Node {
  if (value instanceof Node) return value;
  const fragment = document.createDocumentFragment();
  appendResult(fragment, value);
  // An empty text node rather than an empty fragment: hot replacement needs a
  // node in the document to put the edited page in front of.
  if (fragment.firstChild === null) return document.createTextNode("");
  if (fragment.childNodes.length === 1) return fragment.firstChild;
  return fragment;
}

/** A route component's result as markup, for the server render. */
export function pageResultHtml(value: unknown): string {
  if (value instanceof SafeHtml) return value.html;
  if (rendersNothing(value)) return "";
  if (Array.isArray(value)) {
    let html = "";
    for (const item of value) html += pageResultHtml(item);
    return html;
  }
  return escapeHtml(String(value));
}

/** A server navigation partial's markup, its links marked. Internal. */
export function _pageResultSSR(value: unknown): Node {
  return new SafeHtml(markActiveLinksHtml(pageResultHtml(value))) as unknown as Node;
}
