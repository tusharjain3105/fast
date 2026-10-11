import { isAbsolute, relative, sep } from "node:path";

import type {
  BinaryExpression,
  BindingIdentifier,
  CallExpression,
  ConditionalExpression,
  Expression,
  IdentifierName,
  IdentifierReference,
  JSXExpressionContainer,
  LogicalExpression,
  MemberExpression,
  Program,
  SequenceExpression,
  TemplateLiteral,
  UnaryExpression,
  VariableDeclarator,
} from "@oxc-project/types";
import MagicString from "magic-string";
import { parseSync, Visitor } from "oxc-parser";

export { type RpcParam, type RpcSignature, rpcSignatures } from "./signatures";

// ---------------------------------------------------------------------------
// AST helpers — reactive .value detection
// ---------------------------------------------------------------------------

// Returns true if node contains a .value member access (existing signal read).
// Handles all expression forms that could contain a signal read.
function containsValueAccess(node: Expression): boolean {
  switch (node.type) {
    case "MemberExpression": {
      const m = node as MemberExpression;
      if (
        !m.computed &&
        m.property.type === "Identifier" &&
        (m.property as IdentifierName).name === "value"
      ) {
        return true;
      }
      return containsValueAccess(m.object as Expression);
    }

    case "BinaryExpression":
    case "LogicalExpression": {
      const b = node as BinaryExpression | LogicalExpression;
      return (
        containsValueAccess(b.left as Expression) || containsValueAccess(b.right as Expression)
      );
    }

    case "ConditionalExpression": {
      const c = node as ConditionalExpression;
      return (
        containsValueAccess(c.test as Expression) ||
        containsValueAccess(c.consequent as Expression) ||
        containsValueAccess(c.alternate as Expression)
      );
    }

    case "CallExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      const call = node as any;
      return (
        containsValueAccess(call.callee) ||
        // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
        (call.arguments as any[]).some((a) => a.type !== "SpreadElement" && containsValueAccess(a))
      );
    }

    case "UnaryExpression":
    case "AwaitExpression":
      return containsValueAccess((node as UnaryExpression).argument as Expression);

    case "TemplateLiteral":
      return ((node as TemplateLiteral).expressions as Expression[]).some(containsValueAccess);

    case "SequenceExpression":
      return ((node as SequenceExpression).expressions as Expression[]).some(containsValueAccess);

    case "ArrayExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      return (node as any).elements.some(
        // oxlint-disable-next-line typescript/no-explicit-any -- AST nodes from oxc-parser
        (e: any) => e && containsValueAccess(e.type === "SpreadElement" ? e.argument : e),
      );
    }

    case "ObjectExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      return (node as any).properties.some((p: any) => {
        if (p.type === "SpreadElement") return containsValueAccess(p.argument);
        if (p.type === "Property") {
          if (p.computed && containsValueAccess(p.key)) return true;
          return containsValueAccess(p.value);
        }
        return false;
      });
    }

    default:
      return false;
  }
}

// Returns true if the expression contains a ConditionalExpression or LogicalExpression.
// We treat all ternaries and logical operators in JSX as reactive by default,
// because they might depend on imported stores/states that the compiler cannot
// statically analyze. Extraneous compute wraps for static conditionals are harmless.
function containsConditionalOrLogical(node: Expression): boolean {
  switch (node.type) {
    case "LogicalExpression":
    case "ConditionalExpression":
      return true;

    case "BinaryExpression": {
      const b = node as BinaryExpression;
      return (
        containsConditionalOrLogical(b.left as Expression) ||
        containsConditionalOrLogical(b.right as Expression)
      );
    }

    case "TemplateLiteral":
      return ((node as TemplateLiteral).expressions as Expression[]).some(
        containsConditionalOrLogical,
      );

    case "CallExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      const call = node as any;
      return (
        containsConditionalOrLogical(call.callee) ||
        // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
        (call.arguments as any[]).some(
          (a) => a.type !== "SpreadElement" && containsConditionalOrLogical(a),
        )
      );
    }

    case "UnaryExpression":
    case "AwaitExpression":
      return containsConditionalOrLogical((node as UnaryExpression).argument as Expression);

    case "SequenceExpression":
      return ((node as SequenceExpression).expressions as Expression[]).some(
        containsConditionalOrLogical,
      );

    case "ArrayExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      return (node as any).elements.some(
        // oxlint-disable-next-line typescript/no-explicit-any -- AST nodes from oxc-parser
        (e: any) => e && containsConditionalOrLogical(e.type === "SpreadElement" ? e.argument : e),
      );
    }

    case "ObjectExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      return (node as any).properties.some((p: any) => {
        if (p.type === "SpreadElement") return containsConditionalOrLogical(p.argument);
        if (p.type === "Property") {
          if (p.computed && containsConditionalOrLogical(p.key)) return true;
          return containsConditionalOrLogical(p.value);
        }
        return false;
      });
    }

    default:
      return false;
  }
}

function isStaticLiteral(node: Expression): boolean {
  return node.type === "Literal";
}

function isComputeCall(node: Expression): boolean {
  if (node.type !== "CallExpression") return false;
  const callee = (node as CallExpression).callee;
  return callee?.type === "Identifier" && (callee as IdentifierReference).name === "compute";
}

// ---------------------------------------------------------------------------
// AST helpers — bare reactive identifier detection and rewriting
// ---------------------------------------------------------------------------

interface ReactiveIdentifiers {
  /** Identifiers from state() / compute() — need .value appended */
  signalIds: Set<string>;
  /** Identifiers from store() — reactive via proxy, do NOT append .value */
  storeIds: Set<string>;
  /** Identifiers from state(): the only signals bind: may write to */
  stateIds: Set<string>;
  /** Identifiers from form(): their members are writable field boxes */
  formIds: Set<string>;
  /** Identifiers from store() and <For> items: bind: wraps their members in a box */
  storeRootIds: Set<string>;
  /** Union of both sets for quick lookup */
  allIds: Set<string>;
}

// Factories whose result is read through .value: a bare identifier gets .value appended.
export const SIGNAL_FACTORIES: ReadonlySet<string> = new Set(["state", "compute"]);
// Factories whose result is read through its members, like a store proxy: members
// are reactive reads on their own, so nothing is appended.
export const STORE_FACTORIES: ReadonlySet<string> = new Set([
  "store",
  "form",
  "query",
  "channel",
  "live",
]);

