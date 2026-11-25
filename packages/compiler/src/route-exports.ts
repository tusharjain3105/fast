import { isMarkdownFile, readMarkdownMeta } from "./markdown";
import { parseSync } from "./oxc";

/** What a route module exports, read from its source without running it. */
export interface RouteExports {
  /** Every value name the module exports, `default` included, in source order. */
  names: string[];
  /** `export const NAME = "literal"`, so config such as `navigation` is readable statically. */
  literals: Record<string, string>;
  /** A bare `export * from`, whose names cannot be known without resolving another file. */
  hasStarExport: boolean;
  /** `export const NAME = fn(...)`: the called function's name, so a `query()` export is known. */
  calls: Record<string, string>;
  /** The module imports a `.flow` file for its values, so the page renders a flow (PRD-150). */
  importsFlow: boolean;
  /** Those `.flow` modules' specifiers, as written: their `urls` flows give the page step paths. */
  flowImports: string[];
  /**
   * Topic names written as literals in `ws.join`, `ws.broadcast` and `ws.broadcastAll`, sorted,
   * so `publish()` can be typed per topic (PRD-88). A name built at run time is not here.
   */
  topics?: string[];
}

interface AnyNode {
  type: string;
  [key: string]: unknown;
}

function isAnyNode(value: unknown): value is AnyNode {
  return value !== null && typeof value === "object" && typeof (value as AnyNode).type === "string";
}

function eachChild(node: AnyNode, visit: (child: AnyNode) => void): void {
  for (const value of Object.values(node)) {
    if (isAnyNode(value)) visit(value);
    else if (Array.isArray(value)) for (const item of value) if (isAnyNode(item)) visit(item);
  }
}

const FUNCTION_NODES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

// A socket's callbacks take the socket first, so only a first parameter's join counts: an
// array's `parts.join(",")` is not a topic.
const TOPIC_METHODS: Record<string, number> = { join: 1, broadcast: 2, broadcastAll: 2 };

function readTopics(program: AnyNode): string[] {
  const constants = new Map<string, string>();
  for (const statement of (program.body as AnyNode[] | undefined) ?? []) {
    const declaration =
      statement.type === "ExportNamedDeclaration" && isAnyNode(statement.declaration)
        ? statement.declaration
        : statement;
    if (declaration.type !== "VariableDeclaration" || declaration.kind !== "const") continue;
    for (const declarator of (declaration.declarations as Declarator[] | undefined) ?? []) {
      const name = nameOf(declarator.id);
      const literal = stringLiteralOf(declarator.init);
      if (name !== undefined && literal !== undefined) constants.set(name, literal);
    }
  }
  const sockets = new Set<string>();
  const calls: AnyNode[] = [];
  function walk(node: AnyNode): void {
    if (FUNCTION_NODES.has(node.type)) {
      const first = (node.params as AnyNode[] | undefined)?.[0];
      if (first?.type === "Identifier" && typeof first.name === "string") sockets.add(first.name);
    }
    if (node.type === "CallExpression") calls.push(node);
    eachChild(node, walk);
  }
  walk(program);
  const topics = new Set<string>();
  for (const call of calls) {
    const callee = unwrap(call.callee as Expression) as AnyNode | undefined;
    if (callee?.type !== "MemberExpression" || callee.computed === true) continue;
    const receiver = callee.object as AnyNode | undefined;
    if (receiver?.type !== "Identifier" || !sockets.has(receiver.name as string)) continue;
    const arity = TOPIC_METHODS[nameOf(callee.property as Named) ?? ""];
    const args = (call.arguments as AnyNode[] | undefined) ?? [];
    if (arity === undefined || args.length !== arity) continue;
    const first = unwrap(args[0] as Expression);
    const topic =
      first?.type === "Identifier"
        ? constants.get(first.name ?? "")
        : stringLiteralOf(first as Expression);
    if (topic !== undefined) topics.add(topic);
  }
  return [...topics].sort();
}

// `./login.flow`, `../flows/login.flow.ts`: the marker is the last segment before the extension.
const FLOW_MODULE = /(^|[/\\])[^/\\]+\.flow(\.(tsx|ts|jsx|js))?$/;

/** A `.flow` module specifier: the client build swaps it for a handle; a page importing one is server-nav. */
export function isFlowModuleSpecifier(specifier: string): boolean {
  return FLOW_MODULE.test(specifier);
}

type ParseLang = "ts" | "tsx" | "js" | "jsx";

interface Named {
  type: string;
  name?: string;
  value?: unknown;
}

interface Declarator {
  id?: Named;
  init?: Expression | null;
}

interface Expression {
  type: string;
  value?: unknown;
  expression?: Expression;
  callee?: Expression;
  name?: string;
  property?: Named;
}

interface Declaration {
  type: string;
  kind?: string;
  id?: Named | null;
  declarations?: Declarator[];
}

