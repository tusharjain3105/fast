import { describe, expect, it } from "bun:test";

import { dockerignoreSource } from "../deploy-files";

function patterns(): string[] {
  return dockerignoreSource()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
}

// Docker's rule: the last pattern that matches a path decides, and `!` re-includes. A pattern
// also excludes everything under a directory it matches.
function ignored(path: string): boolean {
  let result = false;
  for (const raw of patterns()) {
    const negated = raw.startsWith("!");
    const pattern = negated ? raw.slice(1) : raw;
    const glob = new Bun.Glob(pattern);
    const parts = path.split("/");
    const hit = parts.some((_, i) => glob.match(parts.slice(0, i + 1).join("/")));
    if (hit) result = !negated;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Review 1: .dockerignore covers nested paths
// ---------------------------------------------------------------------------

describe("dockerignoreSource(): what docker build never sees", () => {
  it("lists the patterns at any depth", () => {
    const list = patterns();
    for (const pattern of [
      "**/.env",
      "**/.env.*",
      "**/*.db",
      "**/*.db-*",
      "**/*.sqlite*",
      "**/node_modules",
      "**/*.pem",
      "**/*.key",
      "**/.git",
      "**/.DS_Store",
      ".fast",
      "coverage",
      "test-results",
      "playwright-report",
      ".vscode",
      ".idea",
    ]) {
      expect(list).toContain(pattern);
    }
  });

  it("excludes secrets, databases and local state nested in subfolders", () => {
    for (const path of [
      ".env",
      ".env.local",
      ".env.example",
      "sub/.env",
      "sub/.env.production",
      "db/app.db",
      "db/app.db-wal",
      "db/app.db-shm",
      "data/x.sqlite",
      "data/x.sqlite3",
      "sub/k.pem",
      "certs/tls.key",
      "node_modules/x/index.js",
      "packages/a/node_modules/y.js",
      ".git/HEAD",
      "sub/.git/HEAD",
      ".fast/dist/server/index.js",
      "routes/.DS_Store",
      "coverage/lcov.info",
      "test-results/x.txt",
      "playwright-report/index.html",
      ".vscode/settings.json",
      ".idea/workspace.xml",
    ]) {
      expect(ignored(path), path).toBe(true);
    }
  });

  it("keeps the app's own files", () => {
    for (const path of [
      "package.json",
      "bun.lock",
      "fast.config.ts",
      "env.ts",
      "routes/index.tsx",
      "db/index.ts",
      "db/migrations/0001_init.sql",
      "public/icon.svg",
      "server/todos.server.ts",
    ]) {
      expect(ignored(path), path).toBe(false);
    }
  });
});