// Pass 1: collect names of variables assigned from a reactive factory.
function collectReactiveIdentifiers(program: Program): ReactiveIdentifiers {
  const signalIds = new Set<string>();
  const storeIds = new Set<string>();
  const stateIds = new Set<string>();
  const formIds = new Set<string>();
  const storeRootIds = new Set<string>();

  const visitor = new Visitor({
    VariableDeclarator(node: VariableDeclarator) {
      if (
        node.id?.type === "Identifier" &&
        node.init?.type === "CallExpression" &&
        (node.init as CallExpression).callee?.type === "Identifier"
      ) {
        const calleeName = ((node.init as CallExpression).callee as IdentifierReference).name;
        const varName = (node.id as BindingIdentifier).name;
        if (SIGNAL_FACTORIES.has(calleeName)) {
          signalIds.add(varName);
        } else if (STORE_FACTORIES.has(calleeName)) {
          storeIds.add(varName);
        }
        if (calleeName === "state") stateIds.add(varName);
        if (calleeName === "form") formIds.add(varName);
        if (calleeName === "store") storeRootIds.add(varName);
      }
    },
    // oxlint-disable-next-line typescript/no-explicit-any -- Visitor pattern
    JSXElement(node: any) {
      const nameNode = node.openingElement?.name;
      if (nameNode?.type === "JSXIdentifier" && nameNode.name === "For") {
        // <For> children are typically {(item) => ...}
        // oxc-parser represents { ... } as a JSXExpressionContainer inside children
        for (const child of node.children ?? []) {
          if (child.type === "JSXExpressionContainer") {
            const expr = child.expression;
            if (expr.type === "ArrowFunctionExpression" || expr.type === "FunctionExpression") {
              // oxc-parser (wasm) params is an array of identifiers/patterns
              const firstParam = expr.params?.[0];
              if (firstParam?.type === "Identifier") {
                // Treat the loop item as a store identifier (reactive via proxy, no .value)
                storeIds.add(firstParam.name);
                storeRootIds.add(firstParam.name);
              }
            }
          }
        }
      }
    },
  });

  visitor.visit(program);
  const allIds = new Set([...signalIds, ...storeIds]);
  return { signalIds, storeIds, stateIds, formIds, storeRootIds, allIds };
}

// bind:<name> -> the elements it is valid on.
const BIND_TARGETS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["value", new Set(["input", "textarea", "select"])],
  ["checked", new Set(["input"])],
]);

function isIntrinsicElementName(
  // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
  nameNode: any,
): boolean {
  return nameNode?.type === "JSXIdentifier" && /^[a-z]/.test(nameNode.name as string);
}

function memberRoot(node: MemberExpression): Expression {
  let current: Expression = node;
  while (current.type === "MemberExpression") {
    current = (current as MemberExpression).object as Expression;
  }
  return current;
}

function isMemberChain(node: Expression): boolean {
  let current: Expression = node;
  while (current.type === "MemberExpression") {
    current = (current as MemberExpression).object as Expression;
  }
  return current.type === "Identifier";
}

type BindSource = "pass" | "store-box" | null;

function classifyBindSource(node: Expression, ids: ReactiveIdentifiers): BindSource {
  if (node.type === "Identifier") {
    return ids.stateIds.has((node as IdentifierReference).name) ? "pass" : null;
  }
  if (node.type !== "MemberExpression" || !isMemberChain(node)) return null;
  const root = (memberRoot(node as MemberExpression) as IdentifierReference).name;
  if (ids.storeRootIds.has(root)) return "store-box";
  const m = node as MemberExpression;
  const trailingValue = !m.computed && (m.property as IdentifierName)?.name === "value";
  if (ids.formIds.has(root) && !trailingValue) return "pass";
  return null;
}

function lineAndColumn(source: string, offset: number): string {
  const before = source.slice(0, offset);
  const line = before.split("\n").length;
  return `${line}:${offset - before.lastIndexOf("\n")}`;
}

// bind:value= and bind:checked= are the only two way positions. A signal or a form
// field reaches h() as itself; a store member is usually a primitive, so it is
// wrapped in a get/set box that reads through the proxy and writes the member.
// Returns the expression starts Pass 3 must leave alone.
function rewriteBindDirectives(
  program: Program,
  ids: ReactiveIdentifiers,
  filename: string,
  source: string,
  s: MagicString,
): Set<number> {
  const handled = new Set<number>();
  function fail(at: number, message: string): never {
    throw new Error(`[Fast compiler] ${filename}:${lineAndColumn(source, at)}: ${message}`);
  }
  const visitor = new Visitor({
    // oxlint-disable-next-line typescript/no-explicit-any -- Visitor pattern
    JSXOpeningElement(node: any) {
      for (const attr of node.attributes ?? []) {
        if (attr.type !== "JSXAttribute" || attr.name?.type !== "JSXNamespacedName") continue;
        if (attr.name.namespace?.name !== "bind") continue;
        const name = attr.name.name?.name as string;
        const label = `bind:${name}`;
        const targets = BIND_TARGETS.get(name);
        if (targets === undefined) {
          fail(attr.start, `${label} is not a binding. Use bind:value or bind:checked.`);
        }
        if (!isIntrinsicElementName(node.name)) {
          fail(attr.start, `${label} works on elements only, not on a component.`);
        }
        const tag = node.name.name as string;
        if (!targets.has(tag)) {
          fail(attr.start, `${label} is not valid on <${tag}>.`);
        }
        const expr = attr.value?.type === "JSXExpressionContainer" ? attr.value.expression : null;
        const kind = expr === null ? null : classifyBindSource(expr as Expression, ids);
        if (kind === null) {
          fail(
            attr.start,
            `${label} needs something it can write to: a state() signal (${label}={name}), ` +
              `a form() field (${label}={f.name}) or a store() member (${label}={s.name}). ` +
              `For a one way read use ${name}={...}.`,
          );
        }
        handled.add(expr.start as number);
        if (kind === "store-box") {
          const text = source.slice(expr.start as number, expr.end as number);
          s.overwrite(
            expr.start as number,
            expr.end as number,
            `{ get value() { return ${text} }, set value(v) { ${text} = v } }`,
          );
        }
      }
    },
  });
  visitor.visit(program);
  return handled;
}

// Returns true if the expression contains a bare reactive identifier (one that
// does NOT already have .value appended). Skips over foo.value MemberExpressions
// to avoid matching the object of an already-correct access.
function containsReactiveIdentifier(node: Expression, ids: Set<string>): boolean {
  if (!ids.size) return false;

  switch (node.type) {
    case "Identifier":
      return ids.has((node as IdentifierReference).name);

    case "MemberExpression": {
      const m = node as MemberExpression;
      // foo.value — already a reactive read, don't recurse into object
      if (
        !m.computed &&
        m.property?.type === "Identifier" &&
        (m.property as IdentifierName).name === "value"
      ) {
        return false;
      }
      return containsReactiveIdentifier(m.object as Expression, ids);
    }

    case "BinaryExpression":
    case "LogicalExpression": {
      const b = node as BinaryExpression | LogicalExpression;
      return (
        containsReactiveIdentifier(b.left as Expression, ids) ||
        containsReactiveIdentifier(b.right as Expression, ids)
      );
    }

    case "ConditionalExpression": {
      const c = node as ConditionalExpression;
      return (
        containsReactiveIdentifier(c.test as Expression, ids) ||
        containsReactiveIdentifier(c.consequent as Expression, ids) ||
        containsReactiveIdentifier(c.alternate as Expression, ids)
      );
    }

    case "TemplateLiteral":
      return ((node as TemplateLiteral).expressions as Expression[]).some((e) =>
        containsReactiveIdentifier(e, ids),
      );

    case "CallExpression": {
      const call = node as CallExpression;
      // Recurse into the callee — covers {name.toUpperCase()} where name is
      // reactive (callee MemberExpression has name as its object) and into
      // all arguments — covers {fn(name)} where name is a reactive arg.
      return (
        containsReactiveIdentifier(call.callee, ids) ||
        // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
        (call.arguments as any[]).some(
          (a) => a.type !== "SpreadElement" && containsReactiveIdentifier(a, ids),
        )
      );
    }

    case "ArrayExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      return (node as any).elements.some(
        // oxlint-disable-next-line typescript/no-explicit-any -- AST nodes from oxc-parser
        (e: any) =>
          e && containsReactiveIdentifier(e.type === "SpreadElement" ? e.argument : e, ids),
      );
    }

    case "ObjectExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      return (node as any).properties.some((p: any) => {
        if (p.type === "SpreadElement") return containsReactiveIdentifier(p.argument, ids);
        if (p.type === "Property") {
          if (p.computed && containsReactiveIdentifier(p.key, ids)) return true;
          return containsReactiveIdentifier(p.value, ids);
        }
        return false;
      });
    }

    default:
      return false;
  }
}

