import { createHash } from "node:crypto";

// PRD-77 FR2 test support: the inline scripts and styles a served document
// holds, parsed with Bun's HTMLRewriter, and whether a response's sources cover
// each one.

export interface InlineBlock {
  tag: "script" | "style";
  nonce: string | null;
  content: string;
}

export interface Sources {
  scriptSrc: string[];
  styleSrc: string[];
}

export interface Parsed {
  /** Inline scripts and styles CSP governs: a JSON data block is not one. */
  blocks: InlineBlock[];
  /** Each `<script src>`: its src and nonce. */
  external: { src: string; nonce: string | null }[];
  /** The `fast-state` JSON block's nonce attribute; undefined when there is no block. */
  stateNonce: string | null | undefined;
}

export function parseScripts(html: string): Parsed {
  const parsed: Parsed = { blocks: [], external: [], stateNonce: undefined };
  let current: InlineBlock | null = null;
  const collect = (tag: "script" | "style") => ({
    element(element: HTMLRewriterTypes.Element): void {
      current = null;
      const nonce = element.getAttribute("nonce");
      if (Object.is(tag, "script")) {
        const src = element.getAttribute("src");
        if (src !== null) {
          parsed.external.push({ src, nonce });
          return;
        }
        if (Object.is(element.getAttribute("type"), "application/json")) {
          if (Object.is(element.getAttribute("id"), "fast-state")) parsed.stateNonce = nonce;
          return;
        }
      }
      current = { tag, nonce, content: "" };
      parsed.blocks.push(current);
    },
    text(text: HTMLRewriterTypes.Text): void {
      if (current !== null) current.content += text.text;
    },
  });
  // oxlint-disable-next-line no-undef -- a Bun global, declared by bun-types
  new HTMLRewriter().on("script", collect("script")).on("style", collect("style")).transform(html);
  return parsed;
}

export function inlineBlocks(html: string): InlineBlock[] {
  return parseScripts(html).blocks;
}

export function sha256Source(content: string): string {
  return `'sha256-${createHash("sha256").update(content, "utf8").digest("base64")}'`;
}

/**
 * Each script or style the sources do not cover, described; empty when all are.
 * Under 'strict-dynamic' an external script needs the nonce too: host sources are ignored.
 */
export function uncovered(html: string, sources: Sources): string[] {
  const misses: string[] = [];
  const parsed = parseScripts(html);
  for (const script of parsed.external) {
    if (script.nonce !== null && sources.scriptSrc.includes(`'nonce-${script.nonce}'`)) continue;
    misses.push(`<script src=${script.src} nonce=${script.nonce}>`);
  }
  for (const block of parsed.blocks) {
    const list = Object.is(block.tag, "script") ? sources.scriptSrc : sources.styleSrc;
    if (block.nonce !== null && list.includes(`'nonce-${block.nonce}'`)) continue;
    if (list.includes(sha256Source(block.content))) continue;
    misses.push(`<${block.tag} nonce=${block.nonce}>${block.content.slice(0, 80)}`);
  }
  return misses;
}
