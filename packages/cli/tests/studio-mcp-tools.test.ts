import { Database } from "bun:sqlite";
import { afterAll, describe, expect, it } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseSync } from "../../compiler/src/oxc";
import { NOW_SQL, UUID_SQL } from "../../core/src/server/db-ddl";
import {
  deployFiles,
  overlayFiles,
  TEMPLATES_DIR,
  withHealth,
  withSeoBlock,
  withTitles,
} from "../../create-fast/generators";
import { provenanceFile } from "../src/studio/app-files";
import { createMcpHandler } from "../src/studio/mcp";
import { createStudioTools, type ToolContext } from "../src/studio/mcp-tools";
import { CLI, REPO, serveApp, writeApp } from "./helpers/app-server";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A blank create-fast app (the base template, titled) that resolves @fast/* to this checkout. */
function baseApp(name = "shop", overlays: string[] = []): string {
  const dir = writeApp(name, {});
  dirs.push(dir);
  cpSync(join(TEMPLATES_DIR, "base"), dir, { recursive: true });
  for (const overlay of overlays) cpSync(join(TEMPLATES_DIR, overlay), dir, { recursive: true });
  const config = join(dir, "fast.config.ts");
  writeFileSync(config, withTitles(readFileSync(config, "utf8"), name));
  // create-fast names the app in package.json; the template ships "fast-starter".
  const pkgPath = join(dir, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as Record<string, unknown>;
  writeFileSync(pkgPath, `${JSON.stringify({ ...pkg, name }, null, 2)}\n`);
  return dir;
}

function emptyDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-tools-")));
  dirs.push(dir);
  return dir;
}

function context(root: string, extra: Partial<ToolContext> = {}): ToolContext {
  return { root, cliEntry: CLI, devServer: () => null, lastError: () => null, ...extra };
}

interface CallResult {
  isError: boolean;
  text: string;
  data: Record<string, unknown>;
}

async function call(
  ctx: ToolContext,
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallResult> {
  const handle = createMcpHandler({ tools: createStudioTools(ctx), version: "test" });
  const reply = (await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  })) as {
    result?: {
      isError: boolean;
      content: { text: string }[];
      structuredContent?: Record<string, unknown>;
    };
    error?: unknown;
  };
  if (reply.result === undefined) throw new Error(JSON.stringify(reply.error));
  return {
    isError: reply.result.isError,
    text: reply.result.content[0]?.text ?? "",
    data: reply.result.structuredContent ?? {},
  };
}

function read(dir: string, rel: string): string {
  return readFileSync(join(dir, rel), "utf8");
}

function provenance(dir: string): Record<string, { tool: string }> {
  return (
    JSON.parse(readFileSync(provenanceFile(dir), "utf8")) as {
      files: Record<string, { tool: string }>;
    }
  ).files;
}

// ---------------------------------------------------------------------------
// Read tools
// ---------------------------------------------------------------------------

describe("list_routes(): resolved render modes (PRD-160)", () => {
  function pageRow(routes: Record<string, unknown>[], path: string): Record<string, unknown> {
    return routes.find((route) => route.kind === "page" && route.path === path) ?? {};
  }

  it("reads what the dev server resolved, then the build's record", async () => {
    const dir = baseApp("modes");
    writeFileSync(
      join(dir, "routes", "pure.tsx"),
      "export default function A() { return <p>a</p>; }\n",
    );
    mkdirSync(join(dir, ".fast", "dist"), { recursive: true });
    writeFileSync(
      join(dir, ".fast", "dist", "render-modes.json"),
      JSON.stringify({ "routes/index.tsx": { mode: "static", source: "auto" } }),
    );
    const first = await call(context(dir), "list_routes");
    if (first.data.routes === undefined) throw new Error(first.text);
    let routes = first.data.routes as Record<string, unknown>[];
    expect(pageRow(routes, "/")).toMatchObject({
      renderMode: "static",
      renderModeDeclared: false,
      renderModeSource: "auto",
      renderModeLabel: "static (auto)",
    });
    expect(pageRow(routes, "/pure")).toMatchObject({
      renderMode: "ssr",
      renderModeSource: "auto",
      renderModeReason: "not resolved yet",
    });

    const devPages = {
      "routes/index.tsx": {
        mode: "ssr",
        source: "auto",
        reason: 'reads cookie "theme"',
        at: "routes/index.tsx:2",
      },
    };
    const startedAt = Math.round(Date.now() - process.uptime() * 1000);
    const devRecord = (record: Record<string, unknown>): void =>
      writeFileSync(join(dir, ".fast", "dev-render-modes.json"), JSON.stringify(record));
    const listed = async (): Promise<Record<string, unknown>[]> =>
      (await call(context(dir), "list_routes")).data.routes as Record<string, unknown>[];

    // Left behind by a dev server that is gone: the build's record answers.
    devRecord({ pid: Bun.spawnSync(["true"]).pid, startedAt, pages: devPages });
    expect(pageRow(await listed(), "/")).toMatchObject({ renderMode: "static" });
    // The pid is alive but is another process (a reused pid): its start time differs.
    devRecord({ pid: process.pid, startedAt: startedAt - 60_000, pages: devPages });
    expect(pageRow(await listed(), "/")).toMatchObject({ renderMode: "static" });
    // No start time, or a record cut short: not trusted.
    devRecord({ pid: process.pid, pages: devPages });
    expect(pageRow(await listed(), "/")).toMatchObject({ renderMode: "static" });
    writeFileSync(join(dir, ".fast", "dev-render-modes.json"), '{"pid": 1, "pages": {');
    expect(pageRow(await listed(), "/")).toMatchObject({ renderMode: "static" });

    // A running dev server's record wins; a page it has not resolved yet is resolving.
    devRecord({ pid: process.pid, startedAt, pages: devPages });
    routes = (await call(context(dir), "list_routes")).data.routes as Record<string, unknown>[];
    expect(pageRow(routes, "/")).toMatchObject({
      renderMode: "ssr",
      renderModeSource: "auto",
      renderModeLabel: "ssr (auto)",
      renderModeReason: 'reads cookie "theme"',
      renderModeAt: "routes/index.tsx:2",
    });
    expect(pageRow(routes, "/pure")).toMatchObject({
      renderMode: "ssr",
      renderModeSource: "resolving",
      renderModeLabel: "resolving",
    });
  });
});

