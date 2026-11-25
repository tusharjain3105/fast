import fs from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { contextReads } from "../../../compiler/src/constant-handler";
import { readFlowSteps } from "../../../compiler/src/flow-screens";
import { readRouteExports, type RouteExports } from "../../../compiler/src/route-exports";
import { LAYOUT_FILE } from "./layout-chain";
import { matchPath } from "./match-path";
import type { HttpMethod, RouteConfig, RouteHandler } from "./routes";
import { convertSegment, isGroupSegment, routeKeySegment } from "./segments";
import { isTitleTemplate } from "./title";

export { convertSegment } from "./segments";

// HTTP method names a route file may export. Order is irrelevant to behaviour.
const HTTP_METHODS: readonly HttpMethod[] = [
  "GET",
  "POST",
  "PUT",
  "DELETE",
  "PATCH",
  "HEAD",
  "OPTIONS",
];

export interface ScannedRoute extends RouteConfig {
  filePath: string;
}

/**
 * Every method handler under `dir`, imported. Kept for the Elysia adapter, which
 * registers handlers up front; the Fast server imports a handler only when a
 * request reaches it.
 */
export async function scanRouteHandlers(dir: string): Promise<RouteHandler[]> {
  const handlers: RouteHandler[] = [];
  for (const entry of await scanRoutes(dir)) {
    for (const [method, filePath] of Object.entries(entry.methods) as [HttpMethod, string][]) {
      const module = (await import(filePath)) as Record<string, unknown>;
      const handler = module[method];
      if (typeof handler !== "function") continue;
      handlers.push({
        path: entry.path,
        method,
        handler: handler as RouteHandler["handler"],
        filePath,
      });
    }
  }
  return handlers;
}

/** File extensions that can carry a route. A .md file is a page (PRD-164). */
const ROUTE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", ".md"] as const;
const ROUTE_EXTENSION = /\.(tsx|ts|jsx|js|md)$/;

function isRouteFile(file: string): boolean {
  if (file.endsWith(".d.ts")) return false;
  return ROUTE_EXTENSIONS.some((ext) => file.endsWith(ext));
}

/**
 * `*.server.ts` marks a module the client build replaces with a stub. Under
 * the routes directory a file is a route, so a file that claims to be both has no coherent
 * meaning: it would be served as a URL and stubbed in the bundle at once.
 */
function isServerModuleName(file: string): boolean {
  return /\.server\.(tsx|ts|jsx|js)$/.test(file);
}

/** Thrown for anything that makes the route table unusable. */
export class RouteTableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RouteTableError";
  }
}

/** Exports that make a file under the routes directory a route. A file with none of them is a helper. */
const ROUTE_EXPORT_NAMES = new Set<string>(["default", "loader", "socket", ...HTTP_METHODS]);

export interface RouteFileInfo {
  filePath: string;
  /** URL pattern: `/users/:id`, `/docs/*rest`. */
  routePath: string;
  /** Route map key: the file-style path (/users/[id]) or the path override. */
  id: string;
  /**
   * Where the route sits in the `routes` object: `["blogs", "slug"]` (PRD-161). A file beside
   * a folder of routes with its key gets `index` appended by `files()`.
   */
  key: string[];
  exports: RouteExports;
  /** Methods with a body that this file's handler is proven never to read (PRD-88 FR4). */
  ignoresBody?: HttpMethod[];
}

export interface ScannedRouteEntry {
  path: string;
  /** Route map key: the file-style path (/users/[id]) or the path override. */
  id: string;
  /** The page file when there is one, else the first contributor. */
  filePath: string;
  /** Every file contributing to this path, for error messages and the manifest. */
  filePaths: string[];
  hasPage: boolean;
  hasLoader: boolean;
  socketFile: string | undefined;
  /** Method name to the file that exports it. */
  methods: Partial<Record<HttpMethod, string>>;
  /**
   * Methods whose handler is proven never to read `body`, so the server leaves the request
   * stream alone (PRD-88 FR4). A method not listed has its body parsed before it runs.
   */
  ignoresBody?: HttpMethod[];
  /** The page file's `navigation` string literal, read without importing it. */
  navigation: string | undefined;
  /**
   * PRD-150 `urls: true`: the steps of the flows the page imports, each served at
   * `<page>/<step>`. Absent for a page with no such flow.
   */
  flowSteps?: string[];
  /** `.flow` imports whose step paths could not be read statically, each naming the file. */
  flowStepProblems?: string[];
}

