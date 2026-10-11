// PRD-47 — turning .server.ts files on disk into registered endpoints.
//
// Everything else in this feature was tested in isolation and worked. Nothing
// connected a file to the registry, so an rpc() call in a real app reached a
// caller that posted to an endpoint with an empty registry. This is that wire.

import { describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { findServerModules, moduleNameFor } from "../src/rpc-modules";

function fixture(name: string, files: Record<string, string>): string {
  const root = join(
    process.env.TMPDIR ?? "/tmp",
    `fast-rpc-${name}-${Math.random().toString(36).slice(2)}`,
  );
  for (const [path, contents] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, contents);
  }
  return root;
}

describe("moduleNameFor", () => {
  it("is the project-relative path, which is what the client stub hashes", () => {
    // Both sides derive the id from this string. A mismatch here is a call that
    // can never be answered, and it would look like a 400 with no explanation.
    expect(moduleNameFor("/app", "/app/routes/riffs.server.ts")).toBe("routes/riffs.server.ts");
  });

  it("leaves a path outside the project alone", () => {
    expect(moduleNameFor("/app", "/elsewhere/x.server.ts")).toBe("/elsewhere/x.server.ts");
  });

  it("does not leave a leading separator", () => {
    expect(moduleNameFor("/app", "/app/x.server.ts")).toBe("x.server.ts");
  });
});

describe("findServerModules", () => {
  it("finds them at any depth", () => {
    const root = fixture("depth", {
      "routes/riffs.server.ts": "export const a = 1;",
      "routes/admin/deep/secrets.server.ts": "export const b = 1;",
      "lib/db.server.ts": "export const c = 1;",
    });
    try {
      const found = findServerModules(root)
        .map((p) => moduleNameFor(root, p))
        .sort();
      expect(found).toEqual([
        "lib/db.server.ts",
        "routes/admin/deep/secrets.server.ts",
        "routes/riffs.server.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("ignores files that merely look like one", () => {
    // The same tightness the client stub matcher has, or the two disagree about
    // which files are server modules.
    const root = fixture("lookalike", {
      "observer.ts": "export const a = 1;",
      "myserver.ts": "export const b = 1;",
      "server.ts": "export const c = 1;",
      "server/index.ts": "export const d = 1;",
      "real.server.ts": "export const e = 1;",
    });
    try {
      expect(findServerModules(root).map((p) => moduleNameFor(root, p))).toEqual([
        "real.server.ts",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not walk into node_modules or build output", () => {
    // A dependency's own .server.ts is not this project's endpoint, and a built
    // copy would register the same function twice under a different path.
    const root = fixture("skip", {
      "app.server.ts": "export const a = 1;",
      "node_modules/pkg/x.server.ts": "export const b = 1;",
      ".fast/dist/app.server.ts": "export const c = 1;",
      ".git/hooks/x.server.ts": "export const d = 1;",
    });
    try {
      expect(findServerModules(root).map((p) => moduleNameFor(root, p))).toEqual(["app.server.ts"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns nothing for a project with none", () => {
    const root = fixture("none", { "routes/page.tsx": "export default function P() {}" });
    try {
      expect(findServerModules(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not throw on a directory it cannot read", () => {
    expect(findServerModules("/definitely/not/a/directory")).toEqual([]);
  });
});
