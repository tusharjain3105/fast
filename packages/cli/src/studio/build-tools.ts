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
import { type JsonSchema, type McpTool, refuse } from "./mcp";
import type { ToolContext } from "./mcp-tools";
import { DB_MODULE, listMigrations, parseSchemaSource } from "./read-schema";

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

// Words that cannot be a binding name, in strict mode or a module, plus the ones TypeScript
// treats as types. A name Studio emits as an identifier is refused if it is one of these.
const RESERVED_WORDS = new Set(
  (
    "await break case catch class const continue debugger default delete do else enum export " +
    "extends false finally for function if implements import in instanceof interface let new " +
    "null package private protected public return static super switch this throw true try " +
    "typeof var void while with yield arguments eval undefined NaN Infinity any boolean " +
    "never number object string symbol unknown bigint"
  ).split(" "),
);

function refuseReserved(name: string, what: string): void {
  if (RESERVED_WORDS.has(name)) {
    throw refuse(
      `${JSON.stringify(name)} is a reserved word in JavaScript; choose another ${what}.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Route paths in [id] syntax
// ---------------------------------------------------------------------------

const STATIC_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PARAM_SEGMENT = /^\[[A-Za-z_][A-Za-z0-9_]*\]$/;
const CATCH_ALL_SEGMENT = /^\[\.\.\.[A-Za-z_][A-Za-z0-9_]*\]$/;
const GROUP_SEGMENT = /^\([A-Za-z0-9-]+\)$/;

interface RoutePath {
  segments: string[];
  params: string[];
}

function parseRoutePath(path: string): RoutePath {
  const bad = (why: string): never => {
    throw refuse(`Refused route path ${JSON.stringify(path)}: ${why}.`);
  };
  if (!path.startsWith("/")) bad('it must start with "/"');
  if (Object.is(path, "/")) return { segments: [], params: [] };
  const segments = path.slice(1).split("/");
  const params: string[] = [];
  segments.forEach((segment, index) => {
    if (segment === "") bad('it has an empty segment ("//" or a trailing "/")');
    if (segment === "." || segment === "..") bad('"." and ".." are not allowed');
    if (Object.is(segment, "index")) bad('"index" names a file, not a segment');
    if (CATCH_ALL_SEGMENT.test(segment)) {
      if (index !== segments.length - 1) bad("a [...name] segment must be last");
      params.push(segment.slice(4, -1));
      return;
    }
    if (PARAM_SEGMENT.test(segment)) {
      params.push(segment.slice(1, -1));
      return;
    }
    if (GROUP_SEGMENT.test(segment) || STATIC_SEGMENT.test(segment)) return;
    bad(`segment ${JSON.stringify(segment)} is not a name, [param], [...rest] or (group)`);
  });
  if (new Set(params).size !== params.length) bad("a parameter is named twice");
  for (const param of params) refuseReserved(param, "parameter name");
  return { segments, params };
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

type FieldType = "text" | "integer" | "real" | "boolean";

interface FieldInput {
  name: string;
  type: FieldType;
  required?: boolean;
  unique?: boolean;
}

function snake(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function plural(word: string): string {
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

function camel(snakeName: string): string {
  return snakeName.replace(/_([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());
}

const SQL_TYPES: Record<FieldType, string> = {
  text: "TEXT",
  integer: "INTEGER",
  real: "REAL",
  boolean: "INTEGER",
};

function columnBuilder(field: FieldInput): string {
  const base = Object.is(field.type, "boolean") ? "integer" : field.type;
  return (
    `column.${base}()` +
    (field.required === true ? ".notNull()" : "") +
    (field.unique === true ? ".unique()" : "")
  );
}

function tableSource(table: string, fields: FieldInput[], indent: string): string {
  return [
    `${indent}${table}: table(${JSON.stringify(table)}, {`,
    `${indent}  id: column.integer().primaryKey().autoIncrement(),`,
    ...fields.map((field) => `${indent}  ${field.name}: ${columnBuilder(field)},`),
    `${indent}}),`,
  ].join("\n");
}

function withTable(source: string, table: string, fields: FieldInput[]): string {
  const parsed = parseSchemaSource(source);
  const end = parsed.schemaObjectEnd;
  if (end === null) throw refuse(`${DB_MODULE} has no schema: { ... } object to add the table to.`);
  const before = source.slice(0, end);
  const lineStart = before.lastIndexOf("\n") + 1;
  const closingLine = before.slice(lineStart);
  if (closingLine.trim() === "") {
    let head = before.slice(0, lineStart).trimEnd();
    if (!head.endsWith(",") && !head.endsWith("{")) head += ",";
    return `${head}\n${tableSource(table, fields, `${closingLine}  `)}\n${source.slice(lineStart)}`;
  }
  if (parsed.schemaHasEntries) {
    throw refuse(
      `${DB_MODULE}'s schema object is on one line; add the table by hand or reformat it.`,
    );
  }
  const indent = /^\s*/.exec(closingLine)?.[0] ?? "";
  return `${before}\n${tableSource(table, fields, `${indent}    `)}\n${indent}  ${source.slice(end)}`;
}

