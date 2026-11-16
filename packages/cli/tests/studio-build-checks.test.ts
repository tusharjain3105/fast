// PRD-154 step 4: what Studio runs itself after a build turn (check, build, tests, migrations,
// the dev users, a smoke pass over every route) and the build boundary, where the plan passes
// ui/code-names.ts again before anything is generated from it.

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  checkEnv,
  concretePath,
  runChecks,
  runCommand,
  seedDevDatabase,
  smokeRoutes,
  testCounts,
} from "../src/studio/build-checks";
import {
  BUILD_SYSTEM_PROMPT,
  changeBuildPrompt,
  firstBuildPrompt,
} from "../src/studio/build-prompt";
import { buildSpecOf, plannedLeftovers } from "../src/studio/build-spec";
import { packageName, roleName } from "../src/studio/ui/code-names";
import {
  emptyPlanDoc,
  type PlanDoc,
  type PlanEntity,
  type PlanRoute,
} from "../src/studio/ui/onboarding/plan";

const BASE = process.env.FAST_STUDIO_GIT_TMP ?? tmpdir();
const dirs: string[] = [];

function freshDir(files: Record<string, string> = {}): string {
  mkdirSync(BASE, { recursive: true });
  const dir = realpathSync(mkdtempSync(join(BASE, "fast-studio-checks-")));
  dirs.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 4: the runner
// ---------------------------------------------------------------------------

describe("build-checks: the runner", () => {
  it("checkEnv: passes what bun needs and nothing secret", () => {
    const env = checkEnv({
      HOME: "/home/x",
      PATH: "/opt/evil/bin",
      AWS_SECRET_ACCESS_KEY: "s",
      GITHUB_TOKEN: "t",
      DATABASE_URL: "postgres://prod",
      ANTHROPIC_API_KEY: "k",
      GIT_DIR: "/elsewhere",
      NODE_ENV: "production",
    });
    expect(env.HOME).toBe("/home/x");
    expect(env.CI).toBe("1");
    for (const key of [
      "AWS_SECRET_ACCESS_KEY",
      "GITHUB_TOKEN",
      "DATABASE_URL",
      "ANTHROPIC_API_KEY",
      "GIT_DIR",
      "NODE_ENV",
    ]) {
      expect(env[key]).toBeUndefined();
    }
    expect(env.PATH).not.toContain("/opt/evil/bin");
  });

  it("runCommand: the app's command sees the minimal environment only", async () => {
    const root = freshDir();
    process.env.FAST_STUDIO_TEST_SECRET = "do-not-pass";
    try {
      const result = await runCommand(
        root,
        ["bun", "-e", "console.log(JSON.stringify(process.env))"],
        {
          timeoutMs: 20_000,
        },
      );
      expect(result.ok).toBe(true);
      const seen = JSON.parse(result.output) as Record<string, string>;
      expect(seen.FAST_STUDIO_TEST_SECRET).toBeUndefined();
      expect(seen.CI).toBe("1");
    } finally {
      delete process.env.FAST_STUDIO_TEST_SECRET;
    }
  });

  it("runCommand: a timeout kills the command and everything it started", async () => {
    const root = freshDir();
    const pidFile = join(root, "child.pid");
    const started = Date.now();
    const result = await runCommand(
      root,
      [
        "bun",
        "-e",
        `const c = Bun.spawn(["sleep", "30"]); require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid)); await Bun.sleep(30000);`,
      ],
      { timeoutMs: 800 },
    );
    expect(result.timedOut).toBe(true);
    expect(result.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(10_000);
    await Bun.sleep(300);
    const child = Number(readFileSync(pidFile, "utf8"));
    expect(() => process.kill(child, 0)).toThrow();
  });

  it("runChecks: check, build and tests in order, with the scripts the app has", async () => {
    const root = freshDir({
      "package.json": JSON.stringify({
        scripts: {
          check: "echo checked",
          build: "echo built",
          test: "echo '3 pass' && echo '1 fail' && exit 1",
        },
      }),
    });
    const runs = await runChecks(root, { timeoutMs: 20_000 });
    expect(runs.map((r) => [r.name, r.ok])).toEqual([
      ["check", true],
      ["build", true],
      ["test", false],
    ]);
    expect(testCounts(runs[2]?.output ?? "")).toEqual({ pass: 3, fail: 1 });
  });

  it("runChecks: says so when the app has no tests, rather than passing them", async () => {
    const root = freshDir({
      "package.json": JSON.stringify({ scripts: { check: "true", build: "true" } }),
    });
    const runs = await runChecks(root, { timeoutMs: 20_000 });
    expect(runs[2]).toMatchObject({ name: "test", skipped: "The app has no tests yet." });
  });
});

describe("build-checks: dev users in the dev database", () => {
  function dbApp(columns: string): string {
    const root = freshDir({
      "db/index.ts": [
        'import { Database } from "bun:sqlite";',
        'const db = new Database(import.meta.dir + "/app.db");',
        `db.run("CREATE TABLE IF NOT EXISTS users (${columns})");`,
        'db.run("CREATE TABLE IF NOT EXISTS todos (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT)");',
        "db.run(\"INSERT INTO todos (title) SELECT 'first' WHERE NOT EXISTS (SELECT 1 FROM todos)\");",
        "export default { _db: db };",
        "",
      ].join("\n"),
    });
    return root;
  }

  it("seedDevDatabase: one user per role, idempotent, and the first id of each table", async () => {
    const root = dbApp(
      "id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT, role TEXT",
    );
    const first = await seedDevDatabase(root, ["buyer", "seller"]);
    expect(first.error).toBeNull();
    expect(first.users.map((u) => [u.email, u.ok])).toEqual([
      ["buyer@studio.invalid", true],
      ["seller@studio.invalid", true],
    ]);
    expect(first.firstIds.todos).toBe("1");
    const again = await seedDevDatabase(root, ["buyer", "seller"]);
    expect(again.users.every((u) => u.ok)).toBe(true);
    const { Database } = await import("bun:sqlite");
    const db = new Database(join(root, "db", "app.db"));
    expect(db.query("SELECT email, role, name FROM users ORDER BY id").all()).toEqual([
      { email: "buyer@studio.invalid", role: "buyer", name: "Buyer (dev)" },
      { email: "seller@studio.invalid", role: "seller", name: "Seller (dev)" },
    ]);
    db.close();
  });

  it("seedDevDatabase: says honestly why a user could not be seeded", async () => {
    const root = dbApp(
      "id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, role TEXT, password_hash TEXT NOT NULL",
    );
    const result = await seedDevDatabase(root, ["admin"]);
    expect(result.users[0]).toMatchObject({ ok: false });
    expect(result.users[0]?.error).toContain("password_hash");
    const none = await seedDevDatabase(freshDir(), ["admin"]);
    expect(none.error).toContain("no database");
  });
});

describe("build-checks: the smoke pass", () => {
  it("concretePath: fills [id] from the dev database's rows, or gives up", () => {
    expect(concretePath("/todos/[id]", { todos: "7" })).toBe("/todos/7");
    expect(concretePath("/lists/[listId]/edit", { lists: "2" })).toBe("/lists/2/edit");
    expect(concretePath("/order-items/[id]", { order_items: "3" })).toBe("/order-items/3");
    expect(concretePath("/things/[id]", {})).toBeNull();
  });

  it("smokeRoutes: every route as everyone and each role, server errors and 404s called out", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        const signedIn = (req.headers.get("cookie") ?? "").includes("user=");
        if (url.pathname === "/") return new Response("home");
        if (url.pathname === "/admin") {
          return signedIn
            ? new Response("admin")
            : new Response(null, { status: 303, headers: { location: "/login" } });
        }
        if (url.pathname === "/todos/1") return new Response("todo");
        if (url.pathname === "/broken") return new Response("boom", { status: 500 });
        if (url.pathname === "/api/todos") return Response.json([]);
        return new Response("nope", { status: 404 });
      },
    });
    try {
      const result = await smokeRoutes(
        `http://127.0.0.1:${server.port}`,
        [
          { pattern: "/", kind: "page" },
          { pattern: "/admin", kind: "page" },
          { pattern: "/todos/[id]", kind: "page" },
          { pattern: "/notes/[id]", kind: "page" },
          { pattern: "/broken", kind: "page" },
          { pattern: "/missing", kind: "page" },
          { pattern: "/api/todos", kind: "api" },
        ],
        { roles: ["admin"], firstIds: { todos: "1" } },
      );
      const as = (path: string, role: string | null) =>
        result.hits.find((h) => h.path === path && Object.is(h.role, role));
      expect(as("/", null)?.ok).toBe(true);
      expect(as("/admin", null)).toMatchObject({ status: 303, ok: true });
      expect(as("/admin", "admin")).toMatchObject({ status: 200, ok: true });
      expect(as("/todos/1", "admin")?.ok).toBe(true);
      expect(as("/broken", null)).toMatchObject({ ok: false, problem: "server error 500" });
      expect(as("/missing", null)).toMatchObject({ ok: false, problem: "not found (404)" });
      expect(as("/api/todos", null)?.ok).toBe(true);
      expect(result.skipped).toEqual([
        { pattern: "/notes/[id]", reason: "no seeded row to open it with" },
      ]);
    } finally {
      server.stop(true);
    }
  });
});

