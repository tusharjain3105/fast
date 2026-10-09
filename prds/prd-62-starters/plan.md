# Starters Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `bun create fast` can scaffold complete apps ("starters") from `apps/starters/<name>`, chosen through a two-step prompt or `--tutorial` / `--template <name>`, and ships a blog template proven end to end.

**Architecture:** Two new focused modules in `create-fast`: `starters.ts` (list, validate, copy, bundle starters) and `manifest.ts` (pin `@fast/*` deps plus `overrides`). `index.ts` gains a start-resolution step and a starter scaffold path beside the untouched blank path. The release packs starters into create-fast through a `beforePack` hook so `@fast/cli` never imports create-fast.

**Tech Stack:** Bun, TypeScript, `prompts`, `kleur`, `bun test`, Playwright (e2e and `verify:scaffold`).

**Spec:** `prds/prd-62-starters/prd.md`

## Global Constraints

- Project coding rules in `CLAUDE.md`: no classes, explicit return types, no `any`, named function declarations at module level, `Object.is` for same-value checks, `??` over `||`, double quotes, 2 spaces, 100 columns.
- Tests use `it()`, never `test()` (Playwright specs excepted). Describe names follow the file's existing `"create-fast — topic"` pattern only where the file already uses it; new names use a hyphen: `"create-fast - starters"`. No em dashes in new code, comments, commits.
- Comments only for the non-obvious why.
- Blank app output stays byte-for-byte as today (file list pinned in Task 3).
- `apps/blog` is not modified.
- Starter metadata fields: `name`, `title`, `description`, `kind` (`"tutorial"` | `"template"`), `nextSteps` (string array). At most one `tutorial`.
- Excluded from every starter copy: `node_modules`, `e2e`, `e2e-prod`, `test-results`, `dist`, `.fast`, `playwright*.config.ts`, `*.db`, `*.db-*`, `.env`.
- After each task: `bun test packages/create-fast packages/cli` green, `bun run check` green.
- Commit per task on branch `feat/starters`, message ending with:
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`

## Findings this plan relies on (verified 2026-10-10)

- A packed `@fast/session` declares `"@fast/db": "1.1.1"`. Installing it from a `file:` tarball fails (`@fast/db@1.1.1 failed to resolve`, registry 404) unless the app's `overrides` maps `@fast/db` to its tarball; with the override it installs.
- `bun pm pack` includes a directory listed in `files` even when `.gitignore` ignores it.
- `prompts` spins at 100% CPU when stdin hits EOF during a prompt. Polling a flag set on `process.stdin` `"end"` while a prompt is open and exiting 1 fixes it; piped answers, including `\x1b[B` (down arrow) for a select, still work.
- Today's blank file lists:
  - plain: `.env.example .oxfmtrc.json .oxlintrc.json package.json pages/_layout.tsx pages/about/page.tsx pages/page.tsx README.md tsconfig.json`
  - `--tailwind --db --auth`: the plain list plus `db/index.ts db/migrations/0001_init.down.sql db/migrations/0001_init.sql db/seed.ts pages/_ui/button.tsx pages/_ui/card.tsx pages/_ui/input.tsx pages/admin/_middleware.ts pages/admin/page.tsx pages/global.css pages/login.tsx pages/logout.ts pages/todos/page.tsx server/todos.server.ts`

## Review Focus

1. **Stdin closed at a prompt** (CI running `bun create fast app` with no flags): expect exit 1 with "stdin closed" guidance, never a hang. Test in Task 3.
2. **`--template` with no name**: expect exit 1 listing available templates, not a crash or the blank app. Test in Task 3.
3. **Existing scripts that pass only feature flags** (`--tailwind --db`): expect the blank app with no new prompt. Test in Task 3.
4. **A starter's `.gitignore` after packing**: npm-style packers drop or reinterpret nested `.gitignore`, so bundles store it as `_gitignore` and scaffolds restore it. Test in Tasks 1 and 4.
5. **Local secrets and data leaking into a scaffold**: a developer's `apps/starters/blog/.env` and `db/app.db` must never reach a user's project or the tarball. Tests in Tasks 1 and 4.

## File Structure

| File | Responsibility |
|---|---|
| `packages/create-fast/starters.ts` (new) | `Starter` type, `startersRoot`, `listStarters`, `isExcluded`, `copyStarter`, `bundleStarters` |
| `packages/create-fast/manifest.ts` (new) | `Manifest` type, `FAST_BASE_DEPS`, `pinFastDeps` |
| `packages/create-fast/index.ts` | Start resolution, stdin-safe prompts, blank and starter scaffold paths |
| `packages/create-fast/tests/starter-fixture.ts` (new) | `writeStarter()` test helper |
| `packages/create-fast/tests/starters.test.ts` (new) | Listing, validation, exclusions, copy, bundle, pack |
| `packages/create-fast/tests/manifest.test.ts` (new) | `pinFastDeps` |
| `packages/create-fast/tests/scaffold.test.ts` | CLI flow, conflicts, blank file lists, release fixture with all packages |
| `packages/cli/src/releases.ts` | `beforePack` option on `runRelease` |
| `packages/cli/tests/releases.test.ts` | `beforePack` runs before packing |
| `scripts/release.ts` | Bundle starters before pack, remove bundle after |
| `scripts/verify-scaffold.ts` | Pack all packages, bundle starters, verify each starter |
| `apps/starters/blog/**` (new) | The blog template |
| `package.json` (root) | `apps/starters/*` workspace, starter e2e in `test:e2e` |
| `.gitignore` | `/packages/create-fast/starters` |
| `.claude/skills/sync-create-fast/SKILL.md` | Starters in sync scope |

---

### Task 1: Starter listing, validation and copy

**Files:**
- Create: `packages/create-fast/starters.ts`
- Create: `packages/create-fast/tests/starter-fixture.ts`
- Create: `packages/create-fast/tests/starters.test.ts`
- Modify: `package.json` (root `workspaces`)
- Modify: `packages/create-fast/package.json` (`files`)

**Interfaces:**
- Consumes: `findMonorepoRoot(startDir: string): string | null` from `packages/create-fast/releases.ts`
- Produces:
  - `type StarterKind = "tutorial" | "template"`
  - `interface Starter { name: string; title: string; description: string; kind: StarterKind; nextSteps: string[]; dir: string }`
  - `startersRoot(createFastDir: string, env?: Record<string, string | undefined>): string`
  - `listStarters(root: string): Starter[]` (sorted by name; throws `Error` on invalid metadata or a second tutorial; `[]` when `root` is missing)
  - `isExcluded(relativePath: string): boolean`
  - `copyStarter(source: string, target: string): Promise<void>` (never copies `starter.json`; restores `_gitignore` to `.gitignore`)
  - test helper `writeStarter(root: string, name: string, meta?: Partial<StarterMeta>): string`

- [ ] **Step 1: Create the branch**

```bash
git switch -c feat/starters
```

- [ ] **Step 2: Write the fixture helper**

`packages/create-fast/tests/starter-fixture.ts`:

```ts
// Builds a starter directory the way apps/starters/<name> looks, including the
// files a copy must leave behind.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface StarterMeta {
  name: string;
  title: string;
  description: string;
  kind: "tutorial" | "template";
  nextSteps: string[];
}

export function writeStarter(root: string, name: string, meta: Partial<StarterMeta> = {}): string {
  const dir = join(root, name);
  const files: Record<string, string> = {
    "starter.json": JSON.stringify({
      name,
      title: `Title ${name}`,
      description: `Description ${name}`,
      kind: "template",
      nextSteps: ["bun run db:migrate"],
      ...meta,
    }),
    "package.json": JSON.stringify({
      name: `starter-${name}`,
      private: true,
      type: "module",
      scripts: { dev: "fast dev", "db:migrate": "fast db:migrate" },
      dependencies: {
        "@fast/core": "workspace:*",
        "@fast/compiler": "workspace:*",
        "@fast/cli": "workspace:*",
        "@fast/session": "workspace:*",
      },
      devDependencies: { typescript: "latest" },
    }),
    "README.md": `# starter-${name}\n\nWhat this starter shows.\n`,
    "pages/page.tsx": "export default function Home() { return <h1>Home</h1>; }\n",
    ".gitignore": "node_modules\n.env\n*.db\n",
    ".env.example": "SESSION_SECRET=\n",
    ".env": "SESSION_SECRET=local-secret\n",
    "db/app.db": "sqlite",
    "db/app.db-wal": "wal",
    "db/seed.ts": "export {};\n",
    "e2e/flow.spec.ts": "// e2e\n",
    "playwright.config.ts": "export default {};\n",
    "test-results/x.txt": "x",
    "node_modules/x/index.js": "x",
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}
```

- [ ] **Step 3: Write the failing tests**

`packages/create-fast/tests/starters.test.ts`:

```ts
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
```

- [ ] **Step 4: Run the tests to see them fail**

Run: `bun test packages/create-fast/tests/starters.test.ts`
Expected: FAIL, `Cannot find module '../starters'`.

- [ ] **Step 5: Implement `starters.ts`**

`packages/create-fast/starters.ts`:

```ts
// Starters: complete apps create-fast copies instead of assembling overlays.
// They live in apps/starters/<name> in the repo and are bundled into a packed
// create-fast at release (bundleStarters, Task 4).

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cp, rename } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";

import { findMonorepoRoot } from "./releases";

export type StarterKind = "tutorial" | "template";

export interface Starter {
  name: string;
  title: string;
  description: string;
  kind: StarterKind;
  nextSteps: string[];
  dir: string;
}

const KINDS: StarterKind[] = ["tutorial", "template"];
const EXCLUDED_DIRS = new Set(["node_modules", "e2e", "e2e-prod", "test-results", "dist", ".fast"]);

/**
 * The checkout's apps/starters when this create-fast runs from the repo, else
 * the copy bundled beside it. FAST_STARTERS_DIR lets tests point at a fixture.
 */
export function startersRoot(
  createFastDir: string,
  env: Record<string, string | undefined> = process.env,
): string {
  if (env.FAST_STARTERS_DIR !== undefined) return env.FAST_STARTERS_DIR;
  const repo = findMonorepoRoot(createFastDir);
  return repo === null ? join(createFastDir, "starters") : join(repo, "apps", "starters");
}

function readStarter(dir: string): Starter {
  const file = join(dir, "starter.json");
  const where = `${basename(dir)}/starter.json`;
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  for (const field of ["name", "title", "description"]) {
    const value = raw[field];
    if (typeof value !== "string" || value === "") {
      throw new Error(`${where}: "${field}" must be a non-empty string`);
    }
  }
  if (!KINDS.includes(raw.kind as StarterKind)) {
    throw new Error(`${where}: "kind" must be one of ${KINDS.join(", ")}`);
  }
  const steps = raw.nextSteps;
  if (!Array.isArray(steps) || steps.some((step) => typeof step !== "string")) {
    throw new Error(`${where}: "nextSteps" must be an array of strings`);
  }
  if (raw.name !== basename(dir)) {
    throw new Error(`${where}: "name" must match its directory, ${basename(dir)}`);
  }
  return {
    name: raw.name as string,
    title: raw.title as string,
    description: raw.description as string,
    kind: raw.kind as StarterKind,
    nextSteps: steps as string[],
    dir,
  };
}

export function listStarters(root: string): Starter[] {
  if (!existsSync(root)) return [];
  const starters = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "starter.json")))
    .map((entry) => readStarter(join(root, entry.name)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const tutorials = starters.filter((starter) => starter.kind === "tutorial");
  if (tutorials.length > 1) {
    throw new Error(`Only one tutorial starter is allowed: ${tutorials.map((s) => s.name).join(", ")}`);
  }
  return starters;
}

/** Files a developer's checkout holds that no user's project should get. */
export function isExcluded(relativePath: string): boolean {
  const segments = relativePath.split(sep);
  if (segments.some((segment) => EXCLUDED_DIRS.has(segment))) return true;
  const name = segments.at(-1) ?? "";
  return name === ".env" || /^playwright.*\.config\.ts$/.test(name) || /\.db(-\w+)?$/.test(name);
}

export async function copyStarter(source: string, target: string): Promise<void> {
  await cp(source, target, {
    recursive: true,
    filter: (from) => {
      const rel = relative(source, from);
      return rel === "" || (rel !== "starter.json" && !isExcluded(rel));
    },
  });
  // Bundles store it as _gitignore: packers drop or obey a nested .gitignore.
  const bundled = join(target, "_gitignore");
  if (existsSync(bundled)) await rename(bundled, join(target, ".gitignore"));
}
```

- [ ] **Step 6: Register the workspace and ship the module**

Root `package.json`, `workspaces` becomes:

```json
  "workspaces": [
    "packages/*",
    "apps/*",
    "apps/starters/*"
  ],
```

`packages/create-fast/package.json`, `files` becomes:

```json
  "files": [
    "index.ts",
    "releases.ts",
    "starters.ts",
    "manifest.ts",
    "templates",
    "starters"
  ],
```

(`manifest.ts` arrives in Task 2 and `starters/` in Task 4; listing them now keeps `files` edited once.)

- [ ] **Step 7: Run the tests to see them pass**

Run: `bun test packages/create-fast/tests/starters.test.ts`
Expected: PASS, all tests.

- [ ] **Step 8: Gate and commit**

```bash
bun run format && bun run check && bun test packages/create-fast
git add package.json packages/create-fast/starters.ts packages/create-fast/package.json packages/create-fast/tests/starter-fixture.ts packages/create-fast/tests/starters.test.ts
git commit -m "feat(create-fast): list, validate and copy starters

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

Then set `"passes": true` on task 1 in `prds/prd-62-starters/prd.json` and include it in this commit (`git commit --amend --no-edit` after `git add`).

---

### Task 2: Dependency pinning with overrides

**Files:**
- Create: `packages/create-fast/manifest.ts`
- Create: `packages/create-fast/tests/manifest.test.ts`
- Modify: `packages/create-fast/index.ts` (the `package.json` block inside the scaffold `try`)
- Modify: `packages/create-fast/tests/scaffold.test.ts` (`writeRelease` fixture, release-mode assertions)

**Interfaces:**
- Consumes: `Release` from `packages/create-fast/releases.ts`
- Produces:
  - `interface Manifest { name?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; overrides?: Record<string, string>; [key: string]: unknown }`
  - `const FAST_BASE_DEPS: string[]` = `["@fast/core", "@fast/compiler", "@fast/cli"]`
  - `pinFastDeps(manifest: Manifest, release: Release | null): Manifest` (throws when the release lacks a tarball for a declared `@fast/*` dep)

- [ ] **Step 1: Write the failing tests**

`packages/create-fast/tests/manifest.test.ts`:

```ts
import { describe, expect, it } from "bun:test";

import { pinFastDeps } from "../manifest";
import type { Release } from "../releases";

const RELEASE: Release = {
  version: "2.0.0",
  tarballs: {
    "@fast/core": "/r/fast-core-2.0.0.tgz",
    "@fast/cli": "/r/fast-cli-2.0.0.tgz",
    "@fast/compiler": "/r/fast-compiler-2.0.0.tgz",
    "@fast/session": "/r/fast-session-2.0.0.tgz",
    "@fast/db": "/r/fast-db-2.0.0.tgz",
    "create-fast": "/r/create-fast-2.0.0.tgz",
  },
};

describe("pinFastDeps() - in the repo", () => {
  it("pins every @fast dep and the base three to workspace:*", () => {
    const out = pinFastDeps(
      { dependencies: { "@fast/session": "workspace:*", fast: "latest", zod: "^3" } },
      null,
    );
    expect(out.dependencies).toEqual({
      "@fast/session": "workspace:*",
      zod: "^3",
      "@fast/core": "workspace:*",
      "@fast/compiler": "workspace:*",
      "@fast/cli": "workspace:*",
    });
    expect(out.overrides).toBeUndefined();
  });

  it("drops @fast packages from devDependencies, keeping the rest", () => {
    const out = pinFastDeps({ devDependencies: { "@fast/cli": "latest", typescript: "latest" } }, null);
    expect(out.devDependencies).toEqual({ typescript: "latest" });
  });
});

describe("pinFastDeps() - outside the repo", () => {
  it("points each declared @fast dep at its tarball", () => {
    const out = pinFastDeps({ dependencies: { "@fast/session": "workspace:*" } }, RELEASE);
    expect(out.dependencies?.["@fast/session"]).toBe("file:/r/fast-session-2.0.0.tgz");
    expect(out.dependencies?.["@fast/core"]).toBe("file:/r/fast-core-2.0.0.tgz");
  });

  it("overrides every @fast package in the release, so transitive deps resolve locally", () => {
    const out = pinFastDeps({ overrides: { lodash: "4.17.21" } }, RELEASE);
    expect(out.overrides).toEqual({
      lodash: "4.17.21",
      "@fast/core": "file:/r/fast-core-2.0.0.tgz",
      "@fast/cli": "file:/r/fast-cli-2.0.0.tgz",
      "@fast/compiler": "file:/r/fast-compiler-2.0.0.tgz",
      "@fast/session": "file:/r/fast-session-2.0.0.tgz",
      "@fast/db": "file:/r/fast-db-2.0.0.tgz",
    });
  });

  it("refuses a @fast dep the release does not carry", () => {
    expect(() => pinFastDeps({ dependencies: { "@fast/auth": "workspace:*" } }, RELEASE)).toThrow(
      /v2\.0\.0 has no @fast\/auth/,
    );
  });

  it("leaves its input untouched", () => {
    const input = { dependencies: { "@fast/core": "workspace:*" } };
    pinFastDeps(input, RELEASE);
    expect(input.dependencies["@fast/core"]).toBe("workspace:*");
  });
});
```

In `packages/create-fast/tests/scaffold.test.ts`, replace `["core", "cli", "compiler"].map(` inside `writeRelease` with:

```ts
    ["core", "cli", "compiler", "session", "auth", "cache", "db"].map((pkg) => [
```

and add to the `"create-fast — outside the repo it installs from a local release"` describe:

```ts
  it("overrides every @fast package to its tarball, so packed inter-package deps resolve", async () => {
    await runScaffold(tmpDir, "app");
    const pkg = JSON.parse(readFileSync(join(tmpDir, "app", "package.json"), "utf8"));
    for (const name of ["@fast/core", "@fast/session", "@fast/db"]) {
      expect(pkg.overrides[name]).toBe(`file:${tarballs[name]}`);
    }
  });
```

(Read that describe's `beforeEach` first and use its existing names for the temp dir and the tarball map; rename `tmpDir`/`tarballs` above to match.)

- [ ] **Step 2: Run the tests to see them fail**

Run: `bun test packages/create-fast/tests/manifest.test.ts packages/create-fast/tests/scaffold.test.ts`
Expected: FAIL, `Cannot find module '../manifest'` and the new overrides assertion.

- [ ] **Step 3: Implement `manifest.ts`**

```ts
// Points an app's @fast dependencies at the checkout or at a local release.

import type { Release } from "./releases";

export interface Manifest {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
  [key: string]: unknown;
}

export const FAST_BASE_DEPS = ["@fast/core", "@fast/compiler", "@fast/cli"];

function isFastPackage(name: string): boolean {
  return name.startsWith("@fast/");
}

function fastTarget(name: string, release: Release | null): string {
  if (release === null) return "workspace:*";
  const tarball = release.tarballs[name];
  if (tarball === undefined) {
    throw new Error(`Fast release v${release.version} has no ${name} package.`);
  }
  return `file:${tarball}`;
}

export function pinFastDeps(manifest: Manifest, release: Release | null): Manifest {
  const dependencies: Record<string, string> = { ...manifest.dependencies };
  delete dependencies.fast;
  for (const name of FAST_BASE_DEPS) dependencies[name] ??= "workspace:*";
  for (const name of Object.keys(dependencies)) {
    if (isFastPackage(name)) dependencies[name] = fastTarget(name, release);
  }
  // A @fast package left in devDependencies is declared twice, and its "latest"
  // copy sends the install to the registry, where nothing is published.
  const devDependencies = Object.fromEntries(
    Object.entries(manifest.devDependencies ?? {}).filter(([name]) => !isFastPackage(name)),
  );
  const next: Manifest = { ...manifest, dependencies, devDependencies };
  if (release === null) return next;
  // A packed @fast package names its @fast dependencies by version, which an
  // install also sends to the registry. Overrides keep every one local.
  const local = Object.entries(release.tarballs)
    .filter(([name]) => isFastPackage(name))
    .map(([name, tarball]) => [name, `file:${tarball}`]);
  next.overrides = { ...manifest.overrides, ...Object.fromEntries(local) };
  return next;
}
```

- [ ] **Step 4: Use it in the blank flow**

In `packages/create-fast/index.ts`, add `import { pinFastDeps } from "./manifest";` (oxfmt sorts it). In the scaffold `try`, replace from `pkg.dependencies = pkg.dependencies ?? {};` through the end of the `for (const name of Object.keys(pkg.devDependencies ?? {}))` loop (including its comment) with:

```ts
  const pinned = pinFastDeps(pkg, release);
  pkg.dependencies = pinned.dependencies;
  pkg.devDependencies = pinned.devDependencies;
  if (pinned.overrides !== undefined) pkg.overrides = pinned.overrides;
```

Keep the `pkg.name = projectName;` line above it and the scripts block below it unchanged.

- [ ] **Step 5: Run the tests to see them pass**

Run: `bun test packages/create-fast`
Expected: PASS, including every pre-existing scaffold test.

- [ ] **Step 6: Gate and commit**

```bash
bun run format && bun run check
git add packages/create-fast/manifest.ts packages/create-fast/index.ts packages/create-fast/tests/manifest.test.ts packages/create-fast/tests/scaffold.test.ts prds/prd-62-starters/prd.json
git commit -m "feat(create-fast): pin every @fast dep and override them to release tarballs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

(Set `"passes": true` on prd.json task 2 before `git add`.)

---

### Task 3: CLI flow

**Files:**
- Modify: `packages/create-fast/index.ts`
- Modify: `packages/create-fast/tests/scaffold.test.ts`

**Interfaces:**
- Consumes: `Starter`, `listStarters`, `startersRoot`, `copyStarter` (Task 1); `pinFastDeps` (Task 2)
- Produces: CLI flags `--tutorial`, `--template <name>`; env `FAST_STARTERS_DIR` honoured via `startersRoot`. Scaffolded starter: starter's files, `package.json` with `name` = project name and pinned deps (+ `upgrade` script from a release), README first line `# <project>` (+ upgrade section from a release).

- [ ] **Step 1: Write the failing tests**

Append to `packages/create-fast/tests/scaffold.test.ts` (add `import { writeStarter } from "./starter-fixture";` to the imports):

```ts
// ---------------------------------------------------------------------------
// Starters: tutorial and templates
// ---------------------------------------------------------------------------
const GIT_INSTALL = ["--no-git", "--no-install"];

async function runWithStarters(
  cwd: string,
  starters: string,
  args: string[],
  answers: string[] = [],
): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(["bun", CREATE_FAST, ...args], {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, FAST_HOME: FIXTURE_HOME, FAST_STARTERS_DIR: starters },
  });
  // One answer per prompt, spaced out: prompts reads each through a fresh readline.
  for (const answer of answers) {
    await Bun.sleep(400);
    proc.stdin.write(answer);
  }
  await Bun.sleep(400);
  await proc.stdin.end();
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, output: `${out}${err}` };
}

const DOWN = "\x1b[B";

describe("create-fast - starters", () => {
  let tmpDir: string;
  let starters: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-starters-"));
    starters = join(tmpDir, "starters");
    writeStarter(starters, "blog");
    writeStarter(starters, "chat", { title: "Chat", description: "Rooms and presence." });
    writeStarter(starters, "learn", { kind: "tutorial", nextSteps: [] });
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  it("--template copies the starter, renamed, with pinned deps and no local files", async () => {
    const { code } = await runWithStarters(tmpDir, starters, ["app", "--template", "blog", ...GIT_INSTALL]);
    expect(code).toBe(0);
    const app = join(tmpDir, "app");
    expect(existsSync(join(app, "pages/page.tsx"))).toBe(true);
    for (const gone of ["starter.json", ".env", "db/app.db", "e2e", "playwright.config.ts"]) {
      expect(existsSync(join(app, gone))).toBe(false);
    }
    const pkg = JSON.parse(readFileSync(join(app, "package.json"), "utf8"));
    expect(pkg.name).toBe("app");
    expect(pkg.dependencies["@fast/session"]).toMatch(/^file:.*fast-session-/);
    expect(pkg.overrides["@fast/db"]).toMatch(/^file:.*fast-db-/);
    expect(pkg.scripts.upgrade).toBe("fast upgrade");
    const readme = readFileSync(join(app, "README.md"), "utf8");
    expect(readme.split("\n")[0]).toBe("# app");
    expect(readme).toContain("What this starter shows.");
    expect(readme).toContain("bun run upgrade");
  });

  it("--template prints the starter's next steps", async () => {
    const { output } = await runWithStarters(tmpDir, starters, ["app", "--template", "blog", ...GIT_INSTALL]);
    expect(output).toContain("bun run db:migrate");
    expect(output).toContain("bun run dev");
    expect(output).toContain("Title blog");
  });

  it("--tutorial copies the tutorial starter", async () => {
    const { code } = await runWithStarters(tmpDir, starters, ["app", "--tutorial", ...GIT_INSTALL]);
    expect(code).toBe(0);
    expect(JSON.parse(readFileSync(join(tmpDir, "app", "package.json"), "utf8")).name).toBe("app");
  });

  for (const [args, message] of [
    [["--template", "nope"], 'Unknown template "nope". Available: blog, chat'],
    [["--template"], "--template needs a name. Available: blog, chat"],
    [["--tutorial", "--template", "blog"], "--tutorial and --template cannot be used together"],
    [["--template", "blog", "--tailwind"], "--tailwind only applies to a blank app"],
    [["--tutorial", "--no-db"], "--db only applies to a blank app"],
  ] as const) {
    it(`${args.join(" ")} - exits 1 and creates nothing`, async () => {
      const { code, output } = await runWithStarters(tmpDir, starters, ["app", ...args, ...GIT_INSTALL]);
      expect(code).toBe(1);
      expect(output).toContain(message);
      expect(existsSync(join(tmpDir, "app"))).toBe(false);
    });
  }

  it("--tutorial with no tutorial starter - says it is not available yet", async () => {
    rmSync(join(starters, "learn"), { recursive: true });
    const { code, output } = await runWithStarters(tmpDir, starters, ["app", "--tutorial", ...GIT_INSTALL]);
    expect(code).toBe(1);
    expect(output).toContain("The tutorial is not available yet");
  });

  it("prompt - Enter on the first choice starts the tutorial", async () => {
    const { code } = await runWithStarters(tmpDir, starters, ["app", ...GIT_INSTALL], ["\n"]);
    expect(code).toBe(0);
    expect(existsSync(join(tmpDir, "app", "pages/page.tsx"))).toBe(true);
  });

  it("prompt - template then the second template scaffolds that template", async () => {
    const { code, output } = await runWithStarters(
      tmpDir,
      starters,
      ["app", ...GIT_INSTALL],
      [`${DOWN}\n`, `${DOWN}\n`],
    );
    expect(code).toBe(0);
    expect(output).toContain("Chat");
  });

  it("prompt - hides Learn Fast when there is no tutorial", async () => {
    rmSync(join(starters, "learn"), { recursive: true });
    const { output } = await runWithStarters(tmpDir, starters, ["app", ...GIT_INSTALL], ["\n", "\n"]);
    expect(output).not.toContain("Learn Fast");
  });

  it("feature flags alone - blank app, no how-to-start prompt", async () => {
    const { code, output } = await runWithStarters(tmpDir, starters, ["app", "--db", "--no-tailwind", "--no-auth", ...GIT_INSTALL]);
    expect(code).toBe(0);
    expect(output).not.toContain("How do you want to start?");
    expect(existsSync(join(tmpDir, "app", "pages/todos/page.tsx"))).toBe(true);
  });

  it("--yes alone - blank app with defaults", async () => {
    const { code } = await runWithStarters(tmpDir, starters, ["app", "--yes", ...GIT_INSTALL]);
    expect(code).toBe(0);
    expect(existsSync(join(tmpDir, "app", "pages/global.css"))).toBe(true);
    expect(existsSync(join(tmpDir, "app", "pages/todos"))).toBe(false);
  });

  it("stdin closed at a prompt - exits 1 instead of hanging", async () => {
    const proc = Bun.spawn(["bun", CREATE_FAST, "app", ...GIT_INSTALL], {
      cwd: tmpDir,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, FAST_HOME: FIXTURE_HOME, FAST_STARTERS_DIR: starters },
    });
    const timeout = setTimeout(() => proc.kill(), 5000);
    const code = await proc.exited;
    clearTimeout(timeout);
    expect(code).toBe(1);
    expect(await new Response(proc.stdout).text()).toContain("stdin closed");
  });
});

// ---------------------------------------------------------------------------
// The blank app is unchanged by starters
// ---------------------------------------------------------------------------
describe("create-fast - blank file lists are unchanged", () => {
  let tmpDir: string;
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "fast-create-blank-"));
  });
  afterEach(() => rmSync(tmpDir, { recursive: true, force: true }));

  function files(dir: string, prefix = ""): string[] {
    return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
      const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      return entry.isDirectory() ? files(dir, path) : [path];
    });
  }

  const PLAIN = [
    ".env.example",
    ".oxfmtrc.json",
    ".oxlintrc.json",
    "README.md",
    "package.json",
    "pages/_layout.tsx",
    "pages/about/page.tsx",
    "pages/page.tsx",
    "tsconfig.json",
  ];
  const FULL = [
    ...PLAIN,
    "db/index.ts",
    "db/migrations/0001_init.down.sql",
    "db/migrations/0001_init.sql",
    "db/seed.ts",
    "pages/_ui/button.tsx",
    "pages/_ui/card.tsx",
    "pages/_ui/input.tsx",
    "pages/admin/_middleware.ts",
    "pages/admin/page.tsx",
    "pages/global.css",
    "pages/login.tsx",
    "pages/logout.ts",
    "pages/todos/page.tsx",
    "server/todos.server.ts",
  ];

  for (const [label, flags, expected] of [
    ["plain", ["--no-tailwind", "--no-db", "--no-auth"], PLAIN],
    ["full", ["--tailwind", "--db", "--auth"], FULL],
  ] as const) {
    it(`${label} - same files as before starters`, async () => {
      await runScaffold(tmpDir, "app", [...flags, ...GIT_INSTALL]);
      expect(files(join(tmpDir, "app")).sort()).toEqual([...expected].sort());
    });
  }
});
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `bun test packages/create-fast/tests/scaffold.test.ts --test-name-pattern "starters|blank file lists"`
Expected: the blank file-list tests PASS (they pin today), every `create-fast - starters` test FAILS.

- [ ] **Step 3: Add flags, `fail()` and stdin-safe prompts**

In `packages/create-fast/index.ts`:

1. Imports: add `import { copyStarter, listStarters, type Starter, startersRoot } from "./starters";` and `type PromptObject` to the `prompts` import: `import prompts, { type PromptObject } from "prompts";`.
2. `parseArgs` options: add `tutorial: { type: "boolean" },` and `template: { type: "string" },`.
3. After `abort()`, add:

```ts
function fail(message: string): never {
  console.log(kleur.red(`${message}\n`));
  process.exit(1);
}

// prompts spins forever when stdin ends mid-question (CI, `< /dev/null`), so a
// closed stdin while a question is open exits instead.
let stdinClosed = false;
process.stdin.once("end", () => {
  stdinClosed = true;
});

async function ask(question: Omit<PromptObject, "name">): Promise<unknown> {
  const watch = setInterval(() => {
    if (stdinClosed) fail("stdin closed before every question was answered. Pass flags or --yes.");
  }, 50);
  try {
    return (await prompts({ ...question, name: "v" } as PromptObject)).v;
  } finally {
    clearInterval(watch);
  }
}
```

4. Replace each `await prompts({...})` call with `await ask({...})` and read the returned value directly. The name prompt becomes:

```ts
  const name = await ask({
    type: "text",
    message: "What is your project named?",
    initial: "my-fast-app",
    validate: (v: string) => (v.trim().length > 0 ? true : "Project name is required"),
  });
  projectName = (name as string | undefined)?.trim();
```

`resolveStyling` and `resolveConfirm` become `const v = await ask({...}); if (v === undefined) abort(); return v as boolean;` with the same `type`, `message`, `choices` and `initial` as today (drop their `name: "v"`, `ask` adds it).

- [ ] **Step 4: Resolve how to start**

Insert after the `if (!inRepo && release === null) { ... }` block and before `async function resolveStyling()`:

```ts
// ---------------------------------------------------------------------------
// How to start: tutorial, template, or blank (flag > prompt > blank)
// ---------------------------------------------------------------------------
let allStarters: Starter[] = [];
try {
  allStarters = listStarters(startersRoot(import.meta.dir));
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

async function resolveStart(all: Starter[]): Promise<Starter | null> {
  const tutorial = all.find((starter) => starter.kind === "tutorial") ?? null;
  const templates = all.filter((starter) => starter.kind === "template");
  const available = templates.length === 0 ? "none yet" : templates.map((s) => s.name).join(", ");
  const blankFlags = ["tailwind", "db", "auth"].filter((name) => flag(name) !== undefined);
  const wantsTutorial = values.tutorial === true;
  const templateArg = values.template;

  if (wantsTutorial && templateArg !== undefined) {
    fail("--tutorial and --template cannot be used together.");
  }
  if ((wantsTutorial || templateArg !== undefined) && blankFlags.length > 0) {
    const chosen = wantsTutorial ? "--tutorial" : "--template";
    fail(`--${blankFlags[0]} only applies to a blank app; ${chosen} already includes everything it needs.`);
  }
  if (wantsTutorial) {
    return (
      tutorial ??
      fail("The tutorial is not available yet. Start from a template (--template <name>) or a blank app.")
    );
  }
  if (templateArg !== undefined) {
    if (typeof templateArg !== "string" || templateArg === "") {
      fail(`--template needs a name. Available: ${available}`);
    }
    return (
      templates.find((starter) => starter.name === templateArg) ??
      fail(`Unknown template "${templateArg}". Available: ${available}`)
    );
  }
  if (blankFlags.length > 0 || yes) return null;

  const choices = [
    ...(tutorial === null ? [] : [{ title: "Learn Fast (guided tutorial)", value: "tutorial" }]),
    ...(templates.length === 0 ? [] : [{ title: "Start from a template", value: "template" }]),
    { title: "Blank app (pick features)", value: "blank" },
  ];
  if (choices.length === 1) return null;
  const how = await ask({ type: "select", message: "How do you want to start?", choices, initial: 0 });
  if (how === undefined) abort();
  if (how === "blank") return null;
  if (how === "tutorial") return tutorial;
  const which = await ask({
    type: "select",
    message: "Which template?",
    choices: templates.map((s) => ({ title: s.title, description: s.description, value: s.name })),
    initial: 0,
  });
  return templates.find((starter) => starter.name === which) ?? abort();
}

const start = await resolveStart(allStarters);
```

Note on `--template` with no value: `parseArgs` with `strict: false` yields `true` for a string option given no value. The `typeof templateArg !== "string"` branch covers it; the test in Step 1 pins it.

Then gate the feature prompts on `start === null`:

```ts
const useTailwind = start === null ? await resolveStyling() : true;
const useDb =
  start === null
    ? await resolveConfirm("db", "Add a SQLite database (Drizzle-free, @fast/core)?", false)
    : false;
const useAuth =
  start === null
    ? await resolveConfirm("auth", "Add a protected /admin area (middleware demo)?", false)
    : false;
```

- [ ] **Step 5: Scaffold a starter**

Restructure the scaffold section: move today's body of the `try` (from `await mkdir(targetDir, ...)` through `await writeFile(join(targetDir, "README.md"), ...)`) into `async function scaffoldBlank(): Promise<void>`, unchanged. Add:

```ts
async function scaffoldStarter(starter: Starter): Promise<void> {
  await copyStarter(starter.dir, targetDir);
  const pkgPath = join(targetDir, "package.json");
  const pkg = pinFastDeps(JSON.parse(await Bun.file(pkgPath).text()), release);
  pkg.name = projectName;
  if (release !== null) pkg.scripts = { ...pkg.scripts, upgrade: "fast upgrade" };
  await writeFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  const readmePath = join(targetDir, "README.md");
  const readme = existsSync(readmePath) ? await Bun.file(readmePath).text() : "";
  const body = readme.startsWith("# ") ? readme.slice(readme.indexOf("\n") + 1) : `\n${readme}`;
  const upgrade = release === null ? "" : `\n${upgradeSection()}\n`;
  await writeFile(readmePath, `# ${projectName}\n${body.trimEnd()}\n${upgrade}`);
}
```

Extract the "Staying up to date" block in `readme()` into:

```ts
function upgradeSection(): string {
  return [
    "## Staying up to date",
    "`bun run dev`, `bun run build` and `bun run start` say when a newer local Fast release exists.",
    "```bash\nbun run upgrade      # move @fast/* to the newest release and reinstall\n```",
  ].join("\n\n");
}
```

and in `readme()` use `if (o.fromRelease) sections.push(upgradeSection());`.

The `try` becomes:

```ts
try {
  await mkdir(targetDir, { recursive: true });
  if (start === null) await scaffoldBlank();
  else await scaffoldStarter(start);
  // git init, install: unchanged
  ...
  console.log(kleur.green("\n✨ Project created!\n"));
  const included =
    start === null
      ? summary({ useTailwind, useDb, useAuth, useGit })
      : `${start.title} ${start.kind}${useGit ? ", git" : ""}`;
  console.log(kleur.dim("  Included: ") + included);
  console.log();
  console.log(kleur.cyan("Next steps:\n"));
  console.log(kleur.cyan(`  cd ${projectName}`));
  if (!doInstall) console.log(kleur.cyan("  bun install"));
  const steps =
    start === null
      ? [
          ...(useDb ? ["bun run db:migrate   # create the todos table"] : []),
          ...(useDb ? ["bun run db:seed      # add two example todos"] : []),
        ]
      : start.nextSteps;
  for (const step of steps) console.log(kleur.cyan(`  ${step}`));
  console.log(kleur.cyan("  bun run dev          # app + Studio at /__studio\n"));
  console.log(kleur.dim("  Any other Fast command: bunx fast <command>\n"));
}
```

`scaffoldBlank()` no longer calls `mkdir` (the `try` does). `projectName` is narrowed by the earlier `if (!projectName) abort();`; if TypeScript does not carry the narrowing into the functions, bind `const name: string = projectName;` after that check and use `name` in both functions.

- [ ] **Step 6: Run the tests to see them pass**

Run: `bun test packages/create-fast`
Expected: PASS, all tests including the pre-existing ones and the blank file lists.

- [ ] **Step 7: Try it by hand**

```bash
cd "$(mktemp -d)" && FAST_STARTERS_DIR=/nonexistent bun /Users/tequity/projects/personal/fast/fast/packages/create-fast/index.ts
```

Expected: name prompt, then straight to the Styling prompt (no starters, so no how-to-start prompt). Ctrl-C to abort.

- [ ] **Step 8: Gate and commit**

```bash
bun run format && bun run check
git add packages/create-fast/index.ts packages/create-fast/tests/scaffold.test.ts prds/prd-62-starters/prd.json
git commit -m "feat(create-fast): choose a tutorial, a template or a blank app

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

(Set `"passes": true` on prd.json task 3 first.)

---

### Task 4: Bundle starters into releases

**Files:**
- Modify: `packages/create-fast/starters.ts` (add `bundleStarters`)
- Modify: `packages/create-fast/tests/starters.test.ts`
- Modify: `packages/cli/src/releases.ts` (`ReleaseOptions.beforePack`)
- Modify: `packages/cli/tests/releases.test.ts`
- Modify: `scripts/release.ts`
- Modify: `scripts/verify-scaffold.ts` (`packRelease`)
- Modify: `.gitignore`
- Modify: `.claude/skills/sync-create-fast/SKILL.md`

**Interfaces:**
- Consumes: `listStarters`, `copyStarter` (Task 1)
- Produces:
  - `bundleStarters(source: string, target: string): Promise<string[]>` (returns bundled names; replaces `target`; keeps `starter.json`; renames `.gitignore` to `_gitignore`)
  - `ReleaseOptions.beforePack?: () => Promise<void>`

- [ ] **Step 1: Write the failing tests**

Append to `packages/create-fast/tests/starters.test.ts` (extend the imports with `bundleStarters` from `"../starters"` and `mkdirSync` from `"node:fs"`):

```ts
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
    expect(list).toContain("package/starters/blog/pages/page.tsx");
    expect(list).not.toContain(".env\n");
    expect(list).not.toContain("app.db");
  });
});
```

Append inside `describe("releases — runRelease()", ...)` in `packages/cli/tests/releases.test.ts`:

```ts
  it("runs beforePack after the release commit and before packing", async () => {
    let tagged = "";
    await runRelease({
      repoRoot: repo,
      kind: "minor",
      home,
      beforePack: async () => {
        tagged = await git("tag", "-l");
        mkdirSync(join(repo, "packages", "create-fast", "src", "extra"), { recursive: true });
        writeFileSync(join(repo, "packages", "create-fast", "src", "extra", "a.txt"), "a");
      },
    });
    expect(tagged).toBe("v0.1.0");
    const tarball = join(home, "releases", "0.1.0", "create-fast-0.1.0.tgz");
    const list = Bun.spawnSync(["tar", "-tzf", tarball]).stdout.toString();
    expect(list).toContain("package/src/extra/a.txt");
  });
```

- [ ] **Step 2: Run the tests to see them fail**

Run: `bun test packages/create-fast/tests/starters.test.ts packages/cli/tests/releases.test.ts`
Expected: FAIL, `bundleStarters` is not exported; `beforePack` is never called (`tagged` is `""`).

- [ ] **Step 3: Implement `bundleStarters`**

Add to `packages/create-fast/starters.ts` (extend the `node:fs/promises` import with `rm`):

```ts
/** Copies every starter into a packed create-fast's starters/ (release time). */
export async function bundleStarters(source: string, target: string): Promise<string[]> {
  await rm(target, { recursive: true, force: true });
  const starters = listStarters(source);
  for (const starter of starters) {
    const dir = join(target, starter.name);
    await copyStarter(starter.dir, dir);
    await cp(join(starter.dir, "starter.json"), join(dir, "starter.json"));
    const ignore = join(dir, ".gitignore");
    if (existsSync(ignore)) await rename(ignore, join(dir, "_gitignore"));
  }
  return starters.map((starter) => starter.name);
}
```

- [ ] **Step 4: Add the `beforePack` hook**

In `packages/cli/src/releases.ts`, add to `ReleaseOptions`:

```ts
  /** Runs after the release commit and tag, before packing: generated files that ship but are not committed. */
  beforePack?: () => Promise<void>;
```

In `runRelease`, directly before `const releaseDir = join(home, "releases", plan.version);`:

```ts
  await options.beforePack?.();
```

- [ ] **Step 5: Wire the release script and verify:scaffold**

`scripts/release.ts`: add imports `import { rmSync } from "node:fs";` (merge into the existing `node:fs` import) and `import { bundleStarters } from "../packages/create-fast/starters";`. Replace the `runRelease` call with:

```ts
  const repoRoot = resolve(import.meta.dir, "..");
  const bundle = resolve(repoRoot, "packages", "create-fast", "starters");
  const plan = await runRelease({
    repoRoot,
    kind,
    dryRun,
    beforePack: async () => {
      await bundleStarters(resolve(repoRoot, "apps", "starters"), bundle);
    },
  }).finally(() => rmSync(bundle, { recursive: true, force: true }));
```

`scripts/verify-scaffold.ts`, in `packRelease`: replace the hardcoded `[dir, name]` list with every package so starters can resolve `@fast/session` and friends, and bundle first:

```ts
  await bundleStarters(join(REPO, "apps", "starters"), join(REPO, "packages", "create-fast", "starters"));
  try {
    for (const dir of readdirSync(join(REPO, "packages"))) {
      const manifestPath = join(REPO, "packages", dir, "package.json");
      if (!existsSync(manifestPath)) continue;
      const name = (JSON.parse(readFileSync(manifestPath, "utf8")) as { name: string }).name;
      const packed = await sh(["bun", "pm", "pack", "--destination", releaseDir], join(REPO, "packages", dir));
      if (packed.code !== 0) throw new Error(`packing ${dir} failed: ${packed.output}`);
      tarballs[name] = join(releaseDir, `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`);
    }
  } finally {
    rmSync(join(REPO, "packages", "create-fast", "starters"), { recursive: true, force: true });
  }
```

(add `readdirSync` to its `node:fs` import and `import { bundleStarters } from "../packages/create-fast/starters";`).

`.gitignore`: add the line `/packages/create-fast/starters`.

- [ ] **Step 6: Extend the sync skill**

In `.claude/skills/sync-create-fast/SKILL.md`, section "## 2. Change the templates (TDD)", add a step after step 2:

```markdown
3. Starters in `apps/starters/<name>/` teach too. Apply the same idiom changes to
   each, run its own e2e (`bunx playwright test --config apps/starters/<name>/playwright.config.ts`),
   and remember a starter is copied whole: no overlays, one Tailwind version.
```

renumber the following step, and in "## 3. Verify" note that `verify:scaffold` covers starters (`--only <starter-name>`).

- [ ] **Step 7: Run the tests to see them pass**

Run: `bun test packages/create-fast packages/cli`
Expected: PASS.

- [ ] **Step 8: Gate and commit**

```bash
bun run format && bun run check
git add packages/create-fast/starters.ts packages/create-fast/tests/starters.test.ts packages/cli/src/releases.ts packages/cli/tests/releases.test.ts scripts/release.ts scripts/verify-scaffold.ts .gitignore .claude/skills/sync-create-fast/SKILL.md prds/prd-62-starters/prd.json
git commit -m "feat(release): bundle starters into create-fast and pack every package for verify

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

(Set `"passes": true` on prd.json task 4 first.)

---

### Task 5: Blog template, verified end to end

**Files:**
- Create: `apps/starters/blog/**` (from `apps/blog`)
- Modify: root `package.json` (`test:e2e`)
- Modify: `scripts/verify-scaffold.ts` (starter targets)
- Modify: `bun.lock` (via `bun install`)
- Create: `prds/prd-62-starters/solution-note.md`

**Interfaces:**
- Consumes: everything above. `verify:scaffold --only blog` must scaffold with `--template blog`.
- Produces: `apps/starters/blog` with `starter.json` `{ "name": "blog", "title": "Blog", "description": "Posts, drafts, comments and likes, with sign-in.", "kind": "template", "nextSteps": ["bun run db:migrate", "bun run db:seed"] }`

- [ ] **Step 1: Copy the app and drop local state**

```bash
mkdir -p apps/starters
cp -R apps/blog apps/starters/blog
cd apps/starters/blog
rm -rf node_modules test-results db/app.db .env e2e/eager-route-queries.spec.ts
cd -
```

`eager-route-queries.spec.ts` is a framework regression test; it stays with `apps/blog`.

- [ ] **Step 2: Metadata, manifest, config**

`apps/starters/blog/starter.json`:

```json
{
  "name": "blog",
  "title": "Blog",
  "description": "Posts, drafts, comments and likes, with sign-in.",
  "kind": "template",
  "nextSteps": ["bun run db:migrate", "bun run db:seed"]
}
```

`apps/starters/blog/package.json`:

```json
{
  "name": "starter-blog",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "fast dev",
    "build": "fast build",
    "start": "fast start",
    "db:migrate": "fast db:migrate",
    "db:seed": "fast db:seed",
    "lint": "oxlint",
    "format": "oxfmt --write ."
  },
  "dependencies": {
    "@fast/cli": "workspace:*",
    "@fast/compiler": "workspace:*",
    "@fast/core": "workspace:*",
    "@fast/session": "workspace:*"
  },
  "devDependencies": {
    "@tailwindcss/postcss": "^4.2.1",
    "@types/bun": "latest",
    "oxfmt": "0.65.0",
    "oxlint": "1.80.0",
    "postcss": "^8.5.8",
    "tailwindcss": "^4.2.1",
    "typescript": "latest"
  }
}
```

Copy the scaffold's configs over the blog's so a starter matches a blank app:

```bash
cp packages/create-fast/templates/base/tsconfig.json packages/create-fast/templates/base/.oxlintrc.json packages/create-fast/templates/base/.oxfmtrc.json apps/starters/blog/
```

`apps/starters/blog/.gitignore`:

```
node_modules
dist
.fast
.env
*.db
*.db-*
```

`apps/starters/blog/.env.example`:

```
# Copy to .env. Sessions are signed with this; set a long random value in production.
SESSION_SECRET=
```

- [ ] **Step 3: One UI kit**

```bash
cp packages/create-fast/templates/tailwind/pages/_ui/*.tsx apps/starters/blog/pages/_ui/
cp packages/create-fast/templates/tailwind/pages/global.css apps/starters/blog/pages/global.css
```

Then re-add the blog's `data-testid` passthrough to `apps/starters/blog/pages/_ui/button.tsx` (the e2e uses it): add `"data-testid"?: string;` to the props interface and `data-testid={props["data-testid"]}` to the `<button>`. Run `bun x tsc --noEmit -p apps/starters/blog` and fix each page that used the blog's old `Input` with a writable signal: switch it to `<input bind:value={signal} className={inputClass} />` with `import { inputClass } from "../_ui/input";` (adjust the relative path per page). Repeat until tsc is clean.

- [ ] **Step 4: Point the e2e at the deeper path and its own port**

`apps/starters/blog/playwright.config.ts`: `const PORT = 3398;` and `command: \`bun run ../../../packages/cli/src/index.ts dev . --port ${PORT}\``.

`apps/starters/blog/e2e/global-setup.ts`: `const cli = resolve(appDir, "..", "..", "..", "packages", "cli", "src", "index.ts");` and the error message `starter-blog: e2e ${args[0]} failed`.

Root `package.json` `test:e2e`: insert `&& bunx playwright test --config apps/starters/blog/playwright.config.ts` after the `apps/blog` entry.

- [ ] **Step 5: Install and run the template's e2e (red, then green)**

```bash
bun install
bunx playwright test --config apps/starters/blog/playwright.config.ts
```

Expected: PASS for `blog.spec.ts` (home lists published, article detail, like, comment, sign up, logout, publish signed out rejected, publish redirects, draft goes to /drafts) and `drafts-authz.spec.ts`. Any failure here is from Step 3's kit swap: fix the page, not the spec.

- [ ] **Step 6: Write the README**

Replace `apps/starters/blog/README.md` with:

````markdown
# starter-blog

A blog built with [Fast](https://github.com/tusharjain3105/fast): articles,
drafts, comments and likes, with sign-up and sign-in.

## Run it

```bash
bun run db:migrate   # create the tables
bun run db:seed      # an author and a few articles
bun run dev          # http://localhost:3000, Studio at /__studio
```

## What each part shows

| Where | Fast feature |
|---|---|
| `pages/page.tsx` | Server-rendered list, hydrated in the browser |
| `pages/articles/[slug]/page.tsx` | Dynamic routes, `query()`, optimistic likes and comments |
| `pages/new/page.tsx` | `bind:value` two-way binding, posting to an API route |
| `pages/drafts/page.tsx` | Per-user data behind a session |
| `pages/api/**/route.ts` | File-based API routes (GET, POST) |
| `session.ts` | Cookie sessions with `@fast/session` |
| `db/` | SQLite schema, migrations and seed through `@fast/core` |
| `pages/_ui/` | Tailwind v4 UI kit: Button, Card, Input |

Open Studio's Database panel to browse the tables while you click around.
````

Check every row against the actual files and correct any that do not match what the code does.

- [ ] **Step 7: Extend verify:scaffold to starters**

In `scripts/verify-scaffold.ts`:

1. Add `starter?: string` to `interface Combo` and a combo `{ name: "blog", tailwind: true, db: true, auth: false, starter: "blog" }` to `COMBOS`.
2. In `verify()`, build flags as:

```ts
  const flags =
    combo.starter !== undefined
      ? ["--template", combo.starter, "--no-git", "--no-install"]
      : [
          combo.tailwind ? "--tailwind" : "--no-tailwind",
          combo.db ? "--db" : "--no-db",
          combo.auth ? "--auth" : "--no-auth",
          "--no-git",
          "--no-install",
        ];
```

3. In `browserFlow`, at the top of the `try`, branch for starters so the counter/todos checks only run for blank combos:

```ts
    if (combo.starter === "blog") {
      await page.goto(`${base}/`);
      await page.waitForTimeout(800);
      record(app, step("home lists seeded articles"), (await page.locator("article, li").count()) > 0);
      await page.locator('a[href^="/articles/"]').first().click();
      await page.waitForTimeout(800);
      record(app, step("article opens"), page.url().includes("/articles/"));
      record(app, step("no console errors"), errors.length === 0, errors[0] ?? "");
      return;
    }
```

(Read `apps/starters/blog/e2e/blog.spec.ts` for the exact selectors the home and article pages expose, and use those instead of `article, li` if they are more specific.)

- [ ] **Step 8: Run verify:scaffold for blog, both modes**

```bash
bun run verify:scaffold --only blog
```

Expected: last line `N/N checks passed` with every check `ok` for `repo/blog` and `release/blog` (scaffold, install, type-check, lint, db:migrate, db:seed, dev server up, home, article, no console errors, build, start server up, same checks). Release mode is the one that proves `overrides`: a failure there at `install` means pinning is wrong.

Then run the whole matrix once to confirm blank combos are unaffected:

```bash
bun run verify:scaffold
```

Expected: every check passes.

- [ ] **Step 9: Solution note, index, gate, commit**

Write `prds/prd-62-starters/solution-note.md`: what shipped (modules, flags, release hook, blog), what was decided (starters copied whole, `_gitignore`, `overrides`, feature flags imply Blank, stdin EOF guard), and what running it found (the `verify:scaffold` summary line, anything that failed on the way and why).

```bash
bun run prds:index
bun run format && bun run check && bun test
git add apps/starters package.json bun.lock scripts/verify-scaffold.ts prds/prd-62-starters prds/INDEX.md
git commit -m "feat(starters): blog template, verified in repo and from a release

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

(Set `"passes": true` on prd.json task 5 first.)
