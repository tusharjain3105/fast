import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readVerbatimModuleSyntax, transpileForBrowser } from "../src/browser-transpile";

// PRD-99: `import { Ctx } from "@fast/core"` names a type-only export. TypeScript
// elides it; the browser asked @fast/core for an export that does not exist.
const source = [
  'import { Ctx, state } from "@fast/core";',
  'import { unused } from "./unused";',
  'import "./side-effect";',
  'import type { Only } from "./types";',
  "const handler = (ctx: Ctx): Only => ctx as unknown as Only;",
  "export const count = state(0);",
  "export { handler };",
].join("\n");

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "fast-browser-transpile-"));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 1: dev transpile drops imports used only as types
// ---------------------------------------------------------------------------
describe("transpileForBrowser() — imports", () => {
  it("drops a binding used only as a type", async () => {
    const js = await transpileForBrowser(source, "ts");
    expect(js).not.toContain("Ctx");
  });

  it("drops an import whose binding is never used", async () => {
    const js = await transpileForBrowser(source, "ts");
    expect(js).not.toContain("./unused");
  });

  it("keeps a used value import", async () => {
    const js = await transpileForBrowser(source, "ts");
    expect(js).toMatch(/import\s*\{\s*state\s*\}\s*from\s*"@fast\/core"/);
  });

  it("keeps a side-effect import", async () => {
    const js = await transpileForBrowser(source, "ts");
    expect(js).toContain('"./side-effect"');
  });

  it("drops an import type statement", async () => {
    const js = await transpileForBrowser(source, "ts");
    expect(js).not.toContain("./types");
  });

  it("verbatimModuleSyntax — keeps imports as written", async () => {
    const js = await transpileForBrowser(source, "ts", { verbatimModuleSyntax: true });
    expect(js).toContain("Ctx");
    expect(js).toContain("./unused");
    expect(js).toContain('"./side-effect"');
    expect(js).not.toContain("./types");
  });

  it("drops type-only imports from tsx too", async () => {
    const tsx =
      'import { Ctx } from "@fast/core";\nexport const f = (c: Ctx) => <p>{String(c)}</p>;';
    const js = await transpileForBrowser(tsx, "tsx");
    expect(js).not.toContain("Ctx");
  });
});

describe("readVerbatimModuleSyntax() — the app's tsconfig", () => {
  it("is false with no tsconfig", () => {
    expect(readVerbatimModuleSyntax(tmpDir)).toBe(false);
  });

  it("is false when the tsconfig does not set it", () => {
    writeFileSync(join(tmpDir, "tsconfig.json"), '{ "compilerOptions": { "strict": true } }');
    expect(readVerbatimModuleSyntax(tmpDir)).toBe(false);
  });

  it("reads it from a tsconfig with comments and trailing commas", () => {
    writeFileSync(
      join(tmpDir, "tsconfig.json"),
      '{\n  // strict imports\n  "compilerOptions": { "verbatimModuleSyntax": true, },\n}',
    );
    expect(readVerbatimModuleSyntax(tmpDir)).toBe(true);
  });

  it("follows a relative extends", () => {
    mkdirSync(join(tmpDir, "base"));
    writeFileSync(
      join(tmpDir, "base", "tsconfig.base.json"),
      '{ "compilerOptions": { "verbatimModuleSyntax": true } }',
    );
    writeFileSync(join(tmpDir, "tsconfig.json"), '{ "extends": "./base/tsconfig.base.json" }');
    expect(readVerbatimModuleSyntax(tmpDir)).toBe(true);
  });

  it("lets the app's own setting override the one it extends", () => {
    writeFileSync(
      join(tmpDir, "tsconfig.base.json"),
      '{ "compilerOptions": { "verbatimModuleSyntax": true } }',
    );
    writeFileSync(
      join(tmpDir, "tsconfig.json"),
      '{ "extends": "./tsconfig.base.json", "compilerOptions": { "verbatimModuleSyntax": false } }',
    );
    expect(readVerbatimModuleSyntax(tmpDir)).toBe(false);
  });

  it("is false for a tsconfig that does not parse", () => {
    writeFileSync(join(tmpDir, "tsconfig.json"), "{ not json");
    expect(readVerbatimModuleSyntax(tmpDir)).toBe(false);
  });
});

describe("dev server — every browser transpile goes through transpileForBrowser()", () => {
  it("constructs no browser Bun.Transpiler of its own", () => {
    const cli = readFileSync(join(import.meta.dir, "../src/index.ts"), "utf8");
    const own = cli.match(/new Bun\.Transpiler\(\{[^}]*target:\s*"browser"/g) ?? [];
    expect(own.length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 1: fast build output drops them too
// ---------------------------------------------------------------------------
describe("Bun.build — client bundle", () => {
  it("bundles a module that imports a type-only export without type", async () => {
    writeFileSync(
      join(tmpDir, "lib.ts"),
      "export type { Ctx } from './types';\nexport const state = (n: number): number => n;",
    );
    writeFileSync(join(tmpDir, "types.ts"), "export interface Ctx { url: string }");
    writeFileSync(
      join(tmpDir, "page.ts"),
      "import { Ctx, state } from './lib';\nexport const f = (c: Ctx): number => state(c.url.length);",
    );
    const result = await Bun.build({
      entrypoints: [join(tmpDir, "page.ts")],
      target: "browser",
      format: "esm",
    });
    expect(result.success).toBe(true);
    const js = (await result.outputs[0]?.text()) ?? "";
    expect(js).not.toContain("Ctx");
  });
});