export interface RouteIndex {
  files(): RouteFileInfo[];
  /** Files that are not routes but look like a pre-PRD-74 ws.ts, for the dev hint. */
  legacyFiles(): RouteFileInfo[];
  /**
   * Every other file with no route export: a helper, or a route whose exports are all
   * misspelled (`export function get`), for the near-miss warning.
   */
  helperFiles(): RouteFileInfo[];
  /** Every `_layout.tsx` outside an underscore directory, absolute. */
  layoutFiles(): string[];
  /** A layout file's export names, read without running it; empty for an unknown file. */
  layoutExports(file: string): readonly string[];
  /** The merged table; throws the first parse or conflict error. */
  entries(): ScannedRouteEntry[];
  /** Re-reads one changed path: an edit, an addition, a deletion or a directory. */
  update(changedPath: string): void;
}

function segmentRank(segment: string | undefined): number {
  if (segment === undefined) return -1;
  if (segment.startsWith("*")) return 2;
  if (segment.startsWith(":")) return 1;
  return 0;
}

/** Static segments outrank params, which outrank catch-alls; the first difference decides. */
export function compareRouteSpecificity(a: string, b: string): number {
  const left = a.split("/").filter(Boolean);
  const right = b.split("/").filter(Boolean);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = segmentRank(left[i]) - segmentRank(right[i]);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

function routePrefixFor(dir: string, currentDir: string): string {
  const rel = relative(dir, currentDir);
  if (rel === "") return "";
  return rel
    .split(sep)
    .filter((part) => !isGroupSegment(part))
    .map((part) => `/${convertSegment(part)}`)
    .join("");
}

/** The routes-relative folder of the innermost `(name)` group holding `filePath`, or "" outside any. */
function groupOf(dir: string, filePath: string): string {
  const parts = relative(dir, filePath).split(sep).slice(0, -1);
  let last = -1;
  for (let i = 0; i < parts.length; i++) if (isGroupSegment(parts[i])) last = i;
  return parts.slice(0, last + 1).join("/");
}

// A page that renders a flow navigates by server partial, which carries the run's
// state (PRD-150): the browser cannot read the visitor's run itself.
function pageNavigation(exports: RouteExports): string | undefined {
  return exports.importsFlow ? "server" : exports.literals.navigation;
}

function stepsOf(info: RouteFileInfo): { flowSteps?: string[]; flowStepProblems?: string[] } {
  if (!info.exports.importsFlow) return {};
  const read = pageFlowSteps(info.filePath, info.exports);
  return {
    ...(read.steps.length === 0 ? {} : { flowSteps: read.steps }),
    ...(read.problems.length === 0 ? {} : { flowStepProblems: read.problems }),
  };
}

const FLOW_EXTENSIONS = ["", ".ts", ".tsx", ".js", ".jsx"];

// The step paths a page gets from the `.flow` files it imports, read without running them,
// and the imports that could not be read, so a missing step path is never silent.
function pageFlowSteps(
  filePath: string,
  exports: RouteExports,
): { steps: string[]; problems: string[] } {
  const steps = new Set<string>();
  const problems: string[] = [];
  for (const specifier of exports.flowImports ?? []) {
    const base = specifier.startsWith(".") ? resolve(dirname(filePath), specifier) : null;
    const file =
      base === null
        ? undefined
        : FLOW_EXTENSIONS.map((ext) => base + ext).find((candidate) => {
            try {
              return fs.statSync(candidate).isFile();
            } catch {
              return false;
            }
          });
    if (file === undefined) {
      problems.push(
        `${filePath} imports ${specifier}, which the route scan cannot resolve: if a flow ` +
          "there sets urls: true, its step paths are off. Import it by a relative path.",
      );
      continue;
    }
    const read = readFlowSteps(file, fs.readFileSync(file, "utf8"));
    if (read.problem !== null) {
      problems.push(
        `${file}: the route scan cannot read its step paths (${read.problem}), so ${filePath} ` +
          "has none. Write a urls flow's states as an object literal in flow(...).",
      );
    }
    for (const step of read.steps) steps.add(step);
  }
  return { steps: [...steps], problems };
}

/**
 * Real routes that sit at a step path of a `urls` flow page (`/login/otp`), which would
 * shadow that step. Each line names both.
 */
export function flowStepCollisions(entries: readonly ScannedRouteEntry[]): string[] {
  const found: string[] = [];
  for (const entry of entries) {
    for (const step of entry.flowSteps ?? []) {
      const path = `${entry.path.replace(/\/+$/, "")}/${step}`;
      const other = entries.find(
        (candidate) => candidate !== entry && matchPath(candidate.path, path) !== null,
      );
      if (other === undefined) continue;
      found.push(
        `${other.filePath} serves ${path}, which is the step "${step}" of the urls flow on ` +
          `${entry.filePath}. Move the route, or rename the state.`,
      );
    }
  }
  return found;
}

function mergeRouteFiles(dir: string, files: RouteFileInfo[]): ScannedRouteEntry[] {
  const byPath = new Map<string, ScannedRouteEntry>();
  const groupByPath = new Map<string, string>();
  const ordered = [...files].sort((a, b) => a.filePath.localeCompare(b.filePath));

  for (const info of ordered) {
    const names = new Set(info.exports.names);
    const hasPage = names.has("default");
    const hasLoader = names.has("loader");
    const hasSocket = names.has("socket");
    const methods: Partial<Record<HttpMethod, string>> = {};
    for (const method of HTTP_METHODS) if (names.has(method)) methods[method] = info.filePath;

    const shape = shapeOf(info.routePath);
    const existing = byPath.get(shape);
    const group = groupOf(dir, info.filePath);
    if (existing === undefined) {
      groupByPath.set(shape, group);
      byPath.set(shape, {
        path: info.routePath,
        id: info.id,
        filePath: info.filePath,
        filePaths: [info.filePath],
        hasPage,
        hasLoader,
        socketFile: hasSocket ? info.filePath : undefined,
        methods,
        ...(info.ignoresBody === undefined ? {} : { ignoresBody: [...info.ignoresBody] }),
        navigation: hasPage ? pageNavigation(info.exports) : undefined,
        ...(hasPage ? stepsOf(info) : {}),
      });
      continue;
    }
    if (existing.path !== info.routePath) {
      throw new RouteTableError(
        `${existing.filePath} and ${info.filePath} both serve ${shape}, but name its parameters ` +
          `differently (${existing.path} and ${info.routePath}). Use the same names.`,
      );
    }

    // Each group brings its own layouts and middleware, so one URL cannot be split across groups.
    if (groupByPath.get(shape) !== group) {
      throw new RouteTableError(
        `${existing.filePath} and ${info.filePath} both serve ${info.routePath} from different ` +
          `route groups. Move one of them, or give it export const path.`,
      );
    }
    // Several files may serve one path only while their capabilities are disjoint.
    if (hasPage && existing.hasPage) {
      throw new RouteTableError(
        `Two files both provide a page for ${info.routePath}: ${existing.filePath} and ${info.filePath}.`,
      );
    }
    for (const method of Object.keys(methods) as HttpMethod[]) {
      const owner = existing.methods[method];
      if (owner !== undefined) {
        throw new RouteTableError(
          `Two files both handle ${method} ${info.routePath}: ${owner} and ${info.filePath}.`,
        );
      }
    }
    if (hasSocket && existing.socketFile !== undefined) {
      throw new RouteTableError(
        `Two files both provide a socket for ${info.routePath}: ${existing.socketFile} and ${info.filePath}.`,
      );
    }

    existing.filePaths.push(info.filePath);
    Object.assign(existing.methods, methods);
    if (info.ignoresBody !== undefined) {
      existing.ignoresBody = [...(existing.ignoresBody ?? []), ...info.ignoresBody];
    }
    if (hasSocket) existing.socketFile = info.filePath;
    if (hasLoader) existing.hasLoader = true;
    if (hasPage) {
      existing.hasPage = true;
      existing.id = info.id;
      // The page module is the one the client bundle needs.
      existing.filePath = info.filePath;
      existing.navigation = pageNavigation(info.exports);
      Object.assign(existing, stepsOf(info));
    }
  }

  return [...byPath.values()].sort((a, b) => compareRouteSpecificity(a.path, b.path));
}

// GET and HEAD carry no body, so only these methods are worth proving.
const BODY_METHODS: readonly HttpMethod[] = ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"];

/** The methods `filePath` exports whose handler provably never reads `body`. */
function bodylessMethods(filePath: string, source: string, exports: RouteExports): HttpMethod[] {
  const found: HttpMethod[] = [];
  for (const method of BODY_METHODS) {
    if (!exports.names.includes(method)) continue;
    const reads = contextReads({ filename: filePath, source }, method);
    if (reads !== null && !reads.has("body")) found.push(method);
  }
  return found;
}

const STATIC_SEGMENT = /^[A-Za-z0-9._~-]+$/;
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The bracket form of a path written with `:name` and `*name`, for the refusal's hint. */
function bracketForm(value: string): string {
  return value
    .split("/")
    .map((segment) => {
      if (segment.startsWith(":")) return `[${segment.slice(1)}]`;
      if (segment.startsWith("*")) return `[...${segment.slice(1) || "slug"}]`;
      return segment;
    })
    .join("/");
}

/**
 * Checks an `export const path` value, written as file names are (`/u/[id]`,
 * `/docs/[...rest]`), and returns its URL pattern (`/u/:id`). Throws naming the file.
 */
export function validatePathOverride(value: string, filePath: string): string {
  function fail(reason: string): never {
    throw new RouteTableError(
      `${filePath} exports path = ${JSON.stringify(value)}, which ${reason}.`,
    );
  }
  if (!value.startsWith("/")) fail("must start with /");
  if (value === "/") return value;
  if (value.endsWith("/")) fail("must not end with /");
  const segments = value.slice(1).split("/");
  // One syntax everywhere (PRD-88): params are named as in file and folder names.
  if (segments.some((segment) => segment.startsWith(":") || segment.startsWith("*"))) {
    fail(
      `uses :name or *name. Name params as file names do: ` +
        `export const path = ${JSON.stringify(bracketForm(value))}`,
    );
  }
  const names = new Set<string>();
  const converted: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment === "") fail("has an empty segment");
    if (!segment.startsWith("[") || !segment.endsWith("]")) {
      if (!STATIC_SEGMENT.test(segment)) {
        fail(`has ${segment}, which is neither a plain segment nor [name] or [...name]`);
      }
      converted.push(segment);
      continue;
    }
    const catchAll = segment.startsWith("[...");
    if (catchAll && i !== segments.length - 1) fail("has a [...name] segment before the end");
    const name = catchAll ? segment.slice(4, -1) : segment.slice(1, -1);
    if (!PARAM_NAME.test(name)) fail(`has an invalid parameter name in ${segment}`);
    if (names.has(name)) fail(`names the parameter ${name} twice`);
    names.add(name);
    converted.push(convertSegment(segment));
  }
  return `/${converted.join("/")}`;
}

