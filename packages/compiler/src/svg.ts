// PRD-131: a small SVG markup parser for icon bodies and `?component` files.
//
// The output is data (tag, attributes, children), never markup that a browser
// parses, so nothing in the file runs. On top of that the parser drops what could
// run if the tree were serialised: <script> elements, on* event attributes, and
// href values that are javascript: URLs.

export type SvgNode = [tag: string, attributes: Record<string, string>, children: SvgChild[]];
export type SvgChild = SvgNode | string;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, entity: string) => {
    if (entity.startsWith("#x")) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith("#")) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10));
    return ENTITIES[entity] ?? whole;
  });
}

function isUnsafeAttribute(name: string, value: string): boolean {
  if (/^on/i.test(name)) return true;
  if (!/(^|:)href$/i.test(name)) return false;
  // Browsers ignore control characters and whitespace inside a URL scheme.
  return /^javascript:/i.test(value.replace(/[\u0000- ]/g, ""));
}

const DROPPED_ELEMENTS = new Set(["script"]);

/** Thrown for markup the parser cannot read; `offset` is where in the input. */
export type SvgParseError = Error & { offset: number };

function svgParseError(message: string, offset: number): SvgParseError {
  return Object.assign(new Error(message), { offset });
}

/** Parses SVG markup into a list of top-level nodes. */
export function parseSvgMarkup(markup: string): SvgChild[] {
  let pos = 0;
  const root: SvgChild[] = [];
  // The open elements; children go to the innermost. A dropped element still
  // nests, so its content is skipped with it.
  const stack: { tag: string; children: SvgChild[]; dropped: boolean }[] = [];
  const current = (): SvgChild[] => stack.at(-1)?.children ?? root;
  const dropping = (): boolean => stack.some((entry) => entry.dropped);

  function fail(message: string): never {
    throw svgParseError(message, pos);
  }

  while (pos < markup.length) {
    const lt = markup.indexOf("<", pos);
    const textEnd = lt === -1 ? markup.length : lt;
    if (textEnd > pos) {
      const text = markup.slice(pos, textEnd);
      if (text.trim() !== "" && !dropping()) current().push(decodeEntities(text));
      pos = textEnd;
      continue;
    }

    if (markup.startsWith("<!--", pos)) {
      const end = markup.indexOf("-->", pos + 4);
      if (end === -1) fail("unclosed comment");
      pos = end + 3;
      continue;
    }
    if (markup.startsWith("<![CDATA[", pos)) {
      const end = markup.indexOf("]]>", pos + 9);
      if (end === -1) fail("unclosed CDATA section");
      if (!dropping()) current().push(markup.slice(pos + 9, end));
      pos = end + 3;
      continue;
    }
    if (markup.startsWith("<?", pos) || markup.startsWith("<!", pos)) {
      const end = markup.indexOf(">", pos);
      if (end === -1) fail("unclosed declaration");
      pos = end + 1;
      continue;
    }

    if (markup.startsWith("</", pos)) {
      const end = markup.indexOf(">", pos);
      if (end === -1) fail("unclosed end tag");
      const tag = markup.slice(pos + 2, end).trim();
      const open = stack.pop();
      if (open === undefined || open.tag !== tag) fail(`unexpected </${tag}>`);
      pos = end + 1;
      continue;
    }

    // A start tag: name, attributes, then > or />.
    const nameMatch = /^<([A-Za-z_][\w:.-]*)/.exec(markup.slice(pos));
    if (nameMatch === null) fail("expected a tag name after <");
    const tag = nameMatch[1] as string;
    pos += nameMatch[0].length;
    const attributes: Record<string, string> = {};
    let selfClosing = false;
    for (;;) {
      while (pos < markup.length && /\s/.test(markup[pos] as string)) pos++;
      if (pos >= markup.length) fail(`unclosed <${tag}>`);
      if (markup.startsWith("/>", pos)) {
        selfClosing = true;
        pos += 2;
        break;
      }
      if (markup[pos] === ">") {
        pos += 1;
        break;
      }
      const attrMatch = /^([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/.exec(
        markup.slice(pos),
      );
      if (attrMatch === null) fail(`malformed attribute in <${tag}>`);
      const name = attrMatch[1] as string;
      const value = decodeEntities(attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "");
      if (!isUnsafeAttribute(name, value)) attributes[name] = value;
      pos += attrMatch[0].length;
    }

    const dropped = DROPPED_ELEMENTS.has(tag.toLowerCase());
    const node: SvgNode = [tag, attributes, []];
    if (!dropped && !dropping()) current().push(node);
    if (!selfClosing) stack.push({ tag, children: node[2], dropped });
  }

  const unclosed = stack.at(-1);
  if (unclosed !== undefined) fail(`unclosed <${unclosed.tag}>`);
  return root;
}

/** Parses a whole SVG document and returns its root `<svg>` element. */
export function parseSvgDocument(markup: string): SvgNode {
  const elements = parseSvgMarkup(markup).filter(
    (node): node is SvgNode => typeof node !== "string",
  );
  const [root] = elements;
  if (root === undefined || root[0] !== "svg" || elements.length !== 1) {
    throw svgParseError("expected one root <svg> element", 0);
  }
  return root;
}