describe("list_routes(): the route table", () => {
  it("pages, APIs, sockets, layouts and middleware with params, render mode and file", async () => {
    const dir = baseApp();
    mkdirSync(join(dir, "routes", "users", "[id]"), { recursive: true });
    writeFileSync(
      join(dir, "routes", "users", "[id]", "index.tsx"),
      'export const renderMode = "isr";\nexport default function User() { return <p>u</p>; }\n',
    );
    writeFileSync(
      join(dir, "routes", "users", "_middleware.ts"),
      "export default async (_ctx: unknown, next: () => Promise<Response>) => next();\n",
    );
    writeFileSync(join(dir, "routes", "ping.ts"), "export function GET() { return 'ok'; }\n");
    const { data, isError } = await call(context(dir), "list_routes");
    expect(isError).toBe(false);
    const routes = data.routes as Record<string, unknown>[];
    expect(routes).toContainEqual({
      path: "/users/[id]",
      pattern: "/users/:id",
      kind: "page",
      renderMode: "isr",
      renderModeDeclared: true,
      renderModeSource: "declared",
      renderModeLabel: "isr (declared)",
      params: ["id"],
      methods: [],
      file: "routes/users/[id]/index.tsx",
      component: "routes/users/[id]/index.tsx#User",
    });
    expect(routes).toContainEqual(
      expect.objectContaining({
        path: "/",
        kind: "page",
        renderMode: "ssr",
        renderModeDeclared: false,
      }),
    );
    expect(routes).toContainEqual(
      expect.objectContaining({
        path: "/ping",
        kind: "api",
        methods: ["GET"],
        file: "routes/ping.ts",
      }),
    );
    expect(routes).toContainEqual(
      expect.objectContaining({ path: "/", kind: "layout", file: "routes/_layout.tsx" }),
    );
    expect(routes).toContainEqual(
      expect.objectContaining({
        path: "/users",
        kind: "middleware",
        file: "routes/users/_middleware.ts",
      }),
    );
  });

  it("no app: an empty list and the app state", async () => {
    const { data } = await call(context(emptyDir()), "list_routes");
    expect(data).toEqual({ app: "no-app", routes: [] });
  });

  it("a broken route table is a tool error with the scanner's message", async () => {
    const dir = baseApp();
    writeFileSync(
      join(dir, "routes", "about.tsx"),
      "export default function A() { return null; }\n",
    );
    const { isError, text } = await call(context(dir), "list_routes");
    expect(isError).toBe(true);
    expect(text).toContain("about");
  });
});

describe("read_schema(): entities from db/index.ts", () => {
  it("reads table() and column builders without running the app", async () => {
    const dir = baseApp("shop", ["db"]);
    // The pre-PRD-162 todos schema, written here so the template can move on without this test.
    writeFileSync(
      join(dir, "db", "index.ts"),
      'import { column, createDb, table } from "@fast/core/server";\n\nexport default createDb({\n  url: "app.db",\n  schema: {\n    todos: table("todos", {\n      id: column.integer().primaryKey().autoIncrement(),\n      title: column.text().notNull(),\n      done: column.integer(),\n    }),\n  },\n});\n',
    );
    const { data } = await call(context(dir), "read_schema");
    expect(data).toEqual({
      source: "db/index.ts",
      entities: [
        {
          name: "todos",
          table: "todos",
          fields: [
            {
              name: "id",
              type: "integer",
              primaryKey: true,
              autoIncrement: true,
              notNull: false,
              unique: false,
            },
            {
              name: "title",
              type: "text",
              primaryKey: false,
              autoIncrement: false,
              notNull: true,
              unique: false,
            },
            {
              name: "done",
              type: "integer",
              primaryKey: false,
              autoIncrement: false,
              notNull: false,
              unique: false,
            },
          ],
        },
      ],
      migrations: ["db/migrations/0001_init.sql"],
    });
  });

  it("no database: no entities", async () => {
    const { data } = await call(context(baseApp()), "read_schema");
    expect(data).toEqual({ source: null, entities: [], migrations: [] });
  });
});

describe("read_config(): the resolved fast.config.ts", () => {
  it("returns the resolved config", async () => {
    const dir = baseApp("bakery");
    const { data, isError } = await call(context(dir), "read_config");
    expect(isError).toBe(false);
    expect((data.config as { title: string }).title).toBe("bakery");
  });

  it("a config that throws is a tool error with its message", async () => {
    const dir = baseApp();
    writeFileSync(join(dir, "fast.config.ts"), 'throw new Error("bad config here");\n');
    const { isError, text } = await call(context(dir), "read_config");
    expect(isError).toBe(true);
    expect(text).toContain("bad config here");
  });
});

