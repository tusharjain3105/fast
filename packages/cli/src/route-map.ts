import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

import type { _RoutesData } from "../../core/src/router/routes-object";
import type { RouteFileInfo } from "../../core/src/router/scanner";

export function routeMapPath(projectRoot: string): string {
  return join(projectRoot, ".fast", "routes.d.ts");
}

/** A `.ts` file, not a declaration: `skipLibCheck` would silently skip a check kept in a `.d.ts`. */
export function routeCheckPath(projectRoot: string): string {
  return join(projectRoot, ".fast", "routes.check.ts");
}

/**
 * Where each route's `./$types` lives: the project mirrored under `.fast/types`, which tsconfig
 * `rootDirs` lays over the project so `routes/users/./$types` resolves here (PRD-88).
 */
export function routeTypesDir(projectRoot: string): string {
  return join(projectRoot, ".fast", "types");
}

function importSpecifier(fromFile: string, target: string): string {
  const rel = relative(dirname(fromFile), target)
    .split(sep)
    .join("/")
    // A .md module keeps its extension: the `*.md` declaration types it (PRD-164).
    .replace(/\.(tsx|ts|jsx|js)$/, "");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

type RouteKeyTree = Map<string, RouteKeyTree | RouteFileInfo>;

// While dev shows a key collision, the first file in path order keeps the key, so the map
// still renders; the scan's error names both files.
function routeKeyTree(files: RouteFileInfo[]): RouteKeyTree {
  const root: RouteKeyTree = new Map();
  for (const file of [...files].sort((a, b) => a.filePath.localeCompare(b.filePath))) {
    let node: RouteKeyTree | undefined = root;
    for (const part of file.key.slice(0, -1)) {
      const next: RouteKeyTree | RouteFileInfo = node.get(part) ?? new Map();
      if (!(next instanceof Map)) {
        node = undefined;
        break;
      }
      node.set(part, next);
      node = next;
    }
    const last = file.key[file.key.length - 1];
    if (node === undefined || last === undefined || node.has(last)) continue;
    node.set(last, file);
  }
  return root;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// The route id keeps the file's `[name]` form, also under `export const path`; the runtime
// map decides by the same test, so the type and the value cannot disagree.
function hasParams(file: RouteFileInfo): boolean {
  return file.id.includes("[");
}

function routesDataOf(tree: RouteKeyTree): _RoutesData {
  const node: Record<string, string | _RoutesData> = {};
  for (const name of [...tree.keys()].sort()) {
    const value = tree.get(name);
    if (value instanceof Map) node[name] = routesDataOf(value);
    else if (value !== undefined) node[name] = hasParams(value) ? value.id : value.routePath;
  }
  return node;
}

/**
 * The `routes` object's runtime map (PRD-161), from the tree the type is rendered from: a
 * static route's routed path, a param route's id (`/blogs/[slug]`), a folder per key level.
 */
export function routesData(files: RouteFileInfo[]): _RoutesData {
  return routesDataOf(routeKeyTree(files));
}

function renderRouteKeyTree(tree: RouteKeyTree, indent: string): string[] {
  const lines: string[] = [];
  for (const name of [...tree.keys()].sort()) {
    const value = tree.get(name);
    const property = `${indent}readonly ${IDENTIFIER.test(name) ? name : JSON.stringify(name)}`;
    if (value instanceof Map) {
      lines.push(`${property}: {`, ...renderRouteKeyTree(value, `${indent}  `), `${indent}};`);
    } else if (value !== undefined) {
      const id = JSON.stringify(value.id);
      lines.push(`${property}: ${hasParams(value) ? `_RouteFn<${id}>` : id};`);
    }
  }
  return lines;
}

/** The `routes` object's type (PRD-161): a literal URL per static route, a function per param route. */
function renderRoutesType(files: RouteFileInfo[]): string[] {
  const body = renderRouteKeyTree(routeKeyTree(files), "      ");
  return body.length === 0 ? ["    routes: {};"] : ["    routes: {", ...body, "    };"];
}

/**
 * The declaration file that types Ctx<P>, LoaderArgs<P>, socket(P), publish(topic) and the
 * `routes` object, and pulls in the check.
 * With a fast.config.ts, it also registers the config's type, which types preference(name).
 */
export function renderRouteMap(
  files: RouteFileInfo[],
  outFile: string,
  options: { config?: string; typedObject?: boolean } = {},
): string {
  const typedObject = options.typedObject !== false;
  const sockets = new Map<string, string | undefined>();
  for (const file of files) {
    const own = file.exports.names.includes("socket")
      ? importSpecifier(outFile, file.filePath)
      : undefined;
    sockets.set(file.id, sockets.get(file.id) ?? own);
  }
  const lines = [...sockets.keys()].sort().map((id) => {
    const from = sockets.get(id);
    const socket = from === undefined ? "never" : `typeof import(${JSON.stringify(from)}).socket`;
    return `    ${JSON.stringify(id)}: { socket: ${socket} };`;
  });
  const topics = new Map<string, string[]>();
  for (const file of [...files].sort((a, b) => a.filePath.localeCompare(b.filePath))) {
    if (!file.exports.names.includes("socket")) continue;
    const send = `_SocketSend<typeof import(${JSON.stringify(importSpecifier(outFile, file.filePath))}).socket>`;
    for (const topic of file.exports.topics ?? []) {
      topics.set(topic, [...(topics.get(topic) ?? []), send]);
    }
  }
  const topicLines = [...topics.keys()]
    .sort()
    .map((topic) => `    ${JSON.stringify(topic)}: ${(topics.get(topic) ?? []).join(" | ")};`);
  const coreTypes = [
    ...(typedObject && files.some(hasParams) ? ["_RouteFn"] : []),
    ...(topicLines.length === 0 ? [] : ["_SocketSend"]),
  ];
  return [
    "// Generated by fast dev and fast build from the routes directory. Do not edit.",
    '/// <reference path="./routes.check.ts" />',
    ...(coreTypes.length === 0
      ? []
      : [`import type { ${coreTypes.join(", ")} } from "@fast/core";`]),
    "export {};",
    "",
    'declare module "@fast/core" {',
    "  interface RouteMap {",
    ...lines,
    "  }",
    ...(topicLines.length === 0 ? [] : ["  interface TopicMap {", ...topicLines, "  }"]),
    "  interface FastRegister {",
    ...(options.config === undefined
      ? []
      : [
          `    config: typeof import(${JSON.stringify(importSpecifier(outFile, options.config))}) extends { default: infer C } ? C : never;`,
        ]),
    ...(typedObject ? renderRoutesType(files) : []),
    "  }",
    "}",
    "",
  ].join("\n");
}

/**
 * Checks every route module against `Route<id>`, so `tsc` flags a wrongly typed export
 * (`revalidate = "60"`) in a file that annotates nothing.
 */
export function renderRouteCheck(files: RouteFileInfo[], outFile: string): string {
  const ordered = [...files].sort((a, b) => a.filePath.localeCompare(b.filePath));
  const lines = ordered.map((file, index) => {
    const from = JSON.stringify(importSpecifier(outFile, file.filePath));
    return `export type Route${index} = Checked<${JSON.stringify(file.id)}, typeof import(${from})>;`;
  });
  return [
    "// Generated by fast dev and fast build from the routes directory. Do not edit.",
    "// Each line fails tsc when that route file exports something of the wrong type.",
    'import type { _RouteModule, RoutePath } from "@fast/core";',
    "",
    "type Checked<P extends RoutePath, M extends _RouteModule<P>> = M;",
    "",
    ...lines,
    "",
  ].join("\n");
}

function writeIfChanged(outFile: string, next: string): boolean {
  let previous: string | null;
  try {
    previous = readFileSync(outFile, "utf8");
  } catch {
    previous = null;
  }
  if (Object.is(previous, next)) return false;
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, next);
  return true;
}

const TYPES_HEADER =
  "// Generated by fast dev and fast build from the routes directory. Do not edit.";

function stemOf(filePath: string): string {
  return basename(filePath).replace(/\.(tsx|ts|jsx|js|md)$/, "");
}

// Two route files take the same params when their patterns name the same params the same way.
function paramShape(routePath: string): string {
  return routePath
    .split("/")
    .filter((segment) => segment.startsWith(":") || segment.startsWith("*"))
    .sort()
    .join("/");
}

function renderTypesFor(id: string): string {
  return [
    TYPES_HEADER,
    "import type {",
    "  Ctx as RouteCtx,",
    "  LoaderArgs as RouteLoaderArgs,",
    "  PageProps as RoutePageProps,",
    "  ParamsOf,",
    "  Route as RouteExports,",
    '} from "@fast/core";',
    "",
    `type Id = ${JSON.stringify(id)};`,
    "",
    `/** The params of ${id}. */`,
    "export type Params = ParamsOf<Id>;",
    "/** A method handler's context. */",
    "export type Ctx = RouteCtx<Id>;",
    "/** The loader's argument. */",
    "export type LoaderArgs = RouteLoaderArgs<Id>;",
    "/** The page's props; pass `typeof loader` to type `data`. */",
    'export type PageProps<L = undefined> = Omit<RoutePageProps<L>, "params"> & { params: Params };',
    "/** Every export Fast reads from this route file. */",
    "export type Route = RouteExports<Id>;",
    "",
  ].join("\n");
}

// A directory whose route files take different params has no one answer for `./$types`; each
// type is a sentence naming the per-file modules, which is what tsc prints on its use.
function renderAmbiguousTypes(stems: string[]): string {
  const modules = stems.map((stem) => `./${stem}.$types`).join(" or ");
  const hint = JSON.stringify(
    `The route files in this folder take different params: import from ${modules}`,
  );
  return [
    TYPES_HEADER,
    ...["Params", "Ctx", "LoaderArgs", "Route"].map((name) => `export type ${name} = ${hint};`),
    `export type PageProps<L = undefined> = ${hint} | L;`,
    "",
  ].join("\n");
}

/**
 * Every generated `$types` file, by absolute path: `<stem>.$types.d.ts` per route file, and
 * `$types.d.ts` per directory, typed for its routes when they all take the same params.
 */
export function renderRouteTypes(projectRoot: string, files: RouteFileInfo[]): Map<string, string> {
  const out = new Map<string, string>();
  const root = routeTypesDir(projectRoot);
  const byDir = new Map<string, RouteFileInfo[]>();
  for (const file of [...files].sort((a, b) => a.filePath.localeCompare(b.filePath))) {
    const rel = relative(projectRoot, dirname(file.filePath));
    if (rel.startsWith("..") || isAbsolute(rel)) continue;
    const list = byDir.get(rel) ?? [];
    list.push(file);
    byDir.set(rel, list);
  }
  for (const [rel, list] of byDir) {
    const dir = join(root, rel);
    for (const file of list) {
      out.set(join(dir, `${stemOf(file.filePath)}.$types.d.ts`), renderTypesFor(file.id));
    }
    const shapes = new Set(list.map((file) => paramShape(file.routePath)));
    out.set(
      join(dir, "$types.d.ts"),
      shapes.size === 1
        ? renderTypesFor(list[0]?.id ?? "/")
        : renderAmbiguousTypes(list.map((file) => stemOf(file.filePath))),
    );
  }
  return out;
}

// Deletes generated files no route asks for any more, and the folders they leave empty.
function pruneTypes(dir: string, keep: ReadonlySet<string>): boolean {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return true;
  }
  let empty = true;
  for (const name of entries) {
    const full = join(dir, name);
    if (name.endsWith(".d.ts")) {
      if (keep.has(full)) empty = false;
      else rmSync(full, { force: true });
      continue;
    }
    if (pruneTypes(full, keep)) rmSync(full, { recursive: true, force: true });
    else empty = false;
  }
  return empty;
}

