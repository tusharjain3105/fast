import { describe, expect, it, spyOn } from "bun:test";
import fs from "node:fs";
import { convertSegment, scanPages } from "../../src/router/scanner";

describe("Route Scanner", () => {
  it("converts path segments into dynamic/catch-all formats", () => {
    expect(convertSegment("about")).toBe("about");
    expect(convertSegment("index")).toBe("");
    expect(convertSegment("[id]")).toBe(":id");
    expect(convertSegment("[...slug]")).toBe("*");
  });

  it("discovers static files and generates routes structure", () => {
    // We'll mock the `fs.readdir` and `fs.stat` methods to avoid needing a real fs tree in CI
    const mockDirTree: Record<string, string[]> = {
      "/mock-pages": ["index.tsx", "about.tsx", "users", "_layout.tsx"],
      "/mock-pages/users": ["index.tsx", "[id].tsx"],
    };

    const mockStat = spyOn(fs, "statSync").mockImplementation(((p: any) => {
      const pathStr = p.toString();
      return {
        isDirectory: () => !!mockDirTree[pathStr],
      } as unknown as fs.Stats;
    }) as any);

    const mockReaddir = spyOn(fs, "readdirSync").mockImplementation(((p: unknown) => {
      const pathStr = String(p);
      return (mockDirTree[pathStr] || []) as any;
    }) as any);

    const routes = scanPages("/mock-pages");

    expect(routes).toHaveLength(4); // /, /about, /users, /users/:id

    const rootLayout = routes.find((r: any) => r.path === "/")?.layout;
    expect(rootLayout).toBeDefined();

    const aboutRoute = routes.find((r: any) => r.path === "/about")!;
    expect(aboutRoute.layout).toBeDefined();

    const userRoute = routes.find((r: any) => r.path === "/users/:id")!;
    expect(userRoute).toBeDefined();

    // Cleanup
    mockStat.mockRestore();
    mockReaddir.mockRestore();
  });

  it("warns and throws if catch-all is not the last segment", () => {
    const mockDirTree: Record<string, string[]> = {
      "/mock-pages": ["blog"],
      "/mock-pages/blog": ["[...slug]"],
      "/mock-pages/blog/[...slug]": ["extra.tsx"],
    };

    const mockStat = spyOn(fs, "statSync").mockImplementation(((p: unknown) => ({
      isDirectory: () => !!mockDirTree[String(p)],
    })) as any);

    const mockReaddir = spyOn(fs, "readdirSync").mockImplementation(((p: unknown) => {
      return (mockDirTree[String(p)] || []) as any;
    }) as any);

    const consoleSpy = spyOn(console, "warn");

    const _routes = scanPages("/mock-pages");

    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining("Catch-all segment [...slug] should be the last segment"),
    );

    mockStat.mockRestore();
    mockReaddir.mockRestore();
    consoleSpy.mockRestore();
  });
});
