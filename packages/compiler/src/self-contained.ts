import { parseSync } from "oxc-parser";

/**
 * Whether a function's source can run on its own (PRD-144): a preference's `apply` is
 * copied into the page's head script, where its module, imports and outer variables do
 * not exist. Every name it reads or writes must be one of its parameters, a local, or one
 * of `globals`. Returns what is wrong, or null.
 */

interface AstNode {
  type: string;
  [key: string]: unknown;
}

type Scope = { names: Set<string>; parent: Scope | null };

const NON_CHILD_KEYS = new Set(["type", "start", "end", "range", "loc"]);

// Names apply may not use, as a variable, a member or a destructured key: they build code
// from strings, load or send something, write markup, or reach into prototypes. A guard
// against mistakes in code the developer wrote, not a sandbox.
const REFUSED_NAMES = new Set([
  "eval",
  "Function",
  "constructor",
  "setTimeout",
  "setInterval",
  "fetch",
  "XMLHttpRequest",
  "write",
  "writeln",
  "innerHTML",
  "outerHTML",
  "insertAdjacentHTML",
  "createElement",
  "srcdoc",
  "getOwnPropertyDescriptor",
  "defineProperty",
  "__proto__",
  "prototype",
]);

function isNumericLiteral(node: AstNode | null): boolean {
  return node !== null && Object.is(node.type, "Literal") && typeof node.value === "number";
}

function isNode(value: unknown): value is AstNode {
  return value !== null && typeof value === "object" && typeof (value as AstNode).type === "string";
}

function childrenOf(node: AstNode): AstNode[] {
  const children: AstNode[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (NON_CHILD_KEYS.has(key)) continue;
    if (isNode(value)) children.push(value);
    else if (Array.isArray(value)) children.push(...value.filter(isNode));
  }
  return children;
}

function child(node: AstNode, key: string): AstNode | null {
  const value = node[key];
  return isNode(value) ? value : null;
}

function list(node: AstNode, key: string): AstNode[] {
  const value = node[key];
  return Array.isArray(value) ? value.filter(isNode) : [];
}

/** The names a binding pattern declares. */
function boundNames(pattern: AstNode | null, into: Set<string>): void {
  if (pattern === null) return;
  switch (pattern.type) {
    case "Identifier":
      into.add(pattern.name as string);
      return;
    case "ObjectPattern":
      for (const property of list(pattern, "properties")) {
        boundNames(
          Object.is(property.type, "RestElement")
            ? child(property, "argument")
            : child(property, "value"),
          into,
        );
      }
      return;
    case "ArrayPattern":
      for (const element of list(pattern, "elements")) boundNames(element, into);
      return;
    case "RestElement":
      boundNames(child(pattern, "argument"), into);
      return;
    case "AssignmentPattern":
      boundNames(child(pattern, "left"), into);
      return;
    default:
      return;
  }
}

function isFunction(node: AstNode): boolean {
  return (
    Object.is(node.type, "FunctionDeclaration") ||
    Object.is(node.type, "FunctionExpression") ||
    Object.is(node.type, "ArrowFunctionExpression")
  );
}

// `var` and function declarations belong to the whole function body, nested blocks included.
function hoisted(node: AstNode, into: Set<string>): void {
  for (const next of childrenOf(node)) {
    if (isFunction(next) || Object.is(next.type, "ClassExpression")) {
      if (Object.is(next.type, "FunctionDeclaration")) boundNames(child(next, "id"), into);
      continue;
    }
    if (Object.is(next.type, "VariableDeclaration") && Object.is(next.kind, "var")) {
      for (const declarator of list(next, "declarations"))
        boundNames(child(declarator, "id"), into);
    }
    hoisted(next, into);
  }
}

// let, const and class declared directly in a block.
function blockNames(statements: AstNode[]): Set<string> {
  const names = new Set<string>();
  for (const statement of statements) {
    if (Object.is(statement.type, "VariableDeclaration") && !Object.is(statement.kind, "var")) {
      for (const declarator of list(statement, "declarations")) {
        boundNames(child(declarator, "id"), names);
      }
    }
    if (Object.is(statement.type, "ClassDeclaration")) boundNames(child(statement, "id"), names);
  }
  return names;
}

