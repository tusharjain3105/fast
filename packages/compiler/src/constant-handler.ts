import { parseSync } from "./oxc";

/**
 * Whether a route handler always answers the same response (PRD-68 round 3).
 *
 * `fast start` serves a constant handler as a pre-built Bun static Response, so
 * this is a permission check, not an evaluator: it answers yes only for shapes
 * whose result cannot depend on the request, the time or any state. Anything it
 * does not recognise is not constant, and stays on the general path.
 */

export interface ModuleSource {
  filename: string;
  source: string;
}

/** The module an import specifier names, or null when it cannot be read. */
export type ModuleResolver = (specifier: string, fromFile: string) => ModuleSource | null;

interface AstNode {
  type: string;
  [key: string]: unknown;
}

interface ModuleInfo {
  /** Top-level `const NAME = init`. */
  consts: Map<string, AstNode>;
  /** Top-level `function NAME` and `const NAME = () => ...`. */
  functions: Map<string, AstNode>;
  /** `import { imported as local } from source`. */
  imports: Map<string, { source: string; imported: string }>;
  /** Exported name to the local binding it exports, or a re-export. */
  exports: Map<string, { local: string } | { source: string; imported: string }>;
  /** Every top-level binding name, to tell a global from a shadowing one. */
  bindings: Set<string>;
  /** Names assigned anywhere in the module: a function declaration can be replaced. */
  reassigned: Set<string>;
}

// Each nested reference costs a lookup; a literal graph deeper than this is not worth proving.
const MAX_DEPTH = 16;

const TRANSPARENT_WRAPPERS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "ParenthesizedExpression",
]);

const INIT_KEYS = new Set(["status", "statusText", "headers"]);

// Declarations that bind a runtime name, which could shadow the global `Response`.
const BINDING_DECLARATIONS = new Set([
  "ClassDeclaration",
  "TSEnumDeclaration",
  "TSModuleDeclaration",
  "TSImportEqualsDeclaration",
]);

function isNode(value: unknown): value is AstNode {
  return value !== null && typeof value === "object" && typeof (value as AstNode).type === "string";
}

function nodesOf(value: unknown): AstNode[] {
  return Array.isArray(value) ? (value as unknown[]).filter(isNode) : [];
}

function unwrap(node: unknown): AstNode | null {
  let current = isNode(node) ? node : null;
  while (current !== null && TRANSPARENT_WRAPPERS.has(current.type)) {
    current = isNode(current.expression) ? current.expression : null;
  }
  return current;
}

function identifierName(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (Object.is(node.type, "Identifier") && typeof node.name === "string") return node.name;
  if (Object.is(node.type, "Literal") && typeof node.value === "string") return node.value;
  return undefined;
}

function langFor(filename: string): "ts" | "tsx" | "js" | "jsx" {
  if (filename.endsWith(".tsx")) return "tsx";
  if (filename.endsWith(".jsx")) return "jsx";
  if (/\.[cm]?js$/.test(filename)) return "js";
  return "ts";
}

function collectDeclaration(info: ModuleInfo, declaration: AstNode, exported: boolean): void {
  if (Object.is(declaration.type, "FunctionDeclaration")) {
    const name = identifierName(declaration.id);
    if (name === undefined) return;
    info.bindings.add(name);
    info.functions.set(name, declaration);
    if (exported) info.exports.set(name, { local: name });
    return;
  }
  if (BINDING_DECLARATIONS.has(declaration.type)) {
    const name = identifierName(declaration.id);
    if (name !== undefined) info.bindings.add(name);
    return;
  }
  if (!Object.is(declaration.type, "VariableDeclaration")) return;
  for (const declarator of nodesOf(declaration.declarations)) {
    const id = isNode(declarator.id) ? declarator.id : null;
    // A destructuring declaration binds names this check cannot follow; any of
    // them could shadow `Response`, so they all count as bindings.
    if (id === null || !Object.is(id.type, "Identifier")) {
      for (const name of patternNames(id)) info.bindings.add(name);
      continue;
    }
    const name = identifierName(id);
    if (name === undefined) continue;
    info.bindings.add(name);
    if (exported) info.exports.set(name, { local: name });
    if (!Object.is(declaration.kind, "const") || !isNode(declarator.init)) continue;
    const init = unwrap(declarator.init);
    if (
      init !== null &&
      (Object.is(init.type, "ArrowFunctionExpression") ||
        Object.is(init.type, "FunctionExpression"))
    ) {
      info.functions.set(name, init);
    }
    info.consts.set(name, declarator.init);
  }
}

