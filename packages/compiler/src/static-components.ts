import { SIGNAL_FACTORIES, STORE_FACTORIES } from "./index";
import { parseSync } from "./oxc";
import { isFlowModuleSpecifier } from "./route-exports";

// PRD-166 task 1: which components never need their code in the browser.
//
// Every component in the app's local import graph is labelled `static` or `ships`, with the
// first reason it ships. This only classifies: nothing here changes output code. A wrong
// "ships" costs bytes and a wrong "static" breaks the page, so anything the analysis cannot
// prove ships.
//
// The caller supplies the import graph's files and a resolver, and may pass
// `ClassifyOptions.isEntryFile` to say which files' default exports the framework calls (route
// pages and layouts). The default guesses from the path; the build task (PRD-166 task 2) wires
// it to the real route set.
//
// Accepted gaps, all on the safe side or documented for the caller:
// - A mutated copy of a prop or module value (`const o = { ...props }; o.x = 1`) ships through
//   conservative over-shipping; a fresh container that holds a shared object is not tracked.
// - A non-literal `import(p)` target is not followed, so what it loads is not marked `lazy`.
// - A namespace import used as a value (`const m = ns`) is not followed past the alias.
// - A bare-identifier `for (x of moduleLet)` is not treated as a write to the module `let`.
// Aliases of outside state through a call or destructure, effects of imported modules that are
// not propagated to their importers, and non-constant default values are also not tracked.

/** Why a component ships. A stable vocabulary: later tasks and tooling match on these strings. */
export type ShipsReason =
  // A primitive or feature that is reactive or runs in the browser.
  | "state"
  | "store"
  | "compute"
  | "query"
  | "form"
  | "channel"
  | "live"
  | "searchParam"
  | "preference"
  | "flow"
  | "handler"
  | "lifecycle"
  | "ref"
  | "directive"
  | "show"
  | "for"
  | "switch"
  | "error-boundary"
  | "dynamic"
  | "lazy"
  | "inner-html"
  | "active-link"
  // Something the analysis cannot see through.
  | "dynamic-import"
  | "spread"
  | "variable-component"
  | "package-component"
  | "package-hook"
  | "package-value"
  | "framework-import"
  | "side-effect"
  | "mutable-module-state"
  | "async-component"
  | "children-misuse"
  | "throws"
  | "unresolved-identifier"
  | "unresolved-import"
  // A prop the markup reads that some call site does not pass as a constant.
  | "prop"
  // Inherited from something this component renders or reads.
  | "child-ships"
  | "reactive-expression"
  | "helper-ships";

export type ComponentReason = "pure" | ShipsReason;

export interface ComponentClassification {
  /** The file the component is declared in, as given in `files`. */
  file: string;
  /** The declared name, or `default` for an anonymous default export. */
  name: string;
  kind: "static" | "ships";
  /** `pure` for a static component, otherwise the first reason it ships. */
  reason: ComponentReason;
  /** A human sentence about the reason (the primitive, the child, the prop); null when static. */
  detail: string | null;
}

export interface SourceFile {
  file: string;
  source: string;
}

/**
 * What the caller's resolver says an import specifier is. `local` names a file of the app; a
 * `local` file that is not in `files` cannot be analysed and ships, except an asset (css, svg).
 */
export type ImportResolution =
  { kind: "local"; file: string } | { kind: "package" } | { kind: "unresolved" };

/**
 * Resolves `specifier` as imported from `fromFile`: relative imports, aliases and tsconfig
 * `paths` belong to the caller, who already has them (the compiler cannot import from the cli).
 */
export type ImportResolver = (specifier: string, fromFile: string) => ImportResolution;

// ---------------------------------------------------------------------------
// Vocabulary tables
// ---------------------------------------------------------------------------

type AstNode = { type: string; start: number; end: number } & Record<string, unknown>;

// Names that are reactive or browser-only when called (or, from @fast, when referenced at all).
// Built on first use: this module and index.ts import each other, so the factory sets are not
// defined yet while modules evaluate.
let reactiveNames: ReadonlyMap<string, ShipsReason> | null = null;

function reactiveReasonOf(name: string): ShipsReason | undefined {
  if (reactiveNames === null) {
    const names = new Map<string, ShipsReason>();
    for (const factory of [...SIGNAL_FACTORIES, ...STORE_FACTORIES]) {
      names.set(
        factory,
        factory === "searchParam.array" ? "searchParam" : (factory as ShipsReason),
      );
    }
    names.set("preference", "preference");
    names.set("lazy", "lazy");
    for (const hook of ["onMount", "onUnmount", "onCleanup"]) names.set(hook, "lifecycle");
    reactiveNames = names;
  }
  return reactiveNames.get(name);
}

// Framework components that run in the browser, by the reason they force.
const FRAMEWORK_COMPONENTS: ReadonlyMap<string, ShipsReason> = new Map([
  ["Show", "show"],
  ["For", "for"],
  ["Switch", "switch"],
  ["Match", "switch"],
  ["ErrorBoundary", "error-boundary"],
  ["Dynamic", "dynamic"],
  ["Lazy", "lazy"],
  ["ActiveLink", "active-link"],
  ["Form", "form"],
]);

// What a component may take from @fast without needing the browser. Everything else from a
// @fast package ships: it is reactive (url, navigate, routes...) or mounts something.
const PURE_FRAMEWORK_NAMES: ReadonlySet<string> = new Set([
  "Fragment",
  "trustedHtml",
  "sanitizeHtml",
]);

// An `on*` attribute with an expression value is an event, in any case: the compiler treats
// `onclick` as it treats `onClick`. These are the lifecycle ones, by lowercase event name.
const LIFECYCLE_EVENTS: ReadonlySet<string> = new Set([
  "mount",
  "unmount",
  "render",
  "beforerender",
]);

// Packages known to be pure functions with no state: the only package values a component may
// use and stay static. Everything else (stores, signals, workspace packages) ships.
const PURE_PACKAGES: ReadonlySet<string> = new Set(["clsx", "classnames"]);

// Globals whose calls or writes reach outside the component.
const EFFECT_ROOTS: ReadonlySet<string> = new Set([
  "window",
  "document",
  "globalThis",
  "self",
  "localStorage",
  "sessionStorage",
  "navigator",
  "history",
  "location",
]);
const EFFECT_CALLS: ReadonlySet<string> = new Set([
  "setTimeout",
  "setInterval",
  "setImmediate",
  "clearTimeout",
  "clearInterval",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "requestIdleCallback",
  "queueMicrotask",
  "addEventListener",
  "removeEventListener",
  "fetch",
]);

// Browser-only constructors and the like: reaching one at all (bar a member read) ships.
const BROWSER_ONLY: ReadonlySet<string> = new Set([
  "WebSocket",
  "EventSource",
  "IntersectionObserver",
  "MutationObserver",
  "ResizeObserver",
  "XMLHttpRequest",
  "Worker",
  "BroadcastChannel",
  "Audio",
  "Image",
]);

// Names that are known without a declaration: the language's own and a few runtime ones.
const KNOWN_GLOBALS: ReadonlySet<string> = new Set([
  "undefined",
  "NaN",
  "Infinity",
  "Math",
  "JSON",
  "Object",
  "Array",
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
  "Date",
  "RegExp",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Promise",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "Intl",
  "Reflect",
  "Proxy",
  "parseInt",
  "parseFloat",
  "isNaN",
  "isFinite",
  "encodeURIComponent",
  "decodeURIComponent",
  "encodeURI",
  "decodeURI",
  "console",
  "process",
  "structuredClone",
  "URL",
  "URLSearchParams",
  "TextEncoder",
  "TextDecoder",
  "AbortController",
  "Response",
  "Request",
  "Headers",
  "FormData",
  "Blob",
  "File",
  "ArrayBuffer",
  "Uint8Array",
]);

// Methods that change the object they are called on.
const MUTATORS: ReadonlySet<string> = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
  "add",
  "delete",
  "clear",
  "set",
  "append",
  "prepend",
  "remove",
]);
const MUTATING_STATICS: ReadonlySet<string> = new Set([
  "Object.assign",
  "Object.defineProperty",
  "Object.defineProperties",
  "Object.setPrototypeOf",
  "Reflect.set",
  "Reflect.defineProperty",
  "Reflect.deleteProperty",
  "Reflect.setPrototypeOf",
]);

// Calls that run at module load and do nothing outside their result: pure namespaces, a few
// conversions and non-mutating methods. Anything else a module calls when it loads is an effect.
const PURE_NAMESPACES: ReadonlySet<string> = new Set(["Math", "JSON", "Number", "String", "Intl"]);
const PURE_STATICS: ReadonlySet<string> = new Set([
  "Array.from",
  "Array.of",
  "Array.isArray",
  "Object.keys",
  "Object.values",
  "Object.entries",
  "Object.fromEntries",
  "Object.freeze",
  "Object.isFrozen",
  "Object.getOwnPropertyNames",
  "Symbol.for",
  "Date.now",
  "Promise.resolve",
]);
const PURE_FUNCTIONS: ReadonlySet<string> = new Set([
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
  "parseInt",
  "parseFloat",
  "isNaN",
  "isFinite",
  "encodeURIComponent",
  "decodeURIComponent",
  "encodeURI",
  "decodeURI",
]);
const PURE_CONSTRUCTORS: ReadonlySet<string> = new Set([
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "RegExp",
  "Date",
  "URL",
  "URLSearchParams",
  "Error",
  "TypeError",
  "RangeError",
  "Array",
  "Object",
]);
const PURE_METHODS: ReadonlySet<string> = new Set([
  "map",
  "filter",
  "join",
  "concat",
  "slice",
  "split",
  "replace",
  "replaceAll",
  "includes",
  "indexOf",
  "toString",
  "toFixed",
  "toLowerCase",
  "toUpperCase",
  "trim",
  "trimStart",
  "trimEnd",
  "padStart",
  "padEnd",
  "repeat",
  "flat",
  "flatMap",
  "reduce",
  "find",
  "findIndex",
  "some",
  "every",
  "keys",
  "values",
  "entries",
  "at",
  "startsWith",
  "endsWith",
  "get",
  "has",
  "toSorted",
  "toReversed",
]);

