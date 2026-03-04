import fs from "node:fs";
import { join } from "node:path";
import type { FastComponent } from "../dom/h";
import type { RouteConfig } from "./routes";

export interface ScannedRoute extends RouteConfig {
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
  // biome-ignore lint/suspicious/noExplicitAny: generic layout map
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
        });
      }
    }

    // Second pass: process pages and subdirectories
    for (const file of files) {
      if (file === "_layout.tsx" || file === "_layout.jsx") continue;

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
          layout: closestLayout,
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
