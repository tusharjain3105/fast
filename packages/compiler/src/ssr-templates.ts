// ---------------------------------------------------------------------------
// The SSR compile target: intrinsic JSX elements become string templates.
//
// A server module renders in string mode, where jsx() walks props and children
// per element and builds markup that is the same on every render for every
// static part. This pass does that work once, at compile time. An element
// becomes `_ssrElement(T, ...values)`: T holds the static markup between the
// dynamic attributes and children, and the values are the element's own
// expressions, in source order, so they evaluate exactly when jsx() would have
// evaluated them. An element with nothing dynamic becomes `_ssrStatic(T)`, and
// inside a compiled parent it is folded into the parent's markup.
//
// The output must be byte-identical to the runtime renderer's. Anything this
// pass cannot prove it renders the same way is left as JSX for the runtime:
// components, fragments, spreads, `key`, `children` and namespaced attributes
// (bind:), duplicate attributes, children of a void element, innerHTML with
// children, on a void element or as a string literal, and attribute
// strings with an entity, a backslash or a line break. JSX text with an entity,
// a tab, a carriage return or non-ASCII characters stays JSX too, as a fragment
// value, so Bun's own JSX rules decode it.
// ---------------------------------------------------------------------------

import MagicString from "magic-string";

// The runtime's escapers, copied, so static markup is escaped as rendered markup is.
import { escapeAttr, escapeHtml } from "./escape";
import { parseSync } from "./oxc";

/**
 * Adds `text` at the top with no newline, so every original line keeps its number
 * (the server runs compiled code with no source map). A shebang must stay first,
 * so then it goes at the start of the second line.
 */
export function prependInLine(s: MagicString, source: string, text: string): void {
  const shebangEnd = source.startsWith("#!") ? source.indexOf("\n") : -1;
  if (shebangEnd === -1) s.prepend(text);
  else s.prependLeft(shebangEnd + 1, text);
}

// Local aliases, so the emitted names cannot meet the module's own.
const ELEMENT_HELPER = "__fastSsrEl";
const STATIC_HELPER = "__fastSsrStatic";
const TEMPLATE_PREFIX = "__fastSsrT";
const RENDERER_PREFIX = "__fastSsrR";
// The runtime helpers a per-element renderer calls (jsx-runtime.ts).
const RENDERER_HELPERS = [
  "_ssrOn as __fastSsrOn",
  "_ssrAttrText as __fastSsrA",
  "_ssrChildText as __fastSsrK",
  "_ssrEscape as __fastSsrE",
  "SafeHtml as __fastSsrS",
];

// The HTML void elements: the runtime renders no children and no closing tag.
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

// oxc AST nodes are plain objects; the compiler reads them structurally.
// oxlint-disable-next-line typescript/no-explicit-any -- oxc AST nodes are untyped here
type AstNode = any;

// A dynamic value of the element: an expression whose source stays in place, or
// generated code (a fragment that keeps an awkward text child as JSX).
type Hole =
  { kind: "source"; node: AstNode; element: ElementPlan | null } | { kind: "code"; code: string };

interface ElementPlan {
  node: AstNode;
  tag: string;
  isStatic: boolean;
  // Static markup around the dynamic attributes, and the dynamic attribute names.
  open: string[];
  names: string[];
  // Static markup around the dynamic children.
  kids: string[];
  close: string;
  // The static markup of the whole element, when isStatic.
  html: string;
  // Dynamic attributes, then dynamic children, in source order.
  holes: Hole[];
  // For a render outside string mode: the element as jsx() would have built it.
  shape: string;
}

// The runtime's HTML boolean attributes: true is written bare. A copy of core's
// _BOOLEAN_ATTRIBUTES (h.ts), since the compiler does not depend on core; a test keeps them equal.
export const BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set([
  "allowfullscreen",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disabled",
  "formnovalidate",
  "hidden",
  "inert",
  "ismap",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
]);

function staticAttribute(name: string, value: string | true): string {
  if (value === true && BOOLEAN_ATTRIBUTES.has(name.toLowerCase())) return ` ${name}`;
  // className is the class attribute.
  return ` ${name === "className" ? "class" : name}="${escapeAttr(String(value))}"`;
}