const EFFECT_NAMES: ReadonlySet<string> = new Set([
  ...EFFECT_ROOTS,
  ...EFFECT_CALLS,
  ...BROWSER_ONLY,
]);

// Imports that bring no code: a stylesheet or an asset.
const ASSET_SPECIFIER =
  /\.(?:css|scss|sass|less|styl|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|json|txt)(?:\?.*)?$/i;

// A JSX namespace that is plain markup (svg), not a Fast directive such as `bind:`.
const MARKUP_NAMESPACES: ReadonlySet<string> = new Set(["xlink", "xml", "xmlns"]);

const CODE_EXTENSION = /\.(?:[cm]?[jt]sx?|mdx?|flow|svelte|vue)$/;

const FRAMEWORK_PACKAGE = /^@fast\//;

// Reasons that mean "reactive", for naming a dependency a reactive expression.
const REACTIVE_ROOTS: ReadonlySet<ShipsReason> = new Set([
  "state",
  "store",
  "compute",
  "query",
  "form",
  "flow",
  "channel",
  "live",
  "searchParam",
  "preference",
]);

const TYPE_WRAPPERS: ReadonlySet<string> = new Set([
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
]);

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

interface ImportBinding {
  kind: "named" | "default" | "namespace";
  imported: string;
  specifier: string;
}

type ExportTarget =
  { kind: "local"; name: string } | { kind: "reexport"; specifier: string; imported: string };

interface FileInfo {
  file: string;
  imports: Map<string, ImportBinding>;
  symbols: Map<string, Sym>;
  exports: Map<string, ExportTarget>;
  stars: string[];
  // Why importing this file already does something: a side-effect import or a module-level
  // statement. Every symbol in the file ships for it.
  sideEffect: string | null;
  // Module-level `let`/`var` names, and every name assigned anywhere in the file.
  mutable: Set<string>;
  assigned: Set<string>;
  // Specifiers of every `import("...")` in the file.
  lazy: string[];
  // Specifiers of every static import, side-effect imports included.
  imported: string[];
}

type PropValue =
  { kind: "const" } | { kind: "forward"; from: Sym; prop: string } | { kind: "unknown" };

interface CallSite {
  target: Sym;
  props: Map<string, PropValue>;
  spreadUnknown: boolean;
}

type Finding =
  | { kind: "ship"; at: number; reason: ShipsReason; detail: string }
  | { kind: "dep"; at: number; target: Sym; via: "child" | "helper" }
  | { kind: "prop"; at: number; prop: string };

interface Sym {
  file: string;
  name: string;
  isComponent: boolean;
  // What to scan: the function when there is one, otherwise the declaration's value.
  root: AstNode;
  fn: AstNode | null;
  findings: Finding[];
  escaped: boolean;
  // A route page or layout: the framework calls it, so its props are never known.
  entry: boolean;
  // Importing its file does something. Only the reason of last resort: a symbol's own reason, or
  // one it inherits, says more.
  fileEffect: string | null;
  // Set once the symbol is known to ship; `rootReason` is the cause at the end of the chain.
  reason: ShipsReason | null;
  rootReason: ShipsReason | null;
  detail: string | null;
}

interface PropShape {
  // local binding name -> the prop it holds, or "*" for a rest object
  locals: Map<string, string>;
  // the whole-props parameter, `props` in `function C(props)`
  propsName: string | null;
  // a parameter shape the analysis cannot read: every prop may be read
  unknownShape: boolean;
  // `const { a, b } = props` declarators in the body whose names were added to `locals`
  handled: Set<AstNode>;
}

// What one function declares: its parameters apart from the variables of its body.
interface Scope {
  params: Set<string>;
  vars: Set<string>;
  // The variables whose value the component made itself: a constant, or a `new` of a plain
  // built-in. A variable that holds anything else may be someone else's object.
  fresh: Set<string>;
}

type Binding =
  | { kind: "none" }
  | { kind: "sym"; sym: Sym }
  | { kind: "package"; imported: string; local: string; fast: boolean; specifier: string }
  | { kind: "flow" }
  | { kind: "asset" }
  | { kind: "unresolved"; detail: string };

interface World {
  files: Map<string, FileInfo>;
  resolver: ImportResolver;
  resolutions: Map<string, ImportResolution>;
  callSites: CallSite[];
}

interface ScanContext {
  world: World;
  info: FileInfo;
  sym: Sym;
  props: PropShape | null;
  // What each function the walk is inside declares, innermost last.
  scopes: Scope[];
  // Every place the component's `children` is used.
  childrenUses: { at: number; once: boolean }[];
}

// ---------------------------------------------------------------------------
// AST helpers
// ---------------------------------------------------------------------------

function isNode(value: unknown): value is AstNode {
  return typeof value === "object" && value !== null && typeof (value as AstNode).type === "string";
}

function nodeAt(node: AstNode, key: string): AstNode | null {
  const value = node[key];
  return isNode(value) ? value : null;
}

function nodesAt(node: AstNode, key: string): AstNode[] {
  const value = node[key];
  return Array.isArray(value) ? value.filter(isNode) : [];
}

function nameOf(node: AstNode | null): string {
  return typeof node?.name === "string" ? node.name : "";
}

function stringValue(node: AstNode | null): string | null {
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : null;
}

function unwrap(node: AstNode): AstNode {
  let current = node;
  while (current.type === "ParenthesizedExpression" || TYPE_WRAPPERS.has(current.type)) {
    const inner = nodeAt(current, "expression");
    if (inner === null) break;
    current = inner;
  }
  return current;
}

function isFunctionNode(node: AstNode | null): boolean {
  return (
    node !== null &&
    (node.type === "FunctionDeclaration" ||
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression")
  );
}

// A route file's GET and POST are capitalised handlers, not components.
const HTTP_METHODS: ReadonlySet<string> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

function isComponentName(name: string): boolean {
  return /^[A-Z]/.test(name) && !HTTP_METHODS.has(name);
}

// Identifiers a pattern binds, for `const { a, b: [c] } = ...` at module level.
function boundNames(pattern: AstNode | null, out: string[]): void {
  if (pattern === null) return;
  switch (pattern.type) {
    case "Identifier":
      out.push(nameOf(pattern));
      return;
    case "ObjectPattern":
      for (const property of nodesAt(pattern, "properties")) {
        boundNames(
          property.type === "RestElement"
            ? nodeAt(property, "argument")
            : nodeAt(property, "value"),
          out,
        );
      }
      return;
    case "ArrayPattern":
      for (const element of nodesAt(pattern, "elements")) boundNames(element, out);
      return;
    case "AssignmentPattern":
      boundNames(nodeAt(pattern, "left"), out);
      return;
    case "RestElement":
      boundNames(nodeAt(pattern, "argument"), out);
      return;
  }
}

// A value that is the same on every render of every call site.
function isConstant(node: AstNode | null): boolean {
  if (node === null) return true;
  const expr = unwrap(node);
  switch (expr.type) {
    case "Literal":
      return true;
    case "Identifier":
      return nameOf(expr) === "undefined" || nameOf(expr) === "NaN" || nameOf(expr) === "Infinity";
    case "TemplateLiteral":
      return nodesAt(expr, "expressions").every((part) => isConstant(part));
    case "UnaryExpression":
      return isConstant(nodeAt(expr, "argument"));
    case "BinaryExpression":
    case "LogicalExpression":
      return isConstant(nodeAt(expr, "left")) && isConstant(nodeAt(expr, "right"));
    case "ConditionalExpression":
      return (
        isConstant(nodeAt(expr, "test")) &&
        isConstant(nodeAt(expr, "consequent")) &&
        isConstant(nodeAt(expr, "alternate"))
      );
    case "ArrayExpression":
      return nodesAt(expr, "elements").every((element) => isConstant(element));
    case "ObjectExpression":
      return nodesAt(expr, "properties").every((property) => {
        if (property.type === "SpreadElement") return isConstant(nodeAt(property, "argument"));
        if (property.type !== "Property" || property.kind !== "init") return false;
        if (property.computed === true && !isConstant(nodeAt(property, "key"))) return false;
        return isConstant(nodeAt(property, "value"));
      });
    default:
      return false;
  }
}

function isConstantHtml(value: AstNode | null): boolean {
  if (value === null) return true;
  const expr = value.type === "JSXExpressionContainer" ? nodeAt(value, "expression") : value;
  if (expr === null) return true;
  if (isConstant(expr)) return true;
  const call = unwrap(expr);
  if (call.type !== "CallExpression") return false;
  const callee = nodeAt(call, "callee");
  return (
    callee?.type === "Identifier" &&
    (nameOf(callee) === "trustedHtml" || nameOf(callee) === "sanitizeHtml") &&
    nodesAt(call, "arguments").every((argument) => isConstant(argument))
  );
}

// `state` for state(...), `searchParam.array` for searchParam.array(...), "" otherwise.
function calleeName(callee: AstNode | null): string {
  if (callee === null) return "";
  if (callee.type === "Identifier") return nameOf(callee);
  if (callee.type !== "MemberExpression" || callee.computed === true) return "";
  const object = nodeAt(callee, "object");
  if (object?.type !== "Identifier") return "";
  return `${nameOf(object)}.${nameOf(nodeAt(callee, "property"))}`;
}

function isComponentTag(name: AstNode | null): boolean {
  if (name === null) return false;
  if (name.type === "JSXMemberExpression") return true;
  return name.type === "JSXIdentifier" && /^[A-Z_$]/.test(nameOf(name));
}

// ---------------------------------------------------------------------------
// Building the model
// ---------------------------------------------------------------------------

// Every node under `node`, in source order, without descending into type annotations.
function forEachNode(node: AstNode, visit: (node: AstNode) => void): void {
  if (node.type.startsWith("TS") && !TYPE_WRAPPERS.has(node.type)) return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "typeAnnotation" || key === "returnType" || key === "typeParameters") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) forEachNode(item, visit);
    } else if (isNode(value)) {
      forEachNode(value, visit);
    }
  }
}

