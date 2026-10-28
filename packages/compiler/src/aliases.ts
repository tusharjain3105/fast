import type { Program } from "@oxc-project/types";
import MagicString from "magic-string";

// PRD-124: a component runs once, so `const link = authStore.preset.link` would
// read the store once. A `const` in a component body whose initializer is a
// member chain on a reactive root is an alias instead: every read of it is
// replaced by the chain, before the reactive passes run, so `{link}` is wrapped
// exactly as `{authStore.preset.link}` is and a handler reads the current value.

export interface AliasRoots {
  /** store(), form(), query(), ... : their members are reactive reads */
  storeIds: ReadonlySet<string>;
  /** state(), compute(): reactive only through .value */
  signalIds: ReadonlySet<string>;
  /** Value imports that are not local reactive declarations */
  importedRoots: ReadonlySet<string>;
}

// oxc nodes are walked generically; their shapes are checked by `type` as we go.
type AnyNode = Record<string, unknown> & { type: string; start: number; end: number };

type BindingKind = "var" | "let" | "const" | "param" | "function" | "class" | "import" | "catch";

interface Scope {
  parent: Scope | null;
  isFunction: boolean;
  bindings: Map<string, Binding>;
}

interface Binding {
  kind: BindingKind;
}

interface Reference {
  node: AnyNode;
  scope: Scope;
  parent: AnyNode;
  key: string;
  shorthand: boolean;
}

interface Dependency {
  name: string;
  binding: Binding | undefined;
}

interface Alias {
  text: string;
  deps: Dependency[];
  declStart: number;
  declEnd: number;
}

interface Chain {
  root: string;
  segments: string[];
  keyDeps: string[];
}

const SKIPPED_KEYS: ReadonlySet<string> = new Set([
  "type",
  "start",
  "end",
  "range",
  "loc",
  "typeAnnotation",
  "returnType",
  "typeParameters",
  "typeArguments",
  "superTypeArguments",
  "implements",
]);

// TypeScript wrappers around a runtime expression; every other TS node is a type.
const TS_EXPRESSION_WRAPPERS: ReadonlySet<string> = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
]);

const VARIABLE_KINDS: ReadonlySet<BindingKind> = new Set(["var", "let", "const"]);

function isNode(value: unknown): value is AnyNode {
  return typeof value === "object" && value !== null && typeof (value as AnyNode).type === "string";
}

function isComponentName(name: string): boolean {
  return /^[A-Z]/.test(name);
}

function newScope(parent: Scope | null, isFunction: boolean): Scope {
  return { parent, isFunction, bindings: new Map() };
}

function functionScopeOf(scope: Scope): Scope {
  let current = scope;
  while (!current.isFunction && current.parent !== null) current = current.parent;
  return current;
}

function resolve(scope: Scope, name: string): Binding | undefined {
  for (let current: Scope | null = scope; current !== null; current = current.parent) {
    const binding = current.bindings.get(name);
    if (binding !== undefined) return binding;
  }
  return undefined;
}

