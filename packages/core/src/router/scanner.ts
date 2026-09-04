import fs from "node:fs";
import { join } from "node:path";

import type { FastComponent } from "../dom/h";
import type { HttpMethod, RouteConfig, RouteHandler } from "./routes";

// HTTP method names a route.ts may export. Order is irrelevant to behaviour.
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

export interface WebSocketRoute {
  path: string;
  filePath: string;
}

/**
 * Converts a file-system path segment into a router segment.
 * e.g., '[id]' -> ':id'
 *       '[...slug]' -> '*'
 */
export function convertSegment(segment: string): string {
  if (segment.startsWith("[...") && segment.endsWith("]")) {
    return "*";
  }
  if (segment.startsWith("[") && segment.endsWith("]")) {
    return `:${segment.slice(1, -1)}`;
  }
  // `index`, `page` and `route` name a file rather than a path segment, so a
  // directory holding any of them maps to the directory's own path.
  if (segment === "index" || segment === "page" || segment === "route") {
    return "";
  }
  return segment;
}

/**
 * Scans a directory (usually process.cwd() + '/pages') and returns
 * a list of RouteConfig objects representing the file-system routes.
 *
 * Note: Since this requires `fs`, it should only be called at build-time
 * or during SSR server initialization, NOT on the client.
 */
export function scanPages(dir: string): ScannedRoute[] {
  const routes: ScannedRoute[] = [];

  // Map of directory path to its _layout.tsx component (represented as a string/symbol for now since we aren't actually importing them in the mock)
  // In a real build step, you would generate imports. For this runtime scanner, we just record a placeholder/function.
  // oxlint-disable-next-line typescript/no-explicit-any -- generic layout map
  const layoutMap = new Map<string, FastComponent<any>>();

  function walk(currentDir: string, routePrefix = "") {
    let files: string[] = [];
    try {
      files = fs.readdirSync(currentDir) as string[];
    } catch {
      return;
    }

    // First pass: locate _layout.tsx for the current directory
    for (const file of files) {
      if (file === "_layout.tsx" || file === "_layout.jsx") {
        // We insert a dummy function to represent the imported layout component
        layoutMap.set(currentDir, function Layout() {
          return null;
        } as unknown as FastComponent<any>);
      }
    }

    // Second pass: process pages and subdirectories
    for (const file of files) {
      // Skip _layout files (handled above), ws files, and any _-prefixed helper modules.
      // Files starting with _ are private shared modules (e.g. _shell.tsx), not pages.
      if (file === "_layout.tsx" || file === "_layout.jsx" || file === "ws.ts") continue;
      if (file.startsWith("_")) continue;

      const fullPath = join(currentDir, file);
      const stat = fs.statSync(fullPath);

      if (stat.isDirectory()) {
        walk(fullPath, `${routePrefix}/${convertSegment(file)}`);
      } else if (file.endsWith(".tsx") || file.endsWith(".jsx")) {
        // Strip extension
        const nameWithoutExt = file.replace(/\.(tsx|jsx)$/, "");
        const converted = convertSegment(nameWithoutExt);

        // Validate catch-all placement
        if (converted === "*" && routePrefix) {
          // Ensure it's the last possible segment. Since we loop, we just warn if we're generating a route ending with *
          // Actually, the warning is if a folder is a catch-all but has children. We handle that below conceptually.
        }

        let routePath = `${routePrefix}${converted ? `/${converted}` : ""}`;
        if (routePath === "") routePath = "/"; // Ensure root is / instead of empty scalar

        if (routePath.includes("*") && !routePath.endsWith("*")) {
          console.warn(
            `Catch-all segment [...slug] should be the last segment in route ${routePath}`,
          );
        }

        // Find closest layout
        let closestLayout = null;
        let searchDir = currentDir;
        while (searchDir.startsWith(dir)) {
          if (layoutMap.has(searchDir)) {
            closestLayout = layoutMap.get(searchDir);
            break;
          }
          const parentDir = join(searchDir, "..");
          if (parentDir === searchDir) break;
          searchDir = parentDir;
        }

        routes.push({
          path: routePath,
          page: function Page() {
            return null;
          } as unknown as RouteConfig["page"], // Cast dummy component
          layout: closestLayout ?? undefined,
          filePath: fullPath,
        });
      }
    }
  }

  walk(dir);

  // Sort routes so catch-alls are at the bottom, exact matches are at the top
  // This helps guarantee `matchRoute` tries specific routes before wildcards
  routes.sort((a, b) => {
    if (a.path.includes("*") && !b.path.includes("*")) return 1;
    if (!a.path.includes("*") && b.path.includes("*")) return -1;
    if (a.path.includes(":") && !b.path.includes(":")) return 1;
    if (!a.path.includes(":") && b.path.includes(":")) return -1;
    return a.path.localeCompare(b.path);
  });

  return routes;
}

