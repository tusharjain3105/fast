// PRD-154 FR7: the build tools Claude calls for the standard plumbing. Each one writes plain
// Fast code: the auth, SEO and deploy tools through create-fast's own generators and templates,
// the route, entity, socket and flow tools from small templates in the style create-fast ships
// (create-fast has no generator for those yet). Every write goes through applyChanges, so
// nothing is overwritten without overwrite: true and every file is recorded as tool-written.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { createRouteIndex } from "../../../core/src/router/scanner";
import type * as Generators from "../../../create-fast/generators";
import type { Release } from "../../../create-fast/releases";
import { applyChanges, type FileChange, readAppFile, type WrittenFile } from "./app-files";
import { readAppStatus } from "./app-state";
import {
  camel,
  type EntityNames,
  FIELD_TYPES,
  type FieldInput,
  migrationSql,
  ON_DELETE,
  planColumns,
  plural,
  schemaEntry,
  serverModuleSource,
  snake,
  tableDeclaration,
  withTable,
} from "./entity-source";
import { type JsonSchema, type McpTool, refuse } from "./mcp";
import type { ToolContext } from "./mcp-tools";
import { DB_MODULE, listMigrations, parseSchemaSource } from "./read-schema";
import {
  entityNameProblem,
  fieldNameProblem,
  parseRoutePath as parseSharedRoutePath,
  reservedProblem,
  type RoutePath,
  STATIC_SEGMENT,
} from "./ui/code-names";

type GeneratorsModule = typeof Generators;

// The monorepo's packages/create-fast, or an install's node_modules/create-fast beside @fast/cli.
const GENERATOR_CANDIDATES = [
  resolve(import.meta.dir, "..", "..", "..", "create-fast", "generators.ts"),
  resolve(import.meta.dir, "..", "..", "..", "..", "create-fast", "generators.ts"),
];

async function loadGenerators(): Promise<GeneratorsModule> {
  const found = GENERATOR_CANDIDATES.find((path) => existsSync(path));
  if (found === undefined) {
    throw refuse(
      "create-fast's generators are not installed beside @fast/cli, so this tool cannot run.",
    );
  }
  return (await import(found)) as GeneratorsModule;
}

const OVERWRITE: JsonSchema = {
  type: "boolean",
  description:
    "Replace files that already exist. Without it, an existing file stops the whole call.",
};

interface BuildResult extends Record<string, unknown> {
  files: WrittenFile[];
  notes: string[];
}

function requireApp(ctx: ToolContext): ReturnType<typeof readAppStatus> {
  const app = readAppStatus(ctx.root);
  if (app.state === "no-app") {
    throw refuse(
      "No app here yet: there is no package.json. Create the app first (bun create fast).",
    );
  }
  return app;
}

function appName(ctx: ToolContext): string {
  return readAppStatus(ctx.root).name ?? "app";
}

function usesTailwind(root: string): boolean {
  if (existsSync(join(root, "routes", "_ui"))) return true;
  const pkg = readAppFile(root, "package.json");
  return pkg !== null && pkg.includes('"tailwindcss"');
}

/** Rebuilds the route table from disk; throws the scanner's message when a write broke it. */
function verifyRoutes(ctx: ToolContext, routesDir: string): () => void {
  return () => {
    const dir = join(ctx.root, routesDir);
    if (existsSync(dir)) createRouteIndex(dir, routesDir).entries();
  };
}