// A value the component itself makes: a constant, a function, or a plain built-in `new`.
function isFreshValue(init: AstNode): boolean {
  const value = unwrap(init);
  if (value.type === "ArrowFunctionExpression" || value.type === "FunctionExpression") return true;
  if (value.type === "NewExpression") {
    const callee = nodeAt(value, "callee");
    return callee?.type === "Identifier" && PURE_CONSTRUCTORS.has(nameOf(callee));
  }
  return isConstant(value);
}

// What a function declares: parameters, and every var, let, const, function, class and catch
// binding in its body, blocks included, nested functions excluded. A name declared in any block
// counts for the whole function: that can only make a name look local, never miss one.
// `handled` are declarators whose names are really props (`const { a } = props`).
function declaredIn(fn: AstNode, handled: ReadonlySet<AstNode> = new Set()): Scope {
  const params: string[] = [];
  for (const param of nodesAt(fn, "params")) boundNames(param, params);
  const vars: string[] = [];
  const fresh: string[] = [];
  if (fn.type === "FunctionExpression") vars.push(nameOf(nodeAt(fn, "id")));
  // A `let` that is assigned again may end up holding an alias.
  const reassigned = new Set<string>();
  const body = nodeAt(fn, "body");
  if (body !== null) {
    forEachNode(body, (node) => {
      const names: string[] = [];
      if (node.type === "AssignmentExpression") boundNames(nodeAt(node, "left"), names);
      else if (node.type === "UpdateExpression") boundNames(nodeAt(node, "argument"), names);
      for (const name of names) reassigned.add(name);
    });
  }
  const collect = (node: AstNode): void => {
    if (node.type.startsWith("TS") && !TYPE_WRAPPERS.has(node.type)) return;
    switch (node.type) {
      case "VariableDeclarator": {
        if (handled.has(node)) break;
        const id = nodeAt(node, "id");
        boundNames(id, vars);
        const init = nodeAt(node, "init");
        if (id?.type === "Identifier" && init !== null && isFreshValue(init)) {
          if (!reassigned.has(nameOf(id))) fresh.push(nameOf(id));
        }
        break;
      }
      case "CatchClause":
        boundNames(nodeAt(node, "param"), vars);
        break;
      case "FunctionDeclaration":
      case "ClassDeclaration":
        vars.push(nameOf(nodeAt(node, "id")));
        return;
      case "FunctionExpression":
      case "ArrowFunctionExpression":
      case "ClassExpression":
        return;
    }
    for (const key of Object.keys(node)) {
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) if (isNode(item)) collect(item);
      } else if (isNode(value)) {
        collect(value);
      }
    }
  };
  if (body !== null) collect(body);
  return { params: new Set(params), vars: new Set(vars), fresh: new Set(fresh) };
}

// `window` in `window.a.b` and `document` in `document.querySelector(x).y`; null for anything else.
function leftmostName(node: AstNode | null): string | null {
  let current = node;
  while (current !== null) {
    if (current.type === "Identifier") return nameOf(current);
    if (current.type === "ChainExpression") current = nodeAt(current, "expression");
    else if (current.type === "MemberExpression") current = nodeAt(current, "object");
    else return null;
  }
  return null;
}

function langOf(file: string): "ts" | "tsx" | "js" | "jsx" {
  if (/\.[cm]?ts$/.test(file)) return "ts";
  if (/\.[cm]?js$/.test(file)) return "js";
  if (/\.jsx$/.test(file)) return "jsx";
  return "tsx";
}

function newSym(file: string, name: string, root: AstNode, isComponentCandidate: boolean): Sym {
  const fn = isFunctionNode(unwrap(root)) ? unwrap(root) : null;
  return {
    file,
    name,
    isComponent: isComponentCandidate && fn !== null,
    root,
    fn,
    findings: [],
    escaped: false,
    entry: false,
    fileEffect: null,
    reason: null,
    rootReason: null,
    detail: null,
  };
}

// Does this call do nothing but compute its result? Pure namespaces (Math, JSON), conversions,
// non-mutating methods and a pure package's own function are the only calls a module may make
// when it loads and still be left alone. A method is judged by its name, whoever owns it.
function isPureCall(node: AstNode, imports: ReadonlyMap<string, ImportBinding>): boolean {
  const callee = nodeAt(node, "callee");
  if (callee === null) return false;
  const target = unwrap(callee);
  if (node.type === "NewExpression") {
    return target.type === "Identifier" && PURE_CONSTRUCTORS.has(nameOf(target));
  }
  if (target.type === "Identifier") {
    const name = nameOf(target);
    const imported = imports.get(name);
    if (imported !== undefined) return PURE_PACKAGES.has(imported.specifier);
    return PURE_FUNCTIONS.has(name);
  }
  if (target.type !== "MemberExpression" || target.computed === true) return false;
  const method = nameOf(nodeAt(target, "property"));
  const object = nodeAt(target, "object");
  const owner = object?.type === "Identifier" ? nameOf(object) : "";
  if (PURE_NAMESPACES.has(owner) || PURE_STATICS.has(`${owner}.${method}`)) return true;
  return PURE_METHODS.has(method);
}

// What running `node` as the module loads does beyond making values, or null. Function bodies
// do not run; a class's static blocks and static fields do.
function loadEffect(node: AstNode, imports: ReadonlyMap<string, ImportBinding>): string | null {
  switch (node.type) {
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return null;
    case "ImportExpression":
      return "runs import() when the module loads";
    case "AwaitExpression":
      return "awaits at the top level";
    case "TaggedTemplateExpression":
      return "calls a template tag when the module loads";
    case "CallExpression":
    case "NewExpression":
      if (!isPureCall(node, imports)) return "calls code when the module loads";
      break;
    case "ClassDeclaration":
    case "ClassExpression": {
      const parent = nodeAt(node, "superClass");
      const inherited = parent === null ? null : loadEffect(parent, imports);
      if (inherited !== null) return inherited;
      const body = nodeAt(node, "body");
      for (const member of body === null ? [] : nodesAt(body, "body")) {
        if (member.type === "StaticBlock") return "runs a static block when the module loads";
        if (member.type !== "PropertyDefinition" || member.static !== true) continue;
        const value = nodeAt(member, "value");
        const found = value === null ? null : loadEffect(value, imports);
        if (found !== null) return found;
      }
      return null;
    }
  }
  for (const key of Object.keys(node)) {
    if (key === "typeAnnotation" || key === "returnType" || key === "typeParameters") continue;
    const value = node[key];
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (!isNode(child) || (child.type.startsWith("TS") && !TYPE_WRAPPERS.has(child.type)))
        continue;
      const found = loadEffect(child, imports);
      if (found !== null) return found;
    }
  }
  return null;
}

// A module-level declaration or default export, with the export wrapper taken off.
function loadEffectOfStatement(
  node: AstNode,
  imports: ReadonlyMap<string, ImportBinding>,
): string | null {
  if (node.type === "ExportNamedDeclaration" || node.type === "ExportDefaultDeclaration") {
    const declaration = nodeAt(node, "declaration");
    return declaration === null ? null : loadEffectOfStatement(declaration, imports);
  }
  if (node.type === "VariableDeclaration") {
    for (const declarator of nodesAt(node, "declarations")) {
      const init = nodeAt(declarator, "init");
      const found = init === null ? null : loadEffect(init, imports);
      if (found !== null) return found;
    }
    return null;
  }
  if (node.type === "ClassDeclaration") return loadEffect(node, imports);
  if (node.type === "FunctionDeclaration" || node.type.startsWith("TS")) return null;
  if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration") return null;
  // An anonymous default export is an expression.
  return loadEffect(node, imports);
}

