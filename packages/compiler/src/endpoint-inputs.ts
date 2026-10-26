// What a route handler or server function takes as input, read from source (PRD-145 task 4).
//
// `validation: "required"` names each endpoint that takes input without a schema, at build
// time, without running the app. A route handler takes input when it reads `body`, `query`,
// `params` or `headers` off its context; a server function when its function, as written,
// has a parameter. Where the source cannot answer (the context is passed on whole, the
// handler is imported or built by a call), the result says why, and the caller decides.

import { parseSync } from "oxc-parser";

export type InputPart = "body" | "query" | "params" | "headers";

export interface HandlerInputs {
  /** The method export: `GET`, `POST`, ... */
  name: string;
  /** Parts the handler reads with no schema for them, in the order body, query, params, headers. */
  unchecked: InputPart[];
  /** The parts a `route()` declares a schema for; null for a plain handler. */
  schemas: InputPart[] | null;
  /** Why what the handler reads cannot be told from its source. */
  unknown?: string;
}

export interface RpcInputs {
  /** The export name, `default` included. */
  name: string;
  /** True when the function as written has a parameter, or cannot be read. */
  takesArguments: boolean;
  /** True for `rpc(schema, fn)`. */
  hasSchema: boolean;
  /** Why the function cannot be read, when it cannot. */
  unknown?: string;
}

type AstNode = { type: string; start: number; end: number } & Record<string, unknown>;

const PARTS: readonly InputPart[] = ["body", "query", "params", "headers"];
const PART_SET: ReadonlySet<string> = new Set(PARTS);
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const FRAMEWORK_SPECIFIER = /^@fast\/core(\/server)?$/;
// Type-only wrappers leave the runtime value untouched: `(ctx as Ctx).body` reads body.
const TRANSPARENT = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "ParenthesizedExpression",
  "ChainExpression",
]);
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);

function isNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && typeof (value as AstNode).type === "string";
}

function unwrap(node: unknown): AstNode | undefined {
  let current = isNode(node) ? node : undefined;
  while (current !== undefined && TRANSPARENT.has(current.type)) {
    current = isNode(current.expression) ? current.expression : undefined;
  }
  return current;
}

function nameOf(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (typeof node.name === "string") return node.name;
  return typeof node.value === "string" ? node.value : undefined;
}

function langFor(filename: string): "ts" | "tsx" | "js" | "jsx" {
  if (filename.endsWith(".tsx")) return "tsx";
  if (filename.endsWith(".jsx")) return "jsx";
  if (filename.endsWith(".js")) return "js";
  return "ts";
}

function parse(filename: string, source: string): AstNode[] | undefined {
  try {
    const parsed = parseSync(filename, source, { sourceType: "module", lang: langFor(filename) });
    if (parsed.errors.length > 0) return undefined;
    return (parsed.program as unknown as { body: AstNode[] }).body;
  } catch {
    return undefined;
  }
}

/** The module's top-level bindings: what a name refers to, as far as this file can say. */
interface Bindings {
  /** Local name to its function or initialiser. */
  values: Map<string, AstNode>;
  /** Local name to the module it is imported from. */
  imports: Map<string, string>;
  /** Local names bound to Fast's `name` (`rpc`, `route`), and namespaces of Fast's exports. */
  fast: (name: string) => { names: Set<string>; namespaces: Set<string> };
}