describe("last_error(): from the supervised dev server", () => {
  it("the supervisor's last error, or null", async () => {
    const dir = baseApp();
    const error = {
      message: "error: nope",
      file: "routes/index.tsx",
      line: 4,
      column: 9,
      at: 1,
      excerpt: ["error: nope"],
    };
    expect((await call(context(dir, { lastError: () => error }), "last_error")).data).toEqual({
      error,
    });
    expect((await call(context(dir), "last_error")).data).toEqual({ error: null });
  });
});

describe("recent_requests() and trace(): timings from Studio 2's trace store", () => {
  it("lists requests and returns one trace's spans, without values", async () => {
    const dir = baseApp();
    const server = await serveApp(dir, "dev");
    try {
      await fetch(`${server.origin}/about?secret=hunter2`);
      const ctx = context(dir, {
        devServer: () => ({ state: "running", url: server.origin, pid: 1, restarts: 0 }),
      });
      const listed = await call(ctx, "recent_requests", { limit: 5 });
      expect(listed.isError).toBe(false);
      const requests = listed.data.requests as { id: string; path: string; status: number }[];
      const about = requests.find((request) => request.path === "/about");
      expect(about).toMatchObject({ status: 200 });
      expect(listed.text).not.toContain("hunter2");

      const traced = await call(ctx, "trace", { id: about?.id });
      expect(traced.isError).toBe(false);
      const spans = traced.data.spans as Record<string, unknown>[];
      expect(spans.length).toBeGreaterThan(0);
      for (const span of spans) {
        expect(Object.keys(span).sort()).toEqual(
          ["durationMs", "id", "kind", "name", "parentId", "startMs"]
            .concat("rows" in span ? ["rows"] : [])
            .sort(),
        );
      }
      expect((await call(ctx, "trace", { id: "missing" })).isError).toBe(true);
    } finally {
      await server.stop();
    }
  });

  it("no dev server running: a tool error that says so", async () => {
    const result = await call(context(baseApp()), "recent_requests");
    expect(result.isError).toBe(true);
    expect(result.text).toContain("dev server");
  });
});

describe("project_status(): app, dev server and check", () => {
  it("an empty folder: no app, dev server not supervised, check not run", async () => {
    const { data } = await call(context(emptyDir()), "project_status");
    expect(data).toMatchObject({
      app: { state: "no-app" },
      devServer: { state: "not-supervised" },
      check: { status: "not-run" },
    });
  });

  it("an app: ready with its name and route count", async () => {
    const { data } = await call(context(baseApp("bakery")), "project_status");
    expect(data).toMatchObject({ app: { state: "ready", name: "bakery", routeFiles: 3 } });
  });
});

// ---------------------------------------------------------------------------
// Build tools
// ---------------------------------------------------------------------------