// Returns true if the expression contains a member access on a store identifier.
// e.g. user.name, user.address.city where `user` is from store().
// Store property accesses are reactive via the proxy — they need compute() wrapping
// but do NOT need .value appended.
function containsStoreAccess(node: Expression, storeIds: Set<string>): boolean {
  if (!storeIds.size) return false;

  switch (node.type) {
    case "MemberExpression": {
      const m = node as MemberExpression;
      // Check if the root object is a store identifier
      return isRootedInStore(m, storeIds);
    }

    case "BinaryExpression":
    case "LogicalExpression": {
      const b = node as BinaryExpression | LogicalExpression;
      return (
        containsStoreAccess(b.left as Expression, storeIds) ||
        containsStoreAccess(b.right as Expression, storeIds)
      );
    }

    case "ConditionalExpression": {
      const c = node as ConditionalExpression;
      return (
        containsStoreAccess(c.test as Expression, storeIds) ||
        containsStoreAccess(c.consequent as Expression, storeIds) ||
        containsStoreAccess(c.alternate as Expression, storeIds)
      );
    }

    case "TemplateLiteral":
      return ((node as TemplateLiteral).expressions as Expression[]).some((e) =>
        containsStoreAccess(e, storeIds),
      );

    case "CallExpression": {
      const call = node as CallExpression;
      return (
        containsStoreAccess(call.callee, storeIds) ||
        // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
        (call.arguments as any[]).some(
          (a) => a.type !== "SpreadElement" && containsStoreAccess(a, storeIds),
        )
      );
    }

    case "ArrayExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      return (node as any).elements.some(
        // oxlint-disable-next-line typescript/no-explicit-any -- AST nodes from oxc-parser
        (e: any) => e && containsStoreAccess(e.type === "SpreadElement" ? e.argument : e, storeIds),
      );
    }

    case "ObjectExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      return (node as any).properties.some((p: any) => {
        if (p.type === "SpreadElement") return containsStoreAccess(p.argument, storeIds);
        if (p.type === "Property") {
          if (p.computed && containsStoreAccess(p.key, storeIds)) return true;
          return containsStoreAccess(p.value, storeIds);
        }
        return false;
      });
    }

    default:
      return false;
  }
}

// Walk the MemberExpression chain to the root identifier and check if it is a store.
function isRootedInStore(node: MemberExpression, storeIds: Set<string>): boolean {
  let current: Expression = node.object as Expression;
  while (current.type === "MemberExpression") {
    current = (current as MemberExpression).object as Expression;
  }
  return current.type === "Identifier" && storeIds.has((current as IdentifierReference).name);
}

