// Server function signatures, read from source (PRD-64 task 3).
//
// Studio's Playground builds a typed form for each `rpc()` export: one field per
// parameter, typed from its annotation. That is a syntactic question, answered
// by parsing the module, never by running it.

import { parseSync } from "oxc-parser";

export interface RpcParam {
  /** The parameter as written: `title`, `...tags`, `{ q, limit }`. */
  name: string;
  /** The annotation's source text, or "unknown" when there is none. */
  type: string;
  optional: boolean;
  /** The default's source text, when the parameter has one. */
  defaultValue?: string;
}

export interface RpcSignature {
  params: RpcParam[];
  /** The annotated return type's source text, or null. */
  returns: string | null;
}

type AstNode = { type: string; start: number; end: number } & Record<string, unknown>;

const FRAMEWORK_SPECIFIER = /^@fast\/core(\/server)?$/;

function isNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && typeof (value as AstNode).type === "string";
}

/** How `rpc` is referred to in this module: `rpc`, an alias, or `ns.rpc`. */
function rpcCallees(body: AstNode[]): { names: Set<string>; namespaces: Set<string> } {
  const names = new Set<string>();
  const namespaces = new Set<string>();
  for (const statement of body) {
    if (statement.type !== "ImportDeclaration") continue;
    const source = statement.source as AstNode & { value: string };
    if (!FRAMEWORK_SPECIFIER.test(source.value)) continue;
    for (const spec of (statement.specifiers as AstNode[]) ?? []) {
      const local = (spec.local as { name: string }).name;
      if (spec.type === "ImportNamespaceSpecifier") namespaces.add(local);
      if (spec.type === "ImportSpecifier" && (spec.imported as { name?: string }).name === "rpc") {
        names.add(local);
      }
    }
  }
  return { names, namespaces };
}

function isRpcCallee(callee: AstNode, refs: ReturnType<typeof rpcCallees>): boolean {
  if (callee.type === "Identifier") return refs.names.has(String(callee.name));
  if (callee.type !== "MemberExpression") return false;
  const object = callee.object as AstNode & { name?: string };
  const property = callee.property as AstNode & { name?: string };
  return (
    object.type === "Identifier" &&
    refs.namespaces.has(object.name ?? "") &&
    property.name === "rpc"
  );
}

function text(source: string, node: unknown): string {
  return isNode(node) ? source.slice(node.start, node.end) : "";
}

function annotation(source: string, node: AstNode): string {
  const typed = node.typeAnnotation as AstNode | undefined;
  if (!isNode(typed)) return "unknown";
  return text(source, typed.typeAnnotation);
}

function readParam(source: string, param: AstNode): RpcParam {
  if (param.type === "AssignmentPattern") {
    const left = param.left as AstNode;
    const inner = readParam(source, left);
    const right = param.right as AstNode;
    // An unannotated literal default still says what it is.
    const literal = right.type === "Literal" ? typeof right.value : "";
    const type =
      inner.type !== "unknown" || !["number", "string", "boolean"].includes(literal)
        ? inner.type
        : literal;
    return { name: inner.name, type, optional: true, defaultValue: text(source, right) };
  }
  if (param.type === "RestElement") {
    return {
      name: `...${text(source, param.argument)}`,
      type: annotation(source, param),
      optional: true,
    };
  }
  const name =
    param.type === "Identifier"
      ? String(param.name)
      : text(source, {
          ...param,
          end: (param.typeAnnotation as AstNode | undefined)?.start ?? param.end,
        }).trim();
  return { name, type: annotation(source, param), optional: param.optional === true };
}

function signatureOf(source: string, fn: AstNode): RpcSignature | null {
  if (fn.type !== "ArrowFunctionExpression" && fn.type !== "FunctionExpression") return null;
  const returnType = fn.returnType as AstNode | undefined;
  return {
    params: ((fn.params as AstNode[]) ?? []).map((p) => readParam(source, p)),
    returns: isNode(returnType) ? text(source, returnType.typeAnnotation) : null,
  };
}

/** Every `export const name = rpc(fn)` in `source`, with fn's signature. */
export function rpcSignatures(filename: string, source: string): Record<string, RpcSignature> {
  let program: { body: AstNode[] };
  try {
    const parsed = parseSync(filename, source, { sourceType: "module", lang: "ts" });
    if (parsed.errors.length > 0) return {};
    program = parsed.program as unknown as { body: AstNode[] };
  } catch {
    return {};
  }

  const refs = rpcCallees(program.body);
  const out: Record<string, RpcSignature> = {};
  for (const statement of program.body) {
    if (statement.type !== "ExportNamedDeclaration") continue;
    const declaration = statement.declaration as AstNode | null;
    if (!isNode(declaration) || declaration.type !== "VariableDeclaration") continue;
    for (const declarator of (declaration.declarations as AstNode[]) ?? []) {
      const init = declarator.init as AstNode | null;
      if (!isNode(init) || init.type !== "CallExpression") continue;
      if (!isRpcCallee(init.callee as AstNode, refs)) continue;
      const fn = ((init.arguments as AstNode[]) ?? [])[0];
      const signature = isNode(fn) ? signatureOf(source, fn) : null;
      const id = declarator.id as AstNode & { name?: string };
      if (signature !== null && id.type === "Identifier" && id.name !== undefined) {
        out[id.name] = signature;
      }
    }
  }
  return out;
}
