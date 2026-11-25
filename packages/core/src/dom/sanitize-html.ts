// ---------------------------------------------------------------------------
// sanitizeHtml: Fast's allowlist HTML sanitizer (PRD-163), after PRD-131's SVG
// parser (packages/compiler/src/svg.ts), with no dependency and no DOM, so the
// server and the browser produce the same string.
//
// The input is tokenized the way a browser tokenizes it and built into a stack of
// open elements with the browser's common recovery rules (a block closes an open
// <p>, <li> closes <li>, tables get their tbody). The output is written from that
// stack, never copied from the input: only allowlisted elements and attributes,
// every text and attribute value escaped, every end tag present. It never holds an
// element that changes how a browser tokenizes (script, style, textarea, title,
// svg, math, ...), so the browser parses it back to the same tree, and safety
// never depends on matching the browser's reading of hostile input.
// ---------------------------------------------------------------------------

import { type TrustedHtml, trustedHtml } from "./trusted-html";

export interface SanitizeHtmlOptions {
  /** Extra elements to keep, beyond the default allowlist. */
  allowElements?: readonly string[];
  /** Extra attributes to keep, by element name, or `"*"` for every kept element. */
  allowAttributes?: Readonly<Record<string, readonly string[]>>;
  /** Extra URL schemes for `href`, `src` and `srcset`, such as `"tel"`. */
  allowUrlSchemes?: readonly string[];
  /** The longest input accepted, in UTF-16 code units. Longer input throws. Default 1,000,000. */
  maxLength?: number;
  /**
   * Prefixes every kept `id`, and every same-document `href="#x"` to match, so
   * content ids can never collide with the page's own.
   */
  idPrefix?: string;
  /** `"keep"` (the default) keeps ids that pass the reserved-name filter; `"drop"` drops every id. */
  ids?: "keep" | "drop";
}

const DEFAULT_MAX_LENGTH = 1_000_000;
// Content nested deeper than this is dropped with its content: only hostile or
// broken markup nests this deep, and the cap bounds every stack walk below.
const MAX_DEPTH = 256;

function words(list: string): string[] {
  return list.split(" ");
}

/** The elements sanitizeHtml keeps by default. */
export const SANITIZE_HTML_ELEMENTS: readonly string[] = words(
  "h1 h2 h3 h4 h5 h6 p br hr ul ol li dl dt dd blockquote pre code kbd samp var em strong " +
    "b i u s del ins mark small sub sup q cite abbr time span div section article aside header " +
    "footer figure figcaption table thead tbody tfoot tr th td caption colgroup col a img " +
    "picture source details summary",
);

/** The attributes sanitizeHtml keeps by default: `"*"` on every kept element. */
export const SANITIZE_HTML_ATTRIBUTES: Readonly<Record<string, readonly string[]>> = {
  "*": words("id class title lang dir"),
  a: words("href rel target"),
  img: words("src srcset sizes alt width height loading decoding"),
  source: words("srcset sizes type media"),
  th: words("colspan rowspan scope"),
  td: words("colspan rowspan scope"),
  ol: words("start reversed"),
  li: ["value"],
  time: ["datetime"],
  col: ["span"],
  colgroup: ["span"],
  details: ["open"],
};

const DEFAULT_SCHEMES = ["http", "https", "mailto"];

// Dropped with everything inside them, and never allowed by options. The last
// row changes how a browser tokenizes what follows, so it may never be output.
const DROP = new Set([
  // An array, not one string: "select button" in a client bundle reads as SQL to
  // fast build's server-code audit.
  ...words("script style iframe object embed form input textarea button template svg math"),
  "select",
  ...words("noscript base meta link frame frameset applet"),
  ...words("title xmp plaintext noembed noframes"),
]);

// Elements whose content a browser reads as text up to the matching end tag.
const RAW_TEXT = new Set(words("script style xmp iframe noembed noframes noscript textarea title"));

const VOID = new Set(
  words(
    "area base basefont bgsound br col embed frame hr img input keygen link meta param " +
      "source track wbr",
  ),
);

const HEADINGS = new Set(words("h1 h2 h3 h4 h5 h6"));

const CLOSES_P = new Set(
  words(
    "address article aside blockquote center details dialog dir div dl fieldset figcaption " +
      "figure footer header hgroup main menu nav ol p section summary ul h1 h2 h3 h4 h5 h6 " +
      "pre listing form table hr dd dt li search",
  ),
);

