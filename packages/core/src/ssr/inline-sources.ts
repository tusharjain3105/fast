// ---------------------------------------------------------------------------
// ssr/inline-sources.ts: the CSP source expressions Fast's own inline content
// needs, per response (PRD-77 FR2).
//
// Fast marks each inline <script> and <style> it emits with a nonce attribute
// whose value is a slot, random per process. Sealing a finished document turns
// every mark into the response's nonce (ssr, client) or drops it and hashes
// the block's bytes (static, isr, ppr: HTML generated once, where a nonce would
// be a constant anyone can read off the page). Only marked blocks are covered.
// Besides Fast's own blocks, the one thing marked is a <script src> the app
// writes in JSX whose URL is on this origin or listed in csp.scriptSrc, decided
// from the prop's value as it renders (_trustAppScripts). An inline script body,
// another origin, or anything in HTML an app inserts raw is never marked, and the
// policy blocks it.
// ---------------------------------------------------------------------------

import { createHash, randomBytes } from "node:crypto";

import { _setScriptTrust } from "../dom/h";
import { _responseScope, _runInResponseScope } from "../server/response-scope";

/** The source expressions a response's inline content needs, per directive. */
export interface InlineSources {
  scriptSrc: string[];
  styleSrc: string[];
}

export type InlinePolicy = "nonce" | "hash";

/**
 * The placeholder nonce on Fast's own blocks until the response is sealed. Never
 * served: sealing replaces or drops every one. Random so content rendered into a
 * page cannot carry a mark of its own.
 */
export const _INLINE_SLOT = `fast-${randomBytes(18).toString("base64url")}`;

/** Marks a block covered by the page's policy: its nonce, or a hash of its bytes. */
export const _INLINE_MARK = ` nonce="${_INLINE_SLOT}"`;

/**
 * Marks a block made fresh for each request (the PPR holes patch). It gets the
 * response's nonce even on a hashed page, so its bytes never need hashing.
 */
export const _PER_REQUEST_MARK = ` nonce="${_INLINE_SLOT}-r"`;

const MARKED_BLOCK = new RegExp(
  `<(script|style)\\b([^>]*?) nonce="${_INLINE_SLOT}(-r)?"([^>]*)>([\\s\\S]*?)</\\1>`,
  "g",
);

// A run of marked <link> tags: a built page's modulepreload links (PRD-69).
const MARKED_LINKS = new RegExp(`(?:<link\\b[^>]*? nonce="${_INLINE_SLOT}"[^>]*>)+`, "g");

/** Static, ISR and PPR HTML is generated once and served to everyone, so it is hashed. */
export function _inlinePolicyFor(renderMode: string): InlinePolicy {
  return renderMode === "static" || renderMode === "isr" || renderMode === "ppr" ? "hash" : "nonce";
}

function newNonce(): string {
  return randomBytes(16).toString("base64");
}

/** A fresh nonce, as `_sealInline` makes one per response. */
export function _newNonce(): string {
  return newNonce();
}

const ANY_MARK = new RegExp(` nonce="${_INLINE_SLOT}(?:-r)?"`);

/**
 * A fixed piece of a document (a shell made once per route) split at its marks, so each
 * response seals it with `parts.join(attribute)` instead of searching it again. Joined with
 * ` nonce="..."` it is what `_sealInline` makes of it with the "nonce" policy; joined with ""
 * it is `_unmarkInline`'s.
 */
export function _splitAtMarks(html: string): string[] {
  return html.split(ANY_MARK);
}

/** Every mark in `html` turned into `attribute`, as `_sealInline` seals with a nonce. */
export function _fillMarks(html: string, attribute: string): string {
  if (!html.includes(_INLINE_SLOT)) return html;
  return html.replaceAll(_PER_REQUEST_MARK, attribute).replaceAll(_INLINE_MARK, attribute);
}

function sha256Source(content: string): string {
  return `'sha256-${createHash("sha256").update(content, "utf8").digest("base64")}'`;
}

function addOnce(list: string[], source: string): void {
  if (!list.includes(source)) list.push(source);
}

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&quot;": '"',
  "&#39;": "'",
  "&lt;": "<",
  "&gt;": ">",
};