function routeIdFor(dir: string, filePath: string): string {
  const parts = relative(dir, filePath)
    .split(sep)
    .filter((part, index, all) => index === all.length - 1 || !isGroupSegment(part));
  const file = (parts.pop() ?? "").replace(ROUTE_EXTENSION, "");
  if (convertSegment(file) !== "") parts.push(file);
  return `/${parts.join("/")}`;
}

/** The file's key path in the `routes` object: from the file path, never from `export const path`. */
function routeKeyFor(dir: string, filePath: string): string[] {
  const parts = relative(dir, filePath)
    .split(sep)
    .filter((part, index, all) => index === all.length - 1 || !isGroupSegment(part));
  const file = (parts.pop() ?? "").replace(ROUTE_EXTENSION, "");
  return [...parts, file].map(routeKeySegment);
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** How a message names a key: `routes.blogs.slug`, `routes["404Help"]`. */
function routeKeyLabel(key: readonly string[]): string {
  return key.reduce(
    (label, part) =>
      IDENTIFIER.test(part) ? `${label}.${part}` : `${label}[${JSON.stringify(part)}]`,
    "routes",
  );
}

/**
 * A route whose key is also a folder of routes moves into that folder as its `index`
 * (`blogs.tsx` beside `blogs/[slug].tsx` is `routes.blogs.index`), since a URL string cannot
 * hold the folder's routes. Worked out over the whole set, because a sibling added later
 * changes the answer.
 */
function withFolderIndexKeys(files: readonly RouteFileInfo[]): RouteFileInfo[] {
  const folders = new Set<string>();
  for (const file of files) {
    for (let length = 1; length < file.key.length; length++) {
      folders.add(file.key.slice(0, length).join("/"));
    }
  }
  return files.map((file) =>
    folders.has(file.key.join("/")) ? { ...file, key: [...file.key, "index"] } : file,
  );
}

/** Refuses two route files that give one key in the `routes` object for different URLs. */
function checkRouteKeys(files: readonly RouteFileInfo[]): void {
  const ordered = [...files].sort((a, b) => a.filePath.localeCompare(b.filePath));
  const seen = new Map<string, RouteFileInfo>();
  for (const file of ordered) {
    if (file.key.includes("")) {
      throw new RouteTableError(
        `${file.filePath} has a file or folder name with no letter or digit, so the routes ` +
          `object has no key for it. Rename it.`,
      );
    }
    const joined = file.key.join("/");
    const existing = seen.get(joined);
    if (existing === undefined) {
      seen.set(joined, file);
      continue;
    }
    // A page and a handler file for one URL are one route.
    if (existing.routePath === file.routePath) continue;
    throw new RouteTableError(
      `${existing.filePath} and ${file.filePath} both name ${routeKeyLabel(file.key)} in the ` +
        `routes object. Rename one of them.`,
    );
  }
}

/** Two patterns that match the same URLs share a shape, whatever their params are called. */
function shapeOf(routePath: string): string {
  return routePath.replace(/:[^/]+/g, ":").replace(/\*[^/]*$/, "*");
}

/**
 * Parses every route file under `dir` once, then keeps the result current one
 * changed path at a time. Nothing here imports a route module.
 */
/**
 * `label` is how messages name the directory: the app-relative routesDir
 * ("src/routes"), defaulting to the directory's own name.
 */
export function createRouteIndex(dir: string, label: string = basename(dir)): RouteIndex {
  const byFile = new Map<string, RouteFileInfo>();
  // Kept per file so fixing the file clears its error, and one broken file
  // fails the whole table rather than silently dropping its route.
  const broken = new Map<string, RouteTableError>();
  const legacy = new Map<string, RouteFileInfo>();
  const helpers = new Map<string, RouteFileInfo>();
  // Layout file to its export names.
  const layouts = new Map<string, readonly string[]>();

  // A layout is not a route, but one without a default export would wrap
  // every page below it in nothing, so it fails the table like a route error.
  function readLayout(filePath: string): void {
    let exports: RouteExports;
    try {
      exports = readRouteExports(filePath, fs.readFileSync(filePath, "utf8"));
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      broken.set(filePath, new RouteTableError(`Failed to parse layout ${filePath}: ${detail}`));
      return;
    }
    if (!exports.names.includes("default")) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} is a layout but has no default export. ` +
            `Export the layout component as default: export default function Layout({ children }: LayoutProps).`,
        ),
      );
      return;
    }
    // Checked here so a bad literal stops the server at startup instead of failing every
    // request under the layout; a computed value is left to the per-request check.
    const template = exports.literals.titleTemplate;
    if (template !== undefined && !isTitleTemplate(template)) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} exports titleTemplate = ${JSON.stringify(template)}, which must contain ` +
            `exactly one "%s" where the page title goes: export const titleTemplate = "%s | Site".`,
        ),
      );
      return;
    }
    layouts.set(filePath, exports.names);
  }

  function readOne(filePath: string): void {
    const name = filePath.slice(filePath.lastIndexOf(sep) + 1);
    if (name.startsWith("_") || !isRouteFile(name)) return;
    if (isServerModuleName(name)) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} is under ${label}/, so it is a route, but its .server. suffix marks it as ` +
            `a server-only module that the client build stubs. Move it out of ${label}/, or drop the suffix.`,
        ),
      );
      return;
    }

    let exports: RouteExports;
    let source: string;
    try {
      source = fs.readFileSync(filePath, "utf8");
      exports = readRouteExports(filePath, source);
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      broken.set(
        filePath,
        new RouteTableError(`Failed to parse route module ${filePath}: ${detail}`),
      );
      return;
    }
    if (exports.hasStarExport) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} uses export *, so its route exports cannot be read without running it. ` +
            `Export the names explicitly.`,
        ),
      );
      return;
    }
    if (!exports.names.some((exported) => ROUTE_EXPORT_NAMES.has(exported))) {
      // A pre-PRD-74 ws.ts is silently not a route, so keep it for the dev hint.
      if (isLegacySocketFile(name, exports)) {
        const routePath = `${routePrefixFor(dir, filePath.slice(0, filePath.length - name.length - 1))}/ws`;
        const id = routeIdFor(dir, filePath);
        legacy.set(filePath, { filePath, routePath, id, key: routeKeyFor(dir, filePath), exports });
      } else {
        const id = routeIdFor(dir, filePath);
        helpers.set(filePath, {
          filePath,
          routePath: id,
          id,
          key: routeKeyFor(dir, filePath),
          exports,
        });
      }
      return;
    }
    if (exports.names.includes("loader") && !exports.names.includes("default")) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} exports loader but no default export. A loader's data goes to the ` +
            `page in the same file, so add the page or move the loader into it.`,
        ),
      );
      return;
    }
    // The table reads navigation without running the module, so a computed value would be silently ignored.
    if (exports.names.includes("navigation") && exports.literals.navigation === undefined) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} exports navigation, but its value must be a string literal ` +
            `(export const navigation = "server") so the route table can read it without running the module.`,
        ),
      );
      return;
    }

    const converted = convertSegment(name.replace(ROUTE_EXTENSION, ""));
    const prefix = routePrefixFor(dir, filePath.slice(0, filePath.length - name.length - 1));
    let routePath = `${prefix}${converted ? `/${converted}` : ""}` || "/";
    let id = routeIdFor(dir, filePath);
    const segments = routePath.split("/");
    // matchPath ends at the catch-all, so anything after it would match every URL under it.
    if (!exports.names.includes("path") && segments.slice(0, -1).some((s) => s.startsWith("*"))) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} would serve ${routePath}, but a catch-all must be the last segment. ` +
            `Move the file out of the [...name] folder, or export const path for it.`,
        ),
      );
      return;
    }
    if (exports.names.includes("path")) {
      const override = exports.literals.path;
      if (override === undefined) {
        broken.set(
          filePath,
          new RouteTableError(
            `${filePath} exports path, but not as a string literal. Fast reads it without ` +
              `running the file, so write it as export const path = "/u/[id]".`,
          ),
        );
        return;
      }
      try {
        routePath = validatePathOverride(override, filePath);
      } catch (error) {
        broken.set(filePath, error as RouteTableError);
        return;
      }
      id = override;
    }
    const ignoresBody = bodylessMethods(filePath, source, exports);
    byFile.set(filePath, {
      filePath,
      routePath,
      id,
      key: routeKeyFor(dir, filePath),
      exports,
      ...(ignoresBody.length === 0 ? {} : { ignoresBody }),
    });
  }

  function walk(currentDir: string): void {
    let names: string[];
    try {
      names = fs.readdirSync(currentDir) as string[];
    } catch {
      return;
    }
    for (const name of names) {
      const fullPath = join(currentDir, name);
      if (name === LAYOUT_FILE) {
        readLayout(fullPath);
        continue;
      }
      // Underscore marks a module that is not a route; checked first so `_ui/` is skipped whole.
      if (name.startsWith("_")) continue;
      if (fs.statSync(fullPath).isDirectory()) walk(fullPath);
      else readOne(fullPath);
    }
  }

  function forget(path: string): void {
    const known = [...byFile.keys(), ...broken.keys(), ...legacy.keys(), ...helpers.keys()];
    for (const key of [...known, ...layouts.keys()]) {
      if (key === path || key.startsWith(`${path}${sep}`)) {
        byFile.delete(key);
        broken.delete(key);
        legacy.delete(key);
        helpers.delete(key);
        layouts.delete(key);
      }
    }
  }

  function update(changedPath: string): void {
    forget(changedPath);
    const rel = relative(dir, changedPath);
    const parts = rel.split(sep);
    if (rel.startsWith("..") || parts.slice(0, -1).some((part) => part.startsWith("_"))) return;
    let isDirectory: boolean;
    try {
      isDirectory = fs.statSync(changedPath).isDirectory();
    } catch {
      return;
    }
    const name = parts[parts.length - 1] ?? "";
    if (!isDirectory && name === LAYOUT_FILE) readLayout(changedPath);
    else if (name.startsWith("_")) return;
    else if (isDirectory) walk(changedPath);
    else readOne(changedPath);
  }

  function entries(): ScannedRouteEntry[] {
    for (const error of broken.values()) throw error;
    const merged = mergeRouteFiles(dir, [...byFile.values()]);
    checkRouteKeys(withFolderIndexKeys([...byFile.values()]));
    return merged;
  }

  walk(dir);
  return {
    files: () => withFolderIndexKeys([...byFile.values()]),
    legacyFiles: () => [...legacy.values()],
    helperFiles: () => [...helpers.values()],
    layoutFiles: () => [...layouts.keys()],
    layoutExports: (file) => layouts.get(file) ?? [],
    entries,
    update,
  };
}

