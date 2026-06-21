// PRD-36.4 — `bun create fast` scaffolding.
//
// File-generation assertions run against a /tmp scaffold. The live `fast dev`
// serve check scaffolds into a REPO-LOCAL temp dir instead: the generated app
// uses `workspace:*` deps for @fast/*, which only resolve inside the monorepo
// tree (the packages aren't published to npm), so a /tmp project cannot
// `bun install` or resolve `@fast/core`. A repo-local dir resolves it via the
// repo's node_modules — the same way the example apps run under `fast dev`.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const CREATE_FAST = join(REPO_ROOT, "packages", "create-fast", "index.ts");
const CLI = join(REPO_ROOT, "packages", "cli", "src", "index.ts");

async function runScaffold(cwd: string, name: string): Promise<void> {
  const proc = Bun.spawn(["bun", CREATE_FAST, name], { cwd, stdout: "pipe", stderr: "pipe" });
  await proc.exited;
}

// Run with NO name argument and feed the name through the interactive prompt's stdin.
async function runScaffoldInteractive(cwd: string, name: string): Promise<void> {
  const proc = Bun.spawn(["bun", CREATE_FAST], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(`${name}\n`);
  await proc.stdin.end();
  await proc.exited;
}

// Link the @fast/* workspace packages into the scaffold's node_modules — exactly
// what `bun install` produces for a workspace member. Without this, the dev
// server can't resolve `@fast/core/jsx-dev-runtime` when SSR-importing the pages.
function linkWorkspacePackages(appDir: string): void {
  const fastModules = join(appDir, "node_modules", "@fast");
  mkdirSync(fastModules, { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO_ROOT, "packages", pkg), join(fastModules, pkg));
  }
}

// ---------------------------------------------------------------------------
// File generation + content
// ---------------------------------------------------------------------------
describe("create-fast — generated project files", () => {
  let tmpDir: string;
  let appDir: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-test-"));
    await runScaffold(tmpDir, "my-app");
    appDir = join(tmpDir, "my-app");
  });

  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("generates the expected file set", () => {
    for (const f of [
      "package.json",
      "tsconfig.json",
      ".oxlintrc.json",
      ".oxfmtrc.json",
      "pages/_layout.tsx",
      "pages/page.tsx",
      "pages/about/page.tsx",
    ]) {
      expect(existsSync(join(appDir, f))).toBe(true);
    }
  });

  it("does not copy compiled artifacts into the template output", () => {
    expect(existsSync(join(appDir, "pages/page.js"))).toBe(false);
  });

  it("wires @fast/* workspace deps and dev/build/start scripts in package.json", () => {
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
    expect(pkg.dependencies["@fast/core"]).toBe("workspace:*");
    expect(pkg.dependencies["@fast/compiler"]).toBe("workspace:*");
    expect(pkg.dependencies["@fast/cli"]).toBe("workspace:*");
    expect(pkg.dependencies.fast).toBeUndefined();
    expect(pkg.scripts.dev).toBe("fast dev");
    expect(pkg.scripts.build).toBe("fast build");
    expect(pkg.scripts.start).toBe("fast start");
  });

  it("home page demonstrates state() and links to the second page", () => {
    const page = readFileSync(join(appDir, "pages/page.tsx"), "utf8");
    expect(page).toContain("state(");
    expect(page).toContain('href="/about"');
  });
});

// ---------------------------------------------------------------------------
// Interactive prompt — no name argument
// ---------------------------------------------------------------------------
describe("create-fast — prompts for a name when none is given", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-prompt-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("scaffolds using the name entered at the prompt", async () => {
    await runScaffoldInteractive(tmpDir, "prompted-app");
    const appDir = join(tmpDir, "prompted-app");
    expect(existsSync(join(appDir, "package.json"))).toBe(true);
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
    expect(pkg.name).toBe("prompted-app");
  });
});

// ---------------------------------------------------------------------------
// Live serve — fast dev responds with SSR HTML
// ---------------------------------------------------------------------------
describe("create-fast — fast dev serves the scaffold", () => {
  let repoTmp: string;

  beforeEach(() => {
    repoTmp = mkdtempSync(join(REPO_ROOT, ".create-fast-serve-"));
  });

  afterEach(() => rmSync(repoTmp, { recursive: true, force: true }));

  it("serves SSR HTML containing the counter", async () => {
    await runScaffold(repoTmp, "serve-app");
    const appDir = join(repoTmp, "serve-app");
    linkWorkspacePackages(appDir);
    const port = 8791;

    const server = Bun.spawn(["bun", CLI, "dev", appDir, "--port", String(port)], {
      cwd: REPO_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });

    try {
      let html = "";
      for (let i = 0; i < 50; i++) {
        try {
          const res = await fetch(`http://localhost:${port}/`);
          if (res.ok) {
            html = await res.text();
            break;
          }
        } catch {
          // server not up yet
        }
        await Bun.sleep(150);
      }
      expect(html).toContain("⚡ Fast");
      expect(html).toContain("Count:");
    } finally {
      server.kill();
      await server.exited;
    }
  }, 20000);
});