// Builds the scope tree and lists every identifier read. Writes, property keys,
// labels and binding positions are not reads.
function collectScopes(program: Program): {
  references: Reference[];
  functionScopes: Map<AnyNode, Scope>;
} {
  const references: Reference[] = [];
  const functionScopes = new Map<AnyNode, Scope>();

  function declare(pattern: unknown, scope: Scope, kind: BindingKind): void {
    if (!isNode(pattern)) return;
    switch (pattern.type) {
      case "Identifier":
        scope.bindings.set(pattern.name as string, { kind });
        return;
      case "ObjectPattern":
        for (const prop of pattern.properties as AnyNode[]) {
          declare(prop.type === "RestElement" ? prop.argument : prop.value, scope, kind);
        }
        return;
      case "ArrayPattern":
        for (const element of pattern.elements as unknown[]) declare(element, scope, kind);
        return;
      case "AssignmentPattern":
        declare(pattern.left, scope, kind);
        return;
      case "RestElement":
        declare(pattern.argument, scope, kind);
        return;
      case "TSParameterProperty":
        declare(pattern.parameter, scope, kind);
        return;
    }
  }

  // A pattern's targets are bindings (declaring) or writes (assigning); only its
  // defaults, computed keys and member targets are reads.
  function walkPattern(pattern: unknown, scope: Scope, assigning: boolean): void {
    if (!isNode(pattern)) return;
    switch (pattern.type) {
      case "Identifier":
        return;
      case "ObjectPattern":
        for (const prop of pattern.properties as AnyNode[]) {
          if (prop.type === "RestElement") {
            walkPattern(prop.argument, scope, assigning);
            continue;
          }
          if (prop.computed) walk(prop.key, scope, prop, "key");
          walkPattern(prop.value, scope, assigning);
        }
        return;
      case "ArrayPattern":
        for (const element of pattern.elements as unknown[]) walkPattern(element, scope, assigning);
        return;
      case "AssignmentPattern":
        walkPattern(pattern.left, scope, assigning);
        walk(pattern.right, scope, pattern, "right");
        return;
      case "RestElement":
        walkPattern(pattern.argument, scope, assigning);
        return;
      case "TSParameterProperty":
        walkPattern(pattern.parameter, scope, assigning);
        return;
      default:
        if (assigning) walk(pattern, scope, pattern, "target");
    }
  }

  function walkFunction(fn: AnyNode, outer: Scope): void {
    const scope = newScope(outer, true);
    functionScopes.set(fn, scope);
    if (fn.type === "FunctionExpression" && isNode(fn.id)) declare(fn.id, scope, "function");
    for (const param of (fn.params ?? []) as unknown[]) declare(param, scope, "param");
    for (const param of (fn.params ?? []) as unknown[]) walkPattern(param, scope, false);
    const body = fn.body;
    if (!isNode(body)) return;
    // A function body shares the parameters' scope: `const x` there may not redeclare a param.
    if (body.type === "BlockStatement") {
      for (const stmt of body.body as unknown[]) walk(stmt, scope, body, "body");
    } else {
      walk(body, scope, fn, "body");
    }
  }

  function walkChildren(node: AnyNode, scope: Scope): void {
    for (const key of Object.keys(node)) {
      if (SKIPPED_KEYS.has(key)) continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) walk(item, scope, node, key);
      } else {
        walk(value, scope, node, key);
      }
    }
  }

  function walk(value: unknown, scope: Scope, parent: AnyNode, key: string): void {
    if (!isNode(value)) return;
    const node = value;
    if (node.type.startsWith("TS")) {
      if (TS_EXPRESSION_WRAPPERS.has(node.type)) walk(node.expression, scope, node, "expression");
      return;
    }
    switch (node.type) {
      case "Identifier":
        references.push({ node, scope, parent, key, shorthand: false });
        return;
      case "ImportDeclaration":
        for (const spec of node.specifiers as AnyNode[]) declare(spec.local, scope, "import");
        return;
      case "ExportNamedDeclaration":
        walk(node.declaration, scope, node, "declaration");
        return;
      case "VariableDeclaration": {
        const kind = node.kind as BindingKind;
        const target = kind === "var" ? functionScopeOf(scope) : scope;
        for (const decl of node.declarations as AnyNode[]) {
          declare(decl.id, target, VARIABLE_KINDS.has(kind) ? kind : "const");
          walkPattern(decl.id, scope, false);
          walk(decl.init, scope, decl, "init");
        }
        return;
      }
      case "FunctionDeclaration":
        if (isNode(node.id)) declare(node.id, scope, "function");
        walkFunction(node, scope);
        return;
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        walkFunction(node, scope);
        return;
      case "ClassDeclaration":
      case "ClassExpression":
        if (node.type === "ClassDeclaration" && isNode(node.id)) declare(node.id, scope, "class");
        walk(node.superClass, scope, node, "superClass");
        walk(node.body, scope, node, "body");
        return;
      case "BlockStatement":
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "SwitchStatement": {
        const inner = newScope(scope, false);
        if (node.type === "ForInStatement" || node.type === "ForOfStatement") {
          const left = node.left as AnyNode;
          if (left.type === "VariableDeclaration") walk(left, inner, node, "left");
          else walkPattern(left, inner, true);
          walk(node.right, inner, node, "right");
          walk(node.body, inner, node, "body");
          return;
        }
        walkChildren(node, inner);
        return;
      }
      case "CatchClause": {
        const inner = newScope(scope, false);
        declare(node.param, inner, "catch");
        walkPattern(node.param, inner, false);
        walk(node.body, inner, node, "body");
        return;
      }
      case "MemberExpression":
        walk(node.object, scope, node, "object");
        if (node.computed) walk(node.property, scope, node, "property");
        return;
      case "Property": {
        if (node.computed) walk(node.key, scope, node, "key");
        const propValue = node.value;
        if (node.shorthand && isNode(propValue) && propValue.type === "Identifier") {
          references.push({ node: propValue, scope, parent: node, key: "value", shorthand: true });
          return;
        }
        walk(propValue, scope, node, "value");
        return;
      }
      case "MethodDefinition":
      case "PropertyDefinition":
      case "AccessorProperty":
        if (node.computed) walk(node.key, scope, node, "key");
        walk(node.value, scope, node, "value");
        return;
      case "LabeledStatement":
        walk(node.body, scope, node, "body");
        return;
      case "BreakStatement":
      case "ContinueStatement":
      case "MetaProperty":
        return;
      case "AssignmentExpression":
        walkPattern(node.left, scope, true);
        walk(node.right, scope, node, "right");
        return;
      case "UpdateExpression":
        walkPattern(node.argument, scope, true);
        return;
      default:
        walkChildren(node, scope);
    }
  }

  const programNode = program as unknown as AnyNode;
  const programScope = newScope(null, true);
  functionScopes.set(programNode, programScope);
  for (const stmt of program.body as unknown[]) walk(stmt, programScope, programNode, "body");
  return { references, functionScopes };
}