// Browser "special" elements an open <li>, <dd> or <dt> search stops at.
const SPECIAL = new Set(
  words(
    "article aside blockquote caption center col colgroup dd details dir dl dt fieldset " +
      "figcaption figure footer h1 h2 h3 h4 h5 h6 header hgroup li listing main menu nav ol " +
      "pre section summary table tbody td tfoot th thead tr ul",
  ),
);

const TABLE_SECTIONS = new Set(["tbody", "thead", "tfoot"]);
const TABLE_PARTS = new Set(words("caption colgroup col tbody thead tfoot tr td th"));
const CELL_BOUNDARIES = new Set(["table", "td", "th", "caption"]);
const TABLE_ONLY = new Set(["table"]);
const P_ONLY = new Set(["p"]);
const A_ONLY = new Set(["a"]);
const LI_ONLY = new Set(["li"]);
const DEFINITION_ITEMS = new Set(["dd", "dt"]);
const NO_BOUNDARIES = new Set<string>();
const P_BOUNDARIES = new Set(["table", "td", "th", "caption", "button", "object", "template"]);

// Every attribute a browser reads as a URL, so widening the allowlist can never let
// a javascript: URL through one of them.
const URL_ATTRIBUTES = new Set(
  words(
    "href src lowsrc dynsrc manifest codebase usemap profile archive classid itemtype ping " +
      "background poster longdesc cite action formaction data xlink:href",
  ),
);
const SRCSET_ATTRIBUTES = new Set(["srcset", "imagesrcset"]);
const REFUSED_SCHEMES = new Set(["javascript", "vbscript"]);

// Ids content may not take: the ids Fast's own elements use (fast-state,
// fast-flow-state, fast-step-announcer, __fast-mini-studio, root, app), and names
// an element id would shadow on window, document or Object.prototype (DOM
// clobbering). Compared lower-cased.
const RESERVED_IDS = new Set(
  words(
    "root app location cookie domain document defaultview body head forms images links " +
      "scripts attributes children parentnode ownerdocument innerhtml getelementbyid " +
      "queryselector createelement write constructor prototype tostring valueof hasownproperty",
  ),
);

function reservedId(id: string): boolean {
  const lower = asciiLower(id.trim());
  return (
    lower === "" || RESERVED_IDS.has(lower) || lower.startsWith("fast-") || lower.startsWith("__")
  );
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

type Config = {
  elements: Set<string>;
  attributes: Map<string, Set<string>>;
  schemes: Set<string>;
  maxLength: number;
  idPrefix: string;
  dropIds: boolean;
};

function refuse(message: string): never {
  throw new Error(`[fast] sanitizeHtml: ${message}`);
}

function asciiLower(text: string): string {
  return /[A-Z]/.test(text)
    ? text.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32))
    : text;
}

function refusedAttribute(name: string): boolean {
  return (
    name.startsWith("on") ||
    name === "style" ||
    name === "srcdoc" ||
    name === "formaction" ||
    name.startsWith("xmlns") ||
    // Fast's own data attributes: content must never forge them.
    name.startsWith("data-fast") ||
    name.startsWith("data-dynamic-") ||
    name.startsWith("data-portal") ||
    name === "data-key"
  );
}

function elementName(name: string): string {
  const lower = asciiLower(String(name));
  if (!/^[a-z][a-z0-9-]*$/.test(lower)) refuse(`${JSON.stringify(name)} is not an element name.`);
  if (DROP.has(lower)) refuse(`<${lower}> can never be allowed: it is dropped with its content.`);
  return lower;
}

function attributeName(name: string): string {
  const lower = asciiLower(String(name));
  if (!/^[a-z_][a-z0-9_.:-]*$/.test(lower)) {
    refuse(`${JSON.stringify(name)} is not an attribute name.`);
  }
  if (refusedAttribute(lower)) {
    refuse(
      `the ${lower} attribute can never be allowed (on*, style, srcdoc, formaction, xmlns*, ` +
        "data-fast*, data-dynamic-*, data-portal*, data-key).",
    );
  }
  return lower;
}

function schemeName(name: string): string {
  const lower = asciiLower(String(name)).replace(/:$/, "");
  if (!/^[a-z][a-z0-9+.-]*$/.test(lower)) refuse(`${JSON.stringify(name)} is not a URL scheme.`);
  if (REFUSED_SCHEMES.has(lower)) refuse(`the ${lower}: scheme can never be allowed.`);
  return lower;
}