/** The route table for `dir`, built by parsing. Async for its existing callers. */
export async function scanRoutes(dir: string, label?: string): Promise<ScannedRouteEntry[]> {
  return createRouteIndex(dir, label).entries();
}

const LEGACY_ALIASES = new Set(["page", "route"]);
const LEGACY_SOCKET_CALLBACKS = ["open", "message", "close"];

function isLegacySocketFile(name: string, exports: RouteExports): boolean {
  if (name.replace(ROUTE_EXTENSION, "") !== "ws") return false;
  if (exports.names.includes("socket")) return false;
  return LEGACY_SOCKET_CALLBACKS.some((callback) => exports.names.includes(callback));
}

/**
 * For a file still named page or route: the URL it now serves and the rename that restores
 * the old one. For a ws.ts with socket callbacks but no socket export: where they go now.
 */
export function legacyAliasHint(
  info: RouteFileInfo,
  dir: string,
  label: string = basename(dir),
): string | null {
  const rel = relative(dir, info.filePath).split(sep).join("/");
  const name = rel.slice(rel.lastIndexOf("/") + 1);
  const stem = name.replace(ROUTE_EXTENSION, "");
  if (isLegacySocketFile(name, info.exports)) {
    // ws.ts added no segment before PRD-74, so its socket belonged to the parent URL.
    const parent = info.routePath.slice(0, info.routePath.length - "/ws".length) || "/";
    return (
      `[routes] ${label}/${rel} is not a route since PRD-74: it exports open, message or close ` +
      `but no socket. Move them into export const socket = defineSocket({...}) in the route ` +
      `file for ${parent}.`
    );
  }
  if (info.exports.names.includes("path")) return null;
  if (!LEGACY_ALIASES.has(stem)) return null;
  const parent = info.routePath.slice(0, info.routePath.length - stem.length - 1) || "/";
  const extension = name.slice(stem.length);
  return (
    `[routes] ${label}/${rel} now serves ${info.routePath}: page and route are ordinary names ` +
    `since PRD-74. Rename it to index${extension} to serve ${parent}.`
  );
}