// Exports the router calls as handlers, never as components.
const HANDLER_NAMES: ReadonlySet<string> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "loader",
  "middleware",
  "socket",
]);

function isMarkupValue(value: unknown): boolean {
  if (!isNode(value)) return false;
  switch (value.type) {
    case "JSXElement":
    case "JSXFragment":
      return true;
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
      return isMarkupValue(value.expression);
    case "ConditionalExpression":
      return isMarkupValue(value.consequent) || isMarkupValue(value.alternate);
    case "LogicalExpression":
      return isMarkupValue(value.left) || isMarkupValue(value.right);
    default:
      return false;
  }
}

// A return statement of the function itself (not of a nested function) whose value is markup.
function returnsMarkup(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(returnsMarkup);
  if (!isNode(value)) return false;
  if (value.type === "ReturnStatement") return isMarkupValue(value.argument);
  if (
    value.type === "FunctionDeclaration" ||
    value.type === "FunctionExpression" ||
    value.type === "ArrowFunctionExpression" ||
    value.type.startsWith("JSX") ||
    value.type.startsWith("TS")
  ) {
    return false;
  }
  return Object.keys(value).some((key) => !SKIPPED_KEYS.has(key) && returnsMarkup(value[key]));
}

function isComponentFunction(fn: AnyNode): boolean {
  const body = fn.body;
  if (!isNode(body)) return false;
  return body.type === "BlockStatement" ? returnsMarkup(body.body) : isMarkupValue(body);
}

// Top-level functions with a capitalised name, or the default export, that
// return markup. Handler exports and functions that only build markup on the
// way (an email body in a POST) are not components.
function componentFunctions(program: Program): AnyNode[] {
  const found: AnyNode[] = [];
  const isFunction = (n: unknown): boolean =>
    isNode(n) &&
    (n.type === "FunctionDeclaration" ||
      n.type === "FunctionExpression" ||
      n.type === "ArrowFunctionExpression");
  const qualifies = (name: string | undefined, isDefault: boolean): boolean =>
    (name === undefined || !HANDLER_NAMES.has(name)) &&
    (isDefault || (name !== undefined && isComponentName(name)));

  function consider(decl: unknown, isDefault: boolean): void {
    if (!isNode(decl)) return;
    if (isFunction(decl)) {
      const name = (decl.id as { name?: string } | null)?.name;
      if (qualifies(name, isDefault) && isComponentFunction(decl)) found.push(decl);
      return;
    }
    if (decl.type !== "VariableDeclaration") return;
    for (const d of decl.declarations as AnyNode[]) {
      const name = (d.id as { name?: string }).name;
      if (isFunction(d.init) && qualifies(name, false) && isComponentFunction(d.init as AnyNode)) {
        found.push(d.init as AnyNode);
      }
    }
  }

  for (const stmt of program.body as unknown as AnyNode[]) {
    if (stmt.type === "ExportNamedDeclaration") consider(stmt.declaration, false);
    else if (stmt.type === "ExportDefaultDeclaration") consider(stmt.declaration, true);
    else consider(stmt, false);
  }
  return found;
}

// `a.b?.c[0][k]` with literal or const keys; anything else is not an alias.
function readChain(expr: unknown, scope: Scope): Chain | null {
  if (!isNode(expr)) return null;
  switch (expr.type) {
    case "ChainExpression":
    case "ParenthesizedExpression":
      return readChain(expr.expression, scope);
    case "Identifier":
      return { root: expr.name as string, segments: [], keyDeps: [] };
    case "MemberExpression": {
      const base = readChain(expr.object, scope);
      if (base === null) return null;
      const property = expr.property as AnyNode;
      const dot = expr.optional ? "?." : ".";
      if (!expr.computed) {
        if (property.type !== "Identifier") return null;
        base.segments.push(`${dot}${property.name as string}`);
        return base;
      }
      const open = expr.optional ? "?.[" : "[";
      if (property.type === "Literal" && typeof property.raw === "string") {
        base.segments.push(`${open}${property.raw}]`);
        return base;
      }
      if (property.type !== "Identifier") return null;
      const kind = resolve(scope, property.name as string)?.kind;
      if (kind !== "const" && kind !== "import") return null;
      base.segments.push(`${open}${property.name as string}]`);
      base.keyDeps.push(property.name as string);
      return base;
    }
    default:
      return null;
  }
}

