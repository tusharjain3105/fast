// PRD-131: a small SVG markup parser and allowlist sanitizer for icon bodies and
// `?component` files.
//
// The output is data (tag, attributes, children) that Fast renders itself. Only
// static drawing survives: elements and attributes on the allowlists below, with
// namespace prefixes stripped and case normalised before each check. Everything
// else is dropped with its content, including <script>, <style>, <foreignObject>,
// <a>, <image>, embedded HTML and SMIL animation; every on* and style attribute;
// and any URL that is not a same-document `#id` reference.

export type SvgNode = [tag: string, attributes: Record<string, string>, children: SvgChild[]];
export type SvgChild = SvgNode | string;

/** Thrown for markup the parser cannot read; `offset` is where in the input. */
export type SvgParseError = Error & { offset: number };

function svgParseError(message: string, offset: number): SvgParseError {
  return Object.assign(new Error(message), { offset });
}

/** `line:column` of an offset, for parse error messages. */
export function svgErrorLocation(markup: string, offset: number): string {
  const before = markup.slice(0, offset);
  return `${before.split("\n").length}:${offset - before.lastIndexOf("\n")}`;
}

// Canonical spelling by lower-case name: SVG names are camelCase, and a file may
// write them in any case or with a prefix (`svg:linearGradient`).
function byLowerCase(names: readonly string[]): Map<string, string> {
  return new Map(names.map((name) => [name.toLowerCase(), name]));
}

const FILTER_PRIMITIVES = [
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feDistantLight",
  "feDropShadow",
  "feFlood",
  "feFuncA",
  "feFuncB",
  "feFuncG",
  "feFuncR",
  "feGaussianBlur",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
  "feTurbulence",
];

/** The elements a sanitized SVG keeps. Anything else is dropped with its content. */
export const SVG_ELEMENTS: readonly string[] = [
  "svg",
  "g",
  "path",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
  "rect",
  "defs",
  "symbol",
  "use",
  "title",
  "desc",
  "linearGradient",
  "radialGradient",
  "stop",
  "pattern",
  "clipPath",
  "mask",
  "marker",
  "filter",
  ...FILTER_PRIMITIVES,
  "text",
  "tspan",
  "textPath",
];

// Iconify sets are installed packages, so their SMIL animation (spinners) is
// kept; attributeName is still held to the attribute allowlist.
const ANIMATION_ELEMENTS = ["animate", "animateTransform", "animateMotion", "set", "mpath"];

const TEXT_ELEMENTS = new Set(["text", "tspan", "textPath", "title", "desc"]);

