import { parseSync } from "oxc-parser";

/** What a route module exports, read from its source without running it. */
export interface RouteExports {
  /** Every value name the module exports, `default` included, in source order. */
  names: string[];
  /** `export const NAME = "literal"`, so config such as `navigation` is readable statically. */
  literals: Record<string, string>;
  /** A bare `export * from`, whose names cannot be known without resolving another file. */
  hasStarExport: boolean;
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

function stringLiteralOf(node: Expression | null | undefined): string | undefined {
  let current = node;
  while (current != null && TRANSPARENT_WRAPPERS.has(current.type)) current = current.expression;
  if (current?.type !== "Literal") return undefined;
  return typeof current.value === "string" ? current.value : undefined;
}

export function readRouteExports(filename: string, source: string): RouteExports {
  const { program, errors } = parseSync(filename, source, {
    sourceType: "module",
    lang: langFor(filename),
  });
  if (errors.length > 0) {
    throw new Error(`Parse errors in ${filename}: ${errors.map((e) => e.message).join("; ")}`);
  }

  const names: string[] = [];
  const literals: Record<string, string> = {};
  let hasStarExport = false;

  for (const node of program.body as unknown as ExportNode[]) {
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
      }
      continue;
    }

    for (const specifier of node.specifiers ?? []) {
      if (specifier.exportKind === "type") continue;
      const name = nameOf(specifier.exported);
      if (name !== undefined) names.push(name);
    }
  }

  return { names, literals, hasStarExport };
}