function patternNames(node: AstNode | null): string[] {
  if (node === null) return [];
  if (Object.is(node.type, "Identifier")) return [identifierName(node) ?? ""];
  const names: string[] = [];
  for (const value of Object.values(node)) {
    if (isNode(value)) names.push(...patternNames(value));
    for (const child of nodesOf(value)) names.push(...patternNames(child));
  }
  return names;
}

/** Every name an assignment or update targets, at any depth, shadowed or not. */
function collectAssigned(node: AstNode, into: Set<string>): void {
  if (Object.is(node.type, "AssignmentExpression") && isNode(node.left)) {
    for (const name of patternNames(node.left)) into.add(name);
  }
  if (Object.is(node.type, "UpdateExpression") && isNode(node.argument)) {
    for (const name of patternNames(node.argument)) into.add(name);
  }
  for (const value of Object.values(node)) {
    if (isNode(value)) collectAssigned(value, into);
    for (const child of nodesOf(value)) collectAssigned(child, into);
  }
}

function readModule(module: ModuleSource): ModuleInfo | null {
  let program: { body: unknown };
  try {
    const parsed = parseSync(module.filename, module.source, {
      sourceType: "module",
      lang: langFor(module.filename),
    });
    if (parsed.errors.length > 0) return null;
    program = parsed.program as unknown as { body: unknown };
  } catch {
    return null;
  }
  const info: ModuleInfo = {
    consts: new Map(),
    functions: new Map(),
    imports: new Map(),
    exports: new Map(),
    bindings: new Set(),
    reassigned: new Set(),
  };
  for (const node of nodesOf(program.body)) collectAssigned(node, info.reassigned);
  for (const node of nodesOf(program.body)) {
    if (Object.is(node.type, "ImportDeclaration")) {
      const source = identifierName(node.source);
      for (const specifier of nodesOf(node.specifiers)) {
        const local = identifierName(specifier.local);
        if (local === undefined) continue;
        info.bindings.add(local);
        const imported = identifierName(specifier.imported);
        const typeOnly =
          Object.is(node.importKind, "type") || Object.is(specifier.importKind, "type");
        if (
          source !== undefined &&
          imported !== undefined &&
          Object.is(specifier.type, "ImportSpecifier") &&
          !typeOnly
        ) {
          info.imports.set(local, { source, imported });
        }
      }
      continue;
    }
    if (Object.is(node.type, "ExportNamedDeclaration")) {
      if (Object.is(node.exportKind, "type")) continue;
      if (isNode(node.declaration)) {
        collectDeclaration(info, node.declaration, true);
        continue;
      }
      const source = identifierName(node.source);
      for (const specifier of nodesOf(node.specifiers)) {
        if (Object.is(specifier.exportKind, "type")) continue;
        const local = identifierName(specifier.local);
        const exported = identifierName(specifier.exported);
        if (local === undefined || exported === undefined) continue;
        info.exports.set(exported, source === undefined ? { local } : { source, imported: local });
      }
      continue;
    }
    if (Object.is(node.type, "ExportDefaultDeclaration")) {
      if (isNode(node.declaration)) collectDeclaration(info, node.declaration, false);
      continue;
    }
    collectDeclaration(info, node, false);
  }
  return info;
}

interface Scope {
  module: ModuleSource;
  info: ModuleInfo;
  /** Names a handler's own parameters (or function name) bind over the module's. */
  shadowed: ReadonlySet<string>;
}

