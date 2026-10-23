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

export function inlineBlocks(html: string): InlineBlock[] {
  const blocks: InlineBlock[] = [];
  let current: InlineBlock | null = null;
  const collect = (tag: "script" | "style") => ({
    element(element: HTMLRewriterTypes.Element): void {
      // A script with a src is not inline content.
      if (Object.is(tag, "script") && element.hasAttribute("src")) {
        current = null;
        return;
      }
      current = { tag, nonce: element.getAttribute("nonce"), content: "" };
      blocks.push(current);
    },
    text(text: HTMLRewriterTypes.Text): void {
      if (current !== null) current.content += text.text;
    },
  });
  // oxlint-disable-next-line no-undef -- a Bun global, declared by bun-types
  new HTMLRewriter().on("script", collect("script")).on("style", collect("style")).transform(html);
  return blocks;
}

export function sha256Source(content: string): string {
  return `'sha256-${createHash("sha256").update(content, "utf8").digest("base64")}'`;
}

/** Each inline block the sources do not cover, described; empty when all are covered. */
export function uncovered(html: string, sources: Sources): string[] {
  const misses: string[] = [];
  for (const block of inlineBlocks(html)) {
    const list = Object.is(block.tag, "script") ? sources.scriptSrc : sources.styleSrc;
    if (block.nonce !== null && list.includes(`'nonce-${block.nonce}'`)) continue;
    if (list.includes(sha256Source(block.content))) continue;
    misses.push(`<${block.tag} nonce=${block.nonce}>${block.content.slice(0, 80)}`);
  }
  return misses;
}
