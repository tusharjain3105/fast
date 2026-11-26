// Which spans of a module the server never runs (PRD-160 follow-up): comments, an
// element's onMount or event handler, and a local function nothing else reaches.
// A data load in one of them does not hold the page to ssr.

import { parseSync } from "../../compiler/src/oxc";

type AstNode = { type: string; start: number; end: number } & Record<string, unknown>;

/** `[start, end)` offsets into the source. */
export type Range = readonly [start: number, end: number];

// `onClick`, `onMount`... JSX's `on:click` is matched by its namespace.
const HANDLER_NAME = /^on[A-Z]/;

function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

function childNodes(node: AstNode): AstNode[] {
  const out: AstNode[] = [];
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) if (isAstNode(item)) out.push(item);
    } else if (isAstNode(value)) {
      out.push(value);
    }
  }
  return out;
}

function nodesOf(value: unknown): AstNode[] {
  return Array.isArray(value) ? value.filter(isAstNode) : [];
}

function langOf(filename: string): "js" | "jsx" | "ts" | "tsx" {
  if (/\.[cm]?ts$/.test(filename)) return "ts";
  if (/\.[cm]?js$/.test(filename)) return "js";
  if (filename.endsWith(".jsx")) return "jsx";
  return "tsx";
}

function isFunctionNode(value: unknown): value is AstNode {
  return (
    isAstNode(value) &&
    (value.type === "ArrowFunctionExpression" || value.type === "FunctionExpression")
  );
}

// Host elements only: a component is handed the function as a prop and could call
// it while it renders.
function isHostTag(name: unknown): boolean {
  return isAstNode(name) && name.type === "JSXIdentifier" && /^[a-z]/.test(String(name.name));
}

function isHandlerAttribute(attribute: AstNode): boolean {
  const name = attribute.name;
  if (!isAstNode(name)) return false;
  if (name.type === "JSXIdentifier") return HANDLER_NAME.test(String(name.name));
  return (
    name.type === "JSXNamespacedName" && isAstNode(name.namespace) && name.namespace.name === "on"
  );
}

// A handler written inline is browser-only as a whole. One passed by name makes only
// that use of the name browser-only; the function itself is judged by all its uses.
// Anything else (`onClick={make(x)}`) is evaluated during the render, so it stays.
function handlerRange(value: unknown): Range | null {
  if (isFunctionNode(value)) return [value.start, value.end];
  if (isAstNode(value) && value.type === "Identifier") return [value.start, value.end];
  return null;
}

function jsxHandlers(opening: AstNode): Range[] {
  if (!isHostTag(opening.name)) return [];
  const out: Range[] = [];
  for (const attribute of nodesOf(opening.attributes)) {
    if (attribute.type !== "JSXAttribute" || !isHandlerAttribute(attribute)) continue;
    if (!isAstNode(attribute.value)) continue;
    const range = handlerRange(attribute.value.expression);
    if (range !== null) out.push(range);
  }
  return out;
}

// `h("button", { onClick: () => ... })`: the same handlers, written without JSX.
function hCallHandlers(call: AstNode): Range[] {
  const callee = call.callee;
  if (!isAstNode(callee) || callee.type !== "Identifier" || callee.name !== "h") return [];
  const [tag, props] = nodesOf(call.arguments);
  if (tag?.type !== "Literal" || typeof tag.value !== "string") return [];
  if (!/^[a-z]/.test(tag.value) || props?.type !== "ObjectExpression") return [];
  const out: Range[] = [];
  for (const property of nodesOf(props.properties)) {
    if (property.type !== "Property" || property.computed === true) continue;
    const key = property.key;
    if (!isAstNode(key) || key.type !== "Identifier") continue;
    if (!HANDLER_NAME.test(String(key.name))) continue;
    const range = handlerRange(property.value);
    if (range !== null) out.push(range);
  }
  return out;
}

interface LocalFunction {
  name: string;
  range: Range;
  idStart: number;
}

// A named function or `const name = () => ...` that no export hands to other modules.
function localFunction(node: AstNode, ancestors: readonly AstNode[]): LocalFunction | null {
  const exported = ancestors.some(
    (ancestor) =>
      ancestor.type === "ExportNamedDeclaration" || ancestor.type === "ExportDefaultDeclaration",
  );
  if (exported) return null;
  const id = node.id;
  if (!isAstNode(id) || id.type !== "Identifier") return null;
  if (node.type === "FunctionDeclaration") {
    return { name: String(id.name), range: [node.start, node.end], idStart: id.start };
  }
  if (node.type === "VariableDeclarator" && isFunctionNode(node.init)) {
    return { name: String(id.name), range: [node.init.start, node.init.end], idStart: id.start };
  }
  return null;
}

/**
 * The spans of `code` the server never runs while it renders: comments, and code
 * only the browser runs. Source that does not parse has none, so every load in it
 * still counts.
 */
export function serverSkippedRanges(code: string, filename: string): Range[] {
  let program: unknown;
  const ranges: Range[] = [];
  try {
    const parsed = parseSync(filename, code, { sourceType: "module", lang: langOf(filename) });
    if (parsed.errors.length > 0) return [];
    program = parsed.program;
    for (const comment of parsed.comments) ranges.push([comment.start, comment.end]);
  } catch {
    return [];
  }
  if (!isAstNode(program)) return [];

  const locals: LocalFunction[] = [];
  const references: { name: string; start: number }[] = [];
  // An export wraps a declaration at most two levels up: export, declaration, declarator.
  const visit = (node: AstNode, ancestors: AstNode[]): void => {
    if (node.type === "Identifier" || node.type === "JSXIdentifier") {
      references.push({ name: String(node.name), start: node.start });
    } else if (node.type === "JSXOpeningElement") {
      ranges.push(...jsxHandlers(node));
    } else if (node.type === "CallExpression") {
      ranges.push(...hCallHandlers(node));
    } else if (node.type === "FunctionDeclaration" || node.type === "VariableDeclarator") {
      const local = localFunction(node, ancestors.slice(-2));
      if (local !== null) locals.push(local);
    }
    ancestors.push(node);
    for (const child of childNodes(node)) visit(child, ancestors);
    ancestors.pop();
  };
  visit(program, []);

  const inside = (index: number): boolean =>
    ranges.some(([start, end]) => index >= start && index < end);
  // A local function is browser-only once every use of its name is. Settled to a fixed
  // point: a handler's helper can call the next helper. Names are matched without
  // scopes, so a shadowing name only ever keeps a load counted.
  const pending = new Set(locals);
  let changed = true;
  while (changed) {
    changed = false;
    for (const local of pending) {
      const uses = references.filter(
        (reference) => reference.name === local.name && reference.start !== local.idStart,
      );
      if (uses.length === 0 || !uses.every((use) => inside(use.start))) continue;
      ranges.push(local.range);
      pending.delete(local);
      changed = true;
    }
  }
  return ranges;
}
