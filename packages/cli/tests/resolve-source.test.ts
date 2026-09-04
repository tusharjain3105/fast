import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resolveSourceFile } from "../src/resolve-source";

/**
 * Resolving a bare specifier to a source file.
 *
 * The resolver used to accept any path `existsSync` liked, and `existsSync` is
 * true for a directory. `@fast/core/server` therefore resolved to the
 * `src/server/` directory rather than `src/server.ts`, and every production
 * build in the repo died with `EISDIR reading file: .../core/src/server`.
 *
 * Nothing caught it because no test ever ran `fast build`.
 */

const DIR = join(process.cwd(), "temp-resolve-source");

beforeAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  mkdirSync(join(DIR, "server"), { recursive: true });
  // The exact shape that broke: a file and a directory with the same stem.
  writeFileSync(join(DIR, "server.ts"), "export const isFile = true;");
  writeFileSync(join(DIR, "server", "context.ts"), "export const nested = true;");

  mkdirSync(join(DIR, "widgets"), { recursive: true });
  writeFileSync(join(DIR, "widgets", "index.ts"), "export const viaIndex = true;");

  writeFileSync(join(DIR, "plain.ts"), "");
  writeFileSync(join(DIR, "component.tsx"), "");
  mkdirSync(join(DIR, "empty-dir"), { recursive: true });
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

describe("resolveSourceFile", () => {
  it("prefers the .ts file over a directory of the same name", () => {
    expect(resolveSourceFile(join(DIR, "server"))).toBe(join(DIR, "server.ts"));
  });

  it("resolves an exact file path unchanged", () => {
    expect(resolveSourceFile(join(DIR, "plain.ts"))).toBe(join(DIR, "plain.ts"));
  });

  it("adds a .ts extension when the bare path has none", () => {
    expect(resolveSourceFile(join(DIR, "plain"))).toBe(join(DIR, "plain.ts"));
  });

  it("adds a .tsx extension when that is what exists", () => {
    expect(resolveSourceFile(join(DIR, "component"))).toBe(join(DIR, "component.tsx"));
  });

  it("falls back to index.ts inside a directory", () => {
    expect(resolveSourceFile(join(DIR, "widgets"))).toBe(join(DIR, "widgets", "index.ts"));
  });

  it("never returns a directory", () => {
    // The failure mode: a directory path handed to the bundler as a module.
    for (const candidate of ["server", "widgets", "empty-dir"]) {
      const resolved = resolveSourceFile(join(DIR, candidate));
      expect(resolved.endsWith("empty-dir")).toBe(false);
    }
  });

  it("returns the original path when nothing resolves, so the bundler reports it", () => {
    const missing = join(DIR, "does-not-exist");
    expect(resolveSourceFile(missing)).toBe(missing);
  });

  it("resolves a nested path under a directory that also has a sibling file", () => {
    expect(resolveSourceFile(join(DIR, "server", "context"))).toBe(
      join(DIR, "server", "context.ts"),
    );
  });
});