function declared(scope: Scope | null, name: string): boolean {
  for (let current = scope; current !== null; current = current.parent) {
    if (current.names.has(name)) return true;
  }
  return false;
}

export function selfContainedProblem(source: string, globals: ReadonlySet<string>): string | null {
  let program: AstNode;
  try {
    const parsed = parseSync("apply.js", `(${source});`, { sourceType: "script", lang: "js" });
    if (parsed.errors.length > 0) return "its source does not parse";
    program = parsed.program as unknown as AstNode;
  } catch {
    return "its source does not parse";
  }
  const statement = list(program, "body")[0];
  let fn = statement === undefined ? null : child(statement, "expression");
  while (fn !== null && Object.is(fn.type, "ParenthesizedExpression")) fn = child(fn, "expression");
  if (fn === null || !isFunction(fn)) return "it must be a function";
  if (fn.async === true) return "it cannot be an async function: the head script runs it at once";
  if (fn.generator === true) return "it cannot be a generator function";

  let problem: string | null = null;
  const refuse = (message: string): void => {
    problem ??= message;
  };

  const refusedName = (name: string): void => {
    refuse(
      `it uses "${name}": apply may not build code from strings, load or send anything, write markup or reach into prototypes`,
    );
  };

  const computedKey = (key: AstNode | null): void => {
    const literal = typeof key?.value === "string" ? ` (${JSON.stringify(key.value)})` : "";
    refuse(`it reads a computed key${literal}: only a number may index, such as list[0]`);
  };

  // A destructured property's key, as the member it reads.
  const patternKey = (property: AstNode): void => {
    const key = child(property, "key");
    if (property.computed === true) {
      if (!isNumericLiteral(key)) computedKey(key);
      return;
    }
    const name = key?.name ?? key?.value;
    if (typeof name === "string" && REFUSED_NAMES.has(name)) refusedName(name);
  };

  const reference = (name: string, scope: Scope): void => {
    if (REFUSED_NAMES.has(name)) refusedName(name);
    if (declared(scope, name) || globals.has(name)) return;
    refuse(
      `it uses "${name}", which is not defined inside it: it is copied into the page's head script on its own`,
    );
  };

  // A pattern on the left of an assignment writes the names it holds.
  const assignTarget = (target: AstNode | null, scope: Scope): void => {
    if (target === null) return;
    if (Object.is(target.type, "Identifier")) {
      reference(target.name as string, scope);
      return;
    }
    if (Object.is(target.type, "ObjectPattern")) {
      for (const property of list(target, "properties")) {
        if (Object.is(property.type, "RestElement")) {
          assignTarget(child(property, "argument"), scope);
          continue;
        }
        patternKey(property);
        assignTarget(child(property, "value"), scope);
      }
      return;
    }
    if (Object.is(target.type, "ArrayPattern")) {
      for (const element of list(target, "elements")) assignTarget(element, scope);
      return;
    }
    if (Object.is(target.type, "RestElement")) {
      assignTarget(child(target, "argument"), scope);
      return;
    }
    if (Object.is(target.type, "AssignmentPattern")) {
      assignTarget(child(target, "left"), scope);
      visit(child(target, "right"), scope);
      return;
    }
    visit(target, scope);
  };

  // Default values and computed keys in a binding pattern are read where it is declared.
  const patternReads = (pattern: AstNode | null, scope: Scope): void => {
    if (pattern === null) return;
    if (Object.is(pattern.type, "AssignmentPattern")) {
      patternReads(child(pattern, "left"), scope);
      visit(child(pattern, "right"), scope);
    } else if (Object.is(pattern.type, "ObjectPattern")) {
      for (const property of list(pattern, "properties")) {
        if (!Object.is(property.type, "RestElement")) patternKey(property);
        patternReads(
          Object.is(property.type, "RestElement")
            ? child(property, "argument")
            : child(property, "value"),
          scope,
        );
      }
    } else if (Object.is(pattern.type, "ArrayPattern")) {
      for (const element of list(pattern, "elements")) patternReads(element, scope);
    } else if (Object.is(pattern.type, "RestElement")) {
      patternReads(child(pattern, "argument"), scope);
    }
  };

  const visitFunction = (node: AstNode, outer: Scope): void => {
    const names = new Set<string>();
    if (Object.is(node.type, "FunctionExpression")) boundNames(child(node, "id"), names);
    if (!Object.is(node.type, "ArrowFunctionExpression")) names.add("arguments");
    for (const param of list(node, "params")) boundNames(param, names);
    const body = child(node, "body");
    if (body !== null && Object.is(body.type, "BlockStatement")) {
      hoisted(body, names);
      for (const name of blockNames(list(body, "body"))) names.add(name);
    }
    const scope: Scope = { names, parent: outer };
    for (const param of list(node, "params")) patternReads(param, scope);
    if (body === null) return;
    if (Object.is(body.type, "BlockStatement")) {
      for (const statement of list(body, "body")) visit(statement, scope);
    } else {
      visit(body, scope);
    }
  };

  function visit(node: AstNode | null, scope: Scope): void {
    if (node === null || problem !== null) return;
    switch (node.type) {
      case "Identifier":
        reference(node.name as string, scope);
        return;
      case "ThisExpression":
        refuse("it uses this, which is not a value the head script passes");
        return;
      case "ImportExpression":
        refuse("it uses import(): the head script cannot load modules");
        return;
      case "MetaProperty":
        if (Object.is(child(node, "meta")?.name, "import")) {
          refuse("it uses import.meta, which the head script does not have");
        }
        return;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        visitFunction(node, scope);
        return;
      case "BlockStatement":
      case "StaticBlock": {
        const statements = list(node, "body");
        const inner: Scope = { names: blockNames(statements), parent: scope };
        for (const statement of statements) visit(statement, inner);
        return;
      }
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement": {
        const head = child(node, Object.is(node.type, "ForStatement") ? "init" : "left");
        const names = new Set<string>();
        if (head !== null && Object.is(head.type, "VariableDeclaration") && head.kind !== "var") {
          for (const declarator of list(head, "declarations")) {
            boundNames(child(declarator, "id"), names);
          }
        }
        const inner: Scope = { names, parent: scope };
        if (head !== null && !Object.is(head.type, "VariableDeclaration"))
          assignTarget(head, inner);
        else visit(head, inner);
        for (const key of ["test", "update", "right", "body"]) visit(child(node, key), inner);
        return;
      }
      case "CatchClause": {
        const names = new Set<string>();
        boundNames(child(node, "param"), names);
        const inner: Scope = { names, parent: scope };
        patternReads(child(node, "param"), inner);
        visit(child(node, "body"), inner);
        return;
      }
      case "SwitchStatement": {
        visit(child(node, "discriminant"), scope);
        // The cases share one block: a let in one case is in scope in the others.
        const cases = list(node, "cases");
        const inner: Scope = {
          names: blockNames(cases.flatMap((entry) => list(entry, "consequent"))),
          parent: scope,
        };
        for (const entry of cases) {
          visit(child(entry, "test"), inner);
          for (const statement of list(entry, "consequent")) visit(statement, inner);
        }
        return;
      }
      case "VariableDeclarator":
        patternReads(child(node, "id"), scope);
        visit(child(node, "init"), scope);
        return;
      case "AssignmentExpression":
        assignTarget(child(node, "left"), scope);
        visit(child(node, "right"), scope);
        return;
      case "UpdateExpression":
        assignTarget(child(node, "argument"), scope);
        return;
      case "MemberExpression": {
        const property = child(node, "property");
        visit(child(node, "object"), scope);
        if (node.computed === true) {
          if (!isNumericLiteral(property)) computedKey(property);
          return;
        }
        const name = property?.name;
        if (typeof name === "string" && REFUSED_NAMES.has(name)) refusedName(name);
        return;
      }
      case "Property":
      case "MethodDefinition":
      case "PropertyDefinition":
        if (node.computed === true) visit(child(node, "key"), scope);
        visit(child(node, "value"), scope);
        return;
      case "ClassDeclaration":
      case "ClassExpression": {
        const names = new Set<string>();
        boundNames(child(node, "id"), names);
        const inner: Scope = { names, parent: scope };
        visit(child(node, "superClass"), inner);
        visit(child(node, "body"), inner);
        return;
      }
      case "LabeledStatement":
        visit(child(node, "body"), scope);
        return;
      case "BreakStatement":
      case "ContinueStatement":
        return;
      default:
        for (const next of childrenOf(node)) visit(next, scope);
    }
  }

  visitFunction(fn, { names: new Set(), parent: null });
  return problem;
}