function buildFileInfo(source: SourceFile): FileInfo | null {
  let body: AstNode[];
  try {
    // The same rewrite the transform makes: oxc rejects `onDebouncedChange:300`. Same length.
    const code = source.source.replace(/:(\d+)(?=[=\s>])/g, "_$1");
    const parsed = parseSync(source.file, code, {
      sourceType: "module",
      lang: langOf(source.file),
    });
    if (parsed.errors.length > 0) return null;
    body = parsed.program.body as unknown as AstNode[];
  } catch {
    return null;
  }

  const info: FileInfo = {
    file: source.file,
    imports: new Map(),
    symbols: new Map(),
    exports: new Map(),
    stars: [],
    sideEffect: null,
    mutable: new Set(),
    assigned: new Set(),
    lazy: [],
    imported: [],
  };

  const addDeclaration = (declaration: AstNode | null, exported: boolean): void => {
    if (declaration === null) return;
    if (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") {
      const name = nameOf(nodeAt(declaration, "id"));
      if (name === "") return;
      const isFn = declaration.type === "FunctionDeclaration";
      info.symbols.set(name, newSym(info.file, name, declaration, isFn && isComponentName(name)));
      if (exported) info.exports.set(name, { kind: "local", name });
      return;
    }
    if (declaration.type !== "VariableDeclaration") return;
    for (const declarator of nodesAt(declaration, "declarations")) {
      const names: string[] = [];
      boundNames(nodeAt(declarator, "id"), names);
      if (declaration.kind !== "const") for (const name of names) info.mutable.add(name);
      const init = nodeAt(declarator, "init");
      if (init === null) continue;
      for (const name of names) {
        info.symbols.set(name, newSym(info.file, name, init, isComponentName(name)));
        if (exported) info.exports.set(name, { kind: "local", name });
      }
    }
  };

  for (const node of body) {
    switch (node.type) {
      case "ImportDeclaration": {
        if (node.importKind === "type") break;
        const specifier = stringValue(nodeAt(node, "source")) ?? "";
        info.imported.push(specifier);
        if (nodesAt(node, "specifiers").length === 0 && !ASSET_SPECIFIER.test(specifier)) {
          info.sideEffect ??= `imports "${specifier}" for its side effects`;
        }
        for (const item of nodesAt(node, "specifiers")) {
          if (item.importKind === "type") continue;
          const local = nameOf(nodeAt(item, "local"));
          if (item.type === "ImportNamespaceSpecifier") {
            info.imports.set(local, { kind: "namespace", imported: "*", specifier });
          } else if (item.type === "ImportDefaultSpecifier") {
            info.imports.set(local, { kind: "default", imported: "default", specifier });
          } else {
            const imported = nodeAt(item, "imported");
            const importedName =
              imported?.type === "Literal" ? stringValue(imported) : nameOf(imported);
            info.imports.set(local, {
              kind: "named",
              imported: importedName ?? local,
              specifier,
            });
          }
        }
        break;
      }
      case "ExportNamedDeclaration": {
        if (node.exportKind === "type") break;
        const declaration = nodeAt(node, "declaration");
        if (declaration !== null) {
          addDeclaration(declaration, true);
          break;
        }
        const from = stringValue(nodeAt(node, "source"));
        for (const item of nodesAt(node, "specifiers")) {
          if (item.exportKind === "type") continue;
          const local = nameOf(nodeAt(item, "local")) || (stringValue(nodeAt(item, "local")) ?? "");
          const exported =
            nameOf(nodeAt(item, "exported")) || (stringValue(nodeAt(item, "exported")) ?? "");
          info.exports.set(
            exported,
            from === null
              ? { kind: "local", name: local }
              : { kind: "reexport", specifier: from, imported: local },
          );
        }
        break;
      }
      case "ExportAllDeclaration": {
        const from = stringValue(nodeAt(node, "source"));
        if (from !== null && node.exported === null) info.stars.push(from);
        break;
      }
      case "ExportDefaultDeclaration": {
        const declaration = nodeAt(node, "declaration");
        if (declaration === null) break;
        const name = nameOf(nodeAt(declaration, "id"));
        const isDeclaration =
          declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration";
        if (isDeclaration && name !== "") {
          addDeclaration(declaration, false);
          info.exports.set("default", { kind: "local", name });
        } else if (declaration.type === "Identifier") {
          info.exports.set("default", { kind: "local", name: nameOf(declaration) });
        } else {
          // Anonymous: a default function is a component whatever it is called.
          const sym = newSym(info.file, "default", declaration, true);
          info.symbols.set("default", sym);
          info.exports.set("default", { kind: "local", name: "default" });
        }
        break;
      }
      case "ExpressionStatement":
        // A directive such as "use strict" runs nothing.
        if (typeof node.directive !== "string") {
          info.sideEffect ??= "runs a statement when the module loads";
        }
        break;
      case "IfStatement":
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "WhileStatement":
      case "DoWhileStatement":
      case "TryStatement":
      case "SwitchStatement":
      case "BlockStatement":
      case "ThrowStatement":
      case "LabeledStatement":
        info.sideEffect ??= "runs a statement when the module loads";
        break;
      default:
        addDeclaration(node, false);
    }
  }
  for (const node of body) {
    if (info.sideEffect !== null) break;
    info.sideEffect = loadEffectOfStatement(node, info.imports);
  }
  // Only a module-level `let` that something reassigns is mutable state.
  forEachNode({ type: "Program", start: 0, end: 0, body } as AstNode, (node) => {
    if (node.type === "AssignmentExpression") {
      const names: string[] = [];
      boundNames(nodeAt(node, "left"), names);
      for (const name of names) info.assigned.add(name);
    } else if (node.type === "UpdateExpression") {
      const argument = nodeAt(node, "argument");
      if (argument?.type === "Identifier") info.assigned.add(nameOf(argument));
    } else if (node.type === "ImportExpression") {
      const target = stringValue(nodeAt(node, "source"));
      if (target !== null) info.lazy.push(target);
    }
  });
  return info;
}

// ---------------------------------------------------------------------------
// Resolving names
// ---------------------------------------------------------------------------

function resolveSpecifier(world: World, fromFile: string, specifier: string): ImportResolution {
  const key = `${fromFile}\u0000${specifier}`;
  let found = world.resolutions.get(key);
  if (found === undefined) {
    found = world.resolver(specifier, fromFile);
    world.resolutions.set(key, found);
  }
  return found;
}

// The binding an export of `info` resolves to. `seen` ends a re-export loop.
function lookupExport(
  world: World,
  info: FileInfo,
  name: string,
  seen: Set<string>,
): Binding | null {
  const key = `${info.file}\u0000${name}`;
  if (seen.has(key)) return null;
  seen.add(key);
  const target = info.exports.get(name);
  if (target?.kind === "local") {
    const sym = info.symbols.get(target.name);
    if (sym !== undefined) return { kind: "sym", sym };
    // `export { Imported }` of a name that was imported rather than declared.
    const through = bindingOfName(world, info, target.name, null, seen);
    return through.kind === "none" ? null : through;
  }
  if (target?.kind === "reexport") {
    return resolveImported(world, info, target.specifier, target.imported, target.imported, seen);
  }
  if (name === "default") return null;
  for (const specifier of info.stars) {
    const resolution = resolveSpecifier(world, info.file, specifier);
    if (resolution.kind !== "local") continue;
    const next = world.files.get(resolution.file);
    if (next === undefined) continue;
    const found = lookupExport(world, next, name, seen);
    if (found !== null) return found;
  }
  return null;
}

function resolveImported(
  world: World,
  from: FileInfo,
  specifier: string,
  imported: string,
  local: string,
  seen: Set<string>,
): Binding {
  if (isFlowModuleSpecifier(specifier)) return { kind: "flow" };
  const resolution = resolveSpecifier(world, from.file, specifier);
  if (resolution.kind === "package") {
    return { kind: "package", imported, local, fast: FRAMEWORK_PACKAGE.test(specifier), specifier };
  }
  if (resolution.kind === "unresolved") {
    return { kind: "unresolved", detail: `"${specifier}" cannot be resolved` };
  }
  const target = world.files.get(resolution.file);
  if (target === undefined) {
    // An extension that is not code (css, svg, png) is inert; a bare path is a missing file.
    const isAsset = /\.\w+$/.test(resolution.file) && !CODE_EXTENSION.test(resolution.file);
    if (isAsset) return { kind: "asset" };
    return { kind: "unresolved", detail: `"${specifier}" is not in the app's import graph` };
  }
  const found = lookupExport(world, target, imported, seen);
  return found ?? { kind: "unresolved", detail: `"${specifier}" has no export "${imported}"` };
}

/** What `name` means inside `info`: a local symbol, an import, or nothing bound at module level. */
function bindingOfName(
  world: World,
  info: FileInfo,
  name: string,
  member: string | null,
  seen: Set<string> = new Set(),
): Binding {
  const imported = info.imports.get(name);
  if (imported === undefined) {
    const sym = info.symbols.get(name);
    return sym === undefined ? { kind: "none" } : { kind: "sym", sym };
  }
  if (imported.kind === "namespace") {
    if (member === null) {
      if (isFlowModuleSpecifier(imported.specifier)) return { kind: "flow" };
      const resolution = resolveSpecifier(world, info.file, imported.specifier);
      if (resolution.kind === "package") {
        return {
          kind: "package",
          imported: "*",
          local: name,
          fast: FRAMEWORK_PACKAGE.test(imported.specifier),
          specifier: imported.specifier,
        };
      }
      return { kind: "unresolved", detail: `namespace "${name}" is used as a value` };
    }
    return resolveImported(world, info, imported.specifier, member, member, seen);
  }
  return resolveImported(world, info, imported.specifier, imported.imported, name, seen);
}

// ---------------------------------------------------------------------------
// Scanning one symbol
// ---------------------------------------------------------------------------