function newDbModule(root: string, table: string, fields: FieldInput[]): string {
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
    "export default createDb({",
    useEnv
      ? '  url: env.DATABASE_URL ?? join(import.meta.dir, "app.db"),'
      : '  url: join(import.meta.dir, "app.db"),',
    "  schema: {",
    tableSource(table, fields, "    "),
    "  },",
    "});",
    "",
  ].join("\n");
}

function migrationSql(table: string, fields: FieldInput[]): string {
  const columns = [
    "  id INTEGER PRIMARY KEY AUTOINCREMENT",
    ...fields.map(
      (field) =>
        `  ${field.name} ${SQL_TYPES[field.type]}` +
        (field.required === true ? " NOT NULL" : "") +
        (field.unique === true ? " UNIQUE" : ""),
    ),
  ];
  return `CREATE TABLE IF NOT EXISTS ${table} (\n${columns.join(",\n")}\n);\n`;
}

function tsType(field: FieldInput): string {
  if (Object.is(field.type, "boolean")) return "boolean";
  const base = Object.is(field.type, "text") ? "string" : "number";
  return field.required === true ? base : `${base} | null`;
}

function zodType(field: FieldInput): string {
  const required = field.required === true;
  let schema: string;
  if (Object.is(field.type, "text")) {
    schema = `z.string().trim()${required ? ".min(1)" : ""}.max(10000)`;
  } else if (Object.is(field.type, "integer")) {
    schema = "z.number().int()";
  } else if (Object.is(field.type, "real")) {
    schema = "z.number()";
  } else {
    schema = "z.boolean()";
  }
  return required ? schema : `${schema}.nullable().optional()`;
}