/** `fast types`, so the new route's ./$types exists for tsc and the editor. Best effort. */
async function writeTypes(ctx: ToolContext, notes: string[]): Promise<void> {
  const proc = Bun.spawn([process.execPath, ctx.cliEntry, "types", ctx.root], {
    cwd: ctx.root,
    env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [err, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) notes.push(`Route types not written: ${err.trim()}`);
}

function apply(
  ctx: ToolContext,
  tool: string,
  changes: FileChange[],
  o: { overwrite?: unknown; verify?: () => void },
): WrittenFile[] {
  try {
    return applyChanges(ctx.root, changes, {
      tool,
      overwrite: o.overwrite === true,
      verify: o.verify,
    });
  } catch (error) {
    if ((error as { refusal?: boolean }).refusal === true) throw error;
    throw refuse(
      `Rolled back, nothing written: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function refuseReserved(name: string, what: string): void {
  const problem = reservedProblem(name, what);
  if (problem !== null) throw refuse(problem);
}

// ---------------------------------------------------------------------------
// Route paths in [id] syntax, by the rules onboarding's plan validator shares
// ---------------------------------------------------------------------------

function parseRoutePath(path: string): RoutePath {
  const parsed = parseSharedRoutePath(path, { groups: true });
  if (typeof parsed === "string")
    throw refuse(`Refused route path ${JSON.stringify(path)}: ${parsed}.`);
  return parsed;
}

function pascal(words: string): string {
  const name = words
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word !== "")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
  return /^[A-Z]/.test(name) ? name : "";
}

function componentName(route: RoutePath, suffix: string): string {
  const named = [...route.segments].reverse().find((segment) => STATIC_SEGMENT.test(segment));
  return `${pascal(named ?? "") || "Home"}${suffix}`;
}

function pageSource(
  route: RoutePath,
  path: string,
  o: { renderMode?: string; title?: string },
): string {
  const lines: string[] = [];
  if (route.params.length > 0) lines.push('import type { PageProps } from "./$types";', "");
  lines.push(`// The page at ${path}.`);
  if (o.renderMode !== undefined)
    lines.push(`export const renderMode = ${JSON.stringify(o.renderMode)};`);
  if (o.title !== undefined) lines.push(`export const title = ${JSON.stringify(o.title)};`);
  lines.push("");
  // User text reaches generated code only as a string literal, never as JSX or code.
  const heading = o.title ?? componentName(route, "");
  const name = componentName(route, "Page");
  if (route.params.length === 0) {
    lines.push(
      `export default function ${name}() {`,
      "  return (",
      "    <main>",
      `      <h1>{${JSON.stringify(heading)}}</h1>`,
      "    </main>",
      "  );",
      "}",
    );
  } else {
    const shown = route.params.map((param) => `{String(params.${param})}`).join(" ");
    lines.push(
      `export default function ${name}({ params }: PageProps) {`,
      "  return (",
      "    <main>",
      `      <h1>{${JSON.stringify(heading)}}</h1>`,
      `      <p>${shown}</p>`,
      "    </main>",
      "  );",
      "}",
    );
  }
  return `${lines.join("\n")}\n`;
}

const BODY_METHODS = new Set(["POST", "PUT", "PATCH"]);

function apiSource(route: RoutePath, path: string, methods: string[]): string {
  const hasParams = route.params.length > 0;
  const needsRoute = hasParams || methods.some((method) => BODY_METHODS.has(method));
  const params = `z.object({ ${route.params.map((param) => `${param}: z.string()`).join(", ")} })`;
  const lines: string[] = [];
  if (needsRoute) {
    lines.push('import { route } from "@fast/core/server";', 'import { z } from "zod";', "");
  }
  lines.push(
    `// ${path}: every input is declared as a schema, which the server checks before the handler runs.`,
  );
  for (const method of methods) {
    lines.push("");
    if (BODY_METHODS.has(method)) {
      const schemas = [
        ...(hasParams ? [`params: ${params}`] : []),
        "body: z.object({})", // the fields this endpoint accepts
      ].join(", ");
      const status = Object.is(method, "POST") ? 201 : 200;
      lines.push(
        `export const ${method} = route({ ${schemas} }, ({ body }) =>`,
        `  Response.json({ received: body }, { status: ${status} }),`,
        ");",
      );
      continue;
    }
    if (hasParams) {
      const reply = Object.is(method, "DELETE")
        ? "new Response(null, { status: 204 })"
        : `Response.json({ ${route.params.map((param) => `${param}: params.${param}`).join(", ")} })`;
      lines.push(
        `export const ${method} = route({ params: ${params} }, ({ params }) =>`,
        `  ${reply},`,
        ");",
      );
      continue;
    }
    const reply = Object.is(method, "DELETE")
      ? "new Response(null, { status: 204 })"
      : "Response.json({ ok: true })";
    lines.push(`export function ${method}(): Response {`, `  return ${reply};`, "}");
  }
  return `${lines.join("\n")}\n`;
}

function layoutSource(route: RoutePath, path: string): string {
  return [
    'import type { LayoutProps } from "@fast/core";',
    "",
    `// Wraps every page under ${path}. It mounts once; the page beneath it swaps on navigation.`,
    `export default function ${componentName(route, "Layout")}({ children }: LayoutProps) {`,
    "  return <section>{children}</section>;",
    "}",
    "",
  ].join("\n");
}

function middlewareSource(path: string): string {
  return [
    'import type { Middleware } from "@fast/core/server";',
    "",
    `// Runs on the server for every request under ${path}: its pages, route handlers and rpc()`,
    "// calls. Return a response (redirectResponse, 401) to stop the request here.",
    "const middleware: Middleware = async (_ctx, next) => {",
    "  return next();",
    "};",
    "",
    "export default middleware;",
    "",
  ].join("\n");
}

function routeFile(
  routesDir: string,
  route: RoutePath,
  kind: "page" | "api" | "layout" | "middleware" | "socket",
): string {
  const folder = [routesDir, ...route.segments].join("/");
  if (kind === "page") return `${folder}/index.tsx`;
  if (kind === "layout") return `${folder}/_layout.tsx`;
  if (kind === "middleware") return `${folder}/_middleware.ts`;
  return route.segments.length === 0 ? `${routesDir}/index.ts` : `${folder}.ts`;
}

const ROUTE_PATH: JsonSchema = {
  type: "string",
  maxLength: 200,
  description:
    'A URL path in [id] syntax: "/", "/users/[id]", "/docs/[...rest]", "/(admin)/settings".',
};

async function addRoute(ctx: ToolContext, input: Record<string, unknown>): Promise<BuildResult> {
  const app = requireApp(ctx);
  const kind = input.kind as "page" | "api" | "layout" | "middleware";
  const path = input.path as string;
  const route = parseRoutePath(path);
  if (kind !== "page" && (input.renderMode !== undefined || input.title !== undefined)) {
    throw refuse("renderMode and title apply to pages only.");
  }
  if (kind !== "api" && input.methods !== undefined)
    throw refuse("methods apply to api routes only.");
  const methods = (input.methods as string[] | undefined) ?? ["GET"];
  if (new Set(methods).size !== methods.length) throw refuse("methods lists a method twice.");
  const file = routeFile(app.routesDir, route, kind);
  const content =
    kind === "page"
      ? pageSource(route, path, {
          renderMode: input.renderMode as string | undefined,
          title: input.title as string | undefined,
        })
      : kind === "api"
        ? apiSource(route, path, methods)
        : kind === "layout"
          ? layoutSource(route, path)
          : middlewareSource(path);
  const files = apply(ctx, "add_route", [{ kind: "create", path: file, content }], {
    overwrite: input.overwrite,
    verify: verifyRoutes(ctx, app.routesDir),
  });
  const notes: string[] = [];
  await writeTypes(ctx, notes);
  return { files, notes };
}

async function addSocket(ctx: ToolContext, input: Record<string, unknown>): Promise<BuildResult> {
  const app = requireApp(ctx);
  const path = input.path as string;
  const route = parseRoutePath(path);
  const topic =
    route.segments.filter((segment) => STATIC_SEGMENT.test(segment)).join("-") || "room";
  const content = [
    'import { defineSocket, typed } from "@fast/core";',
    "",
    `// A WebSocket at ${path}. Each connection joins the "${topic}" topic, and every message it`,
    "// sends goes to everyone in the topic. Swap typed() for a schema to check messages at run time.",
    "interface Message {",
    "  text: string;",
    "}",
    "",
    "export const socket = defineSocket({",
    "  receive: typed<Message>(),",
    "  send: typed<Message>(),",
    "  open(ws) {",
    `    ws.join(${JSON.stringify(topic)});`,
    "  },",
    "  message(ws, message) {",
    `    ws.broadcastAll(${JSON.stringify(topic)}, message);`,
    "  },",
    "});",
    "",
  ].join("\n");
  const files = apply(
    ctx,
    "add_socket",
    [{ kind: "create", path: routeFile(app.routesDir, route, "socket"), content }],
    { overwrite: input.overwrite, verify: verifyRoutes(ctx, app.routesDir) },
  );
  const notes: string[] = [];
  await writeTypes(ctx, notes);
  return { files, notes };
}

// ---------------------------------------------------------------------------
// Flows
// ---------------------------------------------------------------------------

const IDENTIFIER = "^[a-z][a-zA-Z0-9]*$";
const RESERVED_STATES = new Set(["cancelled", "expired"]);

async function addFlow(ctx: ToolContext, input: Record<string, unknown>): Promise<BuildResult> {
  requireApp(ctx);
  const name = input.name as string;
  const states = (input.states as string[] | undefined) ?? ["start", "done"];
  refuseReserved(name, "flow name");
  for (const state of states) refuseReserved(state, "state name");
  if (new Set(states).size !== states.length) throw refuse("states lists a state twice.");
  const reserved = states.find((state) => RESERVED_STATES.has(state));
  if (reserved !== undefined)
    throw refuse(`"${reserved}" is a built-in state every flow already has.`);
  const body = states.map((state, index) => {
    if (index === states.length - 1) return `    ${state}: { final: true },`;
    const on = [`next: ${JSON.stringify(states[index + 1])}`];
    if (index > 0) on.push(`back: ${JSON.stringify(states[index - 1])}`);
    return `    ${state}: { on: { ${on.join(", ")} } },`;
  });
  const content = [
    'import { flow } from "@fast/core/flow";',
    "",
    `// ${name}: ${states.join(" -> ")}. The page moves a run on with "next" and "back";`,
    "// add handlers, input schemas, effects and timers per state as the activity needs.",
    `export const ${name} = flow(${JSON.stringify(name)}, {`,
    '  from: "page",',
    `  initial: ${JSON.stringify(states[0])},`,
    "  states: {",
    ...body,
    "  },",
    "});",
    "",
  ].join("\n");
  const files = apply(
    ctx,
    "add_flow",
    [{ kind: "create", path: `flows/${name}.flow.ts`, content }],
    { overwrite: input.overwrite },
  );
  return { files, notes: [] };
}

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

function newDbModule(root: string, declaration: string, entry: string): string {
  const env = readAppFile(root, "env.ts");
  const useEnv = env !== null && env.includes("DATABASE_URL");
  return [
    'import { join } from "node:path";',
    "",
    "// SQLite database via @fast/core/server's createDb. This is the shape Fast Studio's Database",
    "// panel and the `fast db:*` commands understand ({ _db, _config }).",
    'import { column, createDb, table } from "@fast/core/server";',
    ...(useEnv ? ["", 'import { env } from "../env";'] : []),
    "",
    declaration,
    "export default createDb({",
    useEnv
      ? '  url: env.DATABASE_URL ?? join(import.meta.dir, "app.db"),'
      : '  url: join(import.meta.dir, "app.db"),',
    "  schema: {",
    `    ${entry}`,
    "  },",
    "});",
    "",
  ].join("\n");
}

async function createEntity(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<BuildResult> {
  requireApp(ctx);
  const name = input.name as string;
  const fields = input.fields as FieldInput[];
  const singular = camel(snake(name));
  const table = plural(snake(name));
  const named = entityNameProblem(pascal(singular)) ?? entityNameProblem(singular);
  if (named !== null) throw refuse(named);
  const seen = new Set<string>();
  for (const field of fields) {
    if (Object.is(field.name, "id"))
      throw refuse("id is added for you as the primary key; leave it out.");
    if (seen.has(field.name)) throw refuse(`The field ${field.name} is listed twice.`);
    const problem = fieldNameProblem(field.name);
    if (problem !== null) throw refuse(problem);
    seen.add(field.name);
  }
  const entity: EntityNames = {
    table,
    binding: camel(table),
    type: pascal(singular),
    plural: pascal(camel(table)),
  };

  const existing = readAppFile(ctx.root, DB_MODULE);
  const schema = existing === null ? null : parseSchemaSource(existing);
  if (schema !== null) {
    // The new table's key, table name and const must each be free, or the schema object would
    // get a duplicate key and the new table would silently replace an existing one.
    const taken = new Set([
      ...schema.schemaKeys,
      ...schema.entities.flatMap((e) => [e.name, e.table]),
    ]);
    const clash = [table, entity.binding].find((name) => taken.has(name));
    if (clash !== undefined) {
      throw refuse(
        `${DB_MODULE}'s schema already uses ${clash}; choose another entity name for the ${table} table.`,
      );
    }
    if (schema.topLevelNames.includes(entity.binding)) {
      throw refuse(
        `${DB_MODULE} already declares ${entity.binding}; choose another entity name for the ${table} table.`,
      );
    }
  }
  const columns = planColumns(fields, entity, schema);
  const numbers = listMigrations(ctx.root).map((file) => Number(/\/(\d+)_/.exec(file)?.[1] ?? 0));
  const next = String(Math.max(0, ...numbers) + 1).padStart(4, "0");
  const migration = `db/migrations/${next}_create_${table}`;

  const changes: FileChange[] = [
    existing === null || schema === null
      ? {
          kind: "create",
          path: DB_MODULE,
          content: newDbModule(ctx.root, tableDeclaration(entity, columns), schemaEntry(entity)),
        }
      : { kind: "edit", path: DB_MODULE, content: withTable(existing, schema, entity, columns) },
    { kind: "create", path: `${migration}.sql`, content: migrationSql(entity, columns) },
    { kind: "create", path: `${migration}.down.sql`, content: `DROP TABLE IF EXISTS ${table};\n` },
    {
      kind: "create",
      path: `server/${table}.server.ts`,
      content: serverModuleSource(entity, columns),
    },
  ];
  const notes = [`Run bun run db:migrate (fast db:migrate) to create the ${table} table.`];
  if (existing === null) {
    const pkgText = readAppFile(ctx.root, "package.json") ?? "{}";
    const pkg = JSON.parse(pkgText) as { scripts?: Record<string, string> };
    if (pkg.scripts?.["db:migrate"] === undefined) {
      pkg.scripts = { ...pkg.scripts, "db:migrate": "fast db:migrate" };
      changes.push({
        kind: "edit",
        path: "package.json",
        content: `${JSON.stringify(pkg, null, 2)}\n`,
      });
    }
    notes.push("db/index.ts opens db/app.db; add DATABASE_URL to env.ts to make it configurable.");
  }
  const files = apply(ctx, "create_entity", changes, { overwrite: input.overwrite });
  return { files, notes };
}

// ---------------------------------------------------------------------------
// create-fast's own generators: auth, SEO, deploy
// ---------------------------------------------------------------------------

function overlayChanges(g: GeneratorsModule, overlays: string[]): FileChange[] {
  const byPath = new Map<string, FileChange>();
  for (const overlay of overlays) {
    for (const path of g.overlayFiles(overlay)) {
      const content = new Uint8Array(readFileSync(join(g.TEMPLATES_DIR, overlay, path)));
      byPath.set(path, { kind: "create", path, content });
    }
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

async function addAuth(ctx: ToolContext, input: Record<string, unknown>): Promise<BuildResult> {
  const app = requireApp(ctx);
  const g = await loadGenerators();
  const overlays = usesTailwind(ctx.root) ? ["auth", "auth-tailwind"] : ["auth"];
  const changes = overlayChanges(g, overlays);
  if (readAppFile(ctx.root, DB_MODULE) === null) {
    changes.push({
      kind: "create",
      path: DB_MODULE,
      content:
        'import { join } from "node:path";\nimport { column, createDb, table } from "@fast/core/server";\n\nexport default createDb({ url: Bun.env.DATABASE_URL ?? join(import.meta.dir, "app.db"), schema: {} });\n',
    });
  }
  const pkg = JSON.parse(readAppFile(ctx.root, "package.json") ?? "{}");
  const dependencies = { ...pkg.dependencies };
  for (const name of ["@fast/auth", "@fast/session"]) {
    if (dependencies[name] !== undefined) continue;
    const core = dependencies["@fast/core"];
    const target = pkg.overrides?.[name] ?? core;
    if (typeof target !== "string" || (target.startsWith("file:") && target === core)) {
      throw refuse(`Add ${name} from the same Fast release to package.json before adding auth.`);
    }
    dependencies[name] = target;
  }
  changes.push({
    kind: "edit",
    path: "package.json",
    content:
      JSON.stringify(
        { ...pkg, dependencies, scripts: { "db:migrate": "fast db:migrate", ...pkg.scripts } },
        null,
        2,
      ) + "\n",
  });
  const files = apply(ctx, "add_auth", changes, {
    overwrite: input.overwrite,
    verify: verifyRoutes(ctx, app.routesDir),
  });
  const notes = [
    "Run bun install, set SESSION_SECRET to the output of openssl rand -base64 48, and set BETTER_AUTH_URL to your app origin.",
    "Link /admin and /login from your layout's navigation.",
  ];
  await writeTypes(ctx, notes);
  return { files, notes };
}

function requireConfig(ctx: ToolContext): string {
  const config = readAppFile(ctx.root, "fast.config.ts");
  if (config === null) throw refuse("This app has no fast.config.ts to add the block to.");
  return config;
}

async function addSeo(ctx: ToolContext, input: Record<string, unknown>): Promise<BuildResult> {
  requireApp(ctx);
  const g = await loadGenerators();
  const config = requireConfig(ctx);
  if (g.hasSeoBlock(config)) throw refuse("fast.config.ts already has an seo block.");
  let edited: string;
  try {
    edited = g.withSeoBlock(config, appName(ctx));
  } catch (error) {
    throw refuse(error instanceof Error ? error.message : String(error));
  }
  const changes: FileChange[] = [
    { kind: "edit", path: "fast.config.ts", content: edited },
    ...overlayChanges(g, ["seo"]),
  ];
  const notes = [
    "Set server.origin and seo.description in fast.config.ts and replace public/og.png before shipping.",
  ];
  const robots = readAppFile(ctx.root, g.SEO_REMOVES);
  if (robots !== null) {
    const stock = readFileSync(join(g.TEMPLATES_DIR, "base", g.SEO_REMOVES), "utf8");
    if (Object.is(robots, stock)) changes.push({ kind: "remove", path: g.SEO_REMOVES });
    else
      notes.push(
        `${g.SEO_REMOVES} was changed, so it is kept and served instead of the generated one.`,
      );
  }
  const files = apply(ctx, "add_seo", changes, { overwrite: input.overwrite });
  return { files, notes };
}

/** The local release a release-installed app's @fast/core tarball comes from; null in the repo. */
function releaseOf(root: string): Release | null {
  const pkg = JSON.parse(readAppFile(root, "package.json") ?? "{}") as {
    dependencies?: Record<string, string>;
  };
  const core = pkg.dependencies?.["@fast/core"];
  if (core === undefined || !core.startsWith("file:")) return null;
  return { version: "", tarballs: { "@fast/core": resolve(root, core.slice("file:".length)) } };
}

async function addDeploy(ctx: ToolContext, input: Record<string, unknown>): Promise<BuildResult> {
  requireApp(ctx);
  const g = await loadGenerators();
  const useDb = existsSync(join(ctx.root, DB_MODULE));
  const changes: FileChange[] = g
    .deployFiles({ name: appName(ctx), useDb, release: releaseOf(ctx.root) })
    .map((file) => ({ kind: "create", path: file.path, content: file.content }));
  const config = readAppFile(ctx.root, "fast.config.ts");
  if (config === null) {
    changes.push({ kind: "create", path: "fast.config.ts", content: g.withHealth(null) });
  } else if (!g.hasHealth(config)) {
    changes.push({ kind: "edit", path: "fast.config.ts", content: g.withHealth(config) });
  }
  const files = apply(ctx, "add_deploy", changes, { overwrite: input.overwrite });
  return { files, notes: ["Run bun install first: the image installs from bun.lock."] };
}

// ---------------------------------------------------------------------------
// The tool list
// ---------------------------------------------------------------------------

export function createBuildTools(ctx: ToolContext): McpTool[] {
  return [
    {
      name: "create_entity",
      description:
        "Adds a data model: the table in db/index.ts (created if the app has no database), an up and down migration, and server/<table>.server.ts with list, get and create rpc() functions over the typed table API (db.<table>). Every table gets a uuid id primary key and created_at and updated_at timestamps (updated_at set on every update through db.<table>.update). A reference field is a real foreign key to an existing entity's primary key, declared with .references(); create the referenced entity first.",
      inputSchema: {
        type: "object",
        properties: {
          name: {
            type: "string",
            pattern: "^[A-Za-z][A-Za-z0-9]*$",
            maxLength: 40,
            description:
              'Singular, e.g. "post" or "orderItem"; the table is the snake_case plural.',
          },
          fields: {
            type: "array",
            maxItems: 50,
            items: {
              type: "object",
              properties: {
                name: { type: "string", pattern: "^[a-z][a-z0-9_]*$", maxLength: 40 },
                type: {
                  type: "string",
                  enum: [...FIELD_TYPES],
                  description:
                    "timestamp holds an ISO 8601 time; json any JSON value; enum one of values; reference another entity's id.",
                },
                required: { type: "boolean" },
                unique: { type: "boolean" },
                values: {
                  type: "array",
                  minItems: 1,
                  maxItems: 50,
                  items: { type: "string", pattern: "\\S", maxLength: 100 },
                  description: "enum only: the fixed set of values.",
                },
                entity: {
                  type: "string",
                  pattern: "^[A-Za-z][A-Za-z0-9_]*$",
                  maxLength: 40,
                  description:
                    'reference only: the entity referenced, as create_entity named it (e.g. "user").',
                },
                onDelete: {
                  type: "string",
                  enum: [...ON_DELETE],
                  description:
                    'reference only: what deleting the referenced row does. "cascade" for a child its parent owns (a post\'s comments), "set null" for an optional link; default "restrict", which refuses the delete.',
                },
              },
              required: ["name", "type"],
              additionalProperties: false,
            },
          },
          overwrite: OVERWRITE,
        },
        required: ["name", "fields"],
        additionalProperties: false,
      },
      run: (input) => createEntity(ctx, input),
    },
    {
      name: "add_route",
      description:
        "Adds a page (routes/<path>/index.tsx), an API handler (routes/<path>.ts, inputs declared with route() schemas), a layout (_layout.tsx) or middleware (_middleware.ts) at a path in [id] syntax, then writes route types. Refused if it would break the route table.",
      inputSchema: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["page", "api", "layout", "middleware"] },
          path: ROUTE_PATH,
          renderMode: {
            type: "string",
            enum: ["static", "isr", "ppr", "ssr"],
            description: "Pages only. Without it the page renders per request (ssr).",
          },
          title: { type: "string", maxLength: 120, description: "Pages only: the document title." },
          methods: {
            type: "array",
            minItems: 1,
            maxItems: 5,
            items: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE"] },
            description: 'API routes only. Default ["GET"].',
          },
          overwrite: OVERWRITE,
        },
        required: ["kind", "path"],
        additionalProperties: false,
      },
      run: (input) => addRoute(ctx, input),
    },
    {
      name: "add_auth",
      description:
        "Adds create-fast's auth option: a /login page that sets a session cookie, /logout, and an /admin area guarded by middleware (the Tailwind variant when the app uses Tailwind).",
      inputSchema: {
        type: "object",
        properties: { overwrite: OVERWRITE },
        additionalProperties: false,
      },
      run: (input) => addAuth(ctx, input),
    },
    {
      name: "add_socket",
      description:
        "Adds a WebSocket route (export const socket = defineSocket(...)) at a path: each connection joins a topic and its messages are broadcast to it.",
      inputSchema: {
        type: "object",
        properties: { path: ROUTE_PATH, overwrite: OVERWRITE },
        required: ["path"],
        additionalProperties: false,
      },
      run: (input) => addSocket(ctx, input),
    },
    {
      name: "add_flow",
      description:
        "Adds flows/<name>.flow.ts: a flow whose states run in order with next and back events sent from a page, the last one final. Add handlers, schemas, effects and timers to it.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", pattern: IDENTIFIER, maxLength: 40, description: "camelCase." },
          states: {
            type: "array",
            minItems: 2,
            maxItems: 20,
            items: { type: "string", pattern: IDENTIFIER, maxLength: 40 },
            description: 'In order. Default ["start", "done"].',
          },
          overwrite: OVERWRITE,
        },
        required: ["name"],
        additionalProperties: false,
      },
      run: (input) => addFlow(ctx, input),
    },
    {
      name: "add_seo",
      description:
        "Adds create-fast's SEO option: server.origin and an seo block in fast.config.ts, public/og.png, and the generated robots.txt and sitemap.xml in place of the static robots.txt.",
      inputSchema: {
        type: "object",
        properties: { overwrite: OVERWRITE },
        additionalProperties: false,
      },
      run: (input) => addSeo(ctx, input),
    },
    {
      name: "add_deploy",
      description:
        "Adds create-fast's deployment option: a Dockerfile, .dockerignore, a CI workflow and server.health in fast.config.ts, which the Dockerfile's health check polls.",
      inputSchema: {
        type: "object",
        properties: { overwrite: OVERWRITE },
        additionalProperties: false,
      },
      run: (input) => addDeploy(ctx, input),
    },
  ];
}
