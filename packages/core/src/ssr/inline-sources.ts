// ---------------------------------------------------------------------------
// ssr/inline-sources.ts: the CSP source expressions Fast's own inline content
// needs, per response (PRD-77 FR2).
//
// Fast marks each inline <script> and <style> it emits with a nonce attribute
// whose value is a slot, random per process. Sealing a finished document turns
// every mark into the response's nonce (ssr, client) or drops it and hashes
// the block's bytes (static, isr, ppr: HTML generated once, where a nonce would
// be a constant anyone can read off the page). Only marked blocks are covered:
// an inline script that reaches the page some other way, say through HTML an
// app inserts raw, is not, and the policy blocks it.
// ---------------------------------------------------------------------------

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";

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

/** Static, ISR and PPR HTML is generated once and served to everyone, so it is hashed. */
export function _inlinePolicyFor(renderMode: string): InlinePolicy {
  return renderMode === "static" || renderMode === "isr" || renderMode === "ppr" ? "hash" : "nonce";
}

function newNonce(): string {
  return randomBytes(16).toString("base64");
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
  const list = JSON.stringify(attributesOf(attributes)).replace(/</g, "\\u003c");
  return (
    `(function(){var c=document.currentScript,s=document.createElement("script");` +
    `${list}.forEach(function(a){s.setAttribute(a[0],a[1])});` +
    `s.async=false;c.parentNode.insertBefore(s,c.nextSibling)})()`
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

/**
 * Seals a finished document: every marked block gets the nonce or is hashed, and
 * the sources say what the policy must allow. Hashes come from the bytes being
 * served, so a block whose content varies by request (dev styles) stays covered.
 */
export function _sealInline(
  html: string,
  policy: InlinePolicy,
): { html: string; sources: InlineSources } {
  const sources: InlineSources = { scriptSrc: [], styleSrc: [] };
  if (Object.is(policy, "nonce")) {
    const nonce = newNonce();
    sources.scriptSrc.push(`'nonce-${nonce}'`);
    sources.styleSrc.push(`'nonce-${nonce}'`);
    // The slot is in nothing but Fast's marks, so a plain replace finds every one.
    const attribute = ` nonce="${nonce}"`;
    return {
      html: html.replaceAll(_PER_REQUEST_MARK, attribute).replaceAll(_INLINE_MARK, attribute),
      sources,
    };
  }
  if (!html.includes(_INLINE_SLOT)) return { html, sources };
  let nonce: string | undefined;
  const sealed = html.replace(
    MARKED_BLOCK,
    (_match, tag: string, before: string, perRequest: string | undefined, after: string, body) => {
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

// A URL with a scheme, or protocol-relative: anything else is a path on this origin.
const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]*:|[/\\]{2})/i;
const HOST_SOURCE = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^/:'*]+)(?::(\d+|\*))?(\/.*)?$/i;

function defaultPort(protocol: string): string {
  return Object.is(protocol, "https:") || Object.is(protocol, "wss:") ? "443" : "80";
}

// CSP's host-source matching, for the source forms the config accepts.
function matchesSource(url: URL, source: string): boolean {
  if (source.startsWith("'")) return false;
  if (/^[a-z][a-z0-9+.-]*:$/i.test(source)) return Object.is(url.protocol, source.toLowerCase());
  const match = HOST_SOURCE.exec(source);
  if (match === null) return false;
  const [, scheme, wildcard, host = "", port, path] = match;
  if (scheme === undefined) {
    if (!Object.is(url.protocol, "https:") && !Object.is(url.protocol, "http:")) return false;
  } else if (!Object.is(url.protocol, `${scheme.toLowerCase()}:`)) {
    return false;
  }
  const hostname = url.hostname.toLowerCase();
  const wanted = host.toLowerCase();
  if (wildcard === undefined ? hostname !== wanted : !hostname.endsWith(`.${wanted}`)) return false;
  const urlPort = url.port === "" ? defaultPort(url.protocol) : url.port;
  if (port !== "*" && urlPort !== (port ?? defaultPort(url.protocol))) return false;
  if (path === undefined) return true;
  return path.endsWith("/") ? url.pathname.startsWith(path) : Object.is(url.pathname, path);
}

function decodeAttribute(value: string): string {
  return value.replace(/&(?:amp|quot|#39|lt|gt);/g, (e) => ENTITIES[e] ?? e);
}

/** True for a script URL on this origin, or on one `scriptSrc` lists. */
function allowsScript(src: string, scriptSrc: readonly string[]): boolean {
  if (!ABSOLUTE.test(src)) return true;
  let url: URL;
  try {
    url = new URL(src.startsWith("//") ? `https:${src}` : src);
  } catch {
    return false;
  }
  return scriptSrc.some((source) => matchesSource(url, source));
}

/**
 * Marks each `<script src>` the app wrote in JSX whose URL is on this origin or
 * on one `scriptSrc` lists, so sealing gives it the nonce or a hashed loader.
 * Browsers ignore host sources under 'strict-dynamic', so the listed origin
 * alone would not let it load. An inline script body, a script with a nonce of
 * its own and any other origin are left as they are, and the policy blocks them.
 */
export function _markAppScripts(html: string, scriptSrc: readonly string[]): string {
  return html.replace(
    RAW_BLOCK,
    (match, tag: string | undefined, attributes: string | undefined) => {
      if (
        tag === undefined ||
        attributes === undefined ||
        !Object.is(tag.toLowerCase(), "script")
      ) {
        return match;
      }
      if (/\snonce=/.test(attributes)) return match;
      const src = /\ssrc="([^"]*)"/.exec(attributes)?.[1];
      if (src === undefined || !allowsScript(decodeAttribute(src), scriptSrc)) return match;
      return match.replace(`<${tag}${attributes}>`, `<${tag}${attributes}${_INLINE_MARK}>`);
    },
  );
}

const attached = new WeakMap<Response, InlineSources>();

// What the responses made while answering one request needed. A middleware that
// copies the response (new Response(res.body, res)) loses the WeakMap entry; the
// server reads these instead.
const collecting = new AsyncLocalStorage<InlineSources[]>();

/** Records the sources a response's inline content needs, for the policy that covers it. */
export function _attachInlineSources(response: Response, sources: InlineSources): Response {
  attached.set(response, sources);
  collecting.getStore()?.push(sources);
  return response;
}

/** Runs `fn` with every source list attached while it runs, async work included, put in `into`. */
export function _collectInlineSources<T>(into: InlineSources[], fn: () => T): T {
  return collecting.run(into, fn);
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
