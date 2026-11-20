import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { bundleStarters, copyStarter, isExcluded, listStarters, startersRoot } from "../starters";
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
      ".env.local",
      ".env.production",
    ]) {
      expect(isExcluded(path)).toBe(true);
    }
    for (const path of ["db/seed.ts", ".env.example", "routes/index.tsx", "db/index.ts"]) {
      expect(isExcluded(path)).toBe(false);
    }
  });

  it("copies the app without excluded files or starter.json", async () => {
    const source = writeStarter(root, "demo");
    const target = join(root, "out");
    await copyStarter(source, target);
    expect(existsSync(join(target, "routes/index.tsx"))).toBe(true);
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

// ---------------------------------------------------------------------------
// Task 4: bundling into create-fast
// ---------------------------------------------------------------------------
describe("starters - bundle", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "fast-starters-bundle-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("copies every starter with its metadata and without local files", async () => {
    const source = join(root, "apps-starters");
    writeStarter(source, "blog");
    writeStarter(source, "chat");
    const target = join(root, "bundle");
    mkdirSync(join(target, "stale"), { recursive: true });
    expect(await bundleStarters(source, target)).toEqual(["blog", "chat"]);
    expect(existsSync(join(target, "stale"))).toBe(false);
    expect(existsSync(join(target, "blog", "starter.json"))).toBe(true);
    expect(existsSync(join(target, "blog", "_gitignore"))).toBe(true);
    expect(existsSync(join(target, "blog", ".gitignore"))).toBe(false);
    expect(existsSync(join(target, "blog", ".env"))).toBe(false);
    expect(existsSync(join(target, "blog", "db", "app.db"))).toBe(false);
    expect(listStarters(target).map((s) => s.name)).toEqual(["blog", "chat"]);
  });

  it("the packed create-fast carries the bundle, including _gitignore", async () => {
    const pkgDir = join(root, "pkg");
    mkdirSync(pkgDir);
    const manifest = JSON.parse(readFileSync(join(CREATE_FAST_DIR, "package.json"), "utf8"));
    expect(manifest.files).toContain("starters");
    writeFileSync(
      join(pkgDir, "package.json"),
      JSON.stringify({ name: "x", version: "1.0.0", files: manifest.files }),
    );
    writeFileSync(join(pkgDir, ".gitignore"), "starters\n");
    writeStarter(join(root, "src"), "blog");
    await bundleStarters(join(root, "src"), join(pkgDir, "starters"));
    const pack = Bun.spawnSync(["bun", "pm", "pack", "--destination", root], { cwd: pkgDir });
    expect(pack.exitCode).toBe(0);
    const list = Bun.spawnSync(["tar", "-tzf", join(root, "x-1.0.0.tgz")]).stdout.toString();
    expect(list).toContain("package/starters/blog/starter.json");
    expect(list).toContain("package/starters/blog/_gitignore");
    expect(list).toContain("package/starters/blog/routes/index.tsx");
    expect(list).not.toContain(".env\n");
    expect(list).not.toContain("app.db");
  });
});

// ---------------------------------------------------------------------------
// The blog starter teaches the current idioms
// ---------------------------------------------------------------------------
describe("starters - blog layout", () => {
  const layout = readFileSync(join(REPO_ROOT, "apps/starters/blog/routes/_layout.tsx"), "utf8");

  it("renders the nav reactively: no hand-written DOM access in a root layout", () => {
    expect(layout).not.toContain("document.querySelector");
    expect(layout).not.toContain("addEventListener");
  });

  it("styles the current page's nav link through aria-current (PRD-133)", () => {
    expect(layout).toContain("aria-[current=page]:");
  });
});