// JSX text as the JSX transform delivers it, for the text this pass accepts:
// printable ASCII, spaces, tabs and line feeds. Lines are trimmed where they
// meet a line break, blank lines are dropped, and the rest are joined by one
// space. Returns null for a tab that survives trimming, where JSX transforms
// disagree (Babel turns it into a space, esbuild keeps it).
function cookJsxText(raw: string): string | null {
  if (!/^[\x20-\x7e\t\n]*$/.test(raw) || raw.includes("&")) return null;
  const lines = raw.split("\n");
  // Starts at 0 as in Babel's cleanJSXElementLiteralChild: a text with no
  // non-blank line, such as one space between siblings, is kept as written.
  let lastNonBlank = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/[^ \t]/.test(lines[i] as string)) lastNonBlank = i;
  }
  let text = "";
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i] as string;
    if (i > 0) line = line.replace(/^[ \t]+/, "");
    if (i < lines.length - 1) line = line.replace(/[ \t]+$/, "");
    if (line === "") continue;
    text += i === lastNonBlank ? line : `${line} `;
  }
  return text.includes("\t") ? null : text;
}

function isPlainAttributeString(raw: string): boolean {
  return !/[&\\\n\r]/.test(raw);
}

function isJsxNode(node: AstNode): boolean {
  return node?.type === "JSXElement" || node?.type === "JSXFragment";
}

function isStringLiteral(node: AstNode): boolean {
  return node?.type === "Literal" && typeof node.value === "string";
}

function intrinsicTag(node: AstNode): string | null {
  const name = node.openingElement?.name;
  if (name?.type !== "JSXIdentifier") return null;
  const tag = name.name as string;
  return /^[a-z][a-zA-Z0-9_-]*$/.test(tag) ? tag : null;
}

/** Returns null when the element must stay JSX for the runtime. */
function planElement(node: AstNode, source: string): ElementPlan | null {
  const tag = intrinsicTag(node);
  // A <script> is left to the runtime, which decides per value whether the page's CSP trusts it.
  if (tag === null || tag === "script") return null;
  const isVoid = VOID_TAGS.has(tag);

  const holes: Hole[] = [];
  const open: string[] = [`<${tag}`];
  const names: string[] = [];
  const shapeAttrs: string[] = [];
  const seen = new Set<string>();
  const attrNames = node.openingElement.attributes.map(
    (attr: AstNode) => attr.name?.name as string | undefined,
  );
  // The runtime joins class and className into one class list.
  if (attrNames.includes("class") && attrNames.includes("className")) return null;
  // activeClass is no attribute: the runtime joins it while the link is the current page.
  if (tag === "a" && attrNames.includes("activeClass")) return null;

  for (const attr of node.openingElement.attributes) {
    if (attr.type !== "JSXAttribute" || attr.name?.type !== "JSXIdentifier") return null;
    const name = attr.name.name as string;
    if (name === "key" || name === "children" || seen.has(name)) return null;
    seen.add(name);

    const value = attr.value;
    let staticValue: string | true | null = null;
    if (value === null) {
      staticValue = true;
    } else if (value.type === "Literal") {
      const raw = source.slice((value.start as number) + 1, (value.end as number) - 1);
      if (!isPlainAttributeString(raw)) return null;
      staticValue = raw;
    } else if (value.type === "JSXExpressionContainer") {
      const expr = value.expression;
      if (expr.type === "JSXEmptyExpression") return null;
      if (isStringLiteral(expr)) staticValue = expr.value as string;
    }

    // innerHTML is never an attribute. A literal one is a plain string, which the
    // runtime refuses, so it stays JSX for the runtime to say so.
    if (name === "innerHTML" && staticValue !== null) return null;
    if (staticValue !== null) {
      open[open.length - 1] += staticAttribute(name, staticValue);
      shapeAttrs.push(`[${JSON.stringify(name)},${JSON.stringify(staticValue)}]`);
      continue;
    }

    const expr = value.type === "JSXExpressionContainer" ? value.expression : value;
    shapeAttrs.push(`[${JSON.stringify(name)},{v:${holes.length}}]`);
    holes.push({ kind: "source", node: expr, element: null });
    names.push(name);
    open.push("");
  }

  const kids: string[] = [""];
  const shapeKids: string[] = [];
  let childCount = 0;
  for (const child of node.children) {
    if (child.type === "JSXText") {
      const raw = source.slice(child.start as number, child.end as number);
      const text = cookJsxText(raw);
      if (text === "") continue;
      if (text !== null) {
        kids[kids.length - 1] += escapeHtml(text);
        shapeKids.push(JSON.stringify(text));
        childCount++;
        continue;
      }
      // The JSX transform decodes this text (entities, unusual whitespace) as a
      // fragment's child; an empty fragment renders nothing, as dropped text does.
      shapeKids.push(`{v:${holes.length}}`);
      holes.push({ kind: "code", code: `<>${raw}</>` });
      kids.push("");
      childCount++;
      continue;
    }
    if (child.type === "JSXExpressionContainer") {
      const expr = child.expression;
      if (expr.type === "JSXEmptyExpression") continue;
      if (isStringLiteral(expr)) {
        kids[kids.length - 1] += escapeHtml(expr.value as string);
        shapeKids.push(JSON.stringify(expr.value));
        childCount++;
        continue;
      }
      shapeKids.push(`{v:${holes.length}}`);
      holes.push({ kind: "source", node: expr, element: null });
      kids.push("");
      childCount++;
      continue;
    }
    if (child.type === "JSXElement") {
      const plan = planElement(child, source);
      childCount++;
      if (plan?.isStatic) {
        kids[kids.length - 1] += plan.html;
        shapeKids.push(plan.shape);
        continue;
      }
      shapeKids.push(`{v:${holes.length}}`);
      holes.push({ kind: "source", node: child, element: plan });
      kids.push("");
      continue;
    }
    if (child.type === "JSXFragment") {
      shapeKids.push(`{v:${holes.length}}`);
      holes.push({ kind: "source", node: child, element: null });
      kids.push("");
      childCount++;
      continue;
    }
    // A JSX spread child.
    return null;
  }
  if (isVoid && childCount > 0) return null;
  // innerHTML with children, or on a void element, is the runtime's to refuse.
  if (seen.has("innerHTML") && (isVoid || childCount > 0)) return null;

  const close = isVoid ? "" : `</${tag}>`;
  const isStatic = holes.length === 0;
  return {
    node,
    tag,
    isStatic,
    open,
    names,
    kids,
    close,
    html: isStatic ? `${open[0]}>${kids[0]}${close}` : "",
    holes,
    shape: `[${JSON.stringify(tag)},[${shapeAttrs.join(",")}],[${shapeKids.join(",")}]]`,
  };
}