function writeRouteTypes(projectRoot: string, files: RouteFileInfo[]): boolean {
  const rendered = renderRouteTypes(projectRoot, files);
  let changed = false;
  for (const [file, content] of rendered) changed = writeIfChanged(file, content) || changed;
  pruneTypes(routeTypesDir(projectRoot), new Set(rendered.keys()));
  return changed;
}

/**
 * Writes the map only when it changed, so an unrelated edit does not churn the type checker.
 * `typedObject: false` (fast.config.ts `routes.typedObject`) leaves the `routes` type out.
 */
export function writeRouteMap(
  projectRoot: string,
  files: RouteFileInfo[],
  options: { typedObject?: boolean } = {},
): boolean {
  const checkFile = routeCheckPath(projectRoot);
  const checkChanged = writeIfChanged(checkFile, renderRouteCheck(files, checkFile));
  const mapFile = routeMapPath(projectRoot);
  const configFile = join(projectRoot, "fast.config.ts");
  const config = existsSync(configFile) ? configFile : undefined;
  const mapChanged = writeIfChanged(
    mapFile,
    renderRouteMap(files, mapFile, { config, typedObject: options.typedObject }),
  );
  const typesChanged = writeRouteTypes(projectRoot, files);
  return checkChanged || mapChanged || typesChanged;
}