function bindingsOf(body: AstNode[]): Bindings {
  const values = new Map<string, AstNode>();
  const imports = new Map<string, string>();
  const imported: { local: string; imported: string; fast: boolean; namespace: boolean }[] = [];
  for (const statement of body) {
    if (statement.type === "ImportDeclaration") {
      const from = String((statement.source as AstNode).value);
      for (const spec of (statement.specifiers as AstNode[]) ?? []) {
        const local = nameOf(spec.local) ?? "";
        imports.set(local, from);
        imported.push({
          local,
          imported: nameOf(spec.imported) ?? "",
          fast: FRAMEWORK_SPECIFIER.test(from),
          namespace: spec.type === "ImportNamespaceSpecifier",
        });
      }
      continue;
    }
    const declaration =
      statement.type === "ExportNamedDeclaration" || statement.type === "ExportDefaultDeclaration"
        ? statement.declaration
        : statement;
    if (!isNode(declaration)) continue;
    if (declaration.type === "FunctionDeclaration") {
      const name = nameOf(declaration.id);
      if (name !== undefined) values.set(name, declaration);
    }
    if (declaration.type === "VariableDeclaration") {
      for (const declarator of (declaration.declarations as AstNode[]) ?? []) {
        const name = nameOf(declarator.id);
        if (name !== undefined && isNode(declarator.init)) values.set(name, declarator.init);
      }
    }
  }
  return {
    values,
    imports,
    fast: (name) => ({
      names: new Set(imported.filter((i) => i.fast && i.imported === name).map((i) => i.local)),
      namespaces: new Set(imported.filter((i) => i.fast && i.namespace).map((i) => i.local)),
    }),
  };
}

function calleeLabel(callee: unknown): string {
  const node = unwrap(callee);
  if (node?.type === "Identifier") return `${nameOf(node)}()`;
  if (node?.type === "MemberExpression") return `${nameOf(node.property) ?? "a function"}()`;
  return "a call";
}

function isFastCall(node: AstNode, refs: { names: Set<string>; namespaces: Set<string> }): boolean {
  if (node.type !== "CallExpression") return false;
  const callee = unwrap(node.callee);
  if (callee?.type === "Identifier") return refs.names.has(nameOf(callee) ?? "");
  if (callee?.type !== "MemberExpression") return false;
  const object = unwrap(callee.object);
  return object?.type === "Identifier" && refs.namespaces.has(nameOf(object) ?? "");
}

type Resolved = { fn: AstNode } | { call: AstNode } | { unknown: string };

/** Follows a value to the function or call that makes it, within this file. */
function resolveValue(node: unknown, bindings: Bindings, seen = new Set<string>()): Resolved {
  const value = unwrap(node);
  if (value === undefined) return { unknown: "cannot be read" };
  if (FUNCTIONS.has(value.type)) return { fn: value };
  if (value.type === "CallExpression") return { call: value };
  if (value.type === "Identifier") {
    const name = nameOf(value) ?? "";
    const from = bindings.imports.get(name);
    if (from !== undefined) return { unknown: `is imported from ${from}` };
    const local = bindings.values.get(name);
    if (local === undefined || seen.has(name)) return { unknown: `cannot be read` };
    seen.add(name);
    return resolveValue(local, bindings, seen);
  }
  return { unknown: "cannot be read" };
}

/** Every export: its name and the node it exports, or why it cannot be followed. */
function exportsOf(body: AstNode[]): { name: string; value?: AstNode; reexport?: string }[] {
  const out: { name: string; value?: AstNode; reexport?: string }[] = [];
  for (const statement of body) {
    if (statement.type === "ExportDefaultDeclaration") {
      if (isNode(statement.declaration))
        out.push({ name: "default", value: statement.declaration });
      continue;
    }
    if (statement.type !== "ExportNamedDeclaration" || statement.exportKind === "type") continue;
    const declaration = statement.declaration;
    if (isNode(declaration)) {
      if (declaration.type === "FunctionDeclaration") {
        const name = nameOf(declaration.id);
        if (name !== undefined) out.push({ name, value: declaration });
      }
      if (declaration.type === "VariableDeclaration") {
        for (const declarator of (declaration.declarations as AstNode[]) ?? []) {
          const name = nameOf(declarator.id);
          if (name !== undefined && isNode(declarator.init)) {
            out.push({ name, value: declarator.init });
          }
        }
      }
      continue;
    }
    const source = isNode(statement.source) ? String(statement.source.value) : undefined;
    for (const spec of (statement.specifiers as AstNode[]) ?? []) {
      if (spec.exportKind === "type") continue;
      const name = nameOf(spec.exported);
      if (name === undefined) continue;
      if (source !== undefined) out.push({ name, reexport: source });
      else out.push({ name, value: spec.local as AstNode });
    }
  }
  return out;
}