function buildConfig(options: SanitizeHtmlOptions): Config {
  const elements = new Set(SANITIZE_HTML_ELEMENTS);
  const attributes = new Map<string, Set<string>>();
  for (const [tag, names] of Object.entries(SANITIZE_HTML_ATTRIBUTES)) {
    attributes.set(tag, new Set(names));
  }
  const schemes = new Set(DEFAULT_SCHEMES);
  for (const name of options.allowElements ?? []) elements.add(elementName(name));
  for (const [key, names] of Object.entries(options.allowAttributes ?? {})) {
    const tag = key === "*" ? "*" : elementName(key);
    const set = attributes.get(tag) ?? new Set<string>();
    for (const name of names) set.add(attributeName(name));
    attributes.set(tag, set);
  }
  for (const name of options.allowUrlSchemes ?? []) schemes.add(schemeName(name));
  const maxLength = options.maxLength ?? DEFAULT_MAX_LENGTH;
  if (!Number.isInteger(maxLength) || maxLength < 0) {
    refuse(`maxLength must be a whole number of characters, got ${maxLength}.`);
  }
  const ids = options.ids ?? "keep";
  if (ids !== "keep" && ids !== "drop") refuse(`ids must be "keep" or "drop", got ${String(ids)}.`);
  const idPrefix = options.idPrefix ?? "";
  if (options.idPrefix !== undefined) {
    if (ids === "drop") refuse('idPrefix has nothing to prefix when ids is "drop".');
    if (!/^[A-Za-z0-9_-]+$/.test(idPrefix)) {
      refuse(`idPrefix must be letters, digits, _ or -, got ${JSON.stringify(idPrefix)}.`);
    }
    if (reservedId(`${idPrefix}x`)) {
      refuse(`idPrefix ${JSON.stringify(idPrefix)} makes every id a reserved one.`);
    }
  }
  return { elements, attributes, schemes, maxLength, idPrefix, dropIds: ids === "drop" };
}

const DEFAULT_CONFIG = buildConfig({});

function allowsAttribute(config: Config, tag: string, name: string): boolean {
  return (
    config.attributes.get("*")?.has(name) === true || config.attributes.get(tag)?.has(name) === true
  );
}

// ---------------------------------------------------------------------------
// Character references
// ---------------------------------------------------------------------------

// HTML 4's entities (every one a Markdown renderer or editor writes in practice),
// plus the HTML5 names for punctuation that URL tricks use. An unknown name stays
// literal text, and since every & is escaped on output, the browser reads it the
// same way.
const LATIN_1 = words(
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg " +
    "plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 " +
    "iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave " +
    "Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute " +
    "Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave " +
    "eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml " +
    "divide oslash ugrave uacute ucirc uuml yacute thorn yuml",
);
const GREEK_UPPER = words(
  "Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - " +
    "Sigma Tau Upsilon Phi Chi Psi Omega",
);
const GREEK_LOWER = words(
  "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho " +
    "sigmaf sigma tau upsilon phi chi psi omega",
);
const NAMED_CODES =
  "quot 34 amp 38 apos 39 lt 60 gt 62 Tab 9 NewLine 10 excl 33 num 35 dollar 36 percnt 37 " +
  "lpar 40 rpar 41 ast 42 plus 43 comma 44 period 46 sol 47 colon 58 semi 59 equals 61 " +
  "quest 63 commat 64 lsqb 91 bsol 92 rsqb 93 Hat 94 lowbar 95 grave 96 lcub 123 verbar 124 " +
  "rcub 125 OElig 338 oelig 339 Scaron 352 scaron 353 Yuml 376 fnof 402 circ 710 tilde 732 " +
  "thetasym 977 upsih 978 piv 982 ensp 8194 emsp 8195 thinsp 8201 zwnj 8204 zwj 8205 " +
  "lrm 8206 rlm 8207 ndash 8211 mdash 8212 lsquo 8216 rsquo 8217 sbquo 8218 ldquo 8220 " +
  "rdquo 8221 bdquo 8222 dagger 8224 Dagger 8225 bull 8226 hellip 8230 permil 8240 " +
  "prime 8242 Prime 8243 lsaquo 8249 rsaquo 8250 oline 8254 frasl 8260 euro 8364 " +
  "image 8465 weierp 8472 real 8476 trade 8482 alefsym 8501 larr 8592 uarr 8593 rarr 8594 " +
  "darr 8595 harr 8596 crarr 8629 lArr 8656 uArr 8657 rArr 8658 dArr 8659 hArr 8660 " +
  "forall 8704 part 8706 exist 8707 empty 8709 nabla 8711 isin 8712 notin 8713 ni 8715 " +
  "prod 8719 sum 8721 minus 8722 lowast 8727 radic 8730 prop 8733 infin 8734 ang 8736 " +
  "and 8743 or 8744 cap 8745 cup 8746 int 8747 there4 8756 sim 8764 cong 8773 asymp 8776 " +
  "ne 8800 equiv 8801 le 8804 ge 8805 sub 8834 sup 8835 nsub 8836 sube 8838 supe 8839 " +
  "oplus 8853 otimes 8855 perp 8869 sdot 8901 lceil 8968 rceil 8969 lfloor 8970 " +
  "rfloor 8971 loz 9674 spades 9824 clubs 9827 hearts 9829 diams 9830 check 10003 " +
  "cross 10007 lang 10216 rang 10217";

