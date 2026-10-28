import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// ---------------------------------------------------------------------------
// PRD-108: Fast ships no ORM. An app that wants Drizzle installs it itself.
// ---------------------------------------------------------------------------

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const FORBIDDEN = /drizzle|@fast\/db/i;

const PATTERNS = [
  "packages/*/src/**/*.{ts,tsx,js,css}",
  "packages/*/package.json",
  "packages/create-fast/*.ts",
  "packages/create-fast/templates/**/*",
  "apps/**/package.json",
  "bench/**/package.json",
  "package.json",
  "tsconfig.json",
];

function scannedFiles(): string[] {
  const files = new Set<string>();
  for (const pattern of PATTERNS) {
    const glob = new Bun.Glob(pattern);
    // Only templates ship dotfiles. Elsewhere a dot folder is temp or tooling, such as the
    // apps/.create-fast-serve-* app another test creates and deletes while this one walks.
    const dot = pattern.startsWith("packages/create-fast/templates/");
    for (const path of glob.scanSync({ cwd: REPO_ROOT, dot })) {
      if (path.includes("node_modules") || path.includes(".fast/")) continue;
      files.add(path);
    }
  }
  return [...files].sort();
}

describe("repo: no Drizzle", () => {
  it("packages/db is gone", () => {
    expect(existsSync(join(REPO_ROOT, "packages", "db"))).toBe(false);
  });

  it("scans a real file set", () => {
    const files = scannedFiles();
    expect(files).toContain("packages/core/src/index.ts");
    expect(files).toContain("packages/auth/package.json");
  });

  it("no package source, manifest or template mentions drizzle or @fast/db", () => {
    const offenders = scannedFiles().filter((path) =>
      FORBIDDEN.test(readFileSync(join(REPO_ROOT, path), "utf8")),
    );
    expect(offenders).toEqual([]);
  });
});