type Reads = { parts: Set<InputPart> } | { unknown: string };

function readPattern(pattern: AstNode, body: AstNode, parts: Set<InputPart>): string | undefined {
  const target = pattern.type === "AssignmentPattern" ? (pattern.left as AstNode) : pattern;
  if (target.type === "Identifier") {
    const inner = readsOf(nameOf(target) ?? "", body);
    if ("unknown" in inner) return inner.unknown;
    for (const part of inner.parts) parts.add(part);
    return undefined;
  }
  if (target.type !== "ObjectPattern") return "uses its context as a whole";
  for (const property of (target.properties as AstNode[]) ?? []) {
    if (property.type === "RestElement") {
      const rest = readPattern(property.argument as AstNode, body, parts);
      if (rest !== undefined) return rest;
      continue;
    }
    if (property.computed === true) return "reads its context with a computed key";
    const key = nameOf(property.key);
    if (key !== undefined && PART_SET.has(key)) parts.add(key as InputPart);
    if (key === "request" && patternReadsBody(property.value as AstNode, body)) parts.add("body");
  }
  return undefined;
}

// Reading the body off the request is reading the body. Headers and the URL are not
// counted: auth headers and tracking parameters would make nearly every handler "take input".
const BODY_READS = new Set(["json", "text", "formData", "arrayBuffer", "blob", "bytes", "body"]);

/** True when the request bound by `pattern` has its body read anywhere in `body`. */
function patternReadsBody(pattern: AstNode | undefined, body: AstNode): boolean {
  const target = pattern?.type === "AssignmentPattern" ? (pattern.left as AstNode) : pattern;
  if (target === undefined) return false;
  if (target.type === "Identifier") return requestReadsBody(nameOf(target) ?? "", body);
  if (target.type !== "ObjectPattern") return false;
  return ((target.properties as AstNode[]) ?? []).some((property) => {
    if (property.type === "RestElement")
      return patternReadsBody(property.argument as AstNode, body);
    const key = nameOf(property.key);
    return key !== undefined && BODY_READS.has(key);
  });
}

/** True when `name`, a request, has its body read: `name.json()`, `name.body`, an alias's. */
function requestReadsBody(name: string, body: AstNode, seen = new Set<string>()): boolean {
  if (seen.has(name)) return false;
  seen.add(name);
  let reads = false;
  eachUse(name, body, (child, parent) => {
    if (reads) return;
    if (parent?.type === "MemberExpression" && parent.object === child) {
      reads = memberReadsBody(parent);
      return;
    }
    if (parent?.type === "VariableDeclarator" && parent.init === child && isNode(parent.id)) {
      const id = parent.id;
      reads =
        id.type === "Identifier"
          ? requestReadsBody(nameOf(id) ?? "", body, seen)
          : patternReadsBody(id, body);
    }
  });
  return reads;
}

// `request.json`, `request.body`. A request passed to another function is not followed.
function memberReadsBody(member: AstNode): boolean {
  if (member.computed === true) return false;
  return BODY_READS.has(nameOf(member.property) ?? "");
}

/** Calls `use` with each reference to `name` in `body` and the node above it. */
function eachUse(
  name: string,
  body: AstNode,
  use: (child: AstNode, parent: AstNode | undefined) => void,
): void {
  const visit = (node: AstNode, ancestors: AstNode[]): void => {
    if (node.type === "Identifier" && nameOf(node) === name) {
      let child = node;
      let index = ancestors.length - 1;
      while (index >= 0 && TRANSPARENT.has(ancestors[index]?.type ?? "")) {
        child = ancestors[index] as AstNode;
        index--;
      }
      use(child, ancestors[index]);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "typeAnnotation" || key === "returnType" || key === "typeArguments") continue;
      if (key === "typeParameters") continue;
      const children = Array.isArray(child) ? child : [child];
      for (const item of children) if (isNode(item)) visit(item, [...ancestors, node]);
    }
  };
  visit(body, []);
}