describe("add_route(): page, api, layout and middleware", () => {
  it("writes each kind at the file its path names and reports it", async () => {
    const dir = baseApp();
    const ctx = context(dir);
    const page = await call(ctx, "add_route", {
      kind: "page",
      path: "/users/[id]",
      renderMode: "ssr",
      title: "User",
    });
    expect(page.isError).toBe(false);
    expect(page.data.files).toEqual([{ path: "routes/users/[id]/index.tsx", action: "created" }]);
    const source = read(dir, "routes/users/[id]/index.tsx");
    expect(source).toContain('export const renderMode = "ssr";');
    expect(source).toContain('export const title = "User";');
    expect(source).toContain("params.id");

    const api = await call(ctx, "add_route", {
      kind: "api",
      path: "/api/orders",
      methods: ["GET", "POST"],
    });
    expect(api.data.files).toEqual([{ path: "routes/api/orders.ts", action: "created" }]);
    expect(read(dir, "routes/api/orders.ts")).toMatch(
      /export function GET[\s\S]*export const POST = route\(/,
    );

    const layout = await call(ctx, "add_route", { kind: "layout", path: "/users" });
    expect(layout.data.files).toEqual([{ path: "routes/users/_layout.tsx", action: "created" }]);
    const middleware = await call(ctx, "add_route", { kind: "middleware", path: "/admin" });
    expect(middleware.data.files).toEqual([
      { path: "routes/admin/_middleware.ts", action: "created" },
    ]);

    const routes = (await call(ctx, "list_routes")).data.routes as { path: string; kind: string }[];
    expect(routes).toContainEqual(expect.objectContaining({ path: "/users/[id]", kind: "page" }));
    expect(routes).toContainEqual(expect.objectContaining({ path: "/api/orders", kind: "api" }));
    expect(provenance(dir)["routes/users/[id]/index.tsx"]?.tool).toBe("add_route");
  });

  it("a title is only ever a string literal in the generated page, never code or markup", async () => {
    const titles = [
      '{Bun.spawnSync(["touch", "pwned"])}',
      '<img src=x onerror="alert(1)"/>',
      // oxlint-disable-next-line no-template-curly-in-string -- the literal text is the input
      "back`tick` and ${process.env.HOME}",
      "</script><script>alert(1)</script>",
      'quote " and \\ backslash',
    ];
    for (const [i, title] of titles.entries()) {
      const dir = baseApp();
      const result = await call(context(dir), "add_route", { kind: "page", path: `/t${i}`, title });
      expect(result.isError).toBe(false);
      const source = read(dir, `routes/t${i}/index.tsx`);
      expect(source).toContain(`export const title = ${JSON.stringify(title)};`);
      expect(source).toContain(`<h1>{${JSON.stringify(title)}}</h1>`);
      const { program, errors } = parseSync("page.tsx", source, {
        sourceType: "module",
        lang: "tsx",
      });
      expect(errors).toEqual([]);
      // The only call in the page is none: no user text became an expression.
      expect(JSON.stringify(program)).not.toContain('"CallExpression"');
    }
  });

  it("never overwrites without overwrite: true", async () => {
    const dir = baseApp();
    const ctx = context(dir);
    const refused = await call(ctx, "add_route", { kind: "page", path: "/about" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("routes/about/index.tsx");
    expect(read(dir, "routes/about/index.tsx")).toContain("About");
    const forced = await call(ctx, "add_route", { kind: "page", path: "/about", overwrite: true });
    expect(forced.data.files).toEqual([{ path: "routes/about/index.tsx", action: "overwritten" }]);
  });

  it("refuses paths that escape the app or are not route paths", async () => {
    const dir = baseApp();
    const ctx = context(dir);
    for (const path of [
      "/../outside",
      "/a/../../b",
      "relative",
      "/a\\b",
      "/C:/x",
      "//x",
      "/a/%2e%2e/b",
      "/x\u0000",
    ]) {
      const result = await call(ctx, "add_route", { kind: "page", path });
      expect(result.isError).toBe(true);
    }
    expect(existsSync(join(dir, "..", "outside"))).toBe(false);
  });

  it("refuses a write through a symlink that leaves the app", async () => {
    const dir = baseApp();
    const outside = emptyDir();
    symlinkSync(outside, join(dir, "routes", "linked"));
    const result = await call(context(dir), "add_route", { kind: "page", path: "/linked/x" });
    expect(result.isError).toBe(true);
    expect(existsSync(join(outside, "x"))).toBe(false);
  });

  it("a route that would break the route table is rolled back", async () => {
    const dir = baseApp();
    // /about already has a page in about/index.tsx; a sibling about.tsx page conflicts.
    writeFileSync(join(dir, "routes", "x.tsx"), "export default function X() { return null; }\n");
    const result = await call(context(dir), "add_route", { kind: "page", path: "/x" });
    expect(result.isError).toBe(true);
    expect(existsSync(join(dir, "routes", "x", "index.tsx"))).toBe(false);
  });
});

describe("create_entity(): table, migration and server functions", () => {
  it("in an app without a database: db/index.ts, a migration pair and server/posts.server.ts", async () => {
    const dir = baseApp();
    const ctx = context(dir);
    const result = await call(ctx, "create_entity", {
      name: "post",
      fields: [
        { name: "title", type: "text", required: true },
        { name: "views", type: "integer" },
        { name: "published", type: "boolean" },
      ],
    });
    expect(result.isError).toBe(false);
    expect(result.data.files).toEqual([
      { path: "db/index.ts", action: "created" },
      { path: "db/migrations/0001_create_posts.sql", action: "created" },
      { path: "db/migrations/0001_create_posts.down.sql", action: "created" },
      { path: "server/posts.server.ts", action: "created" },
      { path: "package.json", action: "edited" },
    ]);
    expect(read(dir, "db/migrations/0001_create_posts.sql")).toContain(
      'CREATE TABLE IF NOT EXISTS "posts"',
    );
    expect(read(dir, "server/posts.server.ts")).toContain("export const listPosts = rpc(");
    const pkg = JSON.parse(read(dir, "package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts["db:migrate"]).toBe("fast db:migrate");

    const schema = (await call(ctx, "read_schema")).data.entities as {
      name: string;
      fields: { name: string }[];
    }[];
    expect(schema.map((entity) => entity.name)).toEqual(["posts"]);
    expect(schema[0]?.fields.map((field) => field.name)).toEqual([
      "id",
      "title",
      "views",
      "published",
      "created_at",
      "updated_at",
    ]);
  });

  it("in an app with a database: the next migration number and an edit to the schema", async () => {
    const dir = baseApp("shop", ["db"]);
    const result = await call(context(dir), "create_entity", {
      name: "category",
      fields: [{ name: "name", type: "text", required: true, unique: true }],
    });
    expect(result.data.files).toEqual([
      { path: "db/index.ts", action: "edited" },
      { path: "db/migrations/0002_create_categories.sql", action: "created" },
      { path: "db/migrations/0002_create_categories.down.sql", action: "created" },
      { path: "server/categories.server.ts", action: "created" },
    ]);
    const entities = (await call(context(dir), "read_schema")).data.entities as { name: string }[];
    // Source order: the new table is a const above createDb, the template's todos inline in it.
    expect(entities.map((entity) => entity.name)).toEqual(["categories", "todos"]);
  });

  it("refuses an existing entity, a bad name and a reserved field", async () => {
    const dir = baseApp("shop", ["db"]);
    const ctx = context(dir);
    expect((await call(ctx, "create_entity", { name: "todo", fields: [] })).isError).toBe(true);
    expect((await call(ctx, "create_entity", { name: "../x", fields: [] })).isError).toBe(true);
    expect(
      (await call(ctx, "create_entity", { name: "tag", fields: [{ name: "id", type: "text" }] }))
        .isError,
    ).toBe(true);
    expect(
      (await call(ctx, "create_entity", { name: "tag", fields: [{ name: "x", type: "date" }] }))
        .isError,
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// PRD-162 task 3: uuid ids, the new column kinds and relations as references()
// ---------------------------------------------------------------------------

const USER_FIELDS = [
  { name: "email", type: "text", required: true, unique: true },
  { name: "name", type: "text" },
  { name: "role", type: "enum", values: ["reader", "admin"], required: true },
];

const POST_FIELDS = [
  { name: "title", type: "text", required: true },
  { name: "author_id", type: "reference", entity: "user", required: true, onDelete: "cascade" },
  { name: "editor_id", type: "reference", entity: "user" },
  { name: "status", type: "enum", values: ["draft", "published"] },
  { name: "featured", type: "boolean", required: true },
  { name: "meta", type: "json" },
  { name: "published_at", type: "timestamp" },
  { name: "views", type: "integer" },
];

const USERS_DB = `import { join } from "node:path";

// SQLite database via @fast/core/server's createDb. This is the shape Fast Studio's Database
// panel and the \`fast db:*\` commands understand ({ _db, _config }).
import { column, createDb, table } from "@fast/core/server";

const users = table("users", {
  id: column.uuid().primaryKey(),
  email: column.text().notNull().unique(),
  name: column.text(),
  role: column.enum(["reader", "admin"]).notNull(),
  created_at: column.timestamp().notNull().defaultNow(),
  updated_at: column.timestamp().notNull().defaultNow().onUpdateNow(),
});

export default createDb({
  url: join(import.meta.dir, "app.db"),
  schema: {
    users,
  },
});
`;

const POSTS_TABLE = `const posts = table("posts", {
  id: column.uuid().primaryKey(),
  title: column.text().notNull(),
  author_id: column.uuid().notNull().references(users.id, { onDelete: "cascade" }),
  editor_id: column.uuid().references(users.id, { onDelete: "restrict" }),
  status: column.enum(["draft", "published"]),
  featured: column.boolean().notNull(),
  meta: column.json(),
  published_at: column.timestamp(),
  views: column.integer(),
  created_at: column.timestamp().notNull().defaultNow(),
  updated_at: column.timestamp().notNull().defaultNow().onUpdateNow(),
});
`;

const NOW = `DEFAULT (${NOW_SQL})`;

const POSTS_MIGRATION = `CREATE TABLE IF NOT EXISTS "posts" (
  "id" TEXT PRIMARY KEY NOT NULL DEFAULT (${UUID_SQL}),
  "title" TEXT NOT NULL,
  "author_id" TEXT NOT NULL,
  "editor_id" TEXT,
  "status" TEXT CHECK ("status" IN ('draft', 'published')),
  "featured" INTEGER NOT NULL CHECK ("featured" IN (0, 1)),
  "meta" TEXT CHECK (json_valid("meta")),
  "published_at" TEXT,
  "views" INTEGER,
  "created_at" TEXT NOT NULL ${NOW},
  "updated_at" TEXT NOT NULL ${NOW},
  FOREIGN KEY ("author_id") REFERENCES "users" ("id") ON DELETE CASCADE,
  FOREIGN KEY ("editor_id") REFERENCES "users" ("id") ON DELETE RESTRICT
);
`;

const POSTS_SERVER = `// Server functions for posts. The \`.server\` suffix keeps this file, and the SQLite
// driver behind it, out of the browser bundle; rpc() makes an export callable from a component.
// A function that takes arguments declares them as a schema, which the server checks first.
import { type RowOf, rpc } from "@fast/core/server";
import { z } from "zod";

import db from "../db";

export type Post = RowOf<typeof db.posts>;

export const listPosts = rpc(async (): Promise<Post[]> => {
  return db.posts.find(null, { orderBy: { created_at: "asc" } });
});

export const getPost = rpc(z.tuple([z.uuid()]), async (id): Promise<Post | null> => {
  return db.posts.findOne({ id });
});

export const createPost = rpc(
  z.tuple([
    z.object({
      title: z.string().trim().min(1).max(10000),
      author_id: z.uuid(),
      editor_id: z.uuid().nullable().optional(),
      status: z.enum(["draft", "published"]).nullable().optional(),
      featured: z.boolean(),
      meta: z.json().nullable().optional(),
      published_at: z.iso.datetime({ offset: true }).nullable().optional(),
      views: z.number().int().nullable().optional(),
    }),
  ]),
  async (input): Promise<Post> => {
    return db.posts.insert(input);
  },
);
`;

/** A fresh app with users, then posts that reference them, both from create_entity. */
async function blogApp(): Promise<string> {
  const dir = baseApp("blog");
  const ctx = context(dir);
  const users = await call(ctx, "create_entity", { name: "user", fields: USER_FIELDS });
  expect(users.text).not.toContain("refused");
  expect(users.isError).toBe(false);
  const posts = await call(ctx, "create_entity", { name: "post", fields: POST_FIELDS });
  expect(posts.isError).toBe(false);
  return dir;
}

function runCli(dir: string, args: string[]): { exitCode: number; output: string } {
  const result = Bun.spawnSync(["bun", CLI, ...args], { cwd: dir });
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

describe("create_entity(): PRD-162 column kinds and references", () => {
  it("writes uuid ids, the new kinds, timestamps and references, in declaration order", async () => {
    const dir = await blogApp();
    expect(read(dir, "db/index.ts")).toBe(
      USERS_DB.replace(
        "export default createDb",
        `${POSTS_TABLE}\nexport default createDb`,
      ).replace("    users,\n", "    users,\n    posts,\n"),
    );
    expect(read(dir, "db/migrations/0002_create_posts.sql")).toBe(POSTS_MIGRATION);
    expect(read(dir, "db/migrations/0002_create_posts.down.sql")).toBe(
      "DROP TABLE IF EXISTS posts;\n",
    );
    expect(read(dir, "server/posts.server.ts")).toBe(POSTS_SERVER);
  });

  it("read_schema reports the generated columns", async () => {
    const dir = await blogApp();
    const entities = (await call(context(dir), "read_schema")).data.entities as {
      name: string;
      fields: Record<string, unknown>[];
    }[];
    const posts = entities.find((entity) => entity.name === "posts");
    expect(posts?.fields.find((field) => field.name === "id")).toMatchObject({
      type: "uuid",
      primaryKey: true,
      notNull: true,
      defaultUuid: true,
    });
    expect(posts?.fields.find((field) => field.name === "author_id")).toMatchObject({
      type: "uuid",
      notNull: true,
      references: { table: "users", column: "id", onDelete: "cascade" },
    });
    expect(posts?.fields.find((field) => field.name === "updated_at")).toMatchObject({
      type: "timestamp",
      defaultNow: true,
      onUpdateNow: true,
    });
  });

  it("the generated db and server modules type-check", async () => {
    const dir = await blogApp();
    const fixture = fixtureDir("create-entity-types");
    try {
      writeFixture(fixture, {
        "db/index.ts": read(dir, "db/index.ts"),
        "server/users.server.ts": read(dir, "server/users.server.ts"),
        "server/posts.server.ts": read(dir, "server/posts.server.ts"),
      });
      const tsconfigPath = join(fixture, "tsconfig.json");
      const tsconfig = JSON.parse(readFileSync(tsconfigPath, "utf8")) as Record<string, unknown>;
      writeFileSync(
        tsconfigPath,
        JSON.stringify({ ...tsconfig, include: ["db/**/*", "server/**/*"] }),
      );
      mkdirSync(join(fixture, "node_modules"), { recursive: true });
      symlinkSync(
        realpathSync(join(REPO, "packages", "core", "node_modules", "zod")),
        join(fixture, "node_modules", "zod"),
      );
      const result = typecheck(fixture);
      expect(result.output).toBe("");
      expect(result.exitCode).toBe(0);
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  }, 60_000);

  it("db:push creates both tables on a fresh SQLite file, the relation a real foreign key", async () => {
    const dir = await blogApp();
    const pushed = runCli(dir, ["db:push"]);
    expect(pushed.output).not.toContain("Warning");
    expect(pushed.exitCode).toBe(0);
    const db = new Database(join(dir, "db", "app.db"));
    try {
      db.exec("PRAGMA foreign_keys = ON");
      expect(db.query("PRAGMA foreign_key_list(posts)").all()).toEqual([
        expect.objectContaining({
          table: "users",
          from: "editor_id",
          to: "id",
          on_delete: "RESTRICT",
        }),
        expect.objectContaining({
          table: "users",
          from: "author_id",
          to: "id",
          on_delete: "CASCADE",
        }),
      ]);
      expect(() =>
        db.run("INSERT INTO posts (title, author_id, featured) VALUES ('x', 'nobody', 0)"),
      ).toThrow(/FOREIGN KEY/);
      const user = db
        .query("INSERT INTO users (email, role) VALUES ('a@b.c', 'admin') RETURNING id")
        .get() as { id: string };
      db.run("INSERT INTO posts (title, author_id, featured) VALUES ('x', ?, 1)", [user.id]);
      db.run("DELETE FROM users");
      expect(db.query("SELECT count(*) AS n FROM posts").get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  }, 60_000);

  it("the migrations create what the schema declares: db:push after db:migrate has nothing to do", async () => {
    const dir = await blogApp();
    const migrated = runCli(dir, ["db:migrate"]);
    expect(migrated.exitCode).toBe(0);
    const db = new Database(join(dir, "db", "app.db"));
    const before = db.query("SELECT sql FROM sqlite_master ORDER BY name").all();
    db.close();
    const pushed = runCli(dir, ["db:push"]);
    expect(pushed.output).not.toContain("Warning");
    expect(pushed.exitCode).toBe(0);
    const reopened = new Database(join(dir, "db", "app.db"));
    expect(reopened.query("SELECT sql FROM sqlite_master ORDER BY name").all()).toEqual(before);
    reopened.close();
  }, 60_000);

  it("in an app whose tables are inline: a const before createDb, the old table untouched", async () => {
    const dir = baseApp("shop", ["db"]);
    const before = read(dir, "db/index.ts");
    const result = await call(context(dir), "create_entity", {
      name: "orderItem",
      fields: [{ name: "quantity", type: "integer", required: true }],
    });
    expect(result.isError).toBe(false);
    const after = read(dir, "db/index.ts");
    expect(after).toContain(
      'const orderItems = table("order_items", {\n  id: column.uuid().primaryKey(),\n',
    );
    expect(after.indexOf("const orderItems")).toBeLessThan(
      after.indexOf("export default createDb"),
    );
    expect(after).toContain("    order_items: orderItems,\n  },\n});\n");
    // The todos table is byte for byte what it was.
    const todos = before.slice(before.indexOf("    todos: table("), before.indexOf("    }),") + 8);
    expect(after).toContain(todos);
    expect(read(dir, "server/order_items.server.ts")).toContain("db.order_items.insert(input)");
  });

  it("refuses a reference it cannot declare, naming what to do", async () => {
    const fresh = baseApp();
    const missing = await call(context(fresh), "create_entity", {
      name: "post",
      fields: [{ name: "author_id", type: "reference", entity: "user" }],
    });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("create the user entity first");

    const inline = baseApp("shop", ["db"]);
    const result = await call(context(inline), "create_entity", {
      name: "tag",
      fields: [{ name: "todo_id", type: "reference", entity: "todo" }],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("const todos = table(");
    expect(existsSync(join(inline, "server", "tags.server.ts"))).toBe(false);

    const dir = await blogApp();
    const ctx = context(dir);
    for (const [fields, message] of [
      [[{ name: "post_id", type: "reference", entity: "comment" }], "itself"],
      [
        [
          {
            name: "user_id",
            type: "reference",
            entity: "user",
            required: true,
            onDelete: "set null",
          },
        ],
        "set null",
      ],
      [[{ name: "user_id", type: "reference" }], "entity"],
      [[{ name: "kind", type: "enum" }], "values"],
      [[{ name: "kind", type: "enum", values: ["a", "a"] }], "twice"],
      [[{ name: "kind", type: "text", values: ["a"] }], "values"],
      [[{ name: "kind", type: "text", entity: "user" }], "entity"],
    ] as const) {
      const refused = await call(ctx, "create_entity", { name: "comment", fields });
      expect({ fields, error: refused.isError }).toEqual({ fields, error: true });
      expect(refused.text).toContain(message);
    }
  });

  // Review follow-ups, task 3.
  function dbApp(source: string): string {
    const dir = baseApp("review");
    mkdirSync(join(dir, "db"), { recursive: true });
    writeFileSync(join(dir, "db", "index.ts"), source);
    return dir;
  }

  it("refuses a table whose key, name or binding an existing entry already uses", async () => {
    const head = 'import { column, createDb, table } from "@fast/core/server";\n\n';
    for (const [source, name] of [
      // An aliased key: tags already names legacy_tags.
      [
        `${head}const legacy = table("legacy_tags", { id: column.integer().primaryKey() });\n\nexport default createDb({\n  url: "a.db",\n  schema: {\n    tags: legacy,\n  },\n});\n`,
        "tag",
      ],
      // The binding orderItems is taken by another table.
      [
        `${head}const orderItems = table("lines", { id: column.integer().primaryKey() });\n\nexport default createDb({\n  url: "a.db",\n  schema: {\n    lines: orderItems,\n  },\n});\n`,
        "orderItem",
      ],
      // A key that is not a table the reader understands still takes the name.
      [
        `${head}import { posts as imported } from "./other";\n\nexport default createDb({\n  url: "a.db",\n  schema: {\n    posts: imported,\n  },\n});\n`,
        "post",
      ],
    ] as const) {
      const dir = dbApp(source);
      const result = await call(context(dir), "create_entity", { name, fields: [] });
      expect({ name, error: result.isError }).toEqual({ name, error: true });
      expect(result.text).toContain("already");
      expect(read(dir, "db/index.ts")).toBe(source);
    }
  });

  it("adds the comma before a trailing comment on the last schema entry", async () => {
    const dir = dbApp(
      'import { column, createDb, table } from "@fast/core/server";\n\nexport default createDb({\n  url: "a.db",\n  schema: {\n    posts: table("posts", { id: column.integer().primaryKey() }) // last\n  },\n});\n',
    );
    const result = await call(context(dir), "create_entity", { name: "tag", fields: [] });
    expect(result.isError).toBe(false);
    const source = read(dir, "db/index.ts");
    expect(source).toContain(
      '    posts: table("posts", { id: column.integer().primaryKey() }), // last\n    tags,\n  },\n',
    );
    expect(parseSync("db/index.ts", source, { sourceType: "module", lang: "ts" }).errors).toEqual(
      [],
    );
  });

  it("refuses to reference a primary key whose name is not an identifier", async () => {
    const dir = dbApp(
      'import { column, createDb, table } from "@fast/core/server";\n\nconst users = table("users", { "user-id": column.uuid().primaryKey() });\n\nexport default createDb({\n  url: "a.db",\n  schema: {\n    users,\n  },\n});\n',
    );
    const result = await call(context(dir), "create_entity", {
      name: "post",
      fields: [{ name: "author_id", type: "reference", entity: "user" }],
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('"user-id"');
    expect(result.text).toContain("identifier");
  });

  it("the description says updated_at is set by db.<table>.update", async () => {
    const tool = createStudioTools(context(emptyDir())).find((t) => t.name === "create_entity");
    expect(tool?.description).toContain("on every update through db.<table>.update");
  });
});

describe("add_auth(): the create-fast auth overlay", () => {
  it("can create and migrate an entity after adding auth to a blank app", async () => {
    const dir = baseApp();
    const ctx = context(dir);
    expect((await call(ctx, "add_auth")).isError).toBe(false);
    expect(
      (
        await call(ctx, "create_entity", {
          name: "post",
          fields: [{ name: "title", type: "text" }],
        })
      ).isError,
    ).toBe(false);
    mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
    symlinkSync(CLI, join(dir, "node_modules/.bin/fast"));
    const dbPath = join(dir, "db/app.db");
    const migration = Bun.spawnSync(["bun", "run", "db:migrate"], {
      cwd: dir,
      env: { ...process.env, DATABASE_URL: dbPath },
    });
    expect(migration.exitCode, migration.stderr.toString()).toBe(0);
    const db = new Database(dbPath, { readonly: true });
    try {
      expect(db.query("SELECT count(*) AS n FROM posts").get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });

  it("writes the overlay's files byte for byte, the tailwind variant when the app uses it", async () => {
    const dir = baseApp();
    const result = await call(context(dir), "add_auth");
    const files = overlayFiles("auth").map((path) => ({ path, action: "created" }));
    expect(result.data.files).toEqual(expect.arrayContaining(files));
    expect(read(dir, "db/index.ts")).toContain("createDb");
    expect(JSON.parse(read(dir, "package.json")).dependencies["@fast/auth"]).toBe("latest");
    for (const { path } of files) {
      expect(read(dir, path)).toBe(readFileSync(join(TEMPLATES_DIR, "auth", path), "utf8"));
    }

    const styled = baseApp("styled", ["tailwind"]);
    await call(context(styled), "add_auth");
    expect(read(styled, "routes/login.tsx")).toBe(
      readFileSync(join(TEMPLATES_DIR, "auth", "routes/login.tsx"), "utf8"),
    );
  });

  it("refuses when any of its files exists", async () => {
    const dir = baseApp();
    writeFileSync(join(dir, "routes", "login.tsx"), "// mine\n");
    const result = await call(context(dir), "add_auth");
    expect(result.isError).toBe(true);
    expect(read(dir, "routes/login.tsx")).toBe("// mine\n");
    expect(existsSync(join(dir, "routes", "admin"))).toBe(false);
  });
});

describe("add_socket() and add_flow()", () => {
  it("add_socket: a socket route that list_routes reports as ws", async () => {
    const dir = baseApp();
    const result = await call(context(dir), "add_socket", { path: "/chat" });
    expect(result.data.files).toEqual([{ path: "routes/chat.ts", action: "created" }]);
    expect(read(dir, "routes/chat.ts")).toContain("export const socket = defineSocket(");
    const routes = (await call(context(dir), "list_routes")).data.routes as {
      path: string;
      kind: string;
    }[];
    expect(routes).toContainEqual(expect.objectContaining({ path: "/chat", kind: "ws" }));
  });

  it("add_flow: flows/<name>.flow.ts stepping through the given states", async () => {
    const dir = baseApp();
    const result = await call(context(dir), "add_flow", {
      name: "checkout",
      states: ["cart", "payment", "done"],
    });
    expect(result.data.files).toEqual([{ path: "flows/checkout.flow.ts", action: "created" }]);
    const source = read(dir, "flows/checkout.flow.ts");
    expect(source).toContain('export const checkout = flow("checkout", {');
    expect(source).toContain('initial: "cart"');
    expect(source).toContain("done: { final: true }");
    expect((await call(context(dir), "add_flow", { name: "Bad Name" })).isError).toBe(true);
  });
});

describe("build tools: JavaScript reserved words", () => {
  it("add_flow refuses a reserved word as its name or a state", async () => {
    const dir = baseApp();
    for (const args of [
      { name: "delete" },
      { name: "class" },
      { name: "checkout", states: ["start", "default"] },
      { name: "checkout", states: ["await", "done"] },
    ]) {
      const result = await call(context(dir), "add_flow", args);
      expect(result.isError).toBe(true);
      expect(result.text).toContain("reserved");
    }
    expect(existsSync(join(dir, "flows"))).toBe(false);
  });

  it("add_route refuses a reserved word as a param, create_entity as a field", async () => {
    const dir = baseApp();
    const route = await call(context(dir), "add_route", { kind: "api", path: "/x/[default]" });
    expect(route.isError).toBe(true);
    expect(route.text).toContain("reserved");
    const entity = await call(context(dir), "create_entity", {
      name: "item",
      fields: [{ name: "new", type: "text" }],
    });
    expect(entity.isError).toBe(true);
    expect(entity.text).toContain("reserved");
  });
});

describe("build tools: the names onboarding refuses too (one definition)", () => {
  it("create_entity refuses a global constructor as its name and prototype keys as fields", async () => {
    const dir = baseApp();
    for (const args of [
      { name: "object", fields: [{ name: "title", type: "text" }] },
      { name: "promise", fields: [{ name: "title", type: "text" }] },
      { name: "item", fields: [{ name: "constructor", type: "text" }] },
      { name: "item", fields: [{ name: "created_at", type: "text" }] },
    ]) {
      const result = await call(context(dir), "create_entity", args);
      expect({ args, error: result.isError }).toEqual({ args, error: true });
    }
  });

  it("add_route refuses node_modules, dot and underscore segments", async () => {
    const dir = baseApp();
    for (const path of ["/node_modules/x", "/.git", "/_layout", "/x/__proto__"]) {
      const result = await call(context(dir), "add_route", { kind: "page", path });
      expect({ path, error: result.isError }).toEqual({ path, error: true });
    }
  });
});

describe("add_seo() and add_deploy(): create-fast's own generators", () => {
  it("add_seo: the same config block, og.png, and the static robots.txt removed", async () => {
    const dir = baseApp("bakery");
    const before = read(dir, "fast.config.ts");
    const result = await call(context(dir), "add_seo");
    expect(result.data.files).toEqual([
      { path: "fast.config.ts", action: "edited" },
      { path: "public/og.png", action: "created" },
      { path: "public/robots.txt", action: "removed" },
    ]);
    expect(read(dir, "fast.config.ts")).toBe(withSeoBlock(before, "bakery"));
    expect((await call(context(dir), "add_seo")).isError).toBe(true);
  });

  it("add_deploy: Dockerfile, .dockerignore, CI and server.health", async () => {
    const dir = baseApp("bakery");
    const before = read(dir, "fast.config.ts");
    const result = await call(context(dir), "add_deploy");
    expect(result.data.files).toEqual([
      { path: "Dockerfile", action: "created" },
      { path: ".dockerignore", action: "created" },
      { path: ".github/workflows/ci.yml", action: "created" },
      { path: "fast.config.ts", action: "edited" },
    ]);
    const expected = deployFiles({ name: "bakery", useDb: false, release: null });
    for (const file of expected) expect(read(dir, file.path)).toBe(file.content);
    expect(read(dir, "fast.config.ts")).toBe(withHealth(before));
    expect((await call(context(dir), "add_deploy")).isError).toBe(true);
  });

  it("every build tool refuses to run where there is no app", async () => {
    const dir = emptyDir();
    for (const [name, args] of [
      ["add_seo", {}],
      ["add_deploy", {}],
      ["add_auth", {}],
      ["add_route", { kind: "page", path: "/x" }],
    ] as const) {
      const result = await call(context(dir), name, args);
      expect(result.isError).toBe(true);
      expect(result.text).toContain("package.json");
    }
  });
});