function propShapeOf(fn: AstNode): PropShape {
  const shape: PropShape = {
    locals: new Map(),
    propsName: null,
    unknownShape: false,
    handled: new Set(),
  };
  let param: AstNode | null = nodesAt(fn, "params")[0] ?? null;
  if (param === null) return shape;
  if (param.type === "AssignmentPattern") param = nodeAt(param, "left");
  if (param?.type === "Identifier") {
    shape.propsName = nameOf(param);
    readBodyDestructures(fn, shape);
    return shape;
  }
  if (param?.type !== "ObjectPattern") {
    shape.unknownShape = true;
    return shape;
  }
  for (const property of nodesAt(param, "properties")) {
    if (property.type === "RestElement") {
      const names: string[] = [];
      boundNames(property, names);
      for (const name of names) shape.locals.set(name, "*");
      continue;
    }
    const key = nodeAt(property, "key");
    const propName =
      property.computed === true
        ? null
        : key?.type === "Identifier"
          ? nameOf(key)
          : stringValue(key);
    if (propName === null) {
      shape.unknownShape = true;
      continue;
    }
    const names: string[] = [];
    boundNames(nodeAt(property, "value"), names);
    for (const name of names) shape.locals.set(name, propName);
  }
  return shape;
}

// `const { title, children } = props` reads those props by name, like a destructured parameter.
// A pattern with a rest element or a computed key is left alone: it reads the whole object.
function readBodyDestructures(fn: AstNode, shape: PropShape): void {
  const body = nodeAt(fn, "body");
  if (body === null) return;
  forEachNode(body, (node) => {
    if (node.type !== "VariableDeclarator") return;
    const init = nodeAt(node, "init");
    const id = nodeAt(node, "id");
    if (init?.type !== "Identifier" || nameOf(init) !== shape.propsName) return;
    if (id?.type !== "ObjectPattern") return;
    const entries: [string, string][] = [];
    for (const property of nodesAt(id, "properties")) {
      const key = nodeAt(property, "key");
      const propName =
        property.type !== "Property" || property.computed === true
          ? null
          : key?.type === "Identifier"
            ? nameOf(key)
            : stringValue(key);
      if (propName === null) return;
      const names: string[] = [];
      boundNames(nodeAt(property, "value"), names);
      for (const name of names) entries.push([name, propName]);
    }
    for (const [name, propName] of entries) shape.locals.set(name, propName);
    shape.handled.add(node);
  });
}

function push(ctx: ScanContext, finding: Finding): void {
  ctx.sym.findings.push(finding);
}

function ship(ctx: ScanContext, at: number, reason: ShipsReason, detail: string): void {
  push(ctx, { kind: "ship", at, reason, detail });
}

// Is `stack[depth - 1]` a JSX attribute value of a component, holding exactly the expression?
function isForwardedAt(stack: readonly AstNode[], depth: number): boolean {
  const container = stack[depth - 1];
  const attribute = stack[depth - 2];
  const opening = stack[depth - 3];
  return (
    container?.type === "JSXExpressionContainer" &&
    attribute?.type === "JSXAttribute" &&
    opening?.type === "JSXOpeningElement" &&
    isComponentTag(nodeAt(opening, "name"))
  );
}

const LOOPS: ReadonlySet<string> = new Set([
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "WhileStatement",
  "DoWhileStatement",
]);

// Is the `children` at `stack[depth]` placed exactly where it was handed in: a bare {children}
// as a child of an element, or `children={children}` on a component, and not inside a callback
// or loop that would place it more than once? Whether it is used only once is checked apart.
function isPlacedOnce(stack: readonly AstNode[], start: number): boolean {
  // `props?.children` is the same placement with an optional chain around it.
  let depth = start;
  while (stack[depth - 1]?.type === "ChainExpression") depth -= 1;
  for (let index = 1; index < depth; index += 1) {
    const ancestor = stack[index] as AstNode;
    if (isFunctionNode(ancestor) || LOOPS.has(ancestor.type)) return false;
  }
  const container = stack[depth - 1];
  if (container?.type !== "JSXExpressionContainer") return false;
  const parent = stack[depth - 2];
  if (parent?.type === "JSXElement" || parent?.type === "JSXFragment") return true;
  const opening = stack[depth - 3];
  return (
    parent?.type === "JSXAttribute" &&
    nameOf(nodeAt(parent, "name")) === "children" &&
    opening?.type === "JSXOpeningElement" &&
    isComponentTag(nodeAt(opening, "name"))
  );
}

// Is `name`, in the body, a different variable from the component's own prop of that name? A
// parameter or variable of a function inside the component, or a `var` of its own body.
function shadowsProp(ctx: ScanContext, name: string): boolean {
  const own = ctx.scopes[0];
  if (own?.vars.has(name) === true) return true;
  return ctx.scopes.slice(1).some((scope) => scope.params.has(name) || scope.vars.has(name));
}

// The prop an expression reads off the component's own props, or null when it is not a prop it
// can vouch for: a shadowed name, and `children`, which is never a constant to hand on.
function propOfExpression(ctx: ScanContext, expr: AstNode): string | null {
  const props = ctx.props;
  if (props === null) return null;
  const node = unwrap(expr);
  let prop: string | null = null;
  if (node.type === "Identifier") {
    const name = nameOf(node);
    const found = props.locals.get(name);
    if (found !== undefined && found !== "*" && !shadowsProp(ctx, name)) prop = found;
  } else if (node.type === "MemberExpression") {
    const object = nameOf(nodeAt(node, "object"));
    if (object === props.propsName && !shadowsProp(ctx, object)) {
      prop =
        node.computed === true
          ? stringValue(nodeAt(node, "property"))
          : nameOf(nodeAt(node, "property"));
    }
  }
  return prop === "children" ? null : prop;
}

function notePropRead(ctx: ScanContext, node: AstNode, stack: readonly AstNode[]): void {
  const props = ctx.props;
  if (props === null) return;
  const name = nameOf(node);
  const parent = stack[stack.length - 1];
  const anyChildren = (): void => {
    ctx.childrenUses.push({ at: node.start, once: false });
  };
  if (props.locals.has(name)) {
    const prop = props.locals.get(name) as string;
    const shadowed = shadowsProp(ctx, name);
    if (prop === "children") {
      const once = !shadowed && isPlacedOnce(stack, stack.length);
      ctx.childrenUses.push({ at: node.start, once });
      return;
    }
    if (prop === "*") {
      push(ctx, { kind: "prop", at: node.start, prop });
      anyChildren();
      return;
    }
    if (!shadowed && isForwardedAt(stack, stack.length)) return;
    push(ctx, { kind: "prop", at: node.start, prop });
    return;
  }
  if (name !== props.propsName) return;
  if (parent?.type === "JSXSpreadAttribute") return;
  if (parent?.type === "VariableDeclarator" && props.handled.has(parent)) return;
  if (parent?.type === "MemberExpression" && parent.object === node) {
    const prop =
      parent.computed === true
        ? stringValue(nodeAt(parent, "property"))
        : nameOf(nodeAt(parent, "property"));
    const shadowed = shadowsProp(ctx, name);
    if (prop === "children") {
      const once = !shadowed && isPlacedOnce(stack, stack.length - 1);
      ctx.childrenUses.push({ at: node.start, once });
      return;
    }
    if (prop !== null && !shadowed && isForwardedAt(stack, stack.length - 1)) return;
    push(ctx, { kind: "prop", at: node.start, prop: prop ?? "*" });
    if (prop === null) anyChildren();
    return;
  }
  push(ctx, { kind: "prop", at: node.start, prop: "*" });
  anyChildren();
}

function describeFrameworkReference(
  ctx: ScanContext,
  at: number,
  imported: string,
  local: string,
): void {
  const reason = reactiveReasonOf(imported);
  if (reason !== undefined) {
    ship(ctx, at, reason, `${local} from @fast is ${reason}`);
    return;
  }
  if (PURE_FRAMEWORK_NAMES.has(imported)) return;
  ship(ctx, at, "framework-import", `${imported} from a @fast package is not known to be pure`);
}

function onBinding(ctx: ScanContext, at: number, binding: Binding, label: string): void {
  switch (binding.kind) {
    case "none":
    case "asset":
      return;
    case "flow":
      ship(ctx, at, "flow", `${label} comes from a .flow module`);
      return;
    case "unresolved":
      ship(ctx, at, "unresolved-import", `${label}: ${binding.detail}`);
      return;
    case "package":
      if (binding.fast) {
        describeFrameworkReference(ctx, at, binding.imported, binding.local);
      } else if (/^use[A-Z]/.test(binding.imported) || /^use[A-Z]/.test(binding.local)) {
        ship(ctx, at, "package-hook", `${label} is a hook from a package`);
      } else if (!PURE_PACKAGES.has(binding.specifier)) {
        // A package value can hold state of its own (a store, a signal): nothing proves it pure.
        ship(
          ctx,
          at,
          "package-value",
          `${label} comes from "${binding.specifier}", not known to be pure`,
        );
      }
      return;
    case "sym": {
      if (binding.sym === ctx.sym) return;
      if (binding.sym.isComponent) binding.sym.escaped = true;
      const target = binding.sym.fn;
      if (!binding.sym.isComponent && (target?.async === true || target?.generator === true)) {
        ship(ctx, at, "async-component", `${label} is async: its promise reaches the markup`);
      }
      push(ctx, {
        kind: "dep",
        at,
        target: binding.sym,
        via: binding.sym.isComponent ? "child" : "helper",
      });
      return;
    }
  }
}