function createChecker(resolve: ModuleResolver): {
  scopeFor: (module: ModuleSource) => Scope | null;
  isLiteral: (node: unknown, scope: Scope, depth: number) => boolean;
} {
  const parsed = new Map<string, ModuleInfo | null>();
  const NO_SHADOW: ReadonlySet<string> = new Set();

  function scopeFor(module: ModuleSource): Scope | null {
    if (!parsed.has(module.filename)) parsed.set(module.filename, readModule(module));
    const info = parsed.get(module.filename) ?? null;
    return info === null ? null : { module, info, shadowed: NO_SHADOW };
  }

  /** The `const` an exported name is bound to, following re-exports. */
  function exportedConst(
    module: ModuleSource,
    name: string,
    depth: number,
  ): { node: AstNode; scope: Scope } | null {
    if (depth > MAX_DEPTH) return null;
    const scope = scopeFor(module);
    const target = scope?.info.exports.get(name);
    if (scope === null || target === undefined) return null;
    if ("local" in target) return localConst(scope, target.local, depth + 1);
    const next = resolve(target.source, module.filename);
    return next === null ? null : exportedConst(next, target.imported, depth + 1);
  }

  function localConst(
    scope: Scope,
    name: string,
    depth: number,
  ): { node: AstNode; scope: Scope } | null {
    if (depth > MAX_DEPTH || scope.shadowed.has(name)) return null;
    const plain: Scope = { ...scope, shadowed: NO_SHADOW };
    const init = scope.info.consts.get(name);
    if (init !== undefined) return { node: init, scope: plain };
    const imported = scope.info.imports.get(name);
    if (imported === undefined) return null;
    const next = resolve(imported.source, scope.module.filename);
    return next === null ? null : exportedConst(next, imported.imported, depth + 1);
  }

  /**
   * `inline` is true for the returned expression itself, false for what a name
   * is bound to. An object or array literal in the return is a fresh value on
   * every call; one bound to a `const` is a single shared object that any code
   * can mutate, so a name may stand only for a primitive.
   */
  function isLiteral(node: unknown, scope: Scope, depth: number, inline = true): boolean {
    if (depth > MAX_DEPTH) return false;
    const current = unwrap(node);
    if (current === null) return false;
    switch (current.type) {
      case "Literal": {
        // A regex literal is a fresh mutable object on every evaluation, and a
        // bigint cannot be serialized.
        if (current.regex !== undefined && current.regex !== null) return false;
        if (current.bigint !== undefined && current.bigint !== null) return false;
        const value = current.value;
        return (
          value === null ||
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        );
      }
      case "TemplateLiteral":
        return Object.is(nodesOf(current.expressions).length, 0);
      case "UnaryExpression": {
        if (!Object.is(current.operator, "-") && !Object.is(current.operator, "+")) return false;
        const argument = unwrap(current.argument);
        return (
          argument !== null &&
          Object.is(argument.type, "Literal") &&
          typeof argument.value === "number"
        );
      }
      case "ArrayExpression": {
        if (!inline) return false;
        const elements = current.elements as unknown[];
        return elements.every(
          (element) =>
            isNode(element) &&
            !Object.is(element.type, "SpreadElement") &&
            isLiteral(element, scope, depth + 1),
        );
      }
      case "ObjectExpression":
        if (!inline) return false;
        return nodesOf(current.properties).every(
          (property) =>
            isPlainProperty(property) &&
            // `__proto__: x` sets the prototype rather than a key.
            !Object.is(identifierName(property.key), "__proto__") &&
            isLiteral(property.value, scope, depth + 1),
        );
      case "Identifier": {
        const name = identifierName(current);
        if (name === undefined) return false;
        const bound = localConst(scope, name, depth + 1);
        return bound !== null && isLiteral(bound.node, bound.scope, depth + 1, false);
      }
      default:
        return false;
    }
  }

  return { scopeFor, isLiteral };
}

function isPlainProperty(property: AstNode): boolean {
  return (
    Object.is(property.type, "Property") &&
    Object.is(property.kind, "init") &&
    !Object.is(property.method, true) &&
    !Object.is(property.computed, true) &&
    identifierName(property.key) !== undefined
  );
}

function isStringLiteral(node: unknown): boolean {
  const current = unwrap(node);
  if (current === null) return false;
  if (Object.is(current.type, "Literal")) return typeof current.value === "string";
  return (
    Object.is(current.type, "TemplateLiteral") && Object.is(nodesOf(current.expressions).length, 0)
  );
}

function isNumberLiteral(node: unknown): boolean {
  const current = unwrap(node);
  return (
    current !== null && Object.is(current.type, "Literal") && typeof current.value === "number"
  );
}

/** `{ status, statusText, headers: { "name": "value" } }`, each part optional, all literal. */
function isLiteralInit(node: unknown): boolean {
  const current = unwrap(node);
  if (current === null || !Object.is(current.type, "ObjectExpression")) return false;
  return nodesOf(current.properties).every((property) => {
    if (!isPlainProperty(property)) return false;
    const key = identifierName(property.key) ?? "";
    if (!INIT_KEYS.has(key)) return false;
    if (Object.is(key, "status")) return isNumberLiteral(property.value);
    if (Object.is(key, "statusText")) return isStringLiteral(property.value);
    const headers = unwrap(property.value);
    return (
      headers !== null &&
      Object.is(headers.type, "ObjectExpression") &&
      nodesOf(headers.properties).every(
        (header) => isPlainProperty(header) && isStringLiteral(header.value),
      )
    );
  });
}