/**
 * Scans for ws.ts files under the pages/ directory.
 * Returns a list of WebSocketRoute objects.
 * pages/chat/ws.ts -> /ws/chat
 * pages/ws.ts -> /ws
 */
export function scanWebSockets(dir: string): WebSocketRoute[] {
  const wsRoutes: WebSocketRoute[] = [];

  function walk(currentDir: string, routePrefix = "") {
    let files: string[] = [];
    try {
      files = fs.readdirSync(currentDir) as string[];
    } catch {
      return;
    }

    for (const file of files) {
      const fullPath = join(currentDir, file);
      const stat = fs.statSync(fullPath);

      if (stat.isDirectory()) {
        walk(fullPath, `${routePrefix}/${convertSegment(file)}`);
      } else if (file === "ws.ts" || file === "ws.js") {
        // The `ws` filename contributes no segment, matching the route.ts rule
        // documented below. This used to hardcode a "/ws" prefix and append the
        // directory on top, so pages/ws/ws.ts served the doubled "/ws/ws" and
        // pages/chat/ws.ts served "/ws/chat" instead of "/chat".
        wsRoutes.push({
          path: routePrefix === "" ? "/" : routePrefix,
          filePath: fullPath,
        });
      }
    }
  }

  walk(dir);
  return wsRoutes;
}

/**
 * Scans for `route.ts` files under the pages/ directory and extracts their
 * exported HTTP-method handlers (GET, POST, PUT, DELETE, PATCH, HEAD, OPTIONS).
 *
 * Path mapping reuses the page convention (`[id]` -> `:id`, `[...slug]` -> `*`);
 * the `route` filename itself contributes no segment, so:
 *   pages/route.ts          -> /
 *   pages/users/route.ts    -> /users
 *   pages/users/[id]/route.ts -> /users/:id
 *
 * Each module is dynamically imported once at scan time (startup only) so the
 * actual handler functions are available for registration.
 */
export async function scanRouteHandlers(dir: string): Promise<RouteHandler[]> {
  const discovered: Array<{ filePath: string; routePath: string }> = [];

  function walk(currentDir: string, routePrefix = ""): void {
    let files: string[] = [];
    try {
      files = fs.readdirSync(currentDir) as string[];
    } catch {
      return;
    }

    for (const file of files) {
      const fullPath = join(currentDir, file);
      const stat = fs.statSync(fullPath);

      if (stat.isDirectory()) {
        walk(fullPath, `${routePrefix}/${convertSegment(file)}`);
      } else if (file === "route.ts" || file === "route.js") {
        // The route file itself adds no segment; an empty prefix is the root.
        discovered.push({ filePath: fullPath, routePath: routePrefix === "" ? "/" : routePrefix });
      }
    }
  }

  walk(dir);

  const handlers: RouteHandler[] = [];
  for (const { filePath, routePath } of discovered) {
    const module = (await import(filePath)) as Record<string, unknown>;
    for (const method of HTTP_METHODS) {
      const handler = module[method];
      if (typeof handler === "function") {
        handlers.push({
          path: routePath,
          method,
          handler: handler as RouteHandler["handler"],
          filePath,
        });
      }
    }
  }

  return handlers;
}

// ---------------------------------------------------------------------------
// PRD-38: classification by export
//
// `page.tsx` and `route.ts` stop being magic filenames and become the two
// degenerate cases of one rule: a module exporting `default` is a page, a
// module exporting `GET`/`POST`/... serves those methods, and a module doing
// both serves one URL to both audiences.
//
// This scan imports every candidate, which the filename-matched scans never
// had to do. That is the cost of asking what a module exports rather than what
// it is called.
// ---------------------------------------------------------------------------

/** File extensions that can carry a route. */
const ROUTE_EXTENSIONS = [".tsx", ".ts", ".jsx", ".js"] as const;

// oxlint-disable-next-line typescript/no-explicit-any -- page components receive dynamic params
type AnyPage = FastComponent<any>;

export interface ScannedRouteEntry {
  path: string;
  /**
   * The module that supplies the page, or the sole contributor when there is
   * no page. This is what the CLI compiles and serves to the browser.
   */
  filePath: string;
  /** Every file contributing to this path, for error messages. */
  filePaths: string[];
  /** Present when the module has a default export. */
  page?: AnyPage;
  /** Method handlers found on the module. Empty for a page-only route. */
  methods: Partial<Record<HttpMethod, RouteHandler["handler"]>>;
  /**
   * The imported module, so callers can read the config exports (`title`,
   * `renderMode`, `revalidate`, `navigation`) without importing it a second
   * time. Method names are uppercase and config names are camelCase, so the
   * two sets cannot collide.
   */
  module: Record<string, unknown>;
}