function isNonReference(node: AstNode, parent: AstNode | undefined): boolean {
  if (parent === undefined) return false;
  switch (parent.type) {
    case "MemberExpression":
      return parent.property === node && parent.computed !== true;
    case "Property":
    case "PropertyDefinition":
    case "MethodDefinition":
      return parent.key === node && parent.computed !== true;
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ClassDeclaration":
    case "ClassExpression":
    case "VariableDeclarator":
      return parent.id === node;
    case "LabeledStatement":
    case "BreakStatement":
    case "ContinueStatement":
      return true;
    default:
      return false;
  }
}

function onIdentifier(
  ctx: ScanContext,
  node: AstNode,
  stack: readonly AstNode[],
  inParams: boolean,
): void {
  const parent = stack[stack.length - 1];
  if (isNonReference(node, parent)) return;
  if (!inParams) notePropRead(ctx, node, stack);
  const name = nameOf(node);
  // A parameter or local that shadows a module binding is not that binding.
  if (isLocal(ctx, name)) return;
  const member =
    parent?.type === "MemberExpression" && parent.object === node
      ? parent.computed === true
        ? stringValue(nodeAt(parent, "property"))
        : nameOf(nodeAt(parent, "property"))
      : null;
  const binding = bindingOfName(ctx.world, ctx.info, name, member);
  if (binding.kind === "none") {
    onUnbound(ctx, node, parent, name);
    return;
  }
  onBinding(ctx, node.start, binding, name);
}

// A name nothing in the file or its imports declares: a browser global, a language global, or
// an unknown. Only the language's own names are safe.
function onUnbound(
  ctx: ScanContext,
  node: AstNode,
  parent: AstNode | undefined,
  name: string,
): void {
  if (EFFECT_NAMES.has(name)) {
    // Reading a member (`window.location`) or testing `typeof window` does nothing; calls and
    // writes through the name are caught where they happen. Any other use hands the global on.
    const reads =
      (parent?.type === "MemberExpression" && parent.object === node) ||
      (parent?.type === "UnaryExpression" && parent.operator === "typeof");
    if (!reads) ship(ctx, node.start, "side-effect", `${name} is a browser global used directly`);
    return;
  }
  if (name === "arguments") {
    ship(ctx, node.start, "unresolved-identifier", "arguments reads the caller's props");
    return;
  }
  if (name === "Promise") {
    ship(ctx, node.start, "async-component", "a promise made in the body can reach the markup");
    return;
  }
  if (KNOWN_GLOBALS.has(name)) return;
  ship(ctx, node.start, "unresolved-identifier", `${name} is not declared or imported here`);
}

function isLocal(ctx: ScanContext, name: string): boolean {
  return (
    ctx.scopes.some((scope) => scope.params.has(name) || scope.vars.has(name)) ||
    ctx.props?.locals.has(name) === true
  );
}

// Is `name` a variable the component declared for itself, so that changing what it holds
// changes nothing outside? A parameter is not: it is the caller's value. An alias of outside
// state (`const o = imported`) is not told apart from a fresh object: an accepted gap.
function isFreshLocal(ctx: ScanContext, name: string): boolean {
  for (let index = ctx.scopes.length - 1; index >= 0; index -= 1) {
    const scope = ctx.scopes[index] as Scope;
    if (scope.params.has(name)) return false;
    if (scope.vars.has(name)) return scope.fresh.has(name);
  }
  return false;
}

// The members an assignment target writes: the target itself, or the ones inside a pattern.
function writtenMembers(target: AstNode | null, out: AstNode[]): void {
  if (target === null) return;
  const node = unwrap(target);
  switch (node.type) {
    case "MemberExpression":
      out.push(node);
      return;
    case "ArrayPattern":
      for (const element of nodesAt(node, "elements")) writtenMembers(element, out);
      return;
    case "ObjectPattern":
      for (const property of nodesAt(node, "properties")) {
        writtenMembers(property.type === "Property" ? nodeAt(property, "value") : property, out);
      }
      return;
    case "AssignmentPattern":
      writtenMembers(nodeAt(node, "left"), out);
      return;
    case "RestElement":
      writtenMembers(nodeAt(node, "argument"), out);
  }
}

function onWrites(ctx: ScanContext, node: AstNode, target: AstNode | null): void {
  const members: AstNode[] = [];
  writtenMembers(target, members);
  for (const member of members) onWrite(ctx, node, member);
}

// `o.n = 2`, `o.n++` and `delete o.n` where `o` is not the component's own.
function onWrite(ctx: ScanContext, node: AstNode, target: AstNode | null): void {
  const member = target === null ? null : unwrap(target);
  if (member?.type !== "MemberExpression") return;
  const root = leftmostName(member);
  if (root !== null && isFreshLocal(ctx, root)) return;
  ship(ctx, node.start, "side-effect", `writes to ${root ?? "an object"}, which is not its own`);
}

// A call that changes what it is called on, or reaches a browser global through a member.
function onCall(ctx: ScanContext, node: AstNode): void {
  const callee = nodeAt(node, "callee");
  const target = callee === null ? null : unwrap(callee);
  if (target?.type === "MemberExpression") {
    const root = leftmostName(target);
    if (root !== null && !isLocal(ctx, root)) {
      if (
        EFFECT_ROOTS.has(root) &&
        bindingOfName(ctx.world, ctx.info, root, null).kind === "none"
      ) {
        ship(ctx, node.start, "side-effect", `${root} is reached from the component body`);
      }
    }
    const method = target.computed === true ? "" : nameOf(nodeAt(target, "property"));
    if (MUTATORS.has(method)) {
      const owner = leftmostName(nodeAt(target, "object"));
      if (owner !== null && !isFreshLocal(ctx, owner)) {
        ship(ctx, node.start, "side-effect", `${method}() changes ${owner}, which is not its own`);
      }
    }
  }
  const name = calleeName(callee);
  if (name === "") return;
  const root = name.split(".")[0] as string;
  if (MUTATING_STATICS.has(name) && !isLocal(ctx, root)) {
    const first = nodesAt(node, "arguments")[0];
    const owner = first === undefined ? null : leftmostName(unwrap(first));
    if (owner !== null && !isFreshLocal(ctx, owner)) {
      ship(ctx, node.start, "side-effect", `${name}() changes ${owner}, which is not its own`);
    }
  }
  // Only an unbound name is judged by its spelling; an import was judged when it was read.
  if (bindingOfName(ctx.world, ctx.info, root, null).kind !== "none") return;
  const reason = reactiveReasonOf(name);
  if (reason !== undefined) ship(ctx, node.start, reason, `${name}() runs in the browser`);
}

function classifyArgument(ctx: ScanContext, value: AstNode | null): PropValue {
  if (value === null) return { kind: "const" };
  if (value.type === "Literal") return { kind: "const" };
  if (value.type !== "JSXExpressionContainer") return { kind: "unknown" };
  const expr = nodeAt(value, "expression");
  if (expr === null || isConstant(expr)) return { kind: "const" };
  const prop = ctx.sym.isComponent ? propOfExpression(ctx, expr) : null;
  return prop === null ? { kind: "unknown" } : { kind: "forward", from: ctx.sym, prop };
}

function recordCallSite(ctx: ScanContext, target: Sym, opening: AstNode): void {
  const site: CallSite = { target, props: new Map(), spreadUnknown: false };
  for (const attribute of nodesAt(opening, "attributes")) {
    if (attribute.type === "JSXSpreadAttribute") {
      const argument = nodeAt(attribute, "argument");
      if (
        argument !== null &&
        unwrap(argument).type === "ObjectExpression" &&
        isConstant(argument)
      ) {
        for (const property of nodesAt(unwrap(argument), "properties")) {
          const key = nodeAt(property, "key");
          if (property.type === "Property" && key !== null && property.computed !== true) {
            site.props.set(nameOf(key) || (stringValue(key) ?? ""), { kind: "const" });
          }
        }
      } else {
        site.spreadUnknown = true;
      }
      continue;
    }
    const attributeName = nodeAt(attribute, "name");
    if (attributeName?.type !== "JSXIdentifier") continue;
    const prop = nameOf(attributeName);
    if (prop === "key" || prop === "children") continue;
    site.props.set(prop, classifyArgument(ctx, nodeAt(attribute, "value")));
  }
  ctx.world.callSites.push(site);
}