function buildEntities(): Map<string, string> {
  const entities = new Map<string, string>();
  LATIN_1.forEach((name, i) => entities.set(name, String.fromCharCode(160 + i)));
  GREEK_UPPER.forEach((name, i) => entities.set(name, String.fromCharCode(913 + i)));
  GREEK_LOWER.forEach((name, i) => entities.set(name, String.fromCharCode(945 + i)));
  entities.delete("-");
  const pairs = words(NAMED_CODES);
  for (let i = 0; i < pairs.length; i += 2) {
    entities.set(pairs[i] as string, String.fromCodePoint(Number(pairs[i + 1])));
  }
  for (const name of words("AMP LT GT QUOT COPY REG")) {
    entities.set(name, entities.get(asciiLower(name)) as string);
  }
  return entities;
}

const ENTITIES = buildEntities();

// The names a browser also decodes without a semicolon.
const LEGACY = new Set([...LATIN_1, ...words("amp lt gt quot AMP LT GT QUOT COPY REG")]);
const LONGEST_LEGACY = 6;

// Numeric references to 0x80-0x9F mean windows-1252, as in browsers.
const WINDOWS_1252 = new Map<number, number>([
  [0x80, 0x20ac],
  [0x82, 0x201a],
  [0x83, 0x0192],
  [0x84, 0x201e],
  [0x85, 0x2026],
  [0x86, 0x2020],
  [0x87, 0x2021],
  [0x88, 0x02c6],
  [0x89, 0x2030],
  [0x8a, 0x0160],
  [0x8b, 0x2039],
  [0x8c, 0x0152],
  [0x8e, 0x017d],
  [0x91, 0x2018],
  [0x92, 0x2019],
  [0x93, 0x201c],
  [0x94, 0x201d],
  [0x95, 0x2022],
  [0x96, 0x2013],
  [0x97, 0x2014],
  [0x98, 0x02dc],
  [0x99, 0x2122],
  [0x9a, 0x0161],
  [0x9b, 0x203a],
  [0x9c, 0x0153],
  [0x9e, 0x017e],
  [0x9f, 0x0178],
]);

const REFERENCE = /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z][A-Za-z0-9]*)(;?))/g;

function fromCode(digits: string, radix: number): string {
  const code = Number.parseInt(digits, radix);
  if (!(code > 0) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
  return String.fromCodePoint(WINDOWS_1252.get(code) ?? code);
}

function decodeEntities(text: string, inAttribute: boolean): string {
  if (!text.includes("&")) return text;
  return text.replace(
    REFERENCE,
    (
      whole: string,
      hex?: string,
      decimal?: string,
      name?: string,
      semicolon?: string,
      at?: number,
    ) => {
      if (hex !== undefined) return fromCode(hex, 16);
      if (decimal !== undefined) return fromCode(decimal, 10);
      const known = semicolon === ";" ? ENTITIES.get(name as string) : undefined;
      if (known !== undefined) return known;
      const run = name as string;
      for (let length = Math.min(run.length, LONGEST_LEGACY); length >= 2; length--) {
        const prefix = run.slice(0, length);
        if (!LEGACY.has(prefix)) continue;
        // In an attribute, `&amp=` and `&ampx` stay literal, as in browsers.
        const next = length < run.length ? run[length] : text[(at as number) + whole.length];
        if (inAttribute && (length < run.length || next === "=")) return whole;
        return (ENTITIES.get(prefix) as string) + run.slice(length) + (semicolon as string);
      }
      return whole;
    },
  );
}

const TEXT_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "\u00a0": "&nbsp;",
};

function escapeText(text: string): string {
  return text.replace(/[&<>\u00a0]/g, (c) => TEXT_ESCAPES[c] as string);
}