function attributesOf(text: string): [string, string][] {
  const attributes: [string, string][] = [];
  for (const match of text.matchAll(/([^\s="'>/]+)(?:="([^"]*)")?/g)) {
    const value = (match[2] ?? "").replace(/&(?:amp|quot|#39|lt|gt);/g, (e) => ENTITIES[e] ?? e);
    attributes.push([match[1] as string, value]);
  }
  return attributes;
}

/**
 * An external script on a hashed page. 'strict-dynamic' ignores host sources,
 * so a parser-inserted <script src> would be blocked; a hashed inline script that
 * inserts it is trusted, and so is what it inserts. async = false keeps the
 * scripts it inserts in document order.
 */
function loaderFor(attributes: string): string {
  const parsed = attributesOf(attributes);
  const list = JSON.stringify(parsed).replace(/</g, "\\u003c");
  // An inserted script is async unless told otherwise: an async one the app wrote
  // stays async. defer's timing is not kept: a deferred script runs in order with
  // the others, once inserted, which can be before the document finishes parsing.
  const order = parsed.some(([name]) => Object.is(name, "async")) ? "" : "s.async=false;";
  return (
    `(function(){var c=document.currentScript,s=document.createElement("script");` +
    `${list}.forEach(function(a){s.setAttribute(a[0],a[1])});` +
    `${order}c.parentNode.insertBefore(s,c.nextSibling)})()`
  );
}

/**
 * Modulepreload links on a hashed page. A link has no bytes to hash, so a hashed script
 * adds them; links a script adds are allowed by 'strict-dynamic'.
 */
function preloadLoaderFor(links: string): string {
  const hrefs = [...links.matchAll(/<link\b([^>]*)>/g)].flatMap((match) =>
    attributesOf(match[1] ?? "").flatMap(([name, value]) =>
      Object.is(name, "href") ? [value] : [],
    ),
  );
  const list = JSON.stringify(hrefs).replace(/</g, "\\u003c");
  return (
    `(function(){var c=document.currentScript;${list}.forEach(function(h){` +
    `var l=document.createElement("link");l.rel="modulepreload";l.href=h;` +
    `c.parentNode.insertBefore(l,c)})})()`
  );
}

/**
 * An inline module on a hashed page (the dev boot script). Its hash lets it run,
 * but its static imports inherit "parser-inserted" and 'strict-dynamic' refuses
 * them. Inserted by a hashed loader it is not parser-inserted, so its imports are
 * trusted; the policy lists its own hash too, for its inline text.
 */
function moduleLoaderFor(attributes: string, body: string): string {
  const list = JSON.stringify(attributesOf(attributes)).replace(/</g, "\\u003c");
  const text = JSON.stringify(body).replace(/</g, "\\u003c");
  return (
    `(function(){var c=document.currentScript,s=document.createElement("script");` +
    `${list}.forEach(function(a){s.setAttribute(a[0],a[1])});` +
    `s.textContent=${text};c.parentNode.insertBefore(s,c.nextSibling)})()`
  );
}

export type SealOptions = {
  /**
   * fast dev: a hashed page lists one per-request nonce in script-src and style-src,
   * worn by its per-request blocks, so dev tooling always has one to borrow. A
   * style block the HMR client rewrites would no longer match its hash, and a style
   * a CSS import adds has none.
   */
  lendNonce?: boolean;
};

/**
 * Seals a finished document: every marked block gets the nonce or is hashed, and
 * the sources say what the policy must allow. Hashes come from the bytes being
 * served, so a block whose content varies by request stays covered.
 */
export function _sealInline(
  html: string,
  policy: InlinePolicy,
  options: SealOptions = {},
): { html: string; sources: InlineSources } {
  const sources: InlineSources = { scriptSrc: [], styleSrc: [] };
  if (Object.is(policy, "nonce")) {
    const nonce = newNonce();
    sources.scriptSrc.push(`'nonce-${nonce}'`);
    sources.styleSrc.push(`'nonce-${nonce}'`);
    // The slot is in nothing but Fast's marks, so a plain replace finds every one.
    return { html: _fillMarks(html, ` nonce="${nonce}"`), sources };
  }
  let nonce: string | undefined;
  if (options.lendNonce === true) {
    nonce = newNonce();
    sources.scriptSrc.push(`'nonce-${nonce}'`);
    sources.styleSrc.push(`'nonce-${nonce}'`);
  }
  if (!html.includes(_INLINE_SLOT)) return { html, sources };
  const sealed = html
    .replace(MARKED_LINKS, (links) => {
      const loader = preloadLoaderFor(links);
      addOnce(sources.scriptSrc, sha256Source(loader));
      return `<script>${loader}</script>`;
    })
    .replace(
      MARKED_BLOCK,
      (
        _match,
        tag: string,
        before: string,
        perRequest: string | undefined,
        after: string,
        body,
      ) => {
        const list = Object.is(tag, "script") ? sources.scriptSrc : sources.styleSrc;
        if (perRequest !== undefined) {
          nonce ??= newNonce();
          addOnce(list, `'nonce-${nonce}'`);
          return `<${tag}${before} nonce="${nonce}"${after}>${body}</${tag}>`;
        }
        const attributes = `${before}${after}`;
        if (Object.is(tag, "script") && /\ssrc=/.test(attributes)) {
          const loader = loaderFor(attributes);
          addOnce(list, sha256Source(loader));
          return `<script>${loader}</script>`;
        }
        if (Object.is(tag, "script") && /\stype="module"/.test(attributes)) {
          const loader = moduleLoaderFor(attributes, body as string);
          addOnce(list, sha256Source(body as string));
          addOnce(list, sha256Source(loader));
          return `<script>${loader}</script>`;
        }
        addOnce(list, sha256Source(body as string));
        return `<${tag}${attributes}>${body}</${tag}>`;
      },
    );
  return { html: sealed, sources };
}

/**
 * Drops Fast's marks from markup that is not served as a document (a client
 * navigation's partial): nothing seals it, and the slot must never leave the server.
 */
export function _unmarkInline(html: string): string {
  return html.replaceAll(_PER_REQUEST_MARK, "").replaceAll(_INLINE_MARK, "");
}

// A comment, or a whole script or style element: its body is raw text up to the first
// closing tag, so "<script" inside it is text, never a tag of its own.
const RAW_BLOCK = /<!--[\s\S]*?-->|<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;

/**
 * Seals a pre-rendered page from a build that wrote no hashes for it: every
 * script and style element in it is taken as Fast's, since the build wrote the
 * whole file, except a JSON data block, which CSP does not govern.
 */
export function _sealUnmarked(html: string): { html: string; sources: InlineSources } {
  return _sealInline(
    html.replace(
      RAW_BLOCK,
      (
        match,
        tag: string | undefined,
        attributes: string | undefined,
        body: string | undefined,
      ) => {
        if (tag === undefined || attributes === undefined) return match;
        if (attributes.includes(" nonce=") || attributes.includes('type="application/json"')) {
          return match;
        }
        // Lower-cased: sealing matches the marks Fast writes, which are lower case.
        const name = tag.toLowerCase();
        return `<${name}${attributes}${_INLINE_MARK}>${body ?? ""}</${name}>`;
      },
    ),
    "hash",
  );
}

const HOST_SOURCE = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^/:'*]+)(?::(\d+|\*))?(\/.*)?$/i;

function defaultPort(protocol: string): string {
  return Object.is(protocol, "https:") || Object.is(protocol, "wss:") ? "443" : "80";
}

// CSP's host-source matching, for the source forms the config accepts. A source
// with no scheme matches https only: the page's own scheme in production.
function matchesSource(url: URL, source: string): boolean {
  if (source.startsWith("'")) return false;
  if (/^[a-z][a-z0-9+.-]*:$/i.test(source)) return Object.is(url.protocol, source.toLowerCase());
  const match = HOST_SOURCE.exec(source);
  if (match === null) return false;
  const [, scheme, wildcard, host = "", port, path] = match;
  if (!Object.is(url.protocol, `${(scheme ?? "https").toLowerCase()}:`)) return false;
  const hostname = url.hostname.toLowerCase();
  const wanted = host.toLowerCase();
  if (wildcard === undefined ? hostname !== wanted : !hostname.endsWith(`.${wanted}`)) return false;
  const urlPort = url.port === "" ? defaultPort(url.protocol) : url.port;
  if (port !== "*" && urlPort !== (port ?? defaultPort(url.protocol))) return false;
  if (path === undefined) return true;
  return path.endsWith("/") ? url.pathname.startsWith(path) : Object.is(url.pathname, path);
}

// Resolved as the browser resolves it (whitespace, tabs, backslashes), against an
// origin no real URL has: only a value that stays on it is a path on this origin.
const SELF = "https://self.invalid";

function allowsScript(src: string, scriptSrc: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(src, `${SELF}/`);
  } catch {
    return false;
  }
  if (Object.is(url.origin, SELF)) return true;
  return scriptSrc.some((source) => matchesSource(url, source));
}

/**
 * Lets a `<script src>` the app writes in JSX load under 'strict-dynamic', which
 * ignores host sources: as the element renders, a URL on this origin or on one
 * `scriptSrc` lists gets Fast's mark, so sealing gives it the nonce or a hashed
 * loader. Decided on the prop's value, never by reading HTML, so raw HTML is
 * never trusted. null removes it.
 */
export function _trustAppScripts(scriptSrc: readonly string[] | null): void {
  _setScriptTrust(
    scriptSrc === null ? null : (src) => (allowsScript(src, scriptSrc) ? _INLINE_MARK : ""),
  );
}

const attached = new WeakMap<Response, InlineSources>();

// What the responses made while answering one request needed, kept in its response
// scope. A middleware that copies the response (new Response(res.body, res)) loses the
// WeakMap entry; the server reads these instead.

/** Records the sources a response's inline content needs, for the policy that covers it. */
export function _attachInlineSources(response: Response, sources: InlineSources): Response {
  attached.set(response, sources);
  _responseScope()?.inline?.push(sources);
  return response;
}

/** Runs `fn` with every source list attached while it runs, async work included, put in `into`. */
export function _collectInlineSources<T>(into: InlineSources[], fn: () => T): T {
  return _runInResponseScope({ cookies: _responseScope()?.cookies, inline: into }, fn);
}

/** One list from several, each source once; undefined for none. */
export function _mergeInlineSources(lists: readonly InlineSources[]): InlineSources | undefined {
  if (lists.length === 0) return undefined;
  if (lists.length === 1) return lists[0];
  return {
    scriptSrc: [...new Set(lists.flatMap((list) => list.scriptSrc))],
    styleSrc: [...new Set(lists.flatMap((list) => list.styleSrc))],
  };
}

/** The sources attached to a response; undefined for one Fast did not seal. */
export function _inlineSourcesOf(response: Response): InlineSources | undefined {
  return attached.get(response);
}