/** What the function body reads off `name`: each `name.x`, or why it cannot be told. */
function readsOf(name: string, body: AstNode): Reads {
  const parts = new Set<InputPart>();
  let unknown: string | undefined;

  const visit = (node: AstNode, ancestors: AstNode[]): void => {
    if (unknown !== undefined) return;
    if (node.type === "Identifier" && nameOf(node) === name) {
      unknown = useOf(node, ancestors, body, parts);
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "typeAnnotation" || key === "returnType" || key === "typeArguments") continue;
      if (key === "typeParameters") continue;
      const children = Array.isArray(child) ? child : [child];
      for (const item of children) if (isNode(item)) visit(item, [...ancestors, node]);
    }
  };
  visit(body, []);
  return unknown === undefined ? { parts } : { unknown };
}

// One use of the context identifier. Undefined when the use reads nothing unknown.
function useOf(
  identifier: AstNode,
  ancestors: AstNode[],
  body: AstNode,
  parts: Set<InputPart>,
): string | undefined {
  let child = identifier;
  let index = ancestors.length - 1;
  while (index >= 0 && TRANSPARENT.has(ancestors[index]?.type ?? "")) {
    child = ancestors[index] as AstNode;
    index--;
  }
  const parent = ancestors[index];
  if (parent === undefined) return "uses its context as a whole";
  // A name that is not a reference: `x.ctx`, `{ ctx: 1 }`, a shadowing parameter.
  if (parent.type === "MemberExpression" && parent.property === child && parent.computed !== true) {
    return undefined;
  }
  if (parent.type === "Property" && parent.key === child && parent.shorthand !== true) {
    return undefined;
  }
  if (FUNCTIONS.has(parent.type) && parent.body !== child) return undefined;
  if (parent.type === "VariableDeclarator" && parent.id === child) return undefined;
  if (parent.type.startsWith("TS")) return undefined;
  if (parent.type === "MemberExpression" && parent.object === child) {
    if (parent.computed === true) return "reads its context with a computed key";
    const key = nameOf(parent.property);
    if (key !== undefined && PART_SET.has(key)) parts.add(key as InputPart);
    if (key === "request" && memberRequestReadsBody(parent, ancestors, index, body)) {
      parts.add("body");
    }
    return undefined;
  }
  if (parent.type === "VariableDeclarator" && parent.init === child && isNode(parent.id)) {
    return readPattern(parent.id, body, parts);
  }
  if (
    (parent.type === "CallExpression" || parent.type === "NewExpression") &&
    parent.callee !== child
  ) {
    return `passes its context to ${calleeLabel(parent.callee)}`;
  }
  return "uses its context as a whole";
}

// `ctx.request.json()`, or `const req = ctx.request` read later.
function memberRequestReadsBody(
  member: AstNode,
  ancestors: AstNode[],
  index: number,
  body: AstNode,
): boolean {
  let child = member;
  let at = index - 1;
  while (at >= 0 && TRANSPARENT.has(ancestors[at]?.type ?? "")) {
    child = ancestors[at] as AstNode;
    at--;
  }
  const parent = ancestors[at];
  if (parent?.type === "MemberExpression" && parent.object === child) {
    return memberReadsBody(parent);
  }
  if (parent?.type === "VariableDeclarator" && parent.init === child) {
    return patternReadsBody(parent.id as AstNode, body);
  }
  return false;
}

function functionReads(fn: AstNode): Reads {
  const params = (fn.params as AstNode[]) ?? [];
  const first = params[0];
  if (first === undefined) return { parts: new Set() };
  const parts = new Set<InputPart>();
  const unknown = readPattern(first, fn.body as AstNode, parts);
  return unknown === undefined ? { parts } : { unknown };
}