// Leaf names of an object pattern with the member path to each, or null when
// a default, a rest, an array pattern or a computed key makes it not a plain read.
function patternLeaves(pattern: AnyNode, path: string[]): [string, string[]][] | null {
  if (pattern.type === "Identifier") return [[pattern.name as string, path]];
  if (pattern.type !== "ObjectPattern") return null;
  const leaves: [string, string[]][] = [];
  for (const prop of pattern.properties as AnyNode[]) {
    if (prop.type !== "Property" || prop.computed) return null;
    const key = prop.key as AnyNode;
    if (key.type !== "Identifier") return null;
    const inner = patternLeaves(prop.value as AnyNode, [...path, `.${key.name as string}`]);
    if (inner === null) return null;
    leaves.push(...inner);
  }
  return leaves;
}

/**
 * Replaces every read of a reactive alias with the member chain it names.
 * Returns null when the file has no alias read, so its output is unchanged.
 */
export function expandReactiveAliases(
  program: Program,
  source: string,
  roots: AliasRoots,
): string | null {
  const components = componentFunctions(program);
  if (components.length === 0) return null;
  const { references, functionScopes } = collectScopes(program);
  const aliases = new Map<Binding, Alias>();

  function aliasText(chain: Chain, scope: Scope): Omit<Alias, "declStart" | "declEnd"> | null {
    const binding = resolve(scope, chain.root);
    if (binding === undefined) return null;
    const keyDeps = chain.keyDeps.map((name) => ({ name, binding: resolve(scope, name) }));
    const tail = chain.segments.join("");
    const parent = aliases.get(binding);
    if (parent !== undefined) {
      return { text: parent.text + tail, deps: [...parent.deps, ...keyDeps] };
    }
    const isVariable = VARIABLE_KINDS.has(binding.kind);
    const first = chain.segments[0];
    const reactive =
      (isVariable && roots.storeIds.has(chain.root)) ||
      (isVariable &&
        roots.signalIds.has(chain.root) &&
        (first === ".value" || first === "?.value")) ||
      (binding.kind === "import" && roots.importedRoots.has(chain.root));
    if (!reactive) return null;
    return { text: chain.root + tail, deps: [{ name: chain.root, binding }, ...keyDeps] };
  }

  for (const fn of components) {
    const scope = functionScopes.get(fn);
    const body = fn.body as AnyNode;
    if (scope === undefined || body.type !== "BlockStatement") continue;
    for (const stmt of body.body as AnyNode[]) {
      if (stmt.type !== "VariableDeclaration" || stmt.kind !== "const") continue;
      for (const decl of stmt.declarations as AnyNode[]) {
        const chain = readChain(decl.init, scope);
        const id = decl.id as AnyNode;
        if (chain === null) continue;
        // A bare root is the reactive object itself, already live; only a pattern reads from it.
        if (id.type === "Identifier" && chain.segments.length === 0) continue;
        const leaves = patternLeaves(id, []);
        if (leaves === null) continue;
        for (const [name, path] of leaves) {
          const alias = aliasText({ ...chain, segments: [...chain.segments, ...path] }, scope);
          const binding = scope.bindings.get(name);
          if (alias === null || binding === undefined) continue;
          aliases.set(binding, { ...alias, declStart: decl.start, declEnd: decl.end });
        }
      }
    }
  }
  if (aliases.size === 0) return null;

  const sites: [Reference, Alias][] = [];
  for (const ref of references) {
    const alias = aliases.get(resolve(ref.scope, ref.node.name as string) as Binding);
    if (alias === undefined) continue;
    if (ref.node.start >= alias.declStart && ref.node.end <= alias.declEnd) continue;
    sites.push([ref, alias]);
  }
  // Where the chain's root or a key means something else, the alias is dropped
  // everywhere: one name is either live or a snapshot, never both.
  const dropped = new Set<Alias>();
  for (const [ref, alias] of sites) {
    if (alias.deps.some((dep) => resolve(ref.scope, dep.name) !== dep.binding)) dropped.add(alias);
  }

  const s = new MagicString(source);
  let changed = false;
  for (const [ref, alias] of sites) {
    if (dropped.has(alias)) continue;
    const name = ref.node.name as string;
    const text = ref.shorthand ? `${name}: ${alias.text}` : alias.text;
    s.overwrite(ref.node.start, ref.node.end, text);
    changed = true;
  }
  return changed ? s.toString() : null;
}
