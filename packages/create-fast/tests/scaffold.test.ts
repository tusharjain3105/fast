// `bun create fast` scaffolding (PRD-36.4 + scaffolder options).
//
// Tests drive the CLI via flags so no interactive prompt blocks on stdin. One test
// exercises the name prompt by flagging every boolean option (so only the text prompt
// for the name remains) and feeding it through stdin.
//
// The live `fast dev` serve check scaffolds into a REPO-LOCAL temp dir: the generated
// app uses `workspace:*` deps for @fast/*, which only resolve inside the monorepo tree.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const CREATE_FAST = join(REPO_ROOT, "packages", "create-fast", "index.ts");
const CLI = join(REPO_ROOT, "packages", "cli", "src", "index.ts");

// Non-interactive base flags — no styling/db/git/install prompts, nothing installed.
const BASE = ["--no-tailwind", "--no-db", "--no-git", "--no-install"];

async function runScaffold(cwd: string, name: string, args: string[] = BASE): Promise<void> {
  const proc = Bun.spawn(["bun", CREATE_FAST, name, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  await proc.exited;
}

// No name argument — flag every boolean so ONLY the name text-prompt fires; feed stdin.
async function runScaffoldInteractive(cwd: string, name: string): Promise<void> {
  const proc = Bun.spawn(["bun", CREATE_FAST, ...BASE], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  proc.stdin.write(`${name}\n`);
  await proc.stdin.end();
  await proc.exited;
}

function linkWorkspacePackages(appDir: string): void {
  const fastModules = join(appDir, "node_modules", "@fast");
  mkdirSync(fastModules, { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO_ROOT, "packages", pkg), join(fastModules, pkg));
  }
}

// ---------------------------------------------------------------------------
// Base scaffold (no options)
// ---------------------------------------------------------------------------
describe("create-fast — base project", () => {
  let tmpDir: string;
  let appDir: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-test-"));
    await runScaffold(tmpDir, "my-app");
    appDir = join(tmpDir, "my-app");
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("generates the expected base file set (no tailwind/db overlays)", () => {
    for (const f of [
      "package.json",
      "tsconfig.json",
      "pages/_layout.tsx",
      "pages/page.tsx",
      "pages/about/page.tsx",
      "README.md",
      ".env.example",
    ]) {
      expect(existsSync(join(appDir, f))).toBe(true);
    }
    expect(existsSync(join(appDir, "pages/global.css"))).toBe(false);
    expect(existsSync(join(appDir, "db/index.ts"))).toBe(false);
  });

  it("wires @fast/* workspace deps and dev/build/start scripts", () => {
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
    expect(pkg.dependencies["@fast/core"]).toBe("workspace:*");
    expect(pkg.dependencies["@fast/compiler"]).toBe("workspace:*");
    expect(pkg.dependencies["@fast/cli"]).toBe("workspace:*");
    expect(pkg.dependencies.fast).toBeUndefined();
    expect(pkg.scripts.dev).toBe("fast dev");
    expect(pkg.scripts.build).toBe("fast build");
  });

  it("home page demonstrates state() and links to the second page", () => {
    const page = readFileSync(join(appDir, "pages/page.tsx"), "utf8");
    expect(page).toContain("state(");
    expect(page).toContain('href="/about"');
  });
});

// ---------------------------------------------------------------------------
// Tailwind + shadcn-style UI overlay
// ---------------------------------------------------------------------------
describe("create-fast — --tailwind", () => {
  let tmpDir: string;
  let appDir: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-tw-"));
    await runScaffold(tmpDir, "tw-app", ["--tailwind", "--no-db", "--no-git", "--no-install"]);
    appDir = join(tmpDir, "tw-app");
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("adds the Tailwind stylesheet and the UI kit", () => {
    expect(existsSync(join(appDir, "pages/global.css"))).toBe(true);
    expect(existsSync(join(appDir, "pages/_ui/button.tsx"))).toBe(true);
    expect(existsSync(join(appDir, "pages/_ui/card.tsx"))).toBe(true);
    expect(readFileSync(join(appDir, "pages/global.css"), "utf8")).toContain(
      '@import "tailwindcss"',
    );
    expect(readFileSync(join(appDir, "pages/_layout.tsx"), "utf8")).toContain(
      'import "./global.css"',
    );
  });

  it("adds tailwind devDependencies", () => {
    const pkg = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8"));
    expect(pkg.devDependencies.tailwindcss).toBeDefined();
    expect(pkg.devDependencies["@tailwindcss/postcss"]).toBeDefined();
    expect(pkg.devDependencies.postcss).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Database overlay
// ---------------------------------------------------------------------------
describe("create-fast — --db", () => {
  let tmpDir: string;
  let appDir: string;

  beforeEach(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-db-"));
    await runScaffold(tmpDir, "db-app", ["--db", "--no-tailwind", "--no-git", "--no-install"]);
    appDir = join(tmpDir, "db-app");
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("scaffolds db/index.ts, seed, and a migration", () => {
    expect(existsSync(join(appDir, "db/index.ts"))).toBe(true);
    expect(existsSync(join(appDir, "db/seed.ts"))).toBe(true);
    expect(existsSync(join(appDir, "db/migrations/0001_init.sql"))).toBe(true);
    expect(existsSync(join(appDir, "db/migrations/0001_init.down.sql"))).toBe(true);
    // Uses the @fast/core createDb shape (Studio + `fast db:*` compatible).
    expect(readFileSync(join(appDir, "db/index.ts"), "utf8")).toContain("createDb");
  });
});

// ---------------------------------------------------------------------------
// Interactive name prompt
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
    expect(JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")).name).toBe(
      "prompted-app",
    );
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