/** The attributes a sanitized SVG keeps, besides `aria-*` and `data-*`. */
export const SVG_ATTRIBUTES: readonly string[] = [
  // Identity and accessibility
  "id",
  "class",
  "role",
  "lang",
  "tabindex",
  // Geometry and viewport
  "viewBox",
  "preserveAspectRatio",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "fx",
  "fy",
  "fr",
  "d",
  "points",
  "pathLength",
  "transform",
  "transform-origin",
  // Paint
  "fill",
  "fill-opacity",
  "fill-rule",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-opacity",
  "opacity",
  "color",
  "display",
  "visibility",
  "overflow",
  "paint-order",
  "vector-effect",
  "shape-rendering",
  "text-rendering",
  "image-rendering",
  "color-interpolation",
  "color-interpolation-filters",
  "mix-blend-mode",
  "isolation",
  // References: values are held to url(#id) and #id
  "href",
  "clip-path",
  "clip-rule",
  "mask",
  "filter",
  "marker-start",
  "marker-mid",
  "marker-end",
  // Gradients, patterns, clips, masks, markers
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientUnits",
  "gradientTransform",
  "spreadMethod",
  "patternUnits",
  "patternContentUnits",
  "patternTransform",
  "clipPathUnits",
  "maskUnits",
  "maskContentUnits",
  "markerWidth",
  "markerHeight",
  "markerUnits",
  "refX",
  "refY",
  "orient",
  // Filters
  "filterUnits",
  "primitiveUnits",
  "in",
  "in2",
  "result",
  "stdDeviation",
  "dx",
  "dy",
  "mode",
  "operator",
  "k1",
  "k2",
  "k3",
  "k4",
  "type",
  "values",
  "tableValues",
  "slope",
  "intercept",
  "amplitude",
  "exponent",
  "baseFrequency",
  "numOctaves",
  "seed",
  "stitchTiles",
  "scale",
  "xChannelSelector",
  "yChannelSelector",
  "radius",
  "flood-color",
  "flood-opacity",
  "lighting-color",
  "surfaceScale",
  "diffuseConstant",
  "specularConstant",
  "specularExponent",
  "kernelMatrix",
  "kernelUnitLength",
  "order",
  "divisor",
  "bias",
  "targetX",
  "targetY",
  "edgeMode",
  "preserveAlpha",
  "azimuth",
  "elevation",
  "pointsAtX",
  "pointsAtY",
  "pointsAtZ",
  "limitingConeAngle",
  "z",
  // Text
  "font-family",
  "font-size",
  "font-size-adjust",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-weight",
  "text-anchor",
  "text-decoration",
  "dominant-baseline",
  "alignment-baseline",
  "baseline-shift",
  "letter-spacing",
  "word-spacing",
  "writing-mode",
  "direction",
  "unicode-bidi",
  "lengthAdjust",
  "textLength",
  "rotate",
  "startOffset",
  "method",
  "spacing",
  "side",
];

const ANIMATION_ATTRIBUTES = [
  "attributeName",
  "attributeType",
  "begin",
  "dur",
  "end",
  "min",
  "max",
  "restart",
  "repeatCount",
  "repeatDur",
  "calcMode",
  "keyTimes",
  "keySplines",
  "keyPoints",
  "from",
  "to",
  "by",
  "additive",
  "accumulate",
  "path",
];

const ELEMENTS = byLowerCase(SVG_ELEMENTS);
const ELEMENTS_WITH_ANIMATION = byLowerCase([...SVG_ELEMENTS, ...ANIMATION_ELEMENTS]);
const ATTRIBUTES = byLowerCase(SVG_ATTRIBUTES);
const ATTRIBUTES_WITH_ANIMATION = byLowerCase([...SVG_ATTRIBUTES, ...ANIMATION_ATTRIBUTES]);

// What an animation may target: drawing attributes, never a reference.
const ANIMATABLE = new Set(
  [...ATTRIBUTES.keys()].filter((name) => name !== "href" && !name.startsWith("on")),
);

// The namespaces an attribute may be written in: none, svg: and xlink: (xlink:href).
const ATTRIBUTE_PREFIXES = new Set(["", "svg", "xlink"]);

const FRAGMENT = /^#[A-Za-z_][\w.:-]*$/;

function localName(name: string): string {
  return name.slice(name.lastIndexOf(":") + 1).toLowerCase();
}