function serverModuleSource(table: string, entity: string, fields: FieldInput[]): string {
  const type = pascal(entity);
  const plural = pascal(camel(table));
  const columns = ["id", ...fields.map((field) => field.name)].join(", ");
  const rowFields = fields.map((field) => {
    const base = Object.is(field.type, "text") ? "string" : "number";
    return `  ${field.name}: ${base} | null;`;
  });
  const mapped = fields.map((field) => {
    if (Object.is(field.type, "boolean")) return `    ${field.name}: row.${field.name} === 1,`;
    if (field.required === true) return `    ${field.name}: row.${field.name} as ${tsType(field)},`;
    return `    ${field.name}: row.${field.name},`;
  });
  const insertValues = fields.map((field) => {
    if (Object.is(field.type, "boolean")) {
      return field.required === true
        ? `input.${field.name} ? 1 : 0`
        : `input.${field.name} === undefined || input.${field.name} === null ? null : input.${field.name} ? 1 : 0`;
    }
    return field.required === true ? `input.${field.name}` : `input.${field.name} ?? null`;
  });
  const insert =
    fields.length === 0
      ? [
          `    const row = db._db`,
          `      .query("INSERT INTO ${table} DEFAULT VALUES RETURNING ${columns}")`,
          `      .get() as ${type}Row;`,
        ]
      : [
          `    const row = db._db`,
          "      .query(",
          `        "INSERT INTO ${table} (${fields.map((field) => field.name).join(", ")}) VALUES (${fields.map(() => "?").join(", ")}) RETURNING ${columns}",`,
          "      )",
          `      .get(${insertValues.join(", ")}) as ${type}Row;`,
        ];
  return [
    `// Server functions for ${table}. The \`.server\` suffix keeps this file, and the SQLite`,
    "// driver behind it, out of the browser bundle; rpc() makes an export callable from a component.",
    "// A function that takes arguments declares them as a schema, which the server checks first.",
    'import { rpc } from "@fast/core/server";',
    'import { z } from "zod";',
    "",
    'import db from "../db";',
    "",
    `export interface ${type} {`,
    "  id: number;",
    ...fields.map((field) => `  ${field.name}: ${tsType(field)};`),
    "}",
    "",
    `interface ${type}Row {`,
    "  id: number;",
    ...rowFields,
    "}",
    "",
    `function to${type}(row: ${type}Row): ${type} {`,
    "  return {",
    "    id: row.id,",
    ...mapped,
    "  };",
    "}",
    "",
    `export const list${plural} = rpc(async (): Promise<${type}[]> => {`,
    `  const rows = db._db.query("SELECT ${columns} FROM ${table} ORDER BY id").all() as ${type}Row[];`,
    `  return rows.map(to${type});`,
    "});",
    "",
    `export const get${type} = rpc(z.tuple([z.number().int()]), async (id): Promise<${type} | null> => {`,
    `  const row = db._db.query("SELECT ${columns} FROM ${table} WHERE id = ?").get(id) as ${type}Row | null;`,
    `  return row === null ? null : to${type}(row);`,
    "});",
    "",
    `export const create${type} = rpc(`,
    `  z.tuple([z.object({ ${fields.map((field) => `${field.name}: ${zodType(field)}`).join(", ")} })]),`,
    `  async (${fields.length === 0 ? "_input" : "input"}): Promise<${type}> => {`,
    ...insert,
    `    return to${type}(row);`,
    "  },",
    ");",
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
  const entity = camel(snake(name));
  const table = plural(snake(name));
  const seen = new Set<string>();
  for (const field of fields) {
    if (Object.is(field.name, "id"))
      throw refuse("id is added for you as the primary key; leave it out.");
    if (seen.has(field.name)) throw refuse(`The field ${field.name} is listed twice.`);
    refuseReserved(field.name, "field name");
    seen.add(field.name);
  }

  const existing = readAppFile(ctx.root, DB_MODULE);
  if (existing !== null) {
    const taken = parseSchemaSource(existing).entities.some((e) => Object.is(e.table, table));
    if (taken) throw refuse(`The table ${table} already exists in ${DB_MODULE}.`);
  }
  const numbers = listMigrations(ctx.root).map((file) => Number(/\/(\d+)_/.exec(file)?.[1] ?? 0));
  const next = String(Math.max(0, ...numbers) + 1).padStart(4, "0");
  const migration = `db/migrations/${next}_create_${table}`;

  const changes: FileChange[] = [
    existing === null
      ? { kind: "create", path: DB_MODULE, content: newDbModule(ctx.root, table, fields) }
      : { kind: "edit", path: DB_MODULE, content: withTable(existing, table, fields) },
    { kind: "create", path: `${migration}.sql`, content: migrationSql(table, fields) },
    { kind: "create", path: `${migration}.down.sql`, content: `DROP TABLE IF EXISTS ${table};\n` },
    {
      kind: "create",
      path: `server/${table}.server.ts`,
      content: serverModuleSource(table, entity, fields),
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
  const files = apply(ctx, "add_auth", overlayChanges(g, overlays), {
    overwrite: input.overwrite,
    verify: verifyRoutes(ctx, app.routesDir),
  });
  const notes = [
    "The demo login sets a plain cookie; move it to @fast/session before shipping.",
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
        "Adds a data model: the table in db/index.ts (created if the app has no database), an up and down migration, and server/<table>.server.ts with list, get and create rpc() functions. An id primary key is added for you.",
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
                type: { type: "string", enum: ["text", "integer", "real", "boolean"] },
                required: { type: "boolean" },
                unique: { type: "boolean" },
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