// ---------------------------------------------------------------------------
// Task 4: the build boundary
// ---------------------------------------------------------------------------

function todoPlan(): PlanDoc {
  const doc = emptyPlanDoc();
  doc.status = "planned";
  doc.revision = 1;
  doc.appName = "Team Todos";
  doc.description = "A shared todo list.";
  doc.prefill = {
    surfaces: ["public", "app"],
    category: "saas",
    capabilities: ["auth", "roles"],
    "data.entities": ["Todo"],
  };
  doc.answers = { "roles.list": ["Member", "Team Lead"], "look.ui": "plain" };
  doc.lists = {
    entities: [
      {
        name: "Todo",
        fields: [
          { name: "title", type: "text", required: true },
          { name: "done", type: "boolean", required: false },
        ],
        relations: [],
      },
    ],
    routes: [
      { path: "/", kind: "page", surface: "public", purpose: "Home" },
      { path: "/todos", kind: "page", surface: "app", purpose: "Your todos" },
      { path: "/todos/[id]", kind: "page", surface: "app", purpose: "One todo" },
    ],
    flows: [{ name: "Add a todo", purpose: "Add one", steps: ["Type", "Save"] }],
  };
  doc.questions = [
    {
      id: "sharing",
      question: "Who sees a todo?",
      why: "Visibility",
      options: [
        { id: "team", label: "The whole team" },
        { id: "me", label: "Only me" },
      ],
      recommended: "team",
      answer: { option: "team" },
    },
    {
      id: "due",
      question: "Do todos have due dates?",
      why: "Reminders",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      recommended: "no",
      answer: { later: true },
    },
  ];
  return doc;
}