// Append .value to every bare reactive identifier found in the expression tree,
// skipping any that are already the object of a foo.value MemberExpression.
function rewriteReactiveIdentifiers(node: Expression, ids: Set<string>, s: MagicString): void {
  if (!ids.size) return;

  switch (node.type) {
    case "Identifier": {
      if (ids.has((node as IdentifierReference).name)) {
        // Special case: if this identifier is a shorthand property in an object,
        // we must expand it to `key: value.value` to avoid invalid JS `{ key.value }`.
        // We detect this by checking if the parent is a Property and it's shorthand.
        // NOTE: We don't have parent pointers here easily, so we handle it in ObjectExpression instead.
        s.appendRight(node.end, ".value");
      }
      break;
    }

    case "MemberExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      const m = node as any;
      // foo.value — already correct, stop recursing into the object to avoid
      // producing foo.value.value.
      if (!m.computed && m.property?.type === "Identifier" && m.property.name === "value") {
        return;
      }
      rewriteReactiveIdentifiers(m.object, ids, s);
      break;
    }

    case "BinaryExpression":
    case "LogicalExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      const b = node as any;
      rewriteReactiveIdentifiers(b.left, ids, s);
      rewriteReactiveIdentifiers(b.right, ids, s);
      break;
    }

    case "ConditionalExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      const c = node as any;
      rewriteReactiveIdentifiers(c.test, ids, s);
      rewriteReactiveIdentifiers(c.consequent, ids, s);
      rewriteReactiveIdentifiers(c.alternate, ids, s);
      break;
    }

    case "TemplateLiteral": {
      for (const expr of (node as TemplateLiteral).expressions as Expression[]) {
        rewriteReactiveIdentifiers(expr, ids, s);
      }
      break;
    }

    case "CallExpression": {
      // Don't rewrite inside an existing compute(() => ...) call
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      const call = node as any;
      if (call.callee?.type === "Identifier" && call.callee.name === "compute") return;
      // Recurse into the callee to handle {name.toUpperCase()} →
      // name.value.toUpperCase(). The MemberExpression handler inserts .value
      // before the method name by appending to the object identifier.
      rewriteReactiveIdentifiers(call.callee, ids, s);
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      for (const arg of call.arguments as any[]) {
        if (arg.type !== "SpreadElement") rewriteReactiveIdentifiers(arg, ids, s);
      }
      break;
    }

    case "ObjectExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      for (const prop of (node as any).properties) {
        if (prop.type === "SpreadElement") {
          rewriteReactiveIdentifiers(prop.argument, ids, s);
        } else if (prop.type === "Property") {
          if (prop.shorthand && prop.value.type === "Identifier" && ids.has(prop.value.name)) {
            // Expand shorthand: { color } -> { color: color.value }
            s.prependLeft(prop.value.start, `${prop.value.name}: `);
          }
          if (prop.computed) rewriteReactiveIdentifiers(prop.key, ids, s);
          rewriteReactiveIdentifiers(prop.value, ids, s);
        }
      }
      break;
    }

    case "ArrayExpression": {
      // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
      for (const el of (node as any).elements) {
        if (!el) continue;
        rewriteReactiveIdentifiers(el.type === "SpreadElement" ? el.argument : el, ids, s);
      }
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface TransformResult {
  /** Source with reactive JSX expressions wrapped in compute(() => ...) */
  code: string;
  /** True if at least one compute() wrap was added */
  hasComputeWraps: boolean;
  /** True if at least one event prop was routed to registerEvent / registerLifecycle */
  hasEventRouting: boolean;
}

// ---------------------------------------------------------------------------
// Task 5: event prop routing — lifecycle vs delegation differentiation
// ---------------------------------------------------------------------------

// Compile-time set of lifecycle event names (after "on" prefix is stripped and
// lowercased). Lifecycle events are routed to registerLifecycle(); all other
// onX props are routed to registerEvent() (delegation).
export const LIFECYCLE_EVENT_NAMES = new Set(["mount", "unmount", "render", "beforerender"]);

// Compile-time set of synthetic event names (after "on" prefix strip and
// lowercase). Synthetic events are routed to their specific registration
// functions (registerValueChange, registerClickOutside, etc.).
export const SYNTHETIC_EVENT_NAMES = new Map<string, string>([
  ["valuechange", "registerValueChange"],
  ["debouncedchange", "registerDebouncedChange"],
  ["debouncedclick", "registerDebouncedClick"],
  ["clickoutside", "registerClickOutside"],
  ["visible", "registerVisible"],
  ["hidden", "registerHidden"],
  ["resize", "registerResize"],
  ["focuswithin", "registerFocusWithin"],
  ["blurwithin", "registerBlurWithin"],
]);

// Inspect the characters immediately before a JSX element's start position to
// determine whether it is a direct JSX child (i.e., not already inside a
// {…} expression container). Direct JSX children require an extra {…} wrapper
// so the IIFE expression is valid JSX.
function isDirectJSXChild(nodeStart: number, source: string): boolean {
  let i = nodeStart - 1;
  while (i >= 0 && /\s/.test(source[i])) i--;
  if (i < 0) return false;
  // '>' means we follow a parent's opening tag or a previous sibling's closing tag.
  // '}' means we follow the end of a JSX expression container (e.g. {foo} or a comment).
  return source[i] === ">" || source[i] === "}";
}

// Extract event JSXAttributes from an opening element.
// Returns descriptors for every onX prop whose value is an expression.
// Supports modifier syntax: onDebouncedChange → eventType "debouncedchange"
function extractEventAttributes(
  // oxlint-disable-next-line typescript/no-explicit-any -- AST narrowing
  openingEl: any,
  source: string,
): Array<{
  start: number;
  end: number;
  lifecycle: boolean;
  synthetic: string | null; // registration function name, or null
  eventType: string;
  modifier: string | null; // e.g. onDebouncedChange
  valueIsArray: boolean;
  valueText: string;
  exprStart: number;
  exprEnd: number;
}> {
  const result = [];
  for (const attr of openingEl.attributes ?? []) {
    if (attr.type !== "JSXAttribute") continue;

    // Handle both regular names and namespaced names (modifier syntax).
    // oxc-parser represents onFoo:300 as a JSXNamespacedName with
    // namespace="onFoo" and name="300".
    // Note: Due to oxc-parser's strictness, numeric modifiers are pre-processed
    // from :300 to _300, turning them into JSXIdentifiers.
    let name = "";
    let modifier: string | null = null;

    if (attr.name?.type === "JSXNamespacedName") {
      // onDebouncedChange:300 → namespace = "onDebouncedChange", name = "300"
      name = attr.name.namespace?.name ?? "";
      modifier = attr.name.name?.name ?? null;
    } else {
      name = attr.name?.name ?? "";
      // Handle the pre-processed _300 modifier pattern in JSXIdentifiers.
      const match = name.match(/^(on[A-Z][a-zA-Z]*)_(\d+)$/);
      if (match) {
        name = match[1];
        modifier = match[2];
      }
    }

    if (!name.startsWith("on") || name.length <= 2) continue;
    // Only process expression-container values — skip booleans and strings.
    if (attr.value?.type !== "JSXExpressionContainer") continue;
    const expr = attr.value.expression;
    if (!expr || expr.type === "JSXEmptyExpression") continue;

    const eventType = name.slice(2).toLowerCase();
    result.push({
      start: attr.start as number,
      end: attr.end as number,
      lifecycle: LIFECYCLE_EVENT_NAMES.has(eventType),
      synthetic: SYNTHETIC_EVENT_NAMES.get(eventType) ?? null,
      eventType,
      modifier,
      // Array-syntax modifiers (onDebouncedChange={[fn, 500]}) encode a config
      // tuple, not a plain handler — they must be extracted so the register call
      // receives the array; h() can't attach an array as a listener.
      valueIsArray: expr.type === "ArrayExpression",
      valueText: source.slice(expr.start as number, expr.end as number),
      exprStart: expr.start as number,
      exprEnd: expr.end as number,
    });
  }
  return result;
}

// transform(filename, source) — source-to-source transform for TSX files.
//
// Three-pass approach:
//   Pass 1 — collect identifiers assigned from state() or compute() calls.
//   Pass 2 — route JSX event props to registerEvent() / registerLifecycle().
//             Each JSX element with onX props is wrapped in an IIFE that calls
//             the appropriate registration function on the returned element:
//               <div onMount={f} onClick={g}> becomes
//               ((__el) => (registerLifecycle(__el,"mount",f),
//                           registerEvent(__el,"click",g), __el))(h("div",…))
//   Pass 3 — visit JSXExpressionContainers and wrap reactive reads in compute().
//
//   Existing rules (.value access / JSX conditionals):
//     {signal.value}              → {compute(() => signal.value)}
//     {a.b.c.value + 1}          → {compute(() => a.b.c.value + 1)}
//     {visible && <El/>}         → {compute(() => visible && <El/>)}
//     {ok ? <A/> : <B/>}         → {compute(() => ok ? <A/> : <B/>)}
//
//   New rule (bare reactive identifiers):
//     const name = state("John")
//     {name}                      → {compute(() => name.value)}
//     {first + " " + last}        → {compute(() => first.value + " " + last.value)}
//
//   Unchanged:
//     {"static"} / {42}           — literal, not wrapped
//     {items.length}              — no .value, not reactive, not wrapped
//     {compute(() => ...)}        — already wrapped, skipped
//     {<Show/>}                   — control flow component, not wrapped
export interface TransformOptions {
  // Dev-only: inject reactivity-node names for Fast Studio's Reactivity Graph.
  // Never enabled for production builds (zero runtime cost there).
  devtools?: boolean;
  // Dev-only (PRD-46): emit a component id and a state signature per exported
  // component, so the dev client can find mounted instances and decide whether
  // a hot swap is safe. Never enabled for production builds.
  hmr?: boolean;
  // The app's root directory. Component ids and dev source tags name files
  // relative to it ("pages/page.tsx#Page"); a file outside it gets no tags.
  root?: string;
}

// ---------------------------------------------------------------------------
// PRD-46 — component ids and state signatures (dev only)
// ---------------------------------------------------------------------------

// A component is an exported function whose name is capitalised. That is the
// JSX convention and the only signal available without type information.
function isComponentName(name: string): boolean {
  return /^[A-Z]/.test(name);
}

const SIGNAL_CREATORS = new Set(["state", "store"]);

interface SignalSite {
  kind: string;
  name: string;
}

// Every state()/store() call inside a function body, wherever it sits.
// oxlint-disable-next-line typescript/no-explicit-any -- oxc AST nodes are untyped here
function countAllSignalCalls(node: any): number {
  let total = 0;
  const seen = new Set<unknown>();
  const walk = (n: unknown): void => {
    if (n === null || typeof n !== "object" || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) {
      for (const item of n) walk(item);
      return;
    }
    const rec = n as Record<string, unknown>;
    if (
      rec.type === "CallExpression" &&
      (rec.callee as { type?: string; name?: string } | undefined)?.type === "Identifier" &&
      SIGNAL_CREATORS.has((rec.callee as { name: string }).name)
    ) {
      total++;
    }
    for (const key of Object.keys(rec)) {
      if (key === "type" || key === "start" || key === "end") continue;
      walk(rec[key]);
    }
  };
  walk(node);
  return total;
}

// The state()/store() calls declared directly in the function's own body, in
// source order. Anything deeper is not positionally stable.
// oxlint-disable-next-line typescript/no-explicit-any -- oxc AST nodes are untyped here
function topLevelSignalSites(body: any): SignalSite[] {
  const sites: SignalSite[] = [];
  for (const stmt of (body?.body ?? []) as Record<string, unknown>[]) {
    if (stmt.type !== "VariableDeclaration") continue;
    for (const decl of (stmt.declarations ?? []) as Record<string, unknown>[]) {
      const id = decl.id as { type?: string; name?: string } | undefined;
      const init = decl.init as
        | { type?: string; callee?: { type?: string; name?: string } }
        | undefined;
      if (
        id?.type === "Identifier" &&
        init?.type === "CallExpression" &&
        init.callee?.type === "Identifier" &&
        SIGNAL_CREATORS.has(init.callee.name as string)
      ) {
        sites.push({ kind: init.callee.name as string, name: id.name as string });
      }
    }
  }
  return sites;
}

/**
 * Emits `Name.__fastId` and `Name.__fastSig` for each exported component.
 *
 * The signature names each top-level signal, so reordering two state() calls
 * changes it. A signature counting kinds alone would read "state,state" either
 * way, and the two values would quietly swap on the next edit.
 *
 * `__fastSig = null` means the component must never be swapped: a state() call
 * sits inside a branch, a loop or a nested function, so its creation order is
 * input-dependent and position carries no meaning.
 */
function emitHmrMetadata(
  components: ComponentDeclaration[],
  moduleId: string,
  s: MagicString,
): void {
  const lines: string[] = [];
  const names: string[] = [];

  for (const { name, fn } of components) {
    names.push(name);
    const top = topLevelSignalSites(fn.body);
    const all = countAllSignalCalls(fn.body);
    const signature = all === top.length ? top.map((x) => `${x.kind}:${x.name}`).join(",") : null;
    lines.push(`${name}.__fastId = ${JSON.stringify(`${moduleId}#${name}`)};`);
    lines.push(`${name}.__fastSig = ${signature === null ? "null" : JSON.stringify(signature)};`);
  }

  if (lines.length === 0) return;
  // The browser re-imports this module and can only reach what it exports. A
  // helper component declared beside the page is exactly the one a developer
  // edits, and without this it is invisible to the swap no matter how it is
  // tagged. Dev only: the flag is off for a production build.
  lines.push(`export const __fastComponents = { ${names.join(", ")} };`);
  s.append(`\n${lines.join("\n")}\n`);
}

type ComponentDeclaration = {
  name: string;
  // oxlint-disable-next-line typescript/no-explicit-any -- oxc AST nodes are untyped here
  fn: any;
};

// Every top-level declaration, exported or not. A page's helper components
// are usually module-local, they are what h() actually calls, and they are
// what a developer edits most; tagging only the exports left the registry
// empty for exactly those and every edit fell back to a reload.
function topLevelComponents(program: Program): ComponentDeclaration[] {
  const found: ComponentDeclaration[] = [];

  // oxlint-disable-next-line typescript/no-explicit-any -- oxc AST nodes are untyped here
  const consider = (name: string | undefined, fn: any): void => {
    if (name === undefined || !isComponentName(name) || fn?.body === undefined) return;
    found.push({ name, fn });
  };

  // oxlint-disable-next-line typescript/no-explicit-any -- oxc AST nodes are untyped here
  const considerDeclaration = (decl: any): void => {
    if (decl?.type === "FunctionDeclaration") {
      consider(decl.id?.name, decl);
      return;
    }
    if (decl?.type !== "VariableDeclaration") return;
    for (const d of (decl.declarations ?? []) as Record<string, unknown>[]) {
      const init = d.init as Record<string, unknown> | undefined;
      if (init?.type === "ArrowFunctionExpression" || init?.type === "FunctionExpression") {
        consider((d.id as { name?: string } | undefined)?.name, init);
      }
    }
  };

  for (const node of program.body as unknown as Record<string, unknown>[]) {
    if (node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration") {
      considerDeclaration(node.declaration);
    } else {
      considerDeclaration(node);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// PRD-85: dev source tags (dev only)
// ---------------------------------------------------------------------------

type ModuleIdentity = {
  moduleId: string;
  inApp: boolean;
};

// A file outside the root (a framework or package file) keeps its own name
// and gets no tags: nothing in the app maps a node back to it.
function resolveModuleId(filename: string, root: string | undefined): ModuleIdentity {
  if (root === undefined) return { moduleId: filename, inApp: true };
  const rel = relative(root, filename);
  if (rel.startsWith("..") || isAbsolute(rel)) return { moduleId: filename, inApp: false };
  return { moduleId: rel.split(sep).join("/"), inApp: true };
}

function lineLocator(source: string): (offset: number) => number {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return (offset: number): number => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if ((starts[mid] as number) <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
}

const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

type AstNode = Record<string, unknown>;

// Wrappers that change nothing about which element a value is.
const TRANSPARENT_TYPES = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
]);

function isHostElement(node: AstNode): boolean {
  const name = (node.openingElement as { name?: { type?: string; name?: string } } | undefined)
    ?.name;
  return name?.type === "JSXIdentifier" && /^[a-z]/.test(name.name ?? "");
}

function elementName(node: AstNode): string | undefined {
  const name = (node.openingElement as { name?: { type?: string; name?: string } } | undefined)
    ?.name;
  return name?.type === "JSXIdentifier" ? name.name : undefined;
}

// What a function hands back: its expression body, or each `return` argument
// outside nested functions.
function returnedExpressions(fn: AstNode): AstNode[] {
  const body = fn.body as AstNode | undefined;
  if (body == null) return [];
  if (body.type !== "BlockStatement") return [body];
  const found: AstNode[] = [];
  function visit(node: unknown): void {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const rec = node as AstNode;
    if (FUNCTION_TYPES.has(rec.type as string)) return;
    if (rec.type === "ReturnStatement") {
      if (rec.argument != null) found.push(rec.argument as AstNode);
      return;
    }
    for (const key of Object.keys(rec)) {
      if (key === "type" || key === "start" || key === "end") continue;
      visit(rec[key]);
    }
  }
  visit(body.body);
  return found;
}

// Adds the host elements an expression renders as its outermost DOM. A
// component element (<Show>, <For>, a wrapper) has no DOM of its own, so its
// children stand for it: the first child that reaches a host element, every
// <Match> of a <Switch>, and a `fallback` prop. A component defined in another
// file is opaque here; its own root carries its own id.
function collectRoots(node: unknown, roots: Set<AstNode>): void {
  if (node === null || typeof node !== "object") return;
  const rec = node as AstNode;
  const type = rec.type as string;
  if (TRANSPARENT_TYPES.has(type) || type === "JSXExpressionContainer") {
    collectRoots(rec.expression, roots);
    return;
  }
  if (type === "ConditionalExpression") {
    collectRoots(rec.consequent, roots);
    collectRoots(rec.alternate, roots);
    return;
  }
  if (type === "LogicalExpression") {
    collectRoots(rec.left, roots);
    collectRoots(rec.right, roots);
    return;
  }
  if (FUNCTION_TYPES.has(type)) {
    for (const value of returnedExpressions(rec)) collectRoots(value, roots);
    return;
  }
  if (type === "JSXFragment") {
    collectFirstRoots(rec.children, roots);
    return;
  }
  if (type !== "JSXElement") return;
  if (isHostElement(rec)) {
    roots.add(rec);
    return;
  }

  const attributes = ((rec.openingElement as AstNode).attributes ?? []) as AstNode[];
  for (const attribute of attributes) {
    if ((attribute.name as { name?: string } | undefined)?.name === "fallback") {
      collectRoots(attribute.value, roots);
    }
  }
  const children = (rec.children ?? []) as AstNode[];
  if (elementName(rec) === "Switch") {
    for (const child of children) collectRoots(child, roots);
  } else {
    collectFirstRoots(children, roots);
  }
}

function collectFirstRoots(children: unknown, roots: Set<AstNode>): void {
  for (const child of (children ?? []) as AstNode[]) {
    const found = new Set<AstNode>();
    collectRoots(child, found);
    if (found.size === 0) continue;
    for (const root of found) roots.add(root);
    return;
  }
}

/**
 * Adds `data-fast-src="<file>:<line>"` to every host element and
 * `data-fast-c="<id>"` to each component's instance roots.
 *
 * Roots are found from what the component returns, not from where JSX sits, so
 * a `const icon = <svg/>` in the body is not one, while the host elements under
 * a returned <Show>, <For> row or wrapper component are.
 */
function emitSourceTags(
  program: Program,
  source: string,
  moduleId: string,
  components: ComponentDeclaration[],
  s: MagicString,
): void {
  const lineOf = lineLocator(source);
  const rootOwners = new Map<AstNode, string>();
  for (const { name, fn } of components) {
    const roots = new Set<AstNode>();
    for (const value of returnedExpressions(fn)) collectRoots(value, roots);
    for (const root of roots) rootOwners.set(root, `${moduleId}#${name}`);
  }

  function walk(node: unknown): void {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const rec = node as AstNode;
    if (rec.type === "JSXElement" && isHostElement(rec)) {
      const name = (rec.openingElement as { name: { end: number } }).name;
      let attrs = ` data-fast-src="${moduleId}:${lineOf(rec.start as number)}"`;
      const owner = rootOwners.get(rec);
      if (owner !== undefined) attrs += ` data-fast-c="${owner}"`;
      s.appendLeft(name.end, attrs);
    }
    for (const key of Object.keys(rec)) {
      if (key === "type" || key === "start" || key === "end") continue;
      walk(rec[key]);
    }
  }

  walk(program.body);
}

export function transform(
  filename: string,
  source: string,
  options: TransformOptions = {},
): TransformResult {
  // Pre-process numeric modifiers: :300 -> _300.
  // oxc-parser (standard JSX) does not allow numeric modifiers after a colon.
  // Replacing with underscore keeps string length identical, so AST offsets
  // match the original 'source' used by MagicString.
  const preProcessed = source.replace(/:(\d+)(?=[=\s>])/g, "_$1");
  const { program, errors } = parseSync(filename, preProcessed, {
    sourceType: "module",
    lang: "tsx",
  });

  if (errors.length > 0) {
    const msg = errors.map((e) => e.message).join("; ");
    throw new Error(`Parse errors in ${filename}: ${msg}`);
  }

  // Pass 1 — discover reactive identifiers in this file
  const reactiveIdentifiers = collectReactiveIdentifiers(program);
  const { signalIds, storeIds } = reactiveIdentifiers;
  // Backwards compat alias: functions that only care about signal ids
  const reactiveIds = signalIds;

  const s = new MagicString(source);
  const bindDirectiveStarts = rewriteBindDirectives(
    program,
    reactiveIdentifiers,
    filename,
    source,
    s,
  );
  let hasComputeWraps = false;
  let hasEventRouting = false;
  let hasDevNames = false;

  // Pass 0 (dev-only) — devtools naming. Wrap each `const X = state|store|compute|
  // query(...)` init so the variable name is recorded immediately before the creator
  // runs: `const X = (__fastDevName("X"), creator(...))`. The comma operator guarantees
  // the name is set BEFORE the creator registers its node. Never emitted in production.
  const { moduleId, inApp } = resolveModuleId(filename, options.root);
  const components = options.devtools || options.hmr ? topLevelComponents(program) : [];
  const ownerOf = (offset: number): string | undefined => {
    const owner = components.find(({ fn }) => fn.start <= offset && offset < fn.end);
    return owner === undefined ? undefined : `${moduleId}#${owner.name}`;
  };

  if (options.devtools) {
    const REACTIVE_CREATORS = new Set(["state", "store", "compute", "query"]);
    const namingVisitor = new Visitor({
      VariableDeclarator(node: VariableDeclarator) {
        if (
          node.id?.type === "Identifier" &&
          node.init?.type === "CallExpression" &&
          (node.init as CallExpression).callee?.type === "Identifier"
        ) {
          const calleeName = ((node.init as CallExpression).callee as IdentifierReference).name;
          if (!REACTIVE_CREATORS.has(calleeName)) return;
          const varName = (node.id as BindingIdentifier).name;
          const init = node.init as CallExpression;
          // The owning component's id rides along, so a graph node can say
          // which component it belongs to.
          const owner = ownerOf(init.start as number);
          const args = [varName, ...(owner === undefined ? [] : [owner])]
            .map((arg) => JSON.stringify(arg))
            .join(", ");
          s.prependLeft(init.start as number, `(__fastDevName(${args}), `);
          s.appendRight(init.end as number, ")");
          hasDevNames = true;
        }
      },
    });
    namingVisitor.visit(program);
    if (inApp) emitSourceTags(program, source, moduleId, components, s);
  }

  // Pass 2 — event prop routing (Task 5)
  // Visit every JSX element; only events that carry a MODIFIER (e.g.
  // onDebouncedChange:300) are extracted into an IIFE that calls the synthetic
  // registration function with the modifier arg — h() can't recover the modifier
  // from a prop. Plain onX handlers are LEFT as props so h() handles them
  // uniformly: tagging data-fast-ev on SSR, collecting into the event map on
  // hydration, and attaching listeners on CSR. (Extracting plain events broke
  // hydration: the client's registerEvent attached to a throwaway element while
  // h collected nothing — see PRD-36 event-hydration investigation.)
  //
  // All onX handler expression ranges are recorded so Pass 3 never compute-wraps
  // a handler body (which would otherwise happen for e.g. () => count.value++).
  const eventHandlerExprStarts = new Set<number>();
  const eventVisitor = new Visitor({
    // oxlint-disable-next-line typescript/no-explicit-any -- Visitor pattern
    JSXElement(node: any) {
      const eventAttrs = extractEventAttributes(node.openingElement, source);
      if (eventAttrs.length === 0) return;

      for (const a of eventAttrs) eventHandlerExprStarts.add(a.exprStart);

      // Only modifier-carrying or array-config events need compile-time
      // extraction; plain function handlers stay as props for h() to wire.
      const toExtract = eventAttrs.filter((a) => a.modifier !== null || a.valueIsArray);
      if (toExtract.length === 0) return;

      // Build the registration call list.
      const calls = toExtract
        .map((a) => {
          if (a.lifecycle) {
            return `registerLifecycle(__el, "${a.eventType}", ${a.valueText})`;
          }
          if (a.synthetic) {
            // Synthetic events use their specific registration function.
            // If a modifier is present (e.g. delay for debounce), pass it as
            // an extra numeric argument.
            const args = [`__el`, a.valueText];
            if (a.modifier !== null) args.push(a.modifier);
            return `${a.synthetic}(${args.join(", ")})`;
          }
          return `registerEvent(__el, "${a.eventType}", ${a.valueText})`;
        })
        .join(", ");

      // Remove each extracted event attribute from the source (surrounding
      // whitespace is harmless and keeps positions stable for other edits).
      for (const attr of toExtract) {
        s.remove(attr.start, attr.end);
      }

      // Wrap the JSX element in an IIFE so the registration calls operate on
      // the concrete DOM node returned by h(). When the element appears as a
      // direct JSX child (i.e., not already inside a {…} expression container)
      // we add the outer braces to produce a valid JSX expression container.
      const directChild = isDirectJSXChild(node.start as number, source);
      const open = `${directChild ? "{" : ""}((__el) => (${calls}, __el))(`;
      const close = `)${directChild ? "}" : ""}`;

      s.prependLeft(node.start as number, open);
      s.appendRight(node.end as number, close);
      hasEventRouting = true;
    },
  });

  eventVisitor.visit(program);

  // Pass 2.5 — control-flow children thunking (<Show>, <Match>).
  // These components' children (and <Show fallback>) are wrapped in thunks so
  // they are built lazily as real DOM. This lets the components ADOPT their
  // server-rendered DOM during hydration and rebuild branches on demand
  // afterwards (PRD-32.5). <For> already takes a render-function child, and
  // {cond && <El/>} / ternaries go through compute(), so neither needs this.
  //
  // Children become a fragment thunk: BODY → {() => <>BODY</>}. The fragment's
  // own JSXExpressionContainers are still visited by Pass 3 (reactive text
  // inside a branch stays reactive). The <Show fallback> expression is recorded
  // so Pass 3 does NOT compute-wrap it — it must stay a renderable Node thunk.
  const thunkWrappedExprStarts = new Set<number>();
  const controlFlowVisitor = new Visitor({
    // oxlint-disable-next-line typescript/no-explicit-any -- Visitor pattern
    JSXElement(node: any) {
      const nameNode = node.openingElement?.name;
      if (nameNode?.type !== "JSXIdentifier") return;
      const tag = nameNode.name as string;
      if (tag !== "Show" && tag !== "Match") return;

      // Wrap the children region in a fragment thunk.
      if (node.closingElement) {
        s.prependLeft(node.openingElement.end as number, "{() => <>");
        s.appendRight(node.closingElement.start as number, "</>}");
      }

      // <Show fallback={EXPR}> → fallback={() => (EXPR)}
      if (tag === "Show") {
        for (const attr of node.openingElement.attributes ?? []) {
          if (
            attr.type === "JSXAttribute" &&
            attr.name?.type === "JSXIdentifier" &&
            attr.name.name === "fallback" &&
            attr.value?.type === "JSXExpressionContainer" &&
            attr.value.expression?.type !== "JSXEmptyExpression"
          ) {
            const expr = attr.value.expression;
            s.prependLeft(expr.start as number, "() => (");
            s.appendRight(expr.end as number, ")");
            thunkWrappedExprStarts.add(expr.start as number);
          }
        }
      }
    },
  });
  controlFlowVisitor.visit(program);

  // Pass 3 — transform JSX expression containers (reactive wrapping)
  const visitor = new Visitor({
    JSXExpressionContainer(node: JSXExpressionContainer) {
      const expr = node.expression;

      if (expr.type === "JSXEmptyExpression") return;
      // Event-handler attribute values (onClick={() => count.value++}) must NOT
      // be compute-wrapped — they are plain functions handled by h(), and their
      // bodies legitimately contain .value reads.
      if (eventHandlerExprStarts.has(expr.start as number)) return;
      // <Show fallback> thunks must stay renderable Node factories, not compute().
      if (thunkWrappedExprStarts.has(expr.start as number)) return;
      if (bindDirectiveStarts.has(expr.start as number)) return;
      if (isComputeCall(expr as Expression)) return;
      if (isStaticLiteral(expr as Expression)) return;

      const hasDotValue = containsValueAccess(expr as Expression);
      const hasCondLogic = containsConditionalOrLogical(expr as Expression);
      const hasBareReactive = containsReactiveIdentifier(expr as Expression, reactiveIds);
      const hasStoreAccess = containsStoreAccess(expr as Expression, storeIds);

      if (!hasDotValue && !hasCondLogic && !hasBareReactive && !hasStoreAccess) return;

      // Rewrite bare signal identifiers before wrapping — appends .value to
      // each occurrence that does not already have .value.
      // Store identifiers are NOT rewritten — they are reactive via proxy.
      if (hasBareReactive) {
        rewriteReactiveIdentifiers(expr as Expression, reactiveIds, s);
      }

      const needsParens = expr.type === "ObjectExpression";
      s.prependLeft(expr.start, `compute(() => ${needsParens ? "(" : ""}`);
      s.appendRight(expr.end, `${needsParens ? ")" : ""})`);
      hasComputeWraps = true;
    },
  });

  visitor.visit(program);

  // Guard: if the user named a variable 'compute', the generated compute(() => ...)
  // calls would invoke their reactive value as a function, crashing silently.
  // Fail loudly at compile time so the mistake is immediately visible.
  if (signalIds.has("compute") || storeIds.has("compute")) {
    throw new Error(
      `[Fast compiler] ${filename}: A variable named 'compute' shadows the built-in compute() function. ` +
        "Rename the variable — e.g. use 'computedValue', 'derived', or any other name.",
    );
  }

  // Auto-inject 'import { compute, registerEvent, ... } from "@fast/core"' when the
  // compiler added wraps and the import is not already present in the source.
  if (hasComputeWraps || hasEventRouting || hasDevNames) {
    const symbols = [];
    if (hasComputeWraps) symbols.push("compute");
    if (hasDevNames) symbols.push("__fastDevName");
    if (hasEventRouting) {
      symbols.push("registerEvent", "registerLifecycle");
      // Also inject used synthetic event functions. Materialize the patched
      // source once: s.toString() rebuilds the whole rope, and calling it per
      // name walked the entire file ten times over.
      const patched = s.toString();
      for (const fnName of SYNTHETIC_EVENT_NAMES.values()) {
        if (patched.includes(`${fnName}(`)) {
          symbols.push(fnName);
        }
      }
    }

    // Filter out symbols already imported from @fast/core
    const existingImportMatch = source.match(/import\s*{([\s\S]*?)}\s*from\s*['"]@fast\/core['"]/);
    let symbolsToInject = symbols;

    if (existingImportMatch) {
      const existingSymbols = existingImportMatch[1].split(",").map((sym) => sym.trim());
      symbolsToInject = symbols.filter((sym) => !existingSymbols.includes(sym));

      if (symbolsToInject.length > 0) {
        // Append to existing import
        const lastSymbolIndex =
          (existingImportMatch.index ?? 0) + existingImportMatch[0].indexOf("}");
        s.appendLeft(lastSymbolIndex, `, ${symbolsToInject.join(", ")}`);
      }
    } else {
      // Create new import
      s.prepend(`import { ${symbolsToInject.join(", ")} } from "@fast/core";\n`);
    }
  }

  // Dev-only (PRD-46): append component ids and state signatures. Additive by
  // construction, so the emitted code is byte-identical when the flag is off.
  if (options.hmr) emitHmrMetadata(components, moduleId, s);

  return { code: s.toString(), hasComputeWraps, hasEventRouting };
}

// ---------------------------------------------------------------------------
// PRD-38: stripping handler exports from a client build
//
// When one file holds both a page and its handlers, the handlers' imports (a
// database, a session secret, an argon2 hash) follow the page into the browser
// bundle. This removes the handler exports on the way to the client.
//
// It is deliberately a span deletion rather than a rewrite: everything that is
// not a method export comes through byte-identical, so the page the browser
// runs is the page that was written. A removed span leaves its newlines behind,
// so every line keeps its number: dev SSR compiles the unstripped file, and a
// dev source tag (PRD-85) must name the same line on both sides. Stripping
// alone is not the safety boundary, though. The import statements a handler
// needed may still be present, which is why `*.server.ts` is separately
// stubbed: a missed strip then costs a stubbed module rather than a leaked
// driver.
// ---------------------------------------------------------------------------

/** The seven method names a route module may export. Uppercase by convention. */
const SERVER_EXPORT_NAMES = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export interface StripServerExportsResult {
  /** Source with method exports removed; identical when there were none. */
  code: string;
  /** Method names that were removed, in source order. */
  stripped: string[];
}

interface SpanNode {
  start: number;
  end: number;
  type: string;
}

// Newlines are whitespace wherever an export sits, so leaving them changes
// nothing a parser sees beyond the line numbers it reports.
function removeKeepingLines(s: MagicString, source: string, from: number, to: number): void {
  const newlines = source.slice(from, to).replace(/[^\n]/g, "");
  if (newlines === "") s.remove(from, to);
  else s.overwrite(from, to, newlines);
}

// A whole statement leaves an empty statement behind. Without it, the lines
// either side can join: `const a = 1` then a removed export then `(x)` reads
// as the call `1(x)`.
function removeStatementKeepingLines(
  s: MagicString,
  source: string,
  from: number,
  to: number,
): void {
  s.overwrite(from, to, `;${source.slice(from, to).replace(/[^\n]/g, "")}`);
}

/**
 * Removes `GET`/`POST`/... exports from a module, leaving all other code as-is.
 *
 * Handles every export form the codebase uses: `export const GET = ...`,
 * `export function GET`, `export async function GET`, `export { GET }`,
 * `export { handler as POST }` and `export { GET } from "./x"`. A statement
 * declaring several names loses only the handler declarators, so
 * `export const GET = ..., title = ...` keeps its title.
 */
export function stripServerExports(filename: string, source: string): StripServerExportsResult {
  const { program, errors } = parseSync(filename, source, {
    sourceType: "module",
    lang: "tsx",
  });
  if (errors.length > 0) {
    const msg = errors.map((e) => e.message).join("; ");
    throw new Error(`Parse errors in ${filename}: ${msg}`);
  }

  const s = new MagicString(source);
  const stripped: string[] = [];
  let changed = false;

  // oxlint-disable-next-line typescript/no-explicit-any -- oxc AST nodes are structurally typed
  for (const node of program.body as any[]) {
    if (node.type !== "ExportNamedDeclaration") continue;

    const declaration = node.declaration as
      | (SpanNode & {
          type: string;
          id?: { name?: string };
          // oxlint-disable-next-line typescript/no-explicit-any -- declarator list
          declarations?: any[];
        })
      | null;

    // export function GET() {} / export async function GET() {}
    if (declaration != null && declaration.type === "FunctionDeclaration") {
      const name = declaration.id?.name;
      if (name !== undefined && SERVER_EXPORT_NAMES.has(name)) {
        removeStatementKeepingLines(s, source, node.start, node.end);
        stripped.push(name);
        changed = true;
      }
      continue;
    }

    // export const/let/var GET = ...
    if (declaration != null && declaration.type === "VariableDeclaration") {
      const declarators = declaration.declarations ?? [];
      const serverOnes = declarators.filter(
        // oxlint-disable-next-line typescript/no-explicit-any -- declarator
        (d: any) => d.id?.type === "Identifier" && SERVER_EXPORT_NAMES.has(d.id.name as string),
      );
      if (serverOnes.length === 0) continue;

      if (serverOnes.length === declarators.length) {
        // Every name on this statement is a handler, so the statement goes.
        removeStatementKeepingLines(s, source, node.start, node.end);
      } else {
        // Mixed statement: drop only the handler declarators, along with the
        // comma that joined them, so `export const GET = ..., title = ...`
        // keeps its title and stays syntactically valid.
        for (const d of serverOnes) {
          const index = declarators.indexOf(d);
          const previous = declarators[index - 1];
          const from = previous === undefined ? d.start : (previous.end as number);
          const to =
            previous === undefined ? nextDeclaratorStart(source, d, declarators, index) : d.end;
          removeKeepingLines(s, source, from, to);
        }
      }
      // oxlint-disable-next-line typescript/no-explicit-any -- declarator
      for (const d of serverOnes) stripped.push((d as any).id.name as string);
      changed = true;
      continue;
    }

    // export { GET } / export { handler as POST } / export { GET } from "./x"
    // oxlint-disable-next-line typescript/no-explicit-any -- specifier list
    const specifiers = (node.specifiers ?? []) as any[];
    if (specifiers.length === 0) continue;

    const serverSpecs = specifiers.filter((spec) =>
      SERVER_EXPORT_NAMES.has((spec.exported?.name ?? spec.exported?.value) as string),
    );
    if (serverSpecs.length === 0) continue;

    if (serverSpecs.length === specifiers.length) {
      removeStatementKeepingLines(s, source, node.start, node.end);
    } else {
      for (const spec of serverSpecs) {
        const index = specifiers.indexOf(spec);
        const previous = specifiers[index - 1];
        const from = previous === undefined ? spec.start : (previous.end as number);
        const to =
          previous === undefined ? nextSpecifierStart(source, spec, specifiers, index) : spec.end;
        removeKeepingLines(s, source, from, to);
      }
    }
    for (const spec of serverSpecs) {
      stripped.push((spec.exported?.name ?? spec.exported?.value) as string);
    }
    changed = true;
  }

  return { code: changed ? s.toString() : source, stripped };
}

/**
 * End offset for removing the first item of a comma-separated list: the item
 * plus the comma that follows it, so the next item does not inherit a leading
 * comma.
 */
function spanThroughComma(source: string, itemEnd: number, nextStart: number): number {
  const between = source.slice(itemEnd, nextStart);
  const comma = between.indexOf(",");
  return comma === -1 ? itemEnd : itemEnd + comma + 1;
}

// oxlint-disable-next-line typescript/no-explicit-any -- declarator list
function nextDeclaratorStart(source: string, d: any, list: any[], index: number): number {
  const next = list[index + 1];
  return next === undefined
    ? d.end
    : spanThroughComma(source, d.end as number, next.start as number);
}

// oxlint-disable-next-line typescript/no-explicit-any -- specifier list
function nextSpecifierStart(source: string, spec: any, list: any[], index: number): number {
  const next = list[index + 1];
  return next === undefined
    ? spec.end
    : spanThroughComma(source, spec.end as number, next.start as number);
}