// An attribute name ssrAttribute renders as ` name="value"` for any value that
// is not an object or a function: no rename, no client-only drop, no handler.
function isPlainAttributeName(name: string): boolean {
  return name !== "className" && name !== "style" && name !== "innerHTML" && !name.startsWith("on");
}

/**
 * A renderer for one element whose dynamic attributes all have plain names:
 * when every value is plain, the markup is one concatenation of the static
 * parts and the escaped values, exactly what _hSSRTemplate renders with no
 * marker. Anything else, and every render outside string mode, goes to
 * _ssrElement with the same values.
 */
function rendererFor(plan: ElementPlan, templateName: string, name: string): string | null {
  if (!plan.names.every(isPlainAttributeName)) return null;
  // The static markup between values: each attribute's ` name="` and closing
  // quote, the end of the opening tag, and the static children.
  const parts: string[] = [];
  let current = plan.open[0] as string;
  for (let i = 0; i < plan.names.length; i++) {
    parts.push(`${current} ${plan.names[i] as string}="`);
    current = `"${plan.open[i + 1] as string}`;
  }
  current += `>${plan.kids[0] as string}`;
  for (let i = 1; i < plan.kids.length; i++) {
    parts.push(current);
    current = plan.kids[i] as string;
  }
  parts.push(current + plan.close);

  // Markup with a link tells the page render to mark it (PRD-133).
  const linkFlag = parts.some((part) => /<a[ \n]/.test(part)) ? "1" : "";
  const params = plan.holes.map((_, i) => `v${i}`);
  const terms: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] !== "") terms.push(JSON.stringify(parts[i]));
    if (i < params.length) terms.push(`p${i}`);
  }
  // The common values (a number attribute, a string or rendered child) are
  // tested inline, so they skip a call; the helpers decide everything else.
  let body = `return new __fastSsrS(${terms.join("+")});`;
  for (let i = params.length - 1; i >= 0; i--) {
    const v = `v${i}`;
    const value =
      i < plan.names.length
        ? `typeof ${v}==="number"?""+${v}:__fastSsrA(${v})`
        : `typeof ${v}==="string"?__fastSsrE(${v}):${v} instanceof __fastSsrS?${v}.html:__fastSsrK(${v})`;
    body = `const p${i}=${value};if(p${i}!==null){${body}}`;
  }
  const args = params.join(",");
  return (
    `function ${name}(${args}){if(__fastSsrOn(${linkFlag})){${body}}` +
    `return ${ELEMENT_HELPER}(${templateName},${args});}`
  );
}

function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++;
  return count;
}

/**
 * Compiles the intrinsic elements of a module for the server. Returns the code
 * unchanged when it has none, or when it cannot be parsed.
 */