function entity(doc: PlanDoc): PlanEntity {
  return doc.lists?.entities[0] as PlanEntity;
}

function field(doc: PlanDoc): PlanEntity["fields"][number] {
  return entity(doc).fields[0] as PlanEntity["fields"][number];
}

function route(doc: PlanDoc): PlanRoute {
  return doc.lists?.routes[1] as PlanRoute;
}

describe("build-spec: the plan at the build boundary", () => {
  it("roleName and packageName: plan text as the app stores it", () => {
    expect(roleName("Team Lead")).toBe("team-lead");
    expect(roleName("admin")).toBe("admin");
    expect(roleName("a@b")).toBeNull();
    expect(roleName("constructor")).toBeNull();
    expect(roleName("delete")).toBeNull();
    expect(packageName("Gavel & Relic")).toBe("gavel-relic");
    expect(packageName("Café Ünder")).toBe("cafe-under");
    expect(packageName("42 Things")).toBe("app-42-things");
    expect(packageName("!!!")).toBeNull();
  });

  it("buildSpecOf: a valid plan becomes the spec the build uses", () => {
    const result = buildSpecOf(todoPlan());
    if (!result.ok) throw new Error(result.errors.join("; "));
    expect(result.spec).toMatchObject({
      appName: "Team Todos",
      packageName: "team-todos",
      auth: true,
      roles: ["member", "team-lead"],
      tailwind: false,
      decisions: [{ question: "Who sees a todo?", answer: "The whole team" }],
      later: ["Do todos have due dates?"],
    });
    expect(plannedLeftovers(result.spec).join("\n")).toContain("Do todos have due dates?");
    const prompt = firstBuildPrompt(result.spec);
    expect(prompt).toContain('"member", "team-lead"');
    expect(prompt).toContain("user` cookie");
  });

  it("build prompts: Claude migrates and builds for production itself, and fixes what fails", () => {
    const result = buildSpecOf(todoPlan());
    if (!result.ok) throw new Error(result.errors.join("; "));
    expect(BUILD_SYSTEM_PROMPT).toContain("`bun run db:migrate`");
    expect(BUILD_SYSTEM_PROMPT).toContain("`bun run build`");
    expect(BUILD_SYSTEM_PROMPT).toMatch(/server-only code reaches the\s+browser bundle/);
    for (const prompt of [firstBuildPrompt(result.spec), changeBuildPrompt(result.spec, "more")]) {
      expect(prompt).toContain("`bun run db:migrate`");
      expect(prompt).toContain("`bun run build`");
    }
  });

  it("buildSpecOf: refuses a plan.json edited to smuggle code-like names past the onboarding checks", () => {
    const cases: [string, (doc: PlanDoc) => void, RegExp][] = [
      ["entity", (d) => (entity(d).name = "constructor"), /PascalCase/],
      ["global", (d) => (entity(d).name = "Promise"), /built-in/],
      ["field", (d) => (field(d).name = "__proto__"), /camelCase|prototype/],
      ["auto field", (d) => (field(d).name = "id"), /added to every entity/],
      ["route", (d) => (route(d).path = "/../etc"), /not allowed/],
      ["dotfile", (d) => (route(d).path = "/.env"), /not a name/],
      ["role", (d) => (d.answers["roles.list"] = ['x"; rm -rf /']), /cannot be a role/],
      ["title", (d) => (d.appName = "Bad\u2028Name"), /control character/],
      [
        "relation",
        (d) => (entity(d).relations = [{ kind: "belongs-to", entity: "Ghost" }]),
        /not an entity/,
      ],
    ];
    for (const [what, edit, pattern] of cases) {
      const doc = todoPlan();
      edit(doc);
      const result = buildSpecOf(doc);
      expect(result.ok, what).toBe(false);
      if (!result.ok) expect(result.errors.join("\n"), what).toMatch(pattern);
    }
  });
});
