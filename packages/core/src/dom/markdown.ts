// PRD-164: the types of a compiled .md module. The compiler writes the module
// (packages/compiler/src/markdown.ts); assets.d.ts declares `*.md` with these.

/** One heading of the document, for a table of contents. `id` is its element's id. */
export interface MarkdownHeading {
  depth: number;
  text: string;
  id: string;
}

/** The elements Markdown renders. Raw HTML kept by the sanitizer can add others. */
export type MarkdownElement =
  | "h1"
  | "h2"
  | "h3"
  | "h4"
  | "h5"
  | "h6"
  | "p"
  | "blockquote"
  | "ul"
  | "ol"
  | "li"
  | "input"
  | "pre"
  | "code"
  | "hr"
  | "br"
  | "table"
  | "thead"
  | "tbody"
  | "tr"
  | "th"
  | "td"
  | "em"
  | "strong"
  | "del"
  | "a"
  | "img";

// The element's attributes (`href`, `id`, `class`, ...) and `children`. Any props
// shape is accepted: an app's link component declares only what it reads.
// oxlint-disable-next-line typescript/no-explicit-any -- an app component of any props
export type MarkdownOverride = (props: any) => unknown;

export interface MarkdownProps {
  /** Renders chosen elements with app components: `{ a: Link, pre: CodeBlock }`. */
  components?: Partial<Record<MarkdownElement | (string & {}), MarkdownOverride>>;
}

/** The default export of a .md import. */
export type MarkdownComponent = (props?: MarkdownProps) => Node;
