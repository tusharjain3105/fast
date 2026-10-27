import { parseSync } from "oxc-parser";

// PRD-150 FR7: `screen` on a flow state is UI, but the flow file never reaches the browser.
// The client stub imports each screen from where the flow file imported it, so a screen
// must be a component imported from another file.

/** One state's screen: the module the flow file imports it from, and the name it imports. */
export interface FlowScreenImport {
  readonly state: string;
  readonly source: string;
  /** The exported name, `default` for a default import. */
  readonly imported: string;
}

interface Node {
  readonly type: string;
  readonly [key: string]: unknown;
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

function langFor(filename: string): "ts" | "tsx" | "js" | "jsx" {
  if (filename.endsWith(".tsx")) return "tsx";
  if (filename.endsWith(".jsx")) return "jsx";
  if (filename.endsWith(".js")) return "js";
  return "ts";
}

function keyName(property: Node): string | null {
  const key = property.key as Node | undefined;
  if (!key || property.computed === true) return null;
  if (typeof key.name === "string") return key.name;
  return typeof key.value === "string" ? key.value : null;
}

function propertyOf(object: Node, name: string): Node | null {
  for (const property of (object.properties as Node[] | undefined) ?? []) {
    if (Object.is(property.type, "Property") && Object.is(keyName(property), name)) {
      return property.value as Node;
    }
  }
  return null;
}

function stringValue(node: unknown): string | null {
  if (!isNode(node)) return null;
  if (typeof node.value === "string") return node.value;
  if (Object.is(node.type, "TemplateLiteral")) {
    const quasis = node.quasis as Node[];
    if (Object.is(quasis.length, 1)) {
      return ((quasis[0] as Node).value as { cooked?: string }).cooked ?? null;
    }
  }
  return null;
}

/** Each flow's screens, read from the source without running it. Throws for one not imported. */
export function readFlowScreens(
  filename: string,
  source: string,
): Record<string, FlowScreenImport[]> {
  const { program, errors } = parseSync(filename, source, {
    sourceType: "module",
    lang: langFor(filename),
  });
  if (errors.length > 0) {
    throw new Error(`Parse errors in ${filename}: ${errors.map((e) => e.message).join("; ")}`);
  }
  const imports = new Map<string, { source: string; imported: string }>();
  for (const node of program.body as unknown as Node[]) {
    if (!Object.is(node.type, "ImportDeclaration") || Object.is(node.importKind, "type")) continue;
    const from = stringValue(node.source);
    if (from === null) continue;
    for (const specifier of (node.specifiers as Node[] | undefined) ?? []) {
      const local = (specifier.local as Node | undefined)?.name;
      if (typeof local !== "string" || Object.is(specifier.importKind, "type")) continue;
      if (Object.is(specifier.type, "ImportDefaultSpecifier")) {
        imports.set(local, { source: from, imported: "default" });
      } else if (Object.is(specifier.type, "ImportSpecifier")) {
        const imported = specifier.imported as Node;
        const name = typeof imported.name === "string" ? imported.name : stringValue(imported);
        if (name !== null) imports.set(local, { source: from, imported: name });
      }
    }
  }

  const found: Record<string, FlowScreenImport[]> = {};
  function visitFlow(call: Node): void {
    const [nameArg, options] = (call.arguments as Node[] | undefined) ?? [];
    const flowName = stringValue(nameArg);
    if (flowName === null || !isNode(options) || !Object.is(options.type, "ObjectExpression")) {
      return;
    }
    const states = propertyOf(options, "states");
    if (!states || !Object.is(states.type, "ObjectExpression")) return;
    for (const property of (states.properties as Node[] | undefined) ?? []) {
      const state = keyName(property);
      const body = property.value as Node | undefined;
      if (state === null || !body || !Object.is(body.type, "ObjectExpression")) continue;
      const screen = propertyOf(body, "screen");
      if (!screen) continue;
      const local = Object.is(screen.type, "Identifier") ? (screen.name as string) : null;
      const imported = local === null ? undefined : imports.get(local);
      if (!imported) {
        throw new Error(
          `${filename}: flow "${flowName}", state "${state}": a screen must be a component the ` +
            "flow file imports; import it from another file, since the flow file never reaches the browser.",
        );
      }
      (found[flowName] ??= []).push({ state, ...imported });
    }
  }
  function walk(value: unknown): void {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!isNode(value)) return;
    if (Object.is(value.type, "CallExpression")) {
      const callee = value.callee as Node;
      if (Object.is(callee.type, "Identifier") && Object.is(callee.name, "flow")) visitFlow(value);
    }
    for (const [key, child] of Object.entries(value)) {
      if (Object.is(key, "type")) continue;
      if (typeof child === "object" && child !== null) walk(child);
    }
  }
  walk(program.body);
  return found;
}

/**
 * The step paths a flow file's `urls: true` flows give the pages that use them: every
 * state name, the built-in `cancelled`, and `expired` with `idle`. Empty when the file
 * cannot be read: a page then has no step paths, never wrong ones.
 */
export function readFlowSteps(filename: string, source: string): string[] {
  let program: { body: unknown };
  try {
    const parsed = parseSync(filename, source, { sourceType: "module", lang: langFor(filename) });
    if (parsed.errors.length > 0) return [];
    program = parsed.program as unknown as { body: unknown };
  } catch {
    return [];
  }
  const steps = new Set<string>();
  function visitFlow(call: Node): void {
    const options = ((call.arguments as Node[] | undefined) ?? [])[1];
    if (!isNode(options) || !Object.is(options.type, "ObjectExpression")) return;
    const urls = propertyOf(options, "urls");
    if (!urls || !Object.is(urls.value, true)) return;
    const states = propertyOf(options, "states");
    if (!states || !Object.is(states.type, "ObjectExpression")) return;
    for (const property of (states.properties as Node[] | undefined) ?? []) {
      const name = keyName(property);
      if (name !== null) steps.add(name);
    }
    if (propertyOf(options, "idle")) steps.add("expired");
    steps.add("cancelled");
  }
  function walk(value: unknown): void {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (!isNode(value)) return;
    if (Object.is(value.type, "CallExpression")) {
      const callee = value.callee as Node;
      if (Object.is(callee.type, "Identifier") && Object.is(callee.name, "flow")) visitFlow(value);
    }
    for (const [key, child] of Object.entries(value)) {
      if (!Object.is(key, "type") && typeof child === "object" && child !== null) walk(child);
    }
  }
  walk(program.body);
  return [...steps];
}
