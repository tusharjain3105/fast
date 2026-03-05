import { describe, expect, it } from "bun:test";
import path from "node:path";
import {
  buildManifestSource,
  parseManifestSource,
  type RouteManifest,
} from "../../src/router/manifest-gen";

// ---------------------------------------------------------------------------
// Task 5: manifest generator — source code generation and idempotency
// ---------------------------------------------------------------------------
describe("buildManifestSource() — manifest source code generation", () => {
  it("produces a TypeScript export of the manifest constant", () => {
    const manifest: RouteManifest = { "/": "index.js" };
    const src = buildManifestSource(manifest);
    expect(src).toContain("export const routeManifest");
  });

  it("includes each route path as a key in the manifest", () => {
    const manifest: RouteManifest = {
      "/": "index.js",
      "/about": "about.js",
      "/users/:id": "users-id.js",
    };
    const src = buildManifestSource(manifest);
    expect(src).toContain('"/": "index.js"');
    expect(src).toContain('"/about": "about.js"');
    expect(src).toContain('"/users/:id": "users-id.js"');
  });

  it("produces valid TypeScript (parseable structure)", () => {
    const manifest: RouteManifest = { "/about": "about-BxYZ.js" };
    const src = buildManifestSource(manifest);
    // Must contain an export declaration
    expect(src).toContain("export const routeManifest");
    // Must contain the type annotation
    expect(src).toContain("Record<string, string>");
  });

  it("handles an empty manifest", () => {
    const src = buildManifestSource({});
    expect(src).toContain("routeManifest");
    expect(src).toContain("{}");
  });
});

describe("buildManifestSource() — idempotency", () => {
  it("produces identical output when called twice with the same manifest", () => {
    const manifest: RouteManifest = {
      "/": "index-ABC.js",
      "/about": "about-DEF.js",
    };
    const src1 = buildManifestSource(manifest);
    const src2 = buildManifestSource(manifest);
    expect(src1).toBe(src2);
  });

  it("key order is deterministic (sorted)", () => {
    const manifestA: RouteManifest = { "/z": "z.js", "/a": "a.js" };
    const manifestB: RouteManifest = { "/a": "a.js", "/z": "z.js" };
    expect(buildManifestSource(manifestA)).toBe(buildManifestSource(manifestB));
  });
});

describe("parseManifestSource() — round-trip", () => {
  it("parses back the original manifest from generated source", () => {
    const original: RouteManifest = {
      "/": "index.js",
      "/about": "about.js",
    };
    const src = buildManifestSource(original);
    const parsed = parseManifestSource(src);
    expect(parsed).toEqual(original);
  });
});

describe("buildManifestFromChunks() — chunk discovery", () => {
  it("maps route scanned files to their expected chunk names", async () => {
    // Import here so we don't shadow the other describes
    const { buildManifestFromChunks } = await import("../../src/router/manifest-gen");
    const scannedRoutes = [
      { path: "/", filePath: "/app/pages/index.tsx" },
      { path: "/about", filePath: "/app/pages/about.tsx" },
    ];
    // Simulate chunk files produced by Bun's --splitting
    const chunkFiles = ["index.js", "about.js", "chunk-runtime.js"];

    const manifest = buildManifestFromChunks(
      scannedRoutes as Parameters<typeof buildManifestFromChunks>[0],
      chunkFiles,
      "/app/pages",
    );

    expect(manifest["/"]).toBe("index.js");
    expect(manifest["/about"]).toBe("about.js");
    // runtime chunk not tied to a route — not in manifest
    expect(manifest["chunk-runtime.js"]).toBeUndefined();
  });

  it("returns an empty manifest when no routes match any chunk", async () => {
    const { buildManifestFromChunks } = await import("../../src/router/manifest-gen");
    const manifest = buildManifestFromChunks([], ["runtime.js"], "/app/pages");
    expect(Object.keys(manifest)).toHaveLength(0);
  });
});