function ordered(parts: Iterable<InputPart>): InputPart[] {
  const set = new Set(parts);
  return PARTS.filter((part) => set.has(part));
}

function routeSchemas(call: AstNode): InputPart[] {
  const first = unwrap(((call.arguments as AstNode[]) ?? [])[0]);
  if (first?.type !== "ObjectExpression") return [...PARTS];
  const declared: InputPart[] = [];
  for (const property of (first.properties as AstNode[]) ?? []) {
    // A spread or computed key could hold any part.
    if (property.type !== "Property" || property.computed === true) return [...PARTS];
    const key = nameOf(property.key);
    if (key !== undefined && PART_SET.has(key)) declared.push(key as InputPart);
  }
  return ordered(declared);
}

/**
 * Each method export of a route module (`GET`, `POST`, ...) and the input parts it reads
 * with no schema. A `route()` handler is checked against the parts it declares; one whose
 * handler cannot be read is trusted only when it declares an input schema. Reading the
 * body off `request` counts as reading `body`. Unparseable source gives [].
 */
export function routeHandlerInputs(filename: string, source: string): HandlerInputs[] {
  const body = parse(filename, source);
  if (body === undefined) return [];
  const bindings = bindingsOf(body);
  const routeRefs = bindings.fast("route");
  // Fast's sse() hands its handler only lastEventId, request and close.
  const sseRefs = bindings.fast("sse");
  const out: HandlerInputs[] = [];
  for (const entry of exportsOf(body)) {
    if (!METHODS.has(entry.name)) continue;
    if (entry.reexport !== undefined) {
      out.push({
        name: entry.name,
        unchecked: [],
        schemas: null,
        unknown: `is re-exported from ${entry.reexport}`,
      });
      continue;
    }
    const resolved = resolveValue(entry.value, bindings);
    if ("unknown" in resolved) {
      out.push({ name: entry.name, unchecked: [], schemas: null, unknown: resolved.unknown });
      continue;
    }
    if ("call" in resolved) {
      if (isFastCall(resolved.call, sseRefs)) {
        out.push({ name: entry.name, unchecked: [], schemas: null });
        continue;
      }
      if (!isFastCall(resolved.call, routeRefs)) {
        out.push({
          name: entry.name,
          unchecked: [],
          schemas: null,
          unknown: `is built by ${calleeLabel(resolved.call.callee)}`,
        });
        continue;
      }
      const schemas = routeSchemas(resolved.call);
      const handler = resolveValue(((resolved.call.arguments as AstNode[]) ?? [])[1], bindings);
      const reads: Reads =
        "fn" in handler
          ? functionReads(handler.fn)
          : {
              unknown:
                "unknown" in handler
                  ? handler.unknown
                  : `is built by ${calleeLabel(handler.call.callee)}`,
            };
      if ("unknown" in reads) {
        // Trusted only when it declares an input schema: route({}, helper) would be a way
        // around the requirement.
        out.push(
          schemas.length > 0
            ? { name: entry.name, unchecked: [], schemas }
            : {
                name: entry.name,
                unchecked: [],
                schemas,
                unknown: `has no input schema in route(), and its handler ${reads.unknown}`,
              },
        );
        continue;
      }
      const unchecked = ordered([...reads.parts].filter((part) => !schemas.includes(part)));
      out.push({ name: entry.name, unchecked, schemas });
      continue;
    }
    const reads = functionReads(resolved.fn);
    if ("unknown" in reads) {
      out.push({ name: entry.name, unchecked: [], schemas: null, unknown: reads.unknown });
    } else {
      out.push({ name: entry.name, unchecked: ordered(reads.parts), schemas: null });
    }
  }
  return out;
}