export interface ScanRoutesOptions {
  /**
   * Append a cache-busting query to each import so an edited module is picked
   * up. The dev server needs this; a production start does not, and paying it
   * there would re-evaluate every route module on every scan.
   */
  bustCache?: boolean;
}

function isRouteFile(file: string): boolean {
  if (file.endsWith(".d.ts")) return false;
  return ROUTE_EXTENSIONS.some((ext) => file.endsWith(ext));
}

/**
 * `*.server.ts` marks a module the client build replaces with a stub. Under
 * `pages/` a file is a route, so a file that claims to be both has no coherent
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

/**
 * Walks `dir` and returns one entry per route, classified by module exports.
 *
 * Skips the same things the page scan always skipped: `_`-prefixed files and
 * directories (layouts and shared modules), and `ws.ts`, which the websocket
 * scanner owns.
 */
export async function scanRoutes(
  dir: string,
  options: ScanRoutesOptions = {},
): Promise<ScannedRouteEntry[]> {
  const candidates: { filePath: string; routePath: string }[] = [];

  function walk(currentDir: string, routePrefix = ""): void {
    let files: string[] = [];
    try {
      files = fs.readdirSync(currentDir) as string[];
    } catch {
      return;
    }

    for (const file of files) {
      // Underscore marks a module that is not a route: layouts, shared UI,
      // helpers. Checked before the directory test so `_ui/` is skipped whole.
      if (file.startsWith("_")) continue;
      if (file === "ws.ts" || file === "ws.js") continue;

      const fullPath = join(currentDir, file);
      if (fs.statSync(fullPath).isDirectory()) {
        walk(fullPath, `${routePrefix}/${convertSegment(file)}`);
        continue;
      }
      if (!isRouteFile(file)) continue;
      if (isServerModuleName(file)) {
        throw new RouteTableError(
          `${join(currentDir, file)} is under pages/, so it is a route, but its ` +
            `.server. suffix marks it as a server-only module that the client ` +
            `build stubs. Move it out of pages/, or drop the suffix.`,
        );
      }

      const converted = convertSegment(file.replace(/\.(tsx|ts|jsx|js)$/, ""));
      const routePath = `${routePrefix}${converted ? `/${converted}` : ""}` || "/";
      candidates.push({ filePath: fullPath, routePath });
    }
  }

  walk(dir);

  // Several files may legitimately serve one path: `page.tsx` alongside
  // `route.ts` is the classic pair, and it must merge into a single route
  // rather than two entries fighting over the URL. What is *not* legitimate is
  // two files claiming the same capability, which task 6 rejects at startup.
  const byPath = new Map<string, ScannedRouteEntry>();

  for (const { filePath, routePath } of candidates) {
    const specifier = options.bustCache === true ? `${filePath}?scan=${Date.now()}` : filePath;
    let module: Record<string, unknown>;
    try {
      module = (await import(specifier)) as Record<string, unknown>;
    } catch (cause) {
      // Loud, and naming the file. The dev server used to swallow this into an
      // empty handler list, so one bad module 404'd every API route with
      // nothing logged anywhere.
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new RouteTableError(`Failed to load route module ${filePath}: ${detail}`);
    }

    const methods: ScannedRouteEntry["methods"] = {};
    for (const method of HTTP_METHODS) {
      const handler = module[method];
      if (typeof handler === "function") {
        methods[method] = handler as RouteHandler["handler"];
      }
    }

    const page = typeof module.default === "function" ? (module.default as AnyPage) : undefined;

    // Neither a page nor a handler: a helper that happens to sit under pages/.
    // Registering it would create a route that answers nothing.
    if (page === undefined && Object.keys(methods).length === 0) continue;

    const existing = byPath.get(routePath);
    if (existing === undefined) {
      byPath.set(routePath, {
        path: routePath,
        filePath,
        filePaths: [filePath],
        page,
        methods,
        module,
      });
      continue;
    }

    // Two files may serve one path only while their capabilities are disjoint.
    // A page plus a handler is the classic pair; two pages, or two files
    // answering the same method, is a conflict with no defensible winner.
    if (page !== undefined && existing.page !== undefined) {
      throw new RouteTableError(
        `Two files both provide a page for ${routePath}: ${existing.filePath} and ${filePath}.`,
      );
    }
    for (const method of Object.keys(methods) as HttpMethod[]) {
      if (existing.methods[method] !== undefined) {
        throw new RouteTableError(
          `Two files both handle ${method} ${routePath}: ` +
            `${existing.filePaths.join(", ")} and ${filePath}.`,
        );
      }
    }

    existing.filePaths.push(filePath);
    Object.assign(existing.methods, methods);
    if (page !== undefined) {
      existing.page = page;
      // The page module is the one the client bundle needs, so it wins the
      // filePath slot regardless of which file the walk reached first.
      existing.filePath = filePath;
      existing.module = module;
    }
  }

  return [...byPath.values()];
}
