// PRD-48 criterion 1 — the scan, and what it refuses to load.
//
// The important test here is the fail-closed one. A _middleware.ts that throws
// while importing must make its paths refuse to serve. The tempting
// implementation catches the error and returns a shorter chain, which serves
// /admin unguarded and logs a warning nobody reads.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MiddlewareError } from "../../src/middleware/errors";
import {
  findMiddlewareFiles,
  loadMiddlewareEntries,
  scanMiddleware,
} from "../../src/middleware/scan";

const PASS_THROUGH = `export default async (ctx, next) => next();\n`;

let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "fast-mw-"));
  await mkdir(join(root, "ok", "admin"), { recursive: true });
  await writeFile(join(root, "ok", "_middleware.ts"), PASS_THROUGH);
  await writeFile(join(root, "ok", "admin", "_middleware.ts"), PASS_THROUGH);
  await writeFile(join(root, "ok", "page.tsx"), `export default () => null;\n`);

  await mkdir(join(root, "throws"), { recursive: true });
  await writeFile(join(root, "throws", "_middleware.ts"), `throw new Error("boom");\n`);

  await mkdir(join(root, "no-default"), { recursive: true });
  await writeFile(join(root, "no-default", "_middleware.ts"), `export const x = 1;\n`);

  await mkdir(join(root, "not-a-function"), { recursive: true });
  await writeFile(join(root, "not-a-function", "_middleware.ts"), `export default 42;\n`);

  await mkdir(join(root, "dynamic", "users", "[id]"), { recursive: true });
  await writeFile(join(root, "dynamic", "users", "[id]", "_middleware.ts"), PASS_THROUGH);

  await mkdir(join(root, "empty"), { recursive: true });
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("scanMiddleware() — discovery", () => {
  it("finds one entry per _middleware file, with its prefix", async () => {
    const entries = await scanMiddleware(join(root, "ok"));
    expect(entries.map((e) => e.prefix).sort()).toEqual(["", "/admin"]);
  });

  it("converts a dynamic directory to its router form", async () => {
    const entries = await scanMiddleware(join(root, "dynamic"));
    expect(entries.map((e) => e.prefix)).toEqual(["/users/:id"]);
  });

  it("returns an empty list for a tree with no middleware", async () => {
    expect(await scanMiddleware(join(root, "empty"))).toEqual([]);
  });

  it("records the absolute file path so a later refusal can name it", async () => {
    const entries = await scanMiddleware(join(root, "ok"));
    expect(entries.every((e) => e.filePath.endsWith("_middleware.ts"))).toBe(true);
  });
});

describe("scanMiddleware() — failing closed", () => {
  it("raises rather than skipping a module that throws at import", async () => {
    const attempt = scanMiddleware(join(root, "throws"));
    await expect(attempt).rejects.toBeInstanceOf(MiddlewareError);
  });

  it("names the file in the error, since that is the only way to find it", async () => {
    const attempt = scanMiddleware(join(root, "throws"));
    await expect(attempt).rejects.toThrow(/_middleware\.ts/);
  });

  it("raises when the module has no default export", async () => {
    await expect(scanMiddleware(join(root, "no-default"))).rejects.toBeInstanceOf(MiddlewareError);
  });

  it("raises when the default export is not a function", async () => {
    await expect(scanMiddleware(join(root, "not-a-function"))).rejects.toBeInstanceOf(
      MiddlewareError,
    );
  });
});

// ---------------------------------------------------------------------------
// A built server has no routes/ to walk
// ---------------------------------------------------------------------------

describe("findMiddlewareFiles() - locating without importing", () => {
  it("lists a module that would throw on import, since nothing is imported", () => {
    const found = findMiddlewareFiles(join(root, "throws"));
    expect(found.map((location) => location.prefix)).toEqual([""]);
  });
});

describe("loadMiddlewareEntries() - the manifest refuses what the scan refuses", () => {
  it("raises a MiddlewareError naming the file when a load throws", async () => {
    const sources = [
      {
        filePath: "routes/admin/_middleware.ts",
        prefix: "/admin",
        load: () => {
          throw new Error("boom");
        },
      },
    ];
    const error = await loadMiddlewareEntries(sources).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MiddlewareError);
    expect((error as Error).message).toContain("routes/admin/_middleware.ts");
  });

  it("raises for a module whose default export is not a function", async () => {
    const sources = [{ filePath: "routes/_middleware.ts", prefix: "", load: () => ({ x: 1 }) }];
    await expect(loadMiddlewareEntries(sources)).rejects.toBeInstanceOf(MiddlewareError);
  });

  it("accepts a module object handed over by a static import", async () => {
    const middleware = (): Response => new Response("ok");
    const sources = [
      { filePath: "routes/_middleware.ts", prefix: "", load: () => ({ default: middleware }) },
    ];
    const entries = await loadMiddlewareEntries(sources);
    expect(entries[0]?.middleware).toBe(middleware);
  });
});