// `arguments` in the function's own body, not in a nested non-arrow function's.
function readsArguments(node: unknown): boolean {
  if (!isNode(node)) return false;
  if (node.type === "Identifier") return nameOf(node) === "arguments";
  if (node.type === "FunctionExpression" || node.type === "FunctionDeclaration") return false;
  for (const child of Object.values(node)) {
    const children = Array.isArray(child) ? child : [child];
    if (children.some((item) => readsArguments(item))) return true;
  }
  return false;
}

/** The `unknown` of an rpc() whose arguments could be either form. */
export const AMBIGUOUS_RPC = "cannot tell rpc(schema, fn) from rpc(fn, options) here";

type RpcForm = "schema" | "function" | "ambiguous";

/**
 * Which form an rpc() call is written in. rpc() itself goes by whether its second argument
 * is a function at run time; here that is proven from the source or the call is ambiguous,
 * which the check treats as taking arguments without a schema.
 */
function rpcForm(args: AstNode[], bindings: Bindings): RpcForm {
  if (args.length < 2) return "function";
  if ("fn" in resolveValue(args[1], bindings)) return "schema";
  if ("fn" in resolveValue(args[0], bindings)) return "function";
  if (isOptionsLike(args[1], bindings)) return "function";
  // A schema is built by a call (z.tuple(...), type([...])), here or in a local binding; an
  // imported name or a property read could be a schema or a function.
  return "call" in resolveValue(args[0], bindings) ? "schema" : "ambiguous";
}

// An object literal, or undefined or null: never the function of rpc(schema, fn).
function isOptionsLike(node: unknown, bindings: Bindings): boolean {
  const value = unwrap(node);
  if (value?.type === "Identifier" && nameOf(value) === "undefined") return true;
  if (value?.type === "Literal" && value.value === null) return true;
  return isObjectLiteral(node, bindings);
}

function isObjectLiteral(node: unknown, bindings: Bindings, seen = new Set<string>()): boolean {
  const value = unwrap(node);
  if (value === undefined) return false;
  if (value.type === "ObjectExpression") return true;
  if (value.type !== "Identifier") return false;
  const name = nameOf(value) ?? "";
  const local = bindings.values.get(name);
  if (local === undefined || seen.has(name)) return false;
  seen.add(name);
  return isObjectLiteral(local, bindings, seen);
}

/**
 * Each `rpc()` export of a server module, whether its function takes arguments as written,
 * and whether it has a schema. Only calls to Fast's own `rpc` count. Unparseable source gives [].
 */
export function rpcInputs(filename: string, source: string): RpcInputs[] {
  const body = parse(filename, source);
  if (body === undefined) return [];
  const bindings = bindingsOf(body);
  const rpcRefs = bindings.fast("rpc");
  const out: RpcInputs[] = [];
  for (const entry of exportsOf(body)) {
    if (entry.value === undefined) continue;
    const resolved = resolveValue(entry.value, bindings);
    if (!("call" in resolved) || !isFastCall(resolved.call, rpcRefs)) continue;
    const args = (resolved.call.arguments as AstNode[]) ?? [];
    const form = rpcForm(args, bindings);
    if (form === "schema") {
      out.push({ name: entry.name, takesArguments: true, hasSchema: true });
      continue;
    }
    if (form === "ambiguous") {
      out.push({
        name: entry.name,
        takesArguments: true,
        hasSchema: false,
        unknown: AMBIGUOUS_RPC,
      });
      continue;
    }
    const fn = resolveValue(args[0], bindings);
    if ("fn" in fn) {
      const takesArguments =
        ((fn.fn.params as AstNode[]) ?? []).length > 0 || readsArguments(fn.fn.body);
      out.push({ name: entry.name, takesArguments, hasSchema: false });
      continue;
    }
    const unknown = "unknown" in fn ? fn.unknown : `is built by ${calleeLabel(fn.call.callee)}`;
    out.push({ name: entry.name, takesArguments: true, hasSchema: false, unknown });
  }
  return out;
}