interface ExportNode {
  type: string;
  exportKind?: string;
  importKind?: string;
  source?: { value?: unknown } | null;
  declaration?: Declaration | null;
  specifiers?: { exported?: Named; exportKind?: string }[];
  exported?: Named | null;
}

const TYPE_ONLY_DECLARATIONS = new Set([
  "TSInterfaceDeclaration",
  "TSTypeAliasDeclaration",
  "TSDeclareFunction",
]);

function langFor(filename: string): ParseLang {
  if (filename.endsWith(".tsx")) return "tsx";
  if (filename.endsWith(".jsx")) return "jsx";
  if (filename.endsWith(".js")) return "js";
  return "ts";
}

function nameOf(node: Named | null | undefined): string | undefined {
  if (node == null) return undefined;
  if (typeof node.name === "string") return node.name;
  return typeof node.value === "string" ? node.value : undefined;
}

// Type-only wrappers leave the runtime value untouched, so `"server" as const` is still a literal.
const TRANSPARENT_WRAPPERS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "ParenthesizedExpression",
]);

function unwrap(node: Expression | null | undefined): Expression | null | undefined {
  let current = node;
  while (current != null && TRANSPARENT_WRAPPERS.has(current.type)) current = current.expression;
  return current;
}

function stringLiteralOf(node: Expression | null | undefined): string | undefined {
  const current = unwrap(node);
  if (current?.type !== "Literal") return undefined;
  return typeof current.value === "string" ? current.value : undefined;
}

// `query(...)` and `Fast.query(...)` both name `query`.
function calleeNameOf(node: Expression | null | undefined): string | undefined {
  const current = unwrap(node);
  if (current?.type !== "CallExpression") return undefined;
  const callee = unwrap(current.callee);
  if (callee?.type === "Identifier") return callee.name;
  if (callee?.type === "MemberExpression") return nameOf(callee.property);
  return undefined;
}

/**
 * A .md file's exports, as its compiled module has them (PRD-164): always a page. Broken
 * frontmatter reads as none, and the compile reports it where the page is served.
 */
function markdownRouteExports(source: string): RouteExports {
  const meta = readMarkdownMeta(source) ?? {};
  const literals: Record<string, string> = {};
  for (const key of ["title", "description"]) {
    const value = meta[key];
    if (typeof value === "string") literals[key] = value;
  }
  return {
    names: ["meta", "headings", ...Object.keys(literals), "default"],
    literals,
    hasStarExport: false,
    calls: {},
    importsFlow: false,
    flowImports: [],
  };
}

export function readRouteExports(filename: string, source: string): RouteExports {
  if (isMarkdownFile(filename)) return markdownRouteExports(source);
  const { program, errors } = parseSync(filename, source, {
    sourceType: "module",
    lang: langFor(filename),
  });
  if (errors.length > 0) {
    throw new Error(`Parse errors in ${filename}: ${errors.map((e) => e.message).join("; ")}`);
  }

  const names: string[] = [];
  const literals: Record<string, string> = {};
  const calls: Record<string, string> = {};
  let hasStarExport = false;
  let importsFlow = false;
  const flowImports: string[] = [];

  for (const node of program.body as unknown as ExportNode[]) {
    if (node.type === "ImportDeclaration") {
      const from = node.source?.value;
      if (node.importKind !== "type" && typeof from === "string" && isFlowModuleSpecifier(from)) {
        importsFlow = true;
        flowImports.push(from);
      }
      continue;
    }
    if (node.type === "ExportDefaultDeclaration") {
      names.push("default");
      continue;
    }
    if (node.type === "ExportAllDeclaration") {
      const alias = nameOf(node.exported);
      if (alias === undefined) hasStarExport = true;
      else names.push(alias);
      continue;
    }
    if (node.type !== "ExportNamedDeclaration" || node.exportKind === "type") continue;

    const declaration = node.declaration;
    if (declaration != null) {
      if (TYPE_ONLY_DECLARATIONS.has(declaration.type)) continue;
      if (declaration.type !== "VariableDeclaration") {
        const name = nameOf(declaration.id);
        if (name !== undefined) names.push(name);
        continue;
      }
      for (const declarator of declaration.declarations ?? []) {
        const name = nameOf(declarator.id);
        // A destructuring export has no single name to classify by.
        if (name === undefined) continue;
        names.push(name);
        const literal = stringLiteralOf(declarator.init);
        if (declaration.kind === "const" && literal !== undefined) literals[name] = literal;
        const callee = calleeNameOf(declarator.init);
        if (callee !== undefined) calls[name] = callee;
      }
      continue;
    }

    for (const specifier of node.specifiers ?? []) {
      if (specifier.exportKind === "type") continue;
      const name = nameOf(specifier.exported);
      if (name !== undefined) names.push(name);
    }
  }

  const topics = names.includes("socket") ? readTopics(program as unknown as AnyNode) : [];
  return { names, literals, hasStarExport, calls, importsFlow, flowImports, topics };
}