export function compileSSRTemplates(filename: string, code: string): string {
  if (
    code.includes(ELEMENT_HELPER) ||
    code.includes(TEMPLATE_PREFIX) ||
    code.includes(RENDERER_PREFIX)
  ) {
    return code;
  }
  const { program, errors } = parseSync(filename, code, { sourceType: "module", lang: "tsx" });
  if (errors.length > 0) return code;

  const s = new MagicString(code);
  const templates: string[] = [];
  let elementCount = 0;
  let usesElement = false;
  let usesStatic = false;
  let usesRenderer = false;

  // Replaces a stretch of source, keeping its line count so stack traces still
  // point at the line that was written.
  // Two sibling elements can touch (`</li><li>`), leaving no source between them.
  function overwrite(start: number, end: number, text: string): void {
    if (start === end) {
      s.appendLeft(start, text);
      return;
    }
    const missing = countNewlines(code.slice(start, end)) - countNewlines(text);
    // update, not overwrite: text another edit attached at the edge survives.
    s.update(start, end, missing > 0 ? text + "\n".repeat(missing) : text);
  }

  function walk(node: AstNode): void {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (isJsxNode(node)) {
      visitJsx(node, false);
      return;
    }
    for (const key in node) {
      if (key === "start" || key === "end" || key === "type") continue;
      const value = node[key];
      if (value !== null && typeof value === "object") walk(value);
    }
  }

  // An element or fragment found in expression position, or as a child of JSX
  // that stays JSX (asChild: a replacement there needs braces).
  function visitJsx(node: AstNode, asChild: boolean): void {
    const plan = node.type === "JSXElement" ? planElement(node, code) : null;
    if (plan !== null) {
      emitElement(plan, asChild);
      return;
    }
    visitKeptJsx(node);
  }

  function visitKeptJsx(node: AstNode): void {
    for (const attr of node.openingElement?.attributes ?? []) {
      if (attr.type === "JSXSpreadAttribute") {
        walk(attr.argument);
      } else if (attr.value?.type === "JSXExpressionContainer") {
        walk(attr.value.expression);
      } else if (isJsxNode(attr.value)) {
        visitJsx(attr.value, true);
      }
    }
    for (const child of node.children ?? []) {
      if (child.type === "JSXExpressionContainer" || child.type === "JSXSpreadChild") {
        walk(child.expression);
      } else if (isJsxNode(child)) {
        visitJsx(child, true);
      }
    }
  }

  function emitElement(plan: ElementPlan, asChild: boolean): void {
    const index = elementCount++;
    const name = `${TEMPLATE_PREFIX}${index}`;
    const before = asChild ? "{" : "";
    const after = asChild ? "}" : "";
    const start = plan.node.start as number;
    const end = plan.node.end as number;

    if (plan.isStatic) {
      templates.push(`const ${name}={html:${JSON.stringify(plan.html)},shape:${plan.shape}};`);
      usesStatic = true;
      overwrite(start, end, `${before}${STATIC_HELPER}(${name})${after}`);
      return;
    }

    templates.push(
      `const ${name}={open:${JSON.stringify(plan.open)},names:${JSON.stringify(plan.names)},` +
        `kids:${JSON.stringify(plan.kids)},close:${JSON.stringify(plan.close)},shape:${plan.shape}};`,
    );
    usesElement = true;
    const rendererName = `${RENDERER_PREFIX}${index}`;
    const renderer = rendererFor(plan, name, rendererName);
    if (renderer !== null) {
      templates.push(renderer);
      usesRenderer = true;
    }

    // Generated holes are written into the gap before the next source hole.
    // A renderer takes the values alone; _ssrElement takes the template first.
    let pending =
      renderer === null ? `${before}${ELEMENT_HELPER}(${name}` : `${before}${rendererName}(`;
    let first = renderer !== null;
    let cursor = start;
    for (const hole of plan.holes) {
      const separator = first ? "" : ", ";
      first = false;
      if (hole.kind === "code") {
        pending += `${separator}${hole.code}`;
        continue;
      }
      const holeStart = hole.node.start as number;
      overwrite(cursor, holeStart, `${pending}${separator}`);
      pending = "";
      cursor = hole.node.end as number;
      if (hole.element !== null) emitElement(hole.element, false);
      else if (isJsxNode(hole.node)) visitJsx(hole.node, false);
      else walk(hole.node);
    }
    overwrite(cursor, end, `${pending})${after}`);
  }

  walk(program);
  if (templates.length === 0) return code;

  const imports: string[] = [];
  if (usesElement) imports.push(`_ssrElement as ${ELEMENT_HELPER}`);
  if (usesStatic) imports.push(`_ssrStatic as ${STATIC_HELPER}`);
  if (usesRenderer) imports.push(...RENDERER_HELPERS);
  prependInLine(
    s,
    code,
    `import { ${imports.join(", ")} } from "@fast/core/jsx-runtime";${templates.join("")}`,
  );
  return s.toString();
}