/** The expression a handler returns, when its body is nothing but that return. */
function returnedExpression(fn: AstNode): AstNode | null {
  if (Object.is(fn.async, true) || Object.is(fn.generator, true)) return null;
  const body = isNode(fn.body) ? fn.body : null;
  if (body === null) return null;
  if (!Object.is(body.type, "BlockStatement")) return unwrap(body);
  const statements = nodesOf(body.body);
  if (!Object.is(statements.length, 1) || !Object.is(statements[0].type, "ReturnStatement")) {
    return null;
  }
  return unwrap(statements[0].argument);
}

/**
 * The names a handler's parameters bind, or null when a parameter could run
 * code (a default value) or is not a plain identifier.
 */
function parameterNames(fn: AstNode): Set<string> | null {
  const names = new Set<string>();
  for (const param of nodesOf(fn.params)) {
    if (!Object.is(param.type, "Identifier")) return null;
    const name = identifierName(param);
    if (name === undefined) return null;
    names.add(name);
  }
  // A named function expression can refer to itself by that name.
  const ownName = identifierName(fn.id);
  if (ownName !== undefined) names.add(ownName);
  return names;
}

/**
 * True when `exportName` of `module` is a handler that answers the same
 * response on every call. The rules, in full:
 *
 * - it is a function declaration, a function expression or an arrow, neither
 *   async nor a generator, bound to a top-level name the module exports and
 *   never assigns;
 * - its parameters are plain identifiers with no default, never referenced;
 * - its body is one `return` (or an arrow's expression body) of
 *   `new Response(<lit>?, <init>?)`, `Response.json(<lit>, <init>?)` or a
 *   `<lit>` on its own, with `Response` the global (no module binding of it);
 * - `<lit>` is a string, number, boolean or null literal, a template literal
 *   with no expressions, an object or array literal of `<lit>`s written in the
 *   return itself (no spread, no computed key, no method, no `__proto__`), or
 *   an identifier bound to a top-level `const` whose initializer is a
 *   primitive `<lit>` (never an object or array, which is shared and
 *   mutable), in this module or one it imports by a named import;
 * - `<init>` is an object literal of `status` (a number literal), `statusText`
 *   (a string literal) and `headers` (an object literal of string literals).
 */
export function isConstantHandler(
  module: ModuleSource,
  exportName: string,
  resolve: ModuleResolver,
): boolean {
  const checker = createChecker(resolve);
  const scope = checker.scopeFor(module);
  if (scope === null) return false;
  const target = scope.info.exports.get(exportName);
  if (target === undefined || !("local" in target)) return false;
  const fn = scope.info.functions.get(target.local);
  if (fn === undefined || scope.info.reassigned.has(target.local)) return false;
  const params = parameterNames(fn);
  const returned = returnedExpression(fn);
  if (params === null || returned === null) return false;
  const inner: Scope = { ...scope, shadowed: params };
  const responseIsGlobal = !scope.info.bindings.has("Response") && !params.has("Response");

  if (Object.is(returned.type, "NewExpression")) {
    const callee = unwrap(returned.callee);
    if (!responseIsGlobal || !Object.is(identifierName(callee), "Response")) return false;
    if (callee === null || !Object.is(callee.type, "Identifier")) return false;
    const args = nodesOf(returned.arguments);
    if (args.length > 2 || args.some((arg) => Object.is(arg.type, "SpreadElement"))) return false;
    if (args.length > 0 && !checker.isLiteral(args[0], inner, 0)) return false;
    return args.length < 2 || isLiteralInit(args[1]);
  }

  if (Object.is(returned.type, "CallExpression")) {
    const callee = unwrap(returned.callee);
    if (callee === null || !Object.is(callee.type, "MemberExpression")) return false;
    if (
      Object.is(callee.computed, true) ||
      Object.is(callee.optional, true) ||
      Object.is(returned.optional, true)
    ) {
      return false;
    }
    const object = unwrap(callee.object);
    if (object === null || !Object.is(object.type, "Identifier")) return false;
    if (!responseIsGlobal || !Object.is(identifierName(object), "Response")) return false;
    if (!Object.is(identifierName(callee.property), "json")) return false;
    const args = nodesOf(returned.arguments);
    if (args.length < 1 || args.length > 2) return false;
    if (args.some((arg) => Object.is(arg.type, "SpreadElement"))) return false;
    if (!checker.isLiteral(args[0], inner, 0)) return false;
    return args.length < 2 || isLiteralInit(args[1]);
  }

  return checker.isLiteral(returned, inner, 0);
}

