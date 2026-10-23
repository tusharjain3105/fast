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
      addOnce(list, sha256Source(body as string));
      return `<${tag}${attributes}>${body}</${tag}>`;
    },
  );
  return { html: sealed, sources };
}

// Every script and style opening tag but a JSON data block, which CSP does not govern.
const UNMARKED_OPENING = /<(script|style)\b((?:(?!type="application\/json")[^>])*)>/g;

/**
 * Seals a pre-rendered page from a build that wrote no hashes for it: every
 * script and style in it is taken as Fast's, since the build wrote the whole file.
 */
export function _sealUnmarked(html: string): { html: string; sources: InlineSources } {
  return _sealInline(
    html.replace(UNMARKED_OPENING, (_match, tag: string, attributes: string) =>
      attributes.includes(" nonce=") ? _match : `<${tag}${attributes}${_INLINE_MARK}>`,
    ),
    "hash",
  );
}

const attached = new WeakMap<Response, InlineSources>();

/** Records the sources a response's inline content needs, for the policy that covers it. */
export function _attachInlineSources(response: Response, sources: InlineSources): Response {
  attached.set(response, sources);
  return response;
}

/** The sources attached to a response; undefined for one Fast did not seal. */
export function _inlineSourcesOf(response: Response): InlineSources | undefined {
  return attached.get(response);
}
