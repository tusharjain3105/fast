import { describe, expect, it } from "bun:test";
import path from "node:path";

import { generateRouteConfig } from "../../src/router/config-gen";
import type { ScannedRoute } from "../../src/router/scanner";

// ---------------------------------------------------------------------------
// Task 3: generateRouteConfig() — produces TypeScript with dynamic imports
// ---------------------------------------------------------------------------
describe("generateRouteConfig() — source code generation", () => {
  const baseDir = "/app/routes";

  it("produces an import for @fast/core", () => {
    const routes: ScannedRoute[] = [
      { path: "/", page: () => null as unknown as Node, filePath: path.join(baseDir, "index.tsx") },
    ];
    const src = generateRouteConfig(routes, baseDir);
    expect(src).toContain('from "@fast/core"');
  });

  it("wraps each page in a dynamic import() call", () => {
    const routes: ScannedRoute[] = [
      { path: "/", page: () => null as unknown as Node, filePath: path.join(baseDir, "index.tsx") },
      {
        path: "/about",
        page: () => null as unknown as Node,
        filePath: path.join(baseDir, "about.tsx"),
      },
    ];
    const src = generateRouteConfig(routes, baseDir);
    expect(src).toContain("import(");
    expect(src).toContain("index.tsx");
    expect(src).toContain("about.tsx");
  });

  it("uses lazy() for each route's page", () => {
    const routes: ScannedRoute[] = [
      { path: "/", page: () => null as unknown as Node, filePath: path.join(baseDir, "index.tsx") },
    ];
    const src = generateRouteConfig(routes, baseDir);
    expect(src).toContain("lazy(");
  });

  it("includes registerRoutes() call", () => {
    const routes: ScannedRoute[] = [
      {
        path: "/about",
        page: () => null as unknown as Node,
        filePath: path.join(baseDir, "about.tsx"),
      },
    ];
    const src = generateRouteConfig(routes, baseDir);
    expect(src).toContain("registerRoutes(");
  });

  it("emits relative paths from the output location", () => {
    const routes: ScannedRoute[] = [
      {
        path: "/users/:id",
        page: () => null as unknown as Node,
        filePath: path.join(baseDir, "users", "[id].tsx"),
      },
    ];
    const src = generateRouteConfig(routes, baseDir);
    // The generated path should be relative (starts with ./)
    expect(src).toMatch(/import\(['"]\..*\[id\]\.tsx['"]\)/);
  });

  it("produces one route entry per scanned route", () => {
    const routes: ScannedRoute[] = [
      { path: "/", page: () => null as unknown as Node, filePath: path.join(baseDir, "index.tsx") },
      {
        path: "/about",
        page: () => null as unknown as Node,
        filePath: path.join(baseDir, "about.tsx"),
      },
      {
        path: "/contact",
        page: () => null as unknown as Node,
        filePath: path.join(baseDir, "contact.tsx"),
      },
    ];
    const src = generateRouteConfig(routes, baseDir);
    // Count occurrences of lazy( to match route count
    const matches = src.match(/lazy\(/g);
    expect(matches).toHaveLength(3);
  });

  it("handles an empty route list without error", () => {
    const src = generateRouteConfig([], baseDir);
    expect(src).toContain("registerRoutes(");
    expect(src).toContain("[]");
  });
});
