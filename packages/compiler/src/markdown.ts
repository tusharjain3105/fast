// ---------------------------------------------------------------------------
// PRD-164: a .md file compiles to a module of Fast JSX.
//
// Bun.markdown parses the document at compile time; nothing of the parser reaches
// the browser. Its react() output is the tree walked here: unlike html() it is
// structured (heading levels, code languages, task-list state, alignment, hard
// breaks), and unlike render() it keeps hard breaks apart from soft ones.
//
// react() hands raw HTML over as strings: a block as an `html` element, an inline
// tag as a text chunk of its own. Wherever a container holds raw HTML, its
// children are written out as one HTML string, with every Markdown element as a
// numbered <md-slot>, and that string goes through the sanitizer the caller
// passes (@fast/core's sanitizeHtml; the compiler does not depend on core).
// The sanitizer's balanced output is read back and the slots refilled, so an
// HTML block can wrap the Markdown between its tags. Without a sanitizer, raw
// HTML is dropped.
// ---------------------------------------------------------------------------

import { basename } from "node:path";

export interface MarkdownHeading {
  depth: number;
  text: string;
  id: string;
}

/** The sanitizer raw HTML goes through: @fast/core's sanitizeHtml fits. */
export type MarkdownSanitizer = (
  html: string,
  options: {
    allowElements: readonly string[];
    allowAttributes: Readonly<Record<string, readonly string[]>>;
    ids: "drop";
  },
) => unknown;

export interface MarkdownCompileOptions {
  sanitizeHtml?: MarkdownSanitizer;
}

export interface CompiledMarkdown {
  /** TSX source of the module. */
  code: string;
  meta: Record<string, unknown>;
  headings: MarkdownHeading[];
}

type MdNode = { tag: string; attrs: [string, string | true][]; children: MdChild[] };
type MdChild = MdNode | string;

// Bun.markdown.react() elements, read structurally.
type ReactElement = { type: unknown; props: Record<string, unknown> };

// Raw HTML ids are dropped: heading ids stay unprefixed and unique, and a raw
// `href="#install"` still reaches the heading.
function sanitizeOptions(slot: string): Parameters<MarkdownSanitizer>[1] {
  return { allowElements: [slot], allowAttributes: { [slot]: ["data-n"] }, ids: "drop" };
}