function onOpeningElement(ctx: ScanContext, node: AstNode): void {
  const nameNode = nodeAt(node, "name");
  if (nameNode === null || !isComponentTag(nameNode)) return;
  let root: string;
  let member: string | null = null;
  if (nameNode.type === "JSXIdentifier") {
    root = nameOf(nameNode);
  } else {
    const object = nodeAt(nameNode, "object");
    // <a.b.c>: only a namespace import has a chance of being a known component.
    root = object?.type === "JSXIdentifier" ? nameOf(object) : "";
    member = nameOf(nodeAt(nameNode, "property"));
  }
  const label = nameNode.type === "JSXIdentifier" ? root : `${root}.${member ?? ""}`;
  const at = nameNode.start;
  if (isLocal(ctx, root)) {
    ship(
      ctx,
      at,
      "variable-component",
      `<${label}> is a parameter or local, not a known component`,
    );
    return;
  }
  const info = ctx.info.imports.get(root);
  if (nameNode.type === "JSXMemberExpression" && info?.kind !== "namespace") {
    ship(ctx, at, "variable-component", `<${label}> is reached through a variable`);
    return;
  }
  const binding = bindingOfName(ctx.world, ctx.info, root, member);
  switch (binding.kind) {
    case "sym":
      if (!binding.sym.isComponent) {
        ship(ctx, at, "variable-component", `<${label}> is not a function component`);
        return;
      }
      push(ctx, { kind: "dep", at, target: binding.sym, via: "child" });
      recordCallSite(ctx, binding.sym, node);
      return;
    case "package": {
      const used = member ?? binding.imported;
      const reason = binding.fast ? FRAMEWORK_COMPONENTS.get(used) : undefined;
      if (reason !== undefined) {
        ship(ctx, at, reason, `<${label}> runs in the browser`);
      } else if (binding.fast) {
        if (!PURE_FRAMEWORK_NAMES.has(used)) {
          ship(
            ctx,
            at,
            "framework-import",
            `<${label}> from a @fast package is not known to be pure`,
          );
        }
      } else {
        ship(ctx, at, "package-component", `<${label}> comes from a package`);
      }
      return;
    }
    case "none": {
      const reason = FRAMEWORK_COMPONENTS.get(root);
      if (reason !== undefined && member === null) {
        ship(ctx, at, reason, `<${label}> runs in the browser`);
      } else {
        ship(ctx, at, "variable-component", `<${label}> is not a local component or an import`);
      }
      return;
    }
    default:
      onBinding(ctx, at, binding, label);
      if (binding.kind === "asset") {
        ship(ctx, at, "unresolved-import", `<${label}> comes from a file the analysis cannot read`);
      }
  }
}

function onAttribute(ctx: ScanContext, node: AstNode): void {
  const name = nodeAt(node, "name");
  if (name?.type === "JSXNamespacedName") {
    const namespace = nameOf(nodeAt(name, "namespace"));
    if (isEventAttribute(node, namespace)) {
      ship(ctx, node.start, "handler", `${namespace} is an event handler`);
    } else if (!MARKUP_NAMESPACES.has(namespace)) {
      ship(
        ctx,
        node.start,
        "directive",
        `${namespace}:${nameOf(nodeAt(name, "name"))} is a directive`,
      );
    }
    return;
  }
  const attribute = nameOf(name).replace(/_\d+$/, "");
  if (attribute === "ref") {
    ship(ctx, node.start, "ref", "ref runs in the browser");
  } else if (attribute === "innerHTML") {
    if (!isConstantHtml(nodeAt(node, "value"))) {
      ship(ctx, node.start, "inner-html", "innerHTML is not a constant string");
    }
  } else if (attribute === "activeClass") {
    ship(ctx, node.start, "active-link", "activeClass follows the current page");
  } else if (isEventAttribute(node, attribute)) {
    const lifecycle = LIFECYCLE_EVENTS.has(attribute.slice(2).toLowerCase());
    ship(
      ctx,
      node.start,
      lifecycle ? "lifecycle" : "handler",
      `${attribute} is ${lifecycle ? "a lifecycle callback" : "an event handler"}`,
    );
  }
}

// What the transform treats as an event: `on` plus a name, with an expression for a value. A
// string value (`onclick="go()"`) is a plain attribute.
function isEventAttribute(node: AstNode, name: string): boolean {
  if (!name.startsWith("on") || name.length <= 2) return false;
  const value = nodeAt(node, "value");
  if (value?.type !== "JSXExpressionContainer") return false;
  const expression = nodeAt(value, "expression");
  return expression !== null && expression.type !== "JSXEmptyExpression";
}

function onSpread(ctx: ScanContext, node: AstNode): void {
  const argument = nodeAt(node, "argument");
  if (argument !== null && unwrap(argument).type === "ObjectExpression" && isConstant(argument)) {
    return;
  }
  ship(ctx, node.start, "spread", "spreads props the analysis cannot see");
}

// The binding names of a `const { a = 1 } = props` pattern are not reads; its defaults are code.
function walkPatternDefaults(ctx: ScanContext, pattern: AstNode, stack: AstNode[]): void {
  switch (pattern.type) {
    case "ObjectPattern":
      for (const property of nodesAt(pattern, "properties")) {
        const value = property.type === "Property" ? nodeAt(property, "value") : property;
        if (value !== null) walkPatternDefaults(ctx, value, stack);
      }
      return;
    case "ArrayPattern":
      for (const element of nodesAt(pattern, "elements")) walkPatternDefaults(ctx, element, stack);
      return;
    case "RestElement": {
      const argument = nodeAt(pattern, "argument");
      if (argument !== null) walkPatternDefaults(ctx, argument, stack);
      return;
    }
    case "AssignmentPattern": {
      const left = nodeAt(pattern, "left");
      if (left !== null) walkPatternDefaults(ctx, left, stack);
      const right = nodeAt(pattern, "right");
      if (right !== null) walk(ctx, right, stack, false);
    }
  }
}

function walk(ctx: ScanContext, node: AstNode, stack: AstNode[], inParams: boolean): void {
  // A type annotation is not code; an `as` wrapper still holds an expression.
  if (node.type.startsWith("TS") && !TYPE_WRAPPERS.has(node.type)) return;
  if (node.type === "VariableDeclarator" && ctx.props?.handled.has(node) === true) {
    const id = nodeAt(node, "id");
    if (id !== null) walkPatternDefaults(ctx, id, stack);
    return;
  }
  switch (node.type) {
    case "Identifier":
      onIdentifier(ctx, node, stack, inParams);
      return;
    case "CallExpression":
      onCall(ctx, node);
      break;
    case "AssignmentExpression":
      onWrites(ctx, node, nodeAt(node, "left"));
      break;
    case "UpdateExpression":
      onWrites(ctx, node, nodeAt(node, "argument"));
      break;
    case "ForInStatement":
    case "ForOfStatement": {
      const left = nodeAt(node, "left");
      if (left?.type !== "VariableDeclaration") onWrites(ctx, node, left);
      break;
    }
    case "ThrowStatement":
      // Under an ErrorBoundary the server renders the fallback; a stub would never throw.
      ship(ctx, node.start, "throws", "a throw can be caught by an ErrorBoundary around it");
      break;
    case "UnaryExpression":
      if (node.operator === "delete") onWrite(ctx, node, nodeAt(node, "argument"));
      break;
    case "ImportExpression":
      ship(ctx, node.start, "dynamic-import", "a dynamic import() loads code at runtime");
      break;
    case "JSXOpeningElement":
      onOpeningElement(ctx, node);
      break;
    case "JSXAttribute":
      onAttribute(ctx, node);
      break;
    case "JSXSpreadAttribute":
      onSpread(ctx, node);
      break;
  }
  const scoped = isFunctionNode(node);
  if (scoped) {
    ctx.scopes.push(declaredIn(node));
    // A promise made in the body can reach the markup: wait for PRD-102.
    if (node !== ctx.sym.fn && (node.async === true || node.generator === true)) {
      ship(ctx, node.start, "async-component", "an async or generator function inside it");
    }
  }
  stack.push(node);
  for (const key of Object.keys(node)) {
    if (key === "typeAnnotation" || key === "returnType" || key === "typeParameters") continue;
    if (key === "typeArguments" || key === "decorators") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) walk(ctx, item, stack, inParams);
    } else if (isNode(value)) {
      walk(ctx, value, stack, inParams);
    }
  }
  stack.pop();
  if (scoped) ctx.scopes.pop();
}

function scanSymbol(world: World, info: FileInfo, sym: Sym): void {
  const props = sym.isComponent && sym.fn !== null ? propShapeOf(sym.fn) : null;
  const ctx: ScanContext = { world, info, sym, props, scopes: [], childrenUses: [] };
  if (sym.fn !== null) {
    ctx.scopes.push(declaredIn(sym.fn, props?.handled));
    for (const param of nodesAt(sym.fn, "params")) walk(ctx, param, [sym.fn], true);
    const body = nodeAt(sym.fn, "body");
    if (body !== null) walk(ctx, body, [sym.fn], false);
  } else {
    walk(ctx, sym.root, [], false);
  }
  if (props?.unknownShape === true) {
    sym.findings.push({ kind: "prop", at: sym.root.start, prop: "*" });
    ctx.childrenUses.push({ at: sym.root.start, once: false });
  }
  // `children` is the one prop that never blocks, because it is handed on untouched. That
  // holds only while it is placed once, as it came: twice, mapped or called is a read.
  const misused = ctx.childrenUses.find((use) => !use.once) ?? ctx.childrenUses[1];
  if (misused !== undefined) {
    ship(ctx, misused.at, "children-misuse", "children is placed more than once or transformed");
  }
  if (sym.isComponent && (sym.fn?.async === true || sym.fn?.generator === true)) {
    ship(ctx, sym.root.start, "async-component", "async and generator components wait for PRD-102");
  }
  if (info.mutable.has(sym.name) && info.assigned.has(sym.name)) {
    ship(
      ctx,
      sym.root.start,
      "mutable-module-state",
      `${sym.name} is reassigned after it is created`,
    );
  }
  // At one position a firm reason outranks a prop that may or may not turn out to block.
  const rank = (finding: Finding): number =>
    finding.kind === "ship" ? 0 : finding.kind === "dep" ? 1 : 2;
  sym.findings.sort((a, b) => a.at - b.at || rank(a) - rank(b));
}