// Keeps a value only when every url() in it is a same-document reference, so no
// attribute can make the browser fetch or run anything.
function safeValue(name: string, value: string): boolean {
  if (name === "href") return FRAGMENT.test(value.trim());
  const urls = [...value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi)];
  if (urls.some((match) => !FRAGMENT.test((match[2] as string).trim()))) return false;
  // A url( the pattern above did not close, or an escape that could hide one.
  return !/url\(|\\/i.test(value.replace(/url\(\s*(['"]?)#[\w.:-]*\1\s*\)/gi, ""));
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function isValidCodePoint(code: number): boolean {
  if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff) return false;
  if (code >= 0xd800 && code <= 0xdfff) return false;
  return code !== 0xfffe && code !== 0xffff;
}

function decodeEntities(text: string, offset: number): string {
  return text.replace(
    /&(#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g,
    (whole, entity: string, at: number) => {
      if (!entity.startsWith("#")) return ENTITIES[entity] ?? whole;
      const hex = entity[1] === "x" || entity[1] === "X";
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (!isValidCodePoint(code)) {
        throw svgParseError(`invalid character reference ${whole}`, offset + at);
      }
      return String.fromCodePoint(code);
    },
  );
}

export interface SvgParseOptions {
  /** Keep SMIL animation elements and attributes. For Iconify set data only. */
  animation?: boolean;
}

/** Parses SVG markup into a list of sanitized top-level nodes. */
export function parseSvgMarkup(markup: string, options: SvgParseOptions = {}): SvgChild[] {
  const elements = options.animation === true ? ELEMENTS_WITH_ANIMATION : ELEMENTS;
  const attributeNames = options.animation === true ? ATTRIBUTES_WITH_ANIMATION : ATTRIBUTES;
  let pos = 0;
  const root: SvgChild[] = [];
  // The open elements; children go to the innermost. A dropped element still
  // nests, so its content is skipped with it.
  const stack: { tag: string; node: SvgNode | null; dropped: boolean }[] = [];
  const dropping = (): boolean => stack.some((entry) => entry.dropped);
  const current = (): SvgChild[] => stack.at(-1)?.node?.[2] ?? root;

  function fail(message: string): never {
    throw svgParseError(message, pos);
  }

  while (pos < markup.length) {
    const lt = markup.indexOf("<", pos);
    const textEnd = lt === -1 ? markup.length : lt;
    if (textEnd > pos) {
      const text = markup.slice(pos, textEnd);
      const decoded = decodeEntities(text, pos);
      const parent = stack.at(-1)?.node?.[0];
      if (
        decoded.trim() !== "" &&
        !dropping() &&
        parent !== undefined &&
        TEXT_ELEMENTS.has(parent)
      ) {
        current().push(decoded);
      }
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
      const parent = stack.at(-1)?.node?.[0];
      if (!dropping() && parent !== undefined && TEXT_ELEMENTS.has(parent)) {
        current().push(markup.slice(pos + 9, end));
      }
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
    const rawTag = nameMatch[1] as string;
    const tag = elements.get(localName(rawTag));
    pos += nameMatch[0].length;
    const attributes: Record<string, string> = {};
    let selfClosing = false;
    for (;;) {
      while (pos < markup.length && /\s/.test(markup[pos] as string)) pos++;
      if (pos >= markup.length) fail(`unclosed <${rawTag}>`);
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
      if (attrMatch === null) fail(`malformed attribute in <${rawTag}>`);
      const value = decodeEntities(attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? "", pos);
      const rawName = (attrMatch[1] as string).toLowerCase();
      const prefix = rawName.includes(":") ? rawName.slice(0, rawName.lastIndexOf(":")) : "";
      // xmlns:x="..." would otherwise read as the attribute x.
      const local =
        rawName === "xmlns" || !ATTRIBUTE_PREFIXES.has(prefix) ? "" : localName(rawName);
      const name = /^(aria|data)-[\w.-]+$/.test(local) ? local : attributeNames.get(local);
      if (name !== undefined && safeValue(name, value)) {
        // An animation may only move drawing attributes, never a link or a handler.
        if (name !== "attributeName" || ANIMATABLE.has(localName(value.trim()))) {
          attributes[name] = value;
        }
      }
      pos += attrMatch[0].length;
    }

    const dropped = tag === undefined;
    const node: SvgNode | null = dropped ? null : [tag, attributes, []];
    if (node !== null && !dropping()) current().push(node);
    if (!selfClosing) stack.push({ tag: rawTag, node, dropped });
  }

  const unclosed = stack.at(-1);
  if (unclosed !== undefined) fail(`unclosed <${unclosed.tag}>`);
  return root;
}

/** Parses a whole SVG document and returns its sanitized root `<svg>` element. */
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