// Names through which a function body can reach its arguments without naming a parameter.
const ARGUMENT_ESCAPES = new Set(["arguments", "eval"]);

function countIdentifiers(
  node: AstNode,
  names: ReadonlySet<string>,
  counts: Map<string, number>,
): void {
  // A JSX tag such as <ctx.Thing /> names the binding as a JSXIdentifier.
  const isName = Object.is(node.type, "Identifier") || Object.is(node.type, "JSXIdentifier");
  if (isName && typeof node.name === "string" && names.has(node.name)) {
    counts.set(node.name, (counts.get(node.name) ?? 0) + 1);
  }
  for (const value of Object.values(node)) {
    if (isNode(value)) countIdentifiers(value, names, counts);
    for (const child of nodesOf(value)) countIdentifiers(child, names, counts);
  }
}

/** The keys an object pattern reads, or null when it could read any key. */
function patternKeys(pattern: AstNode): Set<string> | null {
  const keys = new Set<string>();
  for (const property of nodesOf(pattern.properties)) {
    if (!Object.is(property.type, "Property") || Object.is(property.computed, true)) return null;
    const key = identifierName(property.key);
    if (key === undefined) return null;
    keys.add(key);
  }
  return keys;
}

/**
 * The keys a named context parameter is read by, when every use is `ctx.key`, `ctx?.key` or
 * `ctx["key"]` (PRD-88 FR4); null when it is passed on, spread or read by a computed key.
 */
function memberReads(fn: AstNode, declaration: AstNode, name: string): Set<string> | null {
  const keys = new Set<string>();
  let escaped = false;
  function visit(node: AstNode, parent: AstNode | null): void {
    if (escaped) return;
    const isName = Object.is(node.type, "Identifier") || Object.is(node.type, "JSXIdentifier");
    if (isName && Object.is(node.name, name) && node !== declaration) {
      const key =
        parent !== null &&
        Object.is(parent.type, "MemberExpression") &&
        Object.is(parent.object, node)
          ? memberKey(parent)
          : undefined;
      if (key === undefined) escaped = true;
      else keys.add(key);
      return;
    }
    for (const value of Object.values(node)) {
      if (isNode(value)) visit(value, node);
      for (const child of nodesOf(value)) visit(child, node);
    }
  }
  visit(fn, null);
  return escaped ? null : keys;
}

function memberKey(member: AstNode): string | undefined {
  if (!Object.is(member.computed, true)) return identifierName(member.property);
  const property = unwrap(member.property);
  return property !== null &&
    Object.is(property.type, "Literal") &&
    typeof property.value === "string"
    ? property.value
    : undefined;
}

/**
 * The context keys the `exportName` handler of `module` can read, or null when
 * that is not provable (PRD-68 round 4). A handler is called with the context
 * as its only argument, so only the first parameter can observe it: absent or
 * never referenced, it reads nothing; an object pattern with plain keys and no
 * rest reads those keys, and a name read only as `ctx.key` reads those keys. `arguments` or `eval` anywhere, a rest or array
 * pattern, or a handler that is not a never-reassigned function literal is null.
 */
export function contextReads(module: ModuleSource, exportName: string): ReadonlySet<string> | null {
  const info = readModule(module);
  if (info === null) return null;
  const target = info.exports.get(exportName);
  if (target === undefined || !("local" in target)) return null;
  const fn = info.functions.get(target.local);
  if (fn === undefined || info.reassigned.has(target.local)) return null;

  const first = nodesOf(fn.params)[0];
  const names = new Set(ARGUMENT_ESCAPES);
  const firstName =
    first !== undefined && Object.is(first.type, "Identifier") ? identifierName(first) : undefined;
  // A TypeScript `this` parameter comes first in oxc's params, so the context is the next one.
  if (Object.is(firstName, "this")) return null;
  if (firstName !== undefined) names.add(firstName);
  const counts = new Map<string, number>();
  countIdentifiers(fn, names, counts);
  for (const name of ARGUMENT_ESCAPES) {
    if (counts.has(name)) return null;
  }

  if (first === undefined) return new Set();
  // The parameter's own declaration is its one occurrence.
  if (firstName !== undefined) {
    if (Object.is(counts.get(firstName), 1)) return new Set();
    return memberReads(fn, first, firstName);
  }
  // A default applies only when the context is missing, which it never is.
  const pattern =
    Object.is(first.type, "AssignmentPattern") && isNode(first.left) ? first.left : first;
  return Object.is(pattern.type, "ObjectPattern") ? patternKeys(pattern) : null;
}