// A module-level declaration that runs browser code makes importing the file do something, so
// every symbol in the file ships, not only the one that holds it.
function spreadFileEffects(info: FileInfo): void {
  if (info.sideEffect === null) {
    for (const sym of info.symbols.values()) {
      if (sym.fn !== null) continue;
      const own = sym.findings.find(
        (finding) => finding.kind === "ship" && finding.reason === "side-effect",
      );
      if (own?.kind === "ship") info.sideEffect = own.detail;
    }
  }
  const detail = info.sideEffect;
  if (detail === null) return;
  for (const sym of info.symbols.values()) {
    sym.fileEffect = detail;
  }
}

// ---------------------------------------------------------------------------
// Props: which props are constant at every call site
// ---------------------------------------------------------------------------

interface PropFacts {
  // Components with a prop (or "*") that some call site does not pass as a constant.
  blocked: Map<Sym, Set<string>>;
}

function isBlocked(facts: PropFacts, sym: Sym, prop: string): boolean {
  const set = facts.blocked.get(sym);
  if (set === undefined) return false;
  if (set.has("*")) return true;
  if (prop === "*") return set.size > 0;
  return set.has(prop);
}

function block(facts: PropFacts, sym: Sym, prop: string): boolean {
  let set = facts.blocked.get(sym);
  if (set === undefined) {
    set = new Set();
    facts.blocked.set(sym, set);
  }
  if (set.has(prop)) return false;
  set.add(prop);
  return true;
}

// The greatest fixed point: a prop is constant until some call site proves otherwise, and a
// prop forwarded from another component is constant only while that one is.
function solveProps(world: World, components: readonly Sym[]): PropFacts {
  const facts: PropFacts = { blocked: new Map() };
  const sited = new Set<Sym>();
  for (const site of world.callSites) {
    sited.add(site.target);
    if (site.spreadUnknown) block(facts, site.target, "*");
    for (const [prop, value] of site.props) {
      if (value.kind === "unknown") block(facts, site.target, prop);
    }
  }
  // Props arrive from outside the analysis when nothing in the graph renders the component,
  // when it is passed around as a value, or when the framework calls it (a page or layout).
  for (const sym of components) {
    if (!sited.has(sym) || sym.escaped || sym.entry) block(facts, sym, "*");
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const site of world.callSites) {
      for (const [prop, value] of site.props) {
        if (value.kind !== "forward") continue;
        if (isBlocked(facts, value.from, value.prop) && block(facts, site.target, prop)) {
          changed = true;
        }
      }
    }
  }
  return facts;
}

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

function shipsDirectly(sym: Sym, facts: PropFacts): void {
  for (const finding of sym.findings) {
    if (finding.kind === "ship") {
      sym.reason = finding.reason;
      sym.rootReason = finding.reason;
      sym.detail = finding.detail;
      return;
    }
    if (finding.kind === "prop" && sym.isComponent && isBlocked(facts, sym, finding.prop)) {
      const reason = sym.entry
        ? "the framework supplies its props"
        : sym.escaped
          ? "it is passed around as a value"
          : "some call site does not pass a constant (or none exists)";
      sym.reason = "prop";
      sym.rootReason = "prop";
      sym.detail =
        finding.prop === "*"
          ? `reads its props as a whole and ${reason}`
          : `reads prop "${finding.prop}" and ${reason}`;
      return;
    }
  }
}

function inherit(sym: Sym): void {
  for (const finding of sym.findings) {
    if (finding.kind !== "dep" || finding.target.reason === null) continue;
    const target = finding.target;
    const root = target.rootReason as ShipsReason;
    if (finding.via === "child") {
      sym.reason = "child-ships";
      sym.detail = `renders ${target.name}, which ships (${target.reason})`;
    } else {
      sym.reason = REACTIVE_ROOTS.has(root) ? "reactive-expression" : "helper-ships";
      sym.detail = `uses ${target.name}, which ships (${target.reason})`;
    }
    sym.rootReason = root;
    return;
  }
}

export interface ClassifyOptions {
  /**
   * Whether the default export of `file` is called by the framework (a route page or layout), so
   * its props are never known from the call sites in the graph. Defaults to files under a
   * `routes/` directory and to `_layout`, `_error`, `_loading` and `_not-found` modules.
   */
  isEntryFile?: (file: string) => boolean;
}

function isRouteEntryFile(file: string): boolean {
  return (
    /(^|\/)routes\//.test(file) ||
    /(^|\/)_(?:layout|error|loading|not-found)\.[cm]?[jt]sx?$/.test(file)
  );
}

// A file loaded with `import()` runs in the browser when something asks for it: a stub there
// would load, render nothing over the server's markup, and nothing would notice. Its
// components ship, and so does everything it imports, to any depth: the server never rendered
// any of it, so a stub would be blank.
function shipLazyFiles(world: World, order: readonly FileInfo[]): void {
  const seen = new Set<string>();
  const shipFile = (info: FileInfo, from: string): void => {
    if (seen.has(info.file)) return;
    seen.add(info.file);
    for (const sym of info.symbols.values()) {
      if (!sym.isComponent) continue;
      sym.findings.push({
        kind: "ship",
        at: Number.MAX_SAFE_INTEGER,
        reason: "lazy",
        detail: `${sym.name} is loaded with import() from ${from}`,
      });
    }
    const reached = [...info.imported, ...info.stars];
    for (const target of info.exports.values()) {
      if (target.kind === "reexport") reached.push(target.specifier);
    }
    for (const specifier of reached) {
      const resolution = resolveSpecifier(world, info.file, specifier);
      const next = resolution.kind === "local" ? world.files.get(resolution.file) : undefined;
      if (next !== undefined) shipFile(next, from);
    }
  };
  for (const info of order) {
    for (const specifier of info.lazy) {
      const resolution = resolveSpecifier(world, info.file, specifier);
      const target = resolution.kind === "local" ? world.files.get(resolution.file) : undefined;
      if (target !== undefined) shipFile(target, info.file);
    }
  }
}

function propagate(all: readonly Sym[]): void {
  let changed = true;
  while (changed) {
    changed = false;
    for (const sym of all) {
      if (sym.reason !== null) continue;
      inherit(sym);
      if (sym.reason !== null) changed = true;
    }
  }
}

/**
 * Labels every component in `files` (the app's local import graph: every file that can render
 * or be rendered, route files included) as `static` or `ships`.
 *
 * A component is static when it is pure: none of state, store, compute, query, form, flow
 * `use()`, channel, live, an event handler or lifecycle prop, a `ref` or directive, `<Show>`,
 * `<For>`, `<Switch>`, `<ErrorBoundary>`, `<Dynamic>`, `<Lazy>`, a non-constant `innerHTML`,
 * an `activeClass` or a `preference()` read; every component it renders is static (children it
 * is handed do not count); every prop its markup reads is a constant at every call site (a
 * route page or layout has outside callers, so its read props never are); and `children` is
 * placed exactly once, as it came. It also ships for a value from a package (bar a short pure
 * list), a call or write on `window`/`document`/timers, a module that does something when it is
 * imported, a module-level `let` that is reassigned, writes to state it does not own, any
 * undeclared name, and an async or generator component.
 * Anything it cannot prove ships. Results come in file order, then source order.
 */
export function classifyComponents(
  files: readonly SourceFile[],
  resolver: ImportResolver,
  options: ClassifyOptions = {},
): ComponentClassification[] {
  const world: World = { files: new Map(), resolver, resolutions: new Map(), callSites: [] };
  const order: FileInfo[] = [];
  for (const source of files) {
    const info = buildFileInfo(source);
    if (info === null) continue;
    world.files.set(source.file, info);
    order.push(info);
  }

  const all: Sym[] = [];
  for (const info of order) for (const sym of info.symbols.values()) all.push(sym);
  for (const info of order) for (const sym of info.symbols.values()) scanSymbol(world, info, sym);
  for (const info of order) spreadFileEffects(info);
  shipLazyFiles(world, order);
  for (const sym of all) {
    if (!sym.isComponent || !sym.escaped) continue;
    // Handed around as a value, it renders where the analysis cannot see.
    sym.findings.push({
      kind: "ship",
      at: Number.MAX_SAFE_INTEGER,
      reason: "variable-component",
      detail: `${sym.name} is referenced as a value, so where it renders is not known`,
    });
  }

  const isEntry = options.isEntryFile ?? isRouteEntryFile;
  for (const info of order) {
    const target = info.exports.get("default");
    if (target?.kind !== "local" || !isEntry(info.file)) continue;
    const sym = info.symbols.get(target.name);
    if (sym !== undefined) sym.entry = true;
  }

  const facts = solveProps(
    world,
    all.filter((sym) => sym.isComponent),
  );
  for (const sym of all) shipsDirectly(sym, facts);

  // A symbol ships when anything it renders or reads ships; a loop is settled by never
  // revisiting a symbol that already ships, so every round either marks one or ends.
  propagate(all);
  for (const sym of all) {
    if (sym.reason !== null || sym.fileEffect === null) continue;
    sym.reason = "side-effect";
    sym.rootReason = "side-effect";
    sym.detail = sym.fileEffect;
  }
  propagate(all);

  const out: ComponentClassification[] = [];
  for (const info of order) {
    for (const sym of info.symbols.values()) {
      if (!sym.isComponent) continue;
      out.push({
        file: info.file,
        name: sym.name,
        kind: sym.reason === null ? "static" : "ships",
        reason: sym.reason ?? "pure",
        detail: sym.detail,
      });
    }
  }
  return out;
}
