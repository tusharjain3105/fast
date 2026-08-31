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
  if (segment === "index" || segment === "page") {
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