function escapeAttribute(text: string): string {
  return text.replace(/[&<>"\u00a0]/g, (c) => TEXT_ESCAPES[c] as string);
}

// ---------------------------------------------------------------------------
// URLs
// ---------------------------------------------------------------------------

// Controls, whitespace and invisible characters a browser may skip inside a URL:
// removed before the scheme is read, so `jav\tascript:` reads as javascript:.
const URL_INVISIBLE =
  /[\u0000-\u0020\u007f-\u00a0\u00ad\u1680\u180e\u2000-\u200f\u2028\u2029\u202f\u205f\u3000\ufeff]/g;
const LEADING_URL_INVISIBLE = new RegExp(`^${URL_INVISIBLE.source}+`);

// http(s), mailto and relative URLs, plus any scheme options allowed. A
// protocol-relative `//host` is refused: it loads from another host.
function safeUrl(value: string, schemes: Set<string>): boolean {
  const url = value.replace(URL_INVISIBLE, "");
  if (/^[/\\]{2}/.test(url)) return false;
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
  if (scheme !== null) return schemes.has(asciiLower(scheme[1] as string));
  // A colon before the path, query or fragment is a scheme the check above could
  // not read; a browser might.
  const end = url.search(/[/?#]/);
  return !(end === -1 ? url : url.slice(0, end)).includes(":");
}

function isSpace(c: string | undefined): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\f" || c === "\r";
}

const DESCRIPTOR = /^[0-9]+(\.[0-9]+)?[wxh]$/;

// Checks every srcset candidate and writes them back in one normal form, or
// returns null to drop the attribute.
function cleanSrcset(value: string, schemes: Set<string>): string | null {
  const candidates: string[] = [];
  const length = value.length;
  let i = 0;
  while (i < length) {
    while (i < length && (isSpace(value[i]) || value[i] === ",")) i++;
    if (i >= length) break;
    let start = i;
    while (i < length && !isSpace(value[i])) i++;
    let url = value.slice(start, i);
    let descriptors: string[] = [];
    if (url.endsWith(",")) {
      url = url.replace(/,+$/, "");
    } else {
      start = i;
      let parens = 0;
      for (; i < length; i++) {
        const c = value[i];
        if (c === "(") parens++;
        else if (c === ")") parens = Math.max(0, parens - 1);
        else if (c === "," && parens === 0) break;
      }
      descriptors = value
        .slice(start, i)
        .split(/[ \t\n\f\r]+/)
        .filter((d) => d !== "");
      i++;
    }
    if (url === "" || !safeUrl(url, schemes)) return null;
    if (!descriptors.every((d) => DESCRIPTOR.test(d))) return null;
    candidates.push([url, ...descriptors].join(" "));
  }
  return candidates.length === 0 ? null : candidates.join(", ");
}

function withNoopener(rel: string): string {
  const tokens = rel.split(/[ \t\n\f\r]+/).filter((token) => token !== "");
  const lower = new Set(tokens.map(asciiLower));
  if (!lower.has("noopener")) tokens.push("noopener");
  if (!lower.has("noreferrer")) tokens.push("noreferrer");
  return tokens.join(" ");
}

// ---------------------------------------------------------------------------
// The tokenizer and tree builder
// ---------------------------------------------------------------------------

type OpenElement = {
  tag: string;
  // Its start tag is in the output, so its end tag must be too.
  emitted: boolean;
  // Dropped with its content: everything inside is suppressed.
  dropRoot: boolean;
  suppressed: boolean;
  // Inside <svg> or <math>, where a browser tokenizes differently.
  foreign: boolean;
};

type Tag = { name: string; attributes: [string, string][]; selfClosing: boolean };

const TAG_NAME = /[^\t\n\f />]+/y;
const BEFORE_ATTRIBUTE = /[\t\n\f /]*/y;
const ATTRIBUTE = /[^\t\n\f />][^\t\n\f />=]*/y;
const SPACES = /[\t\n\f ]*/y;
const UNQUOTED = /[^\t\n\f >]*/y;
const COMMENT_END = /--!?>/g;

const rawTextEnds = new Map<string, RegExp>();

function rawTextEnd(name: string): RegExp {
  let pattern = rawTextEnds.get(name);
  if (pattern === undefined) {
    pattern = new RegExp(`</${name}[\\t\\n\\f />]`, "gi");
    rawTextEnds.set(name, pattern);
  }
  return pattern;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function sanitize(source: string, config: Config): string {
  const input = source.replace(/\r\n?/g, "\n").replace(/\0/g, "\ufffd");
  const length = input.length;
  const stack: OpenElement[] = [];
  let pos = 0;
  let out = "";
  let text = "";
  // Open elements past MAX_DEPTH, counted rather than kept; their content is dropped.
  let overflow = 0;
  // A browser drops a newline right after <pre>, so one written there is doubled.
  let preNewline = false;

  function write(markup: string): void {
    out += markup;
    preNewline = false;
  }

  function top(): OpenElement | undefined {
    return stack[stack.length - 1];
  }

  function suppressed(): boolean {
    return overflow > 0 || (top()?.suppressed ?? false);
  }

  function popTo(depth: number): void {
    while (stack.length > depth) {
      const open = stack.pop() as OpenElement;
      if (open.emitted) write(`</${open.tag}>`);
    }
  }

  function push(tag: string, attributes: string, dropRoot: boolean): boolean {
    if (stack.length >= MAX_DEPTH) {
      overflow = 1;
      return false;
    }
    const parent = top();
    const hidden = dropRoot || (parent?.suppressed ?? false);
    const foreign = tag === "svg" || tag === "math" || (parent?.foreign ?? false);
    stack.push({ tag, emitted: !hidden, dropRoot, suppressed: hidden, foreign });
    if (!hidden) {
      write(`<${tag}${attributes}>`);
      if (tag === "pre" || tag === "listing") preNewline = true;
    }
    return true;
  }

  function flushText(): void {
    if (text === "") return;
    const raw = text;
    text = "";
    if (suppressed()) return;
    const decoded = decodeEntities(raw, false);
    const doubled = preNewline && decoded.startsWith("\n");
    write((doubled ? "\n" : "") + escapeText(decoded));
  }

  function readTag(start: number): Tag | null {
    TAG_NAME.lastIndex = start;
    const name = asciiLower((TAG_NAME.exec(input) as RegExpExecArray)[0]);
    pos = TAG_NAME.lastIndex;
    const attributes: [string, string][] = [];
    const seen = new Set<string>();
    for (;;) {
      BEFORE_ATTRIBUTE.lastIndex = pos;
      BEFORE_ATTRIBUTE.exec(input);
      const skippedFrom = pos;
      pos = BEFORE_ATTRIBUTE.lastIndex;
      // End of input inside a tag: a browser drops the tag.
      if (pos >= length) return null;
      if (input[pos] === ">") {
        const selfClosing = pos > skippedFrom && input[pos - 1] === "/";
        pos++;
        return { name, attributes, selfClosing };
      }
      ATTRIBUTE.lastIndex = pos;
      const attribute = asciiLower((ATTRIBUTE.exec(input) as RegExpExecArray)[0]);
      pos = ATTRIBUTE.lastIndex;
      SPACES.lastIndex = pos;
      SPACES.exec(input);
      let value = "";
      if (input[SPACES.lastIndex] === "=") {
        SPACES.lastIndex += 1;
        SPACES.exec(input);
        pos = SPACES.lastIndex;
        if (pos >= length) return null;
        const quote = input[pos];
        if (quote === '"' || quote === "'") {
          const end = input.indexOf(quote, pos + 1);
          if (end === -1) return null;
          value = input.slice(pos + 1, end);
          pos = end + 1;
        } else if (quote !== ">") {
          UNQUOTED.lastIndex = pos;
          value = (UNQUOTED.exec(input) as RegExpExecArray)[0];
          pos = UNQUOTED.lastIndex;
        }
      }
      // A repeated attribute is ignored, as in browsers: the first one counts.
      if (!seen.has(attribute)) {
        seen.add(attribute);
        attributes.push([attribute, value]);
      }
    }
  }

  function renderAttributes(tag: string, attributes: [string, string][]): string {
    const kept: [string, string][] = [];
    let rel = -1;
    let hasTarget = false;
    for (const [name, raw] of attributes) {
      if (!allowsAttribute(config, tag, name)) continue;
      let value = decodeEntities(raw, true);
      if (name === "id") {
        if (config.dropIds) continue;
        value = config.idPrefix + value;
        if (reservedId(value)) continue;
      } else if (SRCSET_ATTRIBUTES.has(name)) {
        const cleaned = cleanSrcset(value, config.schemes);
        if (cleaned === null) continue;
        value = cleaned;
      } else if (URL_ATTRIBUTES.has(name)) {
        if (!safeUrl(value, config.schemes)) continue;
        // A same-document link follows its target's prefixed id.
        if (name === "href" && config.idPrefix !== "") {
          // A browser skips these before a leading "#", so " #root" still targets #root.
          const target = value.replace(LEADING_URL_INVISIBLE, "");
          if (target.length > 1 && target[0] === "#") {
            value = `#${config.idPrefix}${target.slice(1)}`;
          }
        }
      }
      if (name === "rel") rel = kept.length;
      if (name === "target") hasTarget = true;
      kept.push([name, value]);
    }
    // A link opening another browsing context must not hand it window.opener.
    if (tag === "a" && hasTarget) {
      if (rel === -1) kept.push(["rel", withNoopener("")]);
      else (kept[rel] as [string, string])[1] = withNoopener((kept[rel] as [string, string])[1]);
    }
    let result = "";
    for (const [name, value] of kept) result += ` ${name}="${escapeAttribute(value)}"`;
    return result;
  }

  function attributesFor(tag: string, attributes: [string, string][]): string {
    return suppressed() ? "" : renderAttributes(tag, attributes);
  }

  // The innermost open element named `tag`, stopping at a table, cell or dropped
  // element, as a browser's scope checks do; -1 when there is none.
  function findInScope(tags: Set<string>, boundaries: Set<string>): number {
    for (let i = stack.length - 1; i >= 0; i--) {
      const open = stack[i] as OpenElement;
      if (tags.has(open.tag)) return i;
      if (boundaries.has(open.tag) || open.dropRoot) return -1;
    }
    return -1;
  }

  function closeParagraph(): void {
    const at = findInScope(P_ONLY, P_BOUNDARIES);
    if (at !== -1) popTo(at);
  }

  function closeListItem(tags: Set<string>): void {
    for (let i = stack.length - 1; i >= 0; i--) {
      const open = stack[i] as OpenElement;
      if (tags.has(open.tag)) {
        popTo(i);
        return;
      }
      if (open.dropRoot || SPECIAL.has(open.tag)) return;
    }
  }

  function tableIndex(): number {
    return findInScope(TABLE_ONLY, NO_BOUNDARIES);
  }

  // Table parts go where a browser puts them, with tbody and tr made when missing.
  // Returns false outside a table, where a browser ignores them.
  function insertTablePart(tag: Tag): boolean {
    const { name } = tag;
    const table = tableIndex();
    if (table === -1) return false;
    const section = stack[table + 1];
    const inSection = section !== undefined && TABLE_SECTIONS.has(section.tag);
    if (name === "tr") {
      popTo(inSection ? table + 2 : table + 1);
      if (!inSection && !push("tbody", "", false)) return true;
      push("tr", attributesFor("tr", tag.attributes), false);
      return true;
    }
    if (name === "td" || name === "th") {
      const row = inSection ? stack[table + 2] : undefined;
      if (row?.tag === "tr") {
        popTo(table + 3);
      } else {
        popTo(inSection ? table + 2 : table + 1);
        if (!inSection && !push("tbody", "", false)) return true;
        if (!push("tr", "", false)) return true;
      }
      push(name, attributesFor(name, tag.attributes), false);
      return true;
    }
    if (name === "col") {
      if (top()?.tag !== "colgroup" || stack.length !== table + 2) {
        popTo(table + 1);
        if (!push("colgroup", "", false)) return true;
      }
      if (!suppressed()) write(`<col${renderAttributes("col", tag.attributes)}>`);
      return true;
    }
    popTo(table + 1);
    push(name, attributesFor(name, tag.attributes), false);
    return true;
  }

  function startTag(): void {
    const tag = readTag(pos + 1);
    if (tag === null) {
      pos = length;
      return;
    }
    const { name } = tag;
    const foreign = top()?.foreign ?? false;
    if (!foreign && name === "plaintext") {
      pos = length;
      return;
    }
    if (!foreign && RAW_TEXT.has(name)) {
      const end = rawTextEnd(name);
      end.lastIndex = pos;
      const match = end.exec(input);
      if (match === null || readTag(match.index + 2) === null) pos = length;
      return;
    }
    if ((name === "pre" || name === "listing") && input[pos] === "\n") pos++;

    if (overflow > 0) {
      if (!VOID.has(name)) overflow++;
      return;
    }
    if (name === "svg" || name === "math") {
      if (!tag.selfClosing) push(name, "", true);
      return;
    }
    // A self-closing element inside svg or math has no content to track.
    if (foreign && tag.selfClosing) return;

    const allowed = config.elements.has(name) && !DROP.has(name);
    if (allowed && TABLE_PARTS.has(name) && insertTablePart(tag)) return;
    if (name === "li") closeListItem(LI_ONLY);
    if (name === "dd" || name === "dt") closeListItem(DEFINITION_ITEMS);
    if (CLOSES_P.has(name)) closeParagraph();
    if (HEADINGS.has(name) && HEADINGS.has(top()?.tag ?? "")) popTo(stack.length - 1);
    if (name === "a") {
      const open = findInScope(A_ONLY, CELL_BOUNDARIES);
      if (open !== -1) popTo(open);
    }

    if (VOID.has(name)) {
      if (allowed && !TABLE_PARTS.has(name) && !suppressed()) {
        write(`<${name}${renderAttributes(name, tag.attributes)}>`);
      }
      return;
    }
    if (DROP.has(name)) {
      push(name, "", true);
      return;
    }
    // Unknown elements are unwrapped: their content stays, their tags do not.
    if (!allowed || TABLE_PARTS.has(name)) return;
    push(name, attributesFor(name, tag.attributes), false);
  }

  function endTag(): void {
    const tag = readTag(pos + 2);
    if (tag === null) {
      pos = length;
      return;
    }
    if (overflow > 0) {
      overflow--;
      return;
    }
    const { name } = tag;
    // A browser reads </br> as <br>.
    if (name === "br") {
      if (config.elements.has("br") && !suppressed()) write("<br>");
      return;
    }
    const boundaries =
      name === "table" ? NO_BOUNDARIES : TABLE_PARTS.has(name) ? TABLE_ONLY : CELL_BOUNDARIES;
    for (let i = stack.length - 1; i >= 0; i--) {
      const open = stack[i] as OpenElement;
      // Any heading end tag closes the open heading, as in browsers.
      if (open.tag === name || (HEADINGS.has(name) && HEADINGS.has(open.tag))) {
        popTo(i);
        return;
      }
      if (boundaries.has(open.tag)) return;
    }
  }

  function skipTo(from: number, terminator: string): void {
    const end = input.indexOf(terminator, from);
    pos = end === -1 ? length : end + terminator.length;
  }

  while (pos < length) {
    const lt = input.indexOf("<", pos);
    if (lt === -1) {
      text += input.slice(pos);
      break;
    }
    if (lt > pos) text += input.slice(pos, lt);
    pos = lt;
    const next = input.charCodeAt(pos + 1);
    if (isAsciiLetter(next)) {
      flushText();
      startTag();
    } else if (next === 47 /* / */) {
      const after = input.charCodeAt(pos + 2);
      if (isAsciiLetter(after)) {
        flushText();
        endTag();
      } else if (after === 62 /* > */) {
        pos += 3;
      } else if (Number.isNaN(after)) {
        text += "</";
        pos += 2;
      } else {
        skipTo(pos + 2, ">");
      }
    } else if (input.startsWith("<!--", pos)) {
      if (input.startsWith(">", pos + 4)) pos += 5;
      else if (input.startsWith("->", pos + 4)) pos += 6;
      else {
        COMMENT_END.lastIndex = pos + 4;
        const end = COMMENT_END.exec(input);
        pos = end === null ? length : end.index + end[0].length;
      }
    } else if ((top()?.foreign ?? false) && input.startsWith("<![CDATA[", pos)) {
      skipTo(pos + 9, "]]>");
    } else if (next === 33 /* ! */ || next === 63 /* ? */) {
      skipTo(pos + 2, ">");
    } else {
      text += "<";
      pos += 1;
    }
  }
  flushText();
  popTo(0);
  return out;
}

/**
 * Parses `input` as HTML and keeps only an allowlist of text and layout elements
 * and safe attributes, with `http(s)`, `mailto` and relative URLs only. Script,
 * style, embedded content, forms, SVG and MathML are dropped with their content;
 * unknown elements are unwrapped. The result is balanced, escaped, identical on
 * the server and in the browser, and ready for the `innerHTML` prop.
 *
 * An `id` Fast uses itself (`fast-*`, `__*`, `root`, `app`) or one that would
 * shadow a window, document or Object.prototype name is dropped; `idPrefix`
 * namespaces the rest. Input longer than `maxLength` (default 1,000,000
 * characters) throws a RangeError; content nested deeper than 256 elements is
 * dropped.
 */
export function sanitizeHtml(input: string, options?: SanitizeHtmlOptions): TrustedHtml {
  if (typeof input !== "string") {
    throw new TypeError(`[fast] sanitizeHtml() takes a string, got ${typeof input}.`);
  }
  const config = options === undefined ? DEFAULT_CONFIG : buildConfig(options);
  if (input.length > config.maxLength) {
    throw new RangeError(
      `[fast] sanitizeHtml: the input is ${input.length} characters, over maxLength ` +
        `(${config.maxLength}). Raise maxLength or shorten the input.`,
    );
  }
  return trustedHtml(sanitize(input, config));
}
