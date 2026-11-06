// PRD-129 FR3: the client boundary for env.ts. In a module bound for the browser, a read of a
// `client` key becomes its value, so the bundle carries the value and not the read; a read of
// a `server` key fails the compile, naming where. Code that runs only on the server (loaders,
// handlers, `.server` modules) is stripped or stubbed before this sees the module.
//
// This is the developer-facing half. The security half is the CLI replacing env.ts itself in
// client builds with a module that holds only the client values, so a read this cannot see
// (a namespace import, a re-export) finds nothing secret either.

import MagicString from "magic-string";

import { parseSync } from "./oxc";

export interface EnvReadOptions {
  /** True when this import specifier, written in the module, names the app's env.ts. */
  readonly isEnvModule: (specifier: string) => boolean;
  /** The validated values of the client keys. */
  readonly client: Readonly<Record<string, unknown>>;
  /** The server keys' names. */
  readonly serverKeys: Iterable<string>;
}

export interface EnvReadsResult {
  /** The module with client reads inlined; the source itself when nothing changed. */
  code: string;
}

// oxlint-disable-next-line typescript/no-explicit-any -- oxc AST nodes are structurally typed
type Node = any;

function lineAndColumn(source: string, offset: number): string {
  const before = source.slice(0, offset);
  return `${before.split("\n").length}:${offset - before.lastIndexOf("\n")}`;
}

/** The literal a value becomes, safe inside an inline script. */
function literal(value: unknown): string {
  if (value === undefined) return "(void 0)";
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

/** The key a member read names, when it is written out: `env.KEY` or `env["KEY"]`. */
function memberKey(node: Node): string | undefined {
  if (!node.computed && node.property?.type === "Identifier") return node.property.name;
  const property = node.property;
  if (node.computed && property?.type === "Literal" && typeof property.value === "string") {
    return property.value;
  }
  return undefined;
}

function propertyKey(property: Node): { key: string; start: number } | undefined {
  if (property.type !== "Property") return undefined;
  const key = property.key;
  if (!property.computed && key?.type === "Identifier") return { key: key.name, start: key.start };
  if (key?.type === "Literal" && typeof key.value === "string") {
    return { key: key.value, start: key.start };
  }
  return undefined;
}

function isAssignedTo(node: Node, parent: Node | undefined): boolean {
  if (parent === undefined) return false;
  if (parent.type === "AssignmentExpression" && Object.is(parent.left, node)) return true;
  if (parent.type === "UpdateExpression") return true;
  return parent.type === "UnaryExpression" && parent.operator === "delete";
}

function walk(node: Node, parent: Node | undefined, visit: (n: Node, p?: Node) => void): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, parent, visit);
    return;
  }
  if (typeof node.type === "string") visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const child = node[key];
    if (child !== null && typeof child === "object") {
      walk(child, typeof node.type === "string" ? node : parent, visit);
    }
  }
}

/**
 * Inlines `env.PUBLIC_*` reads in a browser-bound module and throws on any read of a server
 * key, listing each as `file:line:column: env.KEY`. Lines never move.
 */
export function inlineEnvReads(
  filename: string,
  source: string,
  options: EnvReadOptions,
): EnvReadsResult {
  // Cheap exit for the common module: no import of env.ts can be in it.
  if (!source.includes("env")) return { code: source };
  const { program, errors } = parseSync(filename, source, { sourceType: "module", lang: "tsx" });
  if (errors.length > 0) return { code: source };

  // `import { env as e }` binds e; `import * as config` binds config, read as config.env.
  const locals = new Set<string>();
  const namespaces = new Set<string>();
  const problems: { at: number; text: string }[] = [];
  const reExport = (at: number): void => {
    problems.push({
      at,
      text: "re-exports env, so reads through it cannot be checked: import env from env.ts where it is read",
    });
  };
  for (const statement of program.body as Node[]) {
    const from = String(statement.source?.value ?? "");
    const fromEnv = statement.source != null && options.isEnvModule(from);
    if (statement.type === "ExportAllDeclaration" && fromEnv) reExport(statement.start);
    if (statement.type === "ExportNamedDeclaration" && fromEnv) {
      for (const specifier of statement.specifiers ?? []) {
        const local = specifier.local?.name ?? specifier.local?.value;
        if (local === "env") reExport(specifier.start);
      }
    }
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type" || !fromEnv) {
      continue;
    }
    for (const specifier of statement.specifiers ?? []) {
      if (specifier.importKind === "type") continue;
      if (specifier.type === "ImportNamespaceSpecifier") namespaces.add(specifier.local.name);
      if (specifier.type !== "ImportSpecifier") continue;
      const imported = specifier.imported?.name ?? specifier.imported?.value;
      if (imported === "env") locals.add(specifier.local.name as string);
    }
  }
  // export { env } of an imported binding, written after the import.
  for (const statement of program.body as Node[]) {
    if (statement.type !== "ExportNamedDeclaration" || statement.source != null) continue;
    for (const specifier of statement.specifiers ?? []) {
      if (locals.has(specifier.local?.name)) reExport(specifier.start);
    }
  }
  if (locals.size === 0 && namespaces.size === 0 && problems.length === 0) return { code: source };

  /** True for an expression that is env: `env`, an alias of it, or `config.env`. */
  const isEnv = (node: Node): boolean => {
    if (node?.type === "Identifier") return locals.has(node.name);
    return (
      node?.type === "MemberExpression" &&
      node.object?.type === "Identifier" &&
      namespaces.has(node.object.name) &&
      Object.is(memberKey(node), "env")
    );
  };

  const serverKeys = new Set(options.serverKeys);
  const s = new MagicString(source);
  let changed = false;
  const report = (start: number, key: string): void => {
    problems.push({ at: start, text: `env.${key} is a server variable` });
  };

  walk(program, undefined, (node, parent) => {
    if (node.type === "MemberExpression" && isEnv(node.object)) {
      const key = memberKey(node);
      if (key === undefined) return;
      if (serverKeys.has(key)) {
        report(node.start, key);
        return;
      }
      if (!Object.hasOwn(options.client, key) || isAssignedTo(node, parent)) return;
      s.overwrite(node.start, node.end, literal(options.client[key]));
      changed = true;
      return;
    }
    // const { SESSION_SECRET } = env, or = config.env
    if (
      node.type === "VariableDeclarator" &&
      node.id?.type === "ObjectPattern" &&
      isEnv(node.init)
    ) {
      for (const property of node.id.properties ?? []) {
        const named = propertyKey(property);
        if (named !== undefined && serverKeys.has(named.key)) report(named.start, named.key);
      }
    }
  });

  if (problems.length > 0) {
    problems.sort((a, b) => a.at - b.at);
    throw new Error(
      [
        `[Fast compiler] env.ts is used in code that ships to the browser in a way that could ship a server variable:`,
        ...problems.map(
          (problem) => `  ${filename}:${lineAndColumn(source, problem.at)}: ${problem.text}`,
        ),
        "Read server variables in a loader, a route handler, an rpc() function or _middleware, " +
          "or declare them under client with a PUBLIC_ name.",
      ].join("\n"),
    );
  }
  return { code: changed ? s.toString() : source };
}