// A slot marker's tag carries a nonce per compile, so raw HTML cannot write one.
function slotTag(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `md-slot-${[...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

const VOID_TAGS = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);

// Markdown elements that render as the same tag with their children only.
const PLAIN_TAGS = new Set("p blockquote ul em strong del table thead tbody tr hr br".split(" "));

export function isMarkdownFile(filename: string): boolean {
  return /\.md(\?.*)?$/.test(filename);
}

// ---------------------------------------------------------------------------
// URLs, slugs
// ---------------------------------------------------------------------------

// Characters a browser may skip inside a URL, removed before the scheme is read
// (the same set as @fast/core's sanitizeHtml).
const URL_INVISIBLE =
  /[\u0000-\u0020\u007f-\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028\u2029\u202f\u205f\u3000\ufeff]/g;

/** http(s), mailto, relative and `#` URLs. A protocol-relative `//host` loads from elsewhere. */
function safeUrl(value: string): boolean {
  const url = value.replace(URL_INVISIBLE, "");
  if (/^[/\\]{2}/.test(url)) return false;
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
  if (scheme !== null) return ["http", "https", "mailto"].includes(scheme[1]?.toLowerCase() ?? "");
  const end = url.search(/[/?#]/);
  return !(end === -1 ? url : url.slice(0, end)).includes(":");
}

/** A GitHub-style heading slug: lower case, punctuation dropped, spaces as hyphens. */
export function markdownSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

// ---------------------------------------------------------------------------
// The tree: Bun.markdown.react() to MdNode
// ---------------------------------------------------------------------------

// One raw HTML token as react() delivers it inline: a tag, comment, declaration,
// processing instruction or CDATA section, whole. Escaped and entity text arrive
// in separate chunks (`\<b>` is "<" then "b>"), so a whole tag is raw HTML.
const RAW_INLINE =
  /^<(?:[A-Za-z][A-Za-z0-9-]*(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?\/?>|\/[A-Za-z][A-Za-z0-9-]*\s*>|!--[\s\S]*?-->|\?[\s\S]*?\?>|![A-Za-z][^>]*>|!\[CDATA\[[\s\S]*?\]\]>)$/;

function isElement(value: unknown): value is ReactElement {
  return typeof value === "object" && value !== null && "props" in value && "type" in value;
}

function childrenOf(element: ReactElement): unknown[] {
  const flat: unknown[] = [];
  const add = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(add);
    else if (value !== null && value !== undefined && value !== false) flat.push(value);
  };
  add(element.props.children);
  return flat;
}

function isRaw(item: unknown): boolean {
  return (
    (typeof item === "string" && RAW_INLINE.test(item)) || (isElement(item) && item.type === "html")
  );
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function textOf(children: MdChild[]): string {
  return children
    .map((child) => (typeof child === "string" ? child : textOf(child.children)))
    .join("");
}

function mergeText(children: MdChild[]): MdChild[] {
  const merged: MdChild[] = [];
  for (const child of children) {
    if (child === "") continue;
    const last = merged[merged.length - 1];
    if (typeof child === "string" && typeof last === "string")
      merged[merged.length - 1] = last + child;
    else merged.push(child);
  }
  return merged;
}

function element(tag: string, attrs: [string, string | true][], children: MdChild[]): MdNode {
  return { tag, attrs, children: mergeText(children) };
}

interface WalkState {
  sanitize: MarkdownSanitizer | undefined;
  slot: string;
  headings: MarkdownHeading[];
  slugs: Map<string, number>;
}

function uniqueSlug(state: WalkState, text: string): string {
  const base = markdownSlug(text) || "section";
  let slug = base;
  while (state.slugs.has(slug)) {
    const count = (state.slugs.get(base) ?? 0) + 1;
    state.slugs.set(base, count);
    slug = `${base}-${count}`;
  }
  state.slugs.set(slug, 0);
  return slug;
}

function convertChildren(items: unknown[], state: WalkState): MdChild[] {
  if (!items.some(isRaw)) return items.flatMap((item) => convertItem(item, state));
  if (state.sanitize === undefined) {
    return items.filter((item) => !isRaw(item)).flatMap((item) => convertItem(item, state));
  }
  const slots: MdChild[][] = [];
  let html = "";
  for (const item of items) {
    if (typeof item === "string") html += RAW_INLINE.test(item) ? item : escapeHtml(item);
    else if (isElement(item) && item.type === "html") {
      html += childrenOf(item)
        .filter((chunk) => typeof chunk === "string")
        .join("");
    } else {
      html += `<${state.slot} data-n="${slots.length}"></${state.slot}>`;
      slots.push(convertItem(item, state));
    }
  }
  return readSanitized(
    String(state.sanitize(html, sanitizeOptions(state.slot))),
    slots,
    state.slot,
  );
}

function convertItem(item: unknown, state: WalkState): MdChild[] {
  if (typeof item === "string") return [item];
  if (typeof item === "number") return [String(item)];
  if (!isElement(item)) return [];
  return convertElement(item, state);
}

// react() leaves character references in href, src, title and a fence language as written.
// With a sanitizer, its own decoder reads them (an <img alt> keeps any text);
// without one, numeric references and the five basic names are decoded.
function attributeText(value: unknown, state: WalkState): string | undefined {
  if (typeof value !== "string") return undefined;
  if (!value.includes("&")) return value;
  if (state.sanitize === undefined) return decodeBasicReferences(value);
  const html = String(
    state.sanitize(`<img alt="${value.replace(/"/g, "&quot;")}">`, sanitizeOptions(state.slot)),
  );
  const alt = /\salt="([^"]*)"/.exec(html)?.[1];
  return alt === undefined ? decodeBasicReferences(value) : decodeEntities(alt);
}

function decodeBasicReferences(text: string): string {
  return text.replace(
    /&(?:#[xX]([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/g,
    (match, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
      if (name !== undefined) {
        const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
        return named[name] ?? match;
      }
      const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
    },
  );
}

function codeText(element: ReactElement): string {
  return childrenOf(element)
    .map((child) => (typeof child === "string" ? child : ""))
    .join("");
}

function convertElement(node: ReactElement, state: WalkState): MdChild[] {
  const type = typeof node.type === "string" ? node.type : "";
  const props = node.props;
  const kids = (): MdChild[] => convertChildren(childrenOf(node), state);

  const heading = /^h([1-6])$/.exec(type);
  if (heading !== null) {
    const children = kids();
    const text = textOf(children).trim();
    const id = uniqueSlug(state, text);
    state.headings.push({ depth: Number(heading[1]), text, id });
    return [element(type, [["id", id]], children)];
  }
  if (PLAIN_TAGS.has(type)) return [element(type, [], VOID_TAGS.has(type) ? [] : kids())];

  switch (type) {
    case "ol": {
      const start = props.start;
      const attrs: [string, string][] =
        typeof start === "number" && start !== 1 ? [["start", String(start)]] : [];
      return [element("ol", attrs, kids())];
    }
    case "li": {
      if (typeof props.checked !== "boolean") return [element("li", [], kids())];
      const box: [string, string | true][] = [
        ["type", "checkbox"],
        ["class", "task-list-item-checkbox"],
        ["disabled", true],
      ];
      if (props.checked) box.push(["checked", true]);
      return [element("li", [["class", "task-list-item"]], [element("input", box, []), ...kids()])];
    }
    case "th":
    case "td": {
      const align = props.align;
      return [element(type, typeof align === "string" ? [["align", align]] : [], kids())];
    }
    case "pre": {
      const language = attributeText(props.language, state) ?? "";
      // Kept to characters a class name holds as written.
      const name = language.replace(/[^\w#+.-]/g, "");
      const attrs: [string, string][] = name === "" ? [] : [["class", `language-${name}`]];
      return [element("pre", [], [element("code", attrs, [codeText(node)])])];
    }
    case "code":
      return [element("code", [], [codeText(node)])];
    case "a": {
      const attrs: [string, string][] = [];
      const href = attributeText(props.href, state);
      if (href !== undefined && safeUrl(href)) attrs.push(["href", href]);
      const title = attributeText(props.title, state);
      if (title !== undefined) attrs.push(["title", title]);
      return [element("a", attrs, kids())];
    }
    case "img": {
      const src = attributeText(props.src, state);
      if (src === undefined || !safeUrl(src)) return [];
      const attrs: [string, string][] = [["src", src]];
      // react() decodes alt itself, unlike href, src and title.
      attrs.push(["alt", typeof props.alt === "string" ? props.alt : ""]);
      const title = attributeText(props.title, state);
      if (title !== undefined) attrs.push(["title", title]);
      return [element("img", attrs, [])];
    }
    default:
      // The root fragment, and anything Bun adds later: its content, unwrapped.
      return kids();
  }
}

// ---------------------------------------------------------------------------
// Reading the sanitizer's output back
// ---------------------------------------------------------------------------

// sanitizeHtml writes only these: escaped text, `<tag name="value">`, `</tag>`.
const SANITIZED_TOKEN =
  /<\/([a-z][a-z0-9-]*)>|<([a-z][a-z0-9-]*)((?:\s[^\s"=<>]+="[^"]*")*)\s*\/?>|([^<]+)|(<)/gy;
const SANITIZED_ATTRIBUTE = /\s([^\s"=<>]+)="([^"]*)"/g;

function decodeEntities(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (_match, name: string) => {
    const map: Record<string, string> = {
      amp: "&",
      lt: "<",
      gt: ">",
      quot: '"',
      nbsp: "\u00a0",
      "#39": "'",
    };
    return map[name] ?? "";
  });
}

function readSanitized(html: string, slots: MdChild[][], slot: string): MdChild[] {
  const root: MdNode = { tag: "", attrs: [], children: [] };
  const stack: MdNode[] = [root];
  const used = new Set<number>();
  SANITIZED_TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SANITIZED_TOKEN.exec(html)) !== null) {
    const parent = stack[stack.length - 1] as MdNode;
    const [, closing, opening, attributeText, text, stray] = match;
    if (text !== undefined || stray !== undefined) {
      parent.children.push(decodeEntities(text ?? stray ?? ""));
      continue;
    }
    if (closing !== undefined) {
      const at = stack.findLastIndex((open) => open.tag === closing);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs: [string, string][] = [];
    for (const [, name, value] of (attributeText ?? "").matchAll(SANITIZED_ATTRIBUTE)) {
      attrs.push([name as string, decodeEntities(value as string)]);
    }
    const tag = opening as string;
    if (tag === slot) {
      const index = Number(attrs.find(([name]) => name === "data-n")?.[1]);
      if (!used.has(index) && slots[index] !== undefined) {
        used.add(index);
        parent.children.push(...(slots[index] as MdChild[]));
      }
      // Anything inside a slot belongs to the slot's parent.
      stack.push({ tag: slot, attrs: [], children: parent.children });
      continue;
    }
    const node: MdNode = { tag, attrs, children: [] };
    parent.children.push(node);
    if (!VOID_TAGS.has(tag)) stack.push(node);
  }
  const tidy = (node: MdNode): void => {
    node.children = mergeText(node.children);
    for (const child of node.children) if (typeof child !== "string") tidy(child);
  };
  tidy(root);
  return root.children;
}

// ---------------------------------------------------------------------------
// Emitting JSX
// ---------------------------------------------------------------------------

function jsxText(text: string): string {
  // Plain JSX text only where every JSX transform reads it back unchanged.
  const plain = /^[\x20-\x7e]+$/.test(text) && !/[{}<>&]/.test(text) && text.trim() !== "";
  return plain ? text : `{${JSON.stringify(text)}}`;
}

function jsxAttribute([name, value]: [string, string | true]): string {
  if (value === true) return ` ${name}`;
  const plain = /^[\x20-\x7e]*$/.test(value) && !/[&"\\]/.test(value);
  return plain ? ` ${name}="${value}"` : ` ${name}={${JSON.stringify(value)}}`;
}

function emitNode(node: MdChild, tagName: (tag: string) => string): string {
  if (typeof node === "string") return jsxText(node);
  const tag = tagName(node.tag);
  const attrs = node.attrs.map(jsxAttribute).join("");
  if (node.children.length === 0 && VOID_TAGS.has(node.tag)) return `<${tag}${attrs} />`;
  const inner = node.children.map((child) => emitNode(child, tagName)).join("");
  return `<${tag}${attrs}>${inner}</${tag}>`;
}

function emitBody(nodes: MdChild[], tagName: (tag: string) => string): string {
  return nodes
    .map((node) =>
      typeof node === "string" ? `{${JSON.stringify(node)}}` : emitNode(node, tagName),
    )
    .join("\n");
}

function parseMarkdown(
  markdown: string,
  options: MarkdownCompileOptions,
): { nodes: MdChild[]; headings: MarkdownHeading[] } {
  const tree = Bun.markdown.react(markdown, {}, { autolinks: true }) as unknown;
  const state: WalkState = {
    sanitize: options.sanitizeHtml,
    slot: slotTag(),
    headings: [],
    slugs: new Map(),
  };
  const nodes = convertItem(tree, state).filter(
    (node) => typeof node !== "string" || node.trim() !== "",
  );
  return { nodes, headings: state.headings };
}

/** The document as Fast JSX, one top-level block per line, and its headings. */
export function markdownToJsx(
  markdown: string,
  options: MarkdownCompileOptions = {},
): { jsx: string; headings: MarkdownHeading[] } {
  const { nodes, headings } = parseMarkdown(markdown, options);
  return { jsx: emitBody(nodes, (tag) => tag), headings };
}

// ---------------------------------------------------------------------------
// Frontmatter and the module
// ---------------------------------------------------------------------------

function yamlError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^YAML Parse error:\s*/, "");
}

function tryYaml(text: string): { ok: true; value: unknown } | { ok: false; error: unknown } {
  try {
    return { ok: true, value: Bun.YAML.parse(text) };
  } catch (error) {
    return { ok: false, error };
  }
}

const MAX_FRONTMATTER_BYTES = 64 * 1024;
const MAX_FRONTMATTER_VALUES = 10_000;

// Copies the parsed value without `__proto__` keys, which an object literal would
// read as its prototype, counting values so aliases cannot expand without bound.
function plainValue(value: unknown, budget: { left: number }, filename: string): unknown {
  budget.left -= 1;
  if (budget.left < 0) {
    throw new Error(
      `${filename}:2:1: the frontmatter expands to more than ${MAX_FRONTMATTER_VALUES} values`,
    );
  }
  if (Array.isArray(value)) return value.map((item) => plainValue(item, budget, filename));
  if (value === null || typeof value !== "object") return value;
  const copy: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (key === "__proto__") continue;
    copy[key] = plainValue(item, budget, filename);
  }
  return copy;
}

function parseFrontmatter(filename: string, lines: string[]): Record<string, unknown> {
  const text = lines.join("\n");
  if (new TextEncoder().encode(text).length > MAX_FRONTMATTER_BYTES) {
    throw new Error(`${filename}:2:1: the frontmatter is over 64 KB`);
  }
  // The frontmatter's first line is the file's second.
  const parsed = tryYaml(text);
  if (!parsed.ok) {
    // Bun's error has no YAML position: the line is where the longest prefix that
    // still parses ends, so an unclosed bracket names its own line.
    let good = lines.length - 1;
    while (good > 0 && !tryYaml(lines.slice(0, good).join("\n")).ok) good--;
    throw new Error(
      `${filename}:${good + 2}:1: invalid YAML frontmatter (${yamlError(parsed.error)})`,
    );
  }
  const value = parsed.value;
  if (value === null || value === undefined) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${filename}:2:1: the frontmatter must be key: value pairs`);
  }
  const budget = { left: MAX_FRONTMATTER_VALUES };
  return plainValue(value, budget, filename) as Record<string, unknown>;
}

function splitFrontmatter(
  filename: string,
  source: string,
): { meta: Record<string, unknown>; body: string } {
  const lines = source.replace(/^\uFEFF/, "").split("\n");
  if (lines[0]?.trimEnd() !== "---") return { meta: {}, body: source };
  const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)$/.test(line.trimEnd()));
  // A leading --- with no closing line is a horizontal rule.
  if (end === -1) return { meta: {}, body: source };
  const yaml = lines.slice(1, end).map((line) => line.replace(/\r$/, ""));
  const meta = parseFrontmatter(filename, yaml);
  // Blank lines keep the body's line numbers those of the file.
  return { meta, body: "\n".repeat(end + 1) + lines.slice(end + 1).join("\n") };
}

/** The frontmatter of a .md source, or null when it does not parse. */
export function readMarkdownMeta(source: string): Record<string, unknown> | null {
  try {
    return splitFrontmatter("", source).meta;
  } catch {
    return null;
  }
}

function componentName(filename: string): string {
  const base = basename(filename.split("?")[0] ?? filename).replace(/\.md$/, "");
  const name = base
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part !== "")
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join("");
  if (name === "") return "Markdown";
  return /^[0-9]/.test(name) ? `Md${name}` : name;
}

function collectTags(nodes: MdChild[], into: Set<string>): Set<string> {
  for (const node of nodes) {
    if (typeof node === "string") continue;
    into.add(node.tag);
    collectTags(node.children, into);
  }
  return into;
}

/**
 * Compiles a Markdown file to a TSX module: `meta` (the frontmatter), `headings`,
 * and a default component rendering the document. The component takes
 * `components` to render chosen elements with app components instead.
 */
export function compileMarkdown(
  filename: string,
  source: string,
  options: MarkdownCompileOptions = {},
): CompiledMarkdown {
  const { meta, body } = splitFrontmatter(filename, source);
  const { nodes, headings } = parseMarkdown(body, options);
  const name = componentName(filename);
  const tags = [...collectTags(nodes, new Set())];
  const indent = (jsx: string, spaces: number): string => jsx.replace(/^/gm, " ".repeat(spaces));
  // Any line terminator in the name would end the comment.
  const shownName = JSON.stringify(basename(filename)).replace(/[\r\n\u2028\u2029]/g, " ");
  const pageExports = (["title", "description"] as const)
    .filter((key) => typeof meta[key] === "string")
    .map((key) => `export const ${key} = ${JSON.stringify(meta[key])};\n`)
    .join("");
  const code = `// Compiled by Fast from ${shownName} (PRD-164).
export const meta: Record<string, unknown> = ${JSON.stringify(meta)};
${pageExports}
export const headings: { depth: number; text: string; id: string }[] = ${JSON.stringify(headings)};
const __mdTags: string[] = ${JSON.stringify(tags)};

export default function ${name}(props: { components?: Record<string, unknown> | null } = {}): unknown {
  const components = props?.components;
  if (components == null) {
    return (
      <>
${indent(
  emitBody(nodes, (tag) => tag),
  8,
)}
      </>
    );
  }
  // oxlint-disable-next-line typescript/no-explicit-any -- a tag name or an app component
  const C: Record<string, any> = {};
  for (const tag of __mdTags) C[tag] = components[tag] ?? tag;
  return (
    <>
${indent(
  emitBody(nodes, (tag) => `C.${tag}`),
  6,
)}
    </>
  );
}
`;
  return { code, meta, headings };
}
