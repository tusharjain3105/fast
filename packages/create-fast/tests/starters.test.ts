import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { copyStarter, isExcluded, listStarters, startersRoot } from "../starters";
import { writeStarter } from "./starter-fixture";

const CREATE_FAST_DIR = resolve(import.meta.dir, "..");
const REPO_ROOT = resolve(CREATE_FAST_DIR, "..", "..");

// ---------------------------------------------------------------------------
// Task 1: listing and validation
// ---------------------------------------------------------------------------
describe("starters - listing", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fast-starters-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("lists every starter sorted by name, with its directory", () => {
    writeStarter(root, "zeta");
    writeStarter(root, "alpha", { kind: "tutorial", nextSteps: [] });
    const starters = listStarters(root);
    expect(starters.map((s) => s.name)).toEqual(["alpha", "zeta"]);
    expect(starters[0]?.kind).toBe("tutorial");
    expect(starters[1]?.dir).toBe(join(root, "zeta"));
    expect(starters[1]?.nextSteps).toEqual(["bun run db:migrate"]);
  });

  it("missing root - lists nothing", () => {
    expect(listStarters(join(root, "nope"))).toEqual([]);
  });

  it("skips a directory without starter.json", () => {
    writeStarter(root, "real");
    rmSync(join(writeStarter(root, "half"), "starter.json"));
    expect(listStarters(root).map((s) => s.name)).toEqual(["real"]);
  });

  it("rejects a starter.json missing a field, naming the file and field", () => {
    const dir = writeStarter(root, "bad");
    writeFileSync(join(dir, "starter.json"), JSON.stringify({ name: "bad", kind: "template" }));
    expect(() => listStarters(root)).toThrow(/bad\/starter\.json.*title/);
  });

  it("rejects an unknown kind", () => {
    writeStarter(root, "odd", { kind: "demo" as "template" });
    expect(() => listStarters(root)).toThrow(/kind/);
  });

  it("rejects a name that differs from its directory", () => {
    writeStarter(root, "dir-name", { name: "other" });
    expect(() => listStarters(root)).toThrow(/dir-name/);
  });

  it("rejects a second tutorial", () => {
    writeStarter(root, "one", { kind: "tutorial" });
    writeStarter(root, "two", { kind: "tutorial" });
    expect(() => listStarters(root)).toThrow(/one, two/);
  });
});

describe("starters - source resolution", () => {
  it("reads the checkout's apps/starters from inside the repo", () => {
    expect(startersRoot(CREATE_FAST_DIR, {})).toBe(join(REPO_ROOT, "apps", "starters"));
  });

  it("reads its own bundled starters/ when installed", () => {
    const installed = mkdtempSync(join(tmpdir(), "fast-installed-"));
    expect(startersRoot(installed, {})).toBe(join(installed, "starters"));
    rmSync(installed, { recursive: true, force: true });
  });

  it("FAST_STARTERS_DIR overrides both, for tests", () => {
    expect(startersRoot(CREATE_FAST_DIR, { FAST_STARTERS_DIR: "/x" })).toBe("/x");
  });
});

// ---------------------------------------------------------------------------
// Task 1: copying
// ---------------------------------------------------------------------------
describe("starters - copy", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fast-starters-copy-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("excludes local data, secrets, tests and installs", () => {
    for (const path of [
      "node_modules/x/index.js",
      "e2e/flow.spec.ts",
      "e2e-prod/a.ts",
      "test-results/x.txt",
      "dist/index.js",
      ".fast/cache",
      "playwright.config.ts",
      "playwright.production.config.ts",
      "db/app.db",
      "db/app.db-wal",
      ".env",
    ]) {
      expect(isExcluded(path)).toBe(true);
    }
    for (const path of ["db/seed.ts", ".env.example", "pages/page.tsx", "db/index.ts"]) {
      expect(isExcluded(path)).toBe(false);
    }
  });

  it("copies the app without excluded files or starter.json", async () => {
    const source = writeStarter(root, "demo");
    const target = join(root, "out");
    await copyStarter(source, target);
    expect(existsSync(join(target, "pages/page.tsx"))).toBe(true);
    expect(existsSync(join(target, "db/seed.ts"))).toBe(true);
    expect(existsSync(join(target, ".env.example"))).toBe(true);
    for (const gone of [
      "starter.json",
      ".env",
      "db/app.db",
      "db/app.db-wal",
      "e2e",
      "playwright.config.ts",
      "test-results",
      "node_modules",
    ]) {
      expect(existsSync(join(target, gone))).toBe(false);
    }
  });

  it("restores a bundled _gitignore as .gitignore", async () => {
    const source = writeStarter(root, "demo");
    rmSync(join(source, ".gitignore"));
    writeFileSync(join(source, "_gitignore"), "node_modules\n");
    const target = join(root, "out");
    await copyStarter(source, target);
    expect(readFileSync(join(target, ".gitignore"), "utf8")).toBe("node_modules\n");
    expect(existsSync(join(target, "_gitignore"))).toBe(false);
  });
});
