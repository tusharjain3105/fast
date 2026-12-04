import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { TableDef } from "@fast/core/server";

import { applySchema } from "../../cli/src/db";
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

// PRD-54: every db command the CLI has runs as `bun run db:<name>` in the blog too.
describe("starters - blog db scripts", () => {
  it("lists db:new beside db:migrate and db:seed, and names it in the README", () => {
    const blogDir = join(REPO_ROOT, "apps/starters/blog");
    const { scripts } = JSON.parse(readFileSync(join(blogDir, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(scripts["db:new"]).toBe("fast db:new");
    expect(readFileSync(join(blogDir, "README.md"), "utf8")).toContain("bun run db:new");
  });
});

describe("starters - blog pages use the v0.4 idioms", () => {
  const routesDir = join(REPO_ROOT, "apps/starters/blog/routes");
  const pages = [
    "index.tsx",
    "drafts/index.tsx",
    "articles/[slug]/index.tsx",
    "new/index.tsx",
    "login/index.tsx",
    "_layout.tsx",
  ].map((file) => ({ file, source: readFileSync(join(routesDir, file), "utf8") }));

  it("a For row takes its type from each: no annotation and no `as Node`", () => {
    for (const { file, source } of pages) {
      expect({ file, annotated: /\{\(\w+: \w+\) =>/.test(source) }).toEqual({
        file,
        annotated: false,
      });
      expect({ file, cast: source.includes("as Node") }).toEqual({ file, cast: false });
    }
  });

  it("Show takes the expression itself, and JSX reads signals without compute()", () => {
    for (const { file, source } of pages) {
      expect({ file, wrapped: source.includes("when={compute(") }).toEqual({
        file,
        wrapped: false,
      });
      expect({ file, wrapped: source.includes("{compute(() =>") }).toEqual({
        file,
        wrapped: false,
      });
    }
  });

  it("the comment form binds its inputs two way, with no hand-written handler", () => {
    const article = readFileSync(join(routesDir, "articles/[slug]/index.tsx"), "utf8");
    expect(article).toContain("bind:value={commentAuthor}");
    expect(article).toContain("bind:value={commentBody}");
    expect(article).not.toContain("onInput");
  });

  it("the sign-in page says something for every flow error, server-error included", () => {
    const login = readFileSync(join(routesDir, "login/index.tsx"), "utf8");
    for (const error of ["offline", "refused", "unauthorized", "server-error"]) {
      expect(login).toContain(`run.error === "${error}"`);
    }
  });

  it("pages take row types from the schema instead of restating them", () => {
    for (const { file, source } of pages) {
      expect({ file, restated: /interface \w*(Row|Article)\b/.test(source) }).toEqual({
        file,
        restated: false,
      });
    }
  });
});

describe("starters - blog schema matches its migrations", () => {
  const blogDir = join(REPO_ROOT, "apps/starters/blog");
  const migrationsDir = join(blogDir, "db/migrations");

  function migrate(database: Database, upTo = Number.POSITIVE_INFINITY): void {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
      .sort()
      .filter((f) => Number.parseInt(f, 10) <= upTo);
    for (const file of files) database.exec(readFileSync(join(migrationsDir, file), "utf8"));
  }

  async function blogSchema(): Promise<Record<string, TableDef>> {
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = ":memory:";
    try {
      const mod = (await import(join(blogDir, "db/index.ts"))) as {
        default: { _config: { schema: Record<string, TableDef> } };
      };
      return mod.default._config.schema;
    } finally {
      if (previous === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = previous;
    }
  }

  it("declares status as an enum, prefersCode as a boolean, and references for relations", async () => {
    const schema = await blogSchema();
    expect(schema.articles?.columns.status?.kind).toBe("enum");
    expect(schema.users?.columns.prefersCode?.kind).toBe("boolean");
    expect(schema.comments?.columns.articleId?.references?.table).toBe("articles");
    expect(schema.devices?.columns.userId?.references?.table).toBe("users");
  });

  it("db:push after every migration has nothing to add, refuse or warn about", async () => {
    const schema = await blogSchema();
    const database = new Database(":memory:");
    migrate(database);
    const before = database.query("SELECT sql FROM sqlite_master ORDER BY name").all();
    expect(applySchema(database, schema)).toEqual([]);
    expect(database.query("SELECT sql FROM sqlite_master ORDER BY name").all()).toEqual(before);
  });

  it("the typed-columns migration keeps every row, and its down file undoes it", () => {
    const database = new Database(":memory:");
    migrate(database, 4);
    const now = new Date().toISOString();
    database.run(
      "INSERT INTO users (email, passwordHash, createdAt, prefersCode) VALUES ('a@x.dev', 'h', ?, 1)",
      [now],
    );
    database.run(
      "INSERT INTO articles (slug, title, body, status, author, likes, createdAt) VALUES ('s', 't', 'b', 'published', 'A', 3, ?)",
      [now],
    );
    // A deleted article leaves its id used: AUTOINCREMENT never hands it out again.
    database.run(
      "INSERT INTO articles (slug, title, body, status, author, likes, createdAt) VALUES ('gone', 't', 'b', 'draft', 'A', 0, ?)",
      [now],
    );
    database.run("DELETE FROM articles WHERE slug = 'gone'");
    database.run(
      "INSERT INTO comments (articleId, author, body, createdAt) VALUES (1, 'L', 'c', ?)",
      [now],
    );
    database.run(
      "INSERT INTO devices (userId, deviceHash, label, createdAt, lastSeenAt) VALUES (1, 'd', NULL, ?, ?)",
      [now, now],
    );
    const tables = ["users", "articles", "comments", "devices"];
    const rows = tables.map((t) => database.query(`SELECT * FROM ${t}`).all());
    // Columns, keys and unique indexes: what a rebuild must give back, whatever its SQL text.
    function shape(): unknown[] {
      return tables.map((t) => ({
        columns: database.query(`PRAGMA table_info(${t})`).all(),
        foreignKeys: database.query(`PRAGMA foreign_key_list(${t})`).all(),
        indexes: (
          database.query(`PRAGMA index_list(${t})`).all() as { name: string; unique: number }[]
        ).map((index) => ({
          unique: index.unique,
          columns: database.query(`PRAGMA index_info("${index.name}")`).all(),
        })),
        checks: /CHECK/i.test(
          (
            database.query("SELECT sql FROM sqlite_master WHERE name = ?").get(t) as {
              sql: string;
            }
          ).sql,
        ),
      }));
    }
    const shapes = shape();

    database.exec(readFileSync(join(migrationsDir, "0005_typed_columns.sql"), "utf8"));
    expect(tables.map((t) => database.query(`SELECT * FROM ${t}`).all())).toEqual(rows);
    expect(database.query("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(() => database.run("UPDATE articles SET status = 'archived'")).toThrow(
      /CHECK constraint failed/,
    );
    // A new article keeps counting from where the old table stopped.
    database.run(
      "INSERT INTO articles (slug, title, body, status, author, likes, createdAt) VALUES ('s2', 't', 'b', 'draft', 'A', 0, ?)",
      [now],
    );
    expect(database.query("SELECT max(id) AS id FROM articles").get()).toEqual({ id: 3 });
    database.run("DELETE FROM articles WHERE id = 3");

    database.exec(readFileSync(join(migrationsDir, "0005_typed_columns.down.sql"), "utf8"));
    expect(tables.map((t) => database.query(`SELECT * FROM ${t}`).all())).toEqual(rows);
    expect(shape()).toEqual(shapes);
  });
});
