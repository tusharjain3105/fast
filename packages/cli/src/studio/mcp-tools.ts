// PRD-154 FR7: the tools Fast's MCP server gives Claude. Read tools describe the live app from
// its files and from the supervised dev server; build tools (build-tools.ts) write code with
// create-fast's generators. Every input is validated against the schema listed here before a
// tool runs.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { findMiddlewareFiles } from "../../../core/src/middleware/scan";
import { createRouteIndex } from "../../../core/src/router/scanner";
import { isGroupSegment } from "../../../core/src/router/segments";
import {
  readDevRenderModesRecord,
  readRenderModesRecord,
  RENDER_MODES_FILE,
} from "../build-render-modes";
import {
  cachedRenderMode,
  declaredRenderMode,
  modeSource,
  renderModeLabel,
  type RenderModeResolution,
  RESOLVING,
} from "../resolved-render-mode";
import { readAppStatus } from "./app-state";
import { createBuildTools } from "./build-tools";
import type { DevError } from "./last-error";
import { type McpTool, refuse } from "./mcp";
import { readSchema } from "./read-schema";
import { redactSecrets } from "./redact";
import { paramNamesFromPath } from "./routes";

export interface DevServerView {
  state: string;
  url: string | null;
  pid: number | null;
  restarts: number;
}

export interface ToolContext {
  root: string;
  /** The CLI entry, for `fast config` and `fast types` run as child processes. */
  cliEntry: string;
  /** The supervised dev server; null when no `fast studio` supervises one. */
  devServer(): DevServerView | null;
  lastError(): DevError | null;
}

export const STUDIO_TOOL_NAMES = [
  "list_routes",
  "read_schema",
  "read_config",
  "last_error",
  "recent_requests",
  "trace",
  "project_status",
  "create_entity",
  "add_route",
  "add_auth",
  "add_socket",
  "add_flow",
  "add_seo",
  "add_deploy",
] as const;

const NO_INPUT = { type: "object", properties: {}, additionalProperties: false } as const;

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

function routeIdOfDir(routesDir: string, folder: string): string {
  const parts = relative(routesDir, folder)
    .split(sep)
    .filter((part) => part !== "" && !isGroupSegment(part));
  return `/${parts.join("/")}`;
}

function patternOf(id: string): string {
  return id.replace(/\[\.\.\.([^\]]+)\]/g, "*$1").replace(/\[([^\]]+)\]/g, ":$1");
}

interface ListedRoute {
  path: string;
  pattern: string;
  kind: "page" | "api" | "ws" | "layout" | "middleware";
  renderMode: string | null;
  renderModeDeclared: boolean;
  /** Pages (PRD-160): declared, auto, or resolving while `fast dev` resolves it. */
  renderModeSource?: "declared" | "auto" | "resolving";
  /** "static (auto)", "ssr (declared)", "resolving". */
  renderModeLabel?: string;
  /** Why auto chose ssr, and where. */
  renderModeReason?: string;
  renderModeAt?: string;
  params: string[];
  methods: string[];
  file: string;
  /** Pages and layouts: the default export's component id, as the dev tags write it. */
  component?: string | null;
}

/** "routes/a.tsx#Home" for `export default function Home`; null for an anonymous default. */
function defaultComponent(abs: string, relFile: string): string | null {
  try {
    const name = /export\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/.exec(
      readFileSync(abs, "utf8"),
    )?.[1];
    return name === undefined ? null : `${relFile}#${name}`;
  } catch {
    return null;
  }
}

function listedResolution(
  file: string,
  relFile: string,
  declared: unknown,
  devRecord: ReadonlyMap<string, RenderModeResolution> | null,
  builtRecord: ReadonlyMap<string, RenderModeResolution> | null,
): RenderModeResolution {
  const fromExport = declaredRenderMode(declared);
  if (fromExport !== null) return fromExport;
  if (devRecord !== null) {
    return devRecord.get(relFile) ?? { mode: "ssr", source: "auto", reason: RESOLVING };
  }
  return builtRecord?.get(relFile) ?? cachedRenderMode(file, declared);
}

function listRoutes(root: string): Record<string, unknown> {
  const app = readAppStatus(root);
  if (app.state !== "ready") return { app: app.state, routes: [] };
  const dir = join(root, app.routesDir);
  const rel = (abs: string): string => relative(root, abs).split(sep).join("/");
  const routes: ListedRoute[] = [];
  let index: ReturnType<typeof createRouteIndex>;
  try {
    index = createRouteIndex(dir, app.routesDir);
    const entries = index.entries();
    const literalsByFile = new Map(
      index.files().map((file) => [file.filePath, file.exports.literals]),
    );
    // PRD-160: a running dev server keeps its resolved modes in .fast, a build in .fast/dist.
    const devRecord = readDevRenderModesRecord(join(root, ".fast"));
    const builtRecord = readRenderModesRecord(join(root, ".fast", "dist", RENDER_MODES_FILE));
    for (const entry of entries) {
      const base = { path: entry.id, pattern: entry.path, params: paramNamesFromPath(entry.path) };
      if (entry.hasPage) {
        const declared = literalsByFile.get(entry.filePath)?.renderMode;
        const resolution = listedResolution(
          entry.filePath,
          rel(entry.filePath),
          declared,
          devRecord,
          builtRecord,
        );
        routes.push({
          ...base,
          kind: "page",
          renderMode: resolution.mode,
          renderModeDeclared: declared !== undefined,
          renderModeSource: modeSource(resolution),
          renderModeLabel: renderModeLabel(resolution),
          ...(resolution.reason === undefined || resolution.source === "declared"
            ? {}
            : { renderModeReason: resolution.reason }),
          ...(resolution.at === undefined ? {} : { renderModeAt: resolution.at }),
          methods: [],
          file: rel(entry.filePath),
          component: defaultComponent(entry.filePath, rel(entry.filePath)),
        });
      }
      const methods = Object.keys(entry.methods);
      if (methods.length > 0) {
        routes.push({
          ...base,
          kind: "api",
          renderMode: null,
          renderModeDeclared: false,
          methods,
          file: rel(Object.values(entry.methods)[0] as string),
        });
      }
      if (entry.socketFile !== undefined) {
        routes.push({
          ...base,
          kind: "ws",
          renderMode: null,
          renderModeDeclared: false,
          methods: [],
          file: rel(entry.socketFile),
        });
      }
    }
    const folderRoute = (file: string, kind: "layout" | "middleware"): ListedRoute => {
      const id = routeIdOfDir(dir, dirname(file));
      const extra = kind === "layout" ? { component: defaultComponent(file, rel(file)) } : {};
      return {
        path: id,
        pattern: patternOf(id),
        kind,
        renderMode: null,
        renderModeDeclared: false,
        params: paramNamesFromPath(patternOf(id)),
        methods: [],
        file: rel(file),
        ...extra,
      };
    };
    for (const file of index.layoutFiles()) routes.push(folderRoute(file, "layout"));
    const files = index.files();
    for (const location of findMiddlewareFiles(dir, () => files)) {
      routes.push(folderRoute(location.filePath, "middleware"));
    }
  } catch (error) {
    throw refuse(
      `The route table does not build: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { app: app.state, routes };
}

async function runCli(
  ctx: ToolContext,
  args: string[],
): Promise<{ code: number; out: string; err: string }> {
  const proc = Bun.spawn([process.execPath, ctx.cliEntry, ...args], {
    cwd: ctx.root,
    env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill("SIGKILL"), 30_000);
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  clearTimeout(timer);
  return { code, out, err: err.replace(ANSI, "") };
}

async function readConfig(ctx: ToolContext): Promise<Record<string, unknown>> {
  if (readAppStatus(ctx.root).state === "no-app") throw refuse("No app here yet: no package.json.");
  const { code, out, err } = await runCli(ctx, ["config", ctx.root, "--json"]);
  if (code !== 0) throw refuse(`fast.config.ts does not load: ${(err || out).trim()}`);
  const { value, redacted } = redactSecrets(JSON.parse(out) as unknown);
  return {
    file: existsSync(join(ctx.root, "fast.config.ts")) ? "fast.config.ts" : null,
    config: value,
    redacted,
  };
}

interface TraceSpanWire {
  id: number;
  parentId: number | null;
  name: string;
  kind: string;
  startMs: number;
  durationMs: number;
  attrs?: Record<string, unknown>;
}

interface TraceWire {
  id: string;
  startedAt: number;
  method: string;
  path: string;
  kind: string;
  status: number;
  durationMs: number;
  spans: TraceSpanWire[];
}

function runningDevUrl(ctx: ToolContext): string {
  const dev = ctx.devServer();
  if (dev === null) {
    throw refuse("No dev server is supervised here: run `fast studio` in the app to see requests.");
  }
  if (dev.url === null || dev.state !== "running") {
    throw refuse(`The dev server is not running (it is ${dev.state}). See last_error.`);
  }
  return dev.url;
}

async function studioApi(ctx: ToolContext, path: string): Promise<Response> {
  const url = runningDevUrl(ctx);
  try {
    return await fetch(`${url}/__studio/api${path}`, { signal: AbortSignal.timeout(5_000) });
  } catch (error) {
    throw refuse(
      `The dev server did not answer: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

// Paths only: a query string can carry values, which traces never expose.
function pathOnly(path: string): string {
  const at = path.indexOf("?");
  return at === -1 ? path : path.slice(0, at);
}

function summary(trace: TraceWire): Record<string, unknown> {
  return {
    id: trace.id,
    method: trace.method,
    path: pathOnly(trace.path),
    kind: trace.kind,
    status: trace.status,
    durationMs: trace.durationMs,
    startedAt: trace.startedAt,
    spanCount: trace.spans.length,
  };
}

async function recentRequests(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await studioApi(ctx, "/traces");
  if (res.status === 404) {
    throw refuse(
      "The dev server has no trace API: Studio is off in fast.config.ts (studio: false).",
    );
  }
  const traces = (await res.json()) as TraceWire[];
  const limit = typeof input.limit === "number" ? input.limit : 20;
  const errorsOnly = input.errorsOnly === true;
  const picked = traces
    .filter((trace) => !errorsOnly || trace.status >= 400)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, limit);
  return { requests: picked.map(summary) };
}

async function oneTrace(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await studioApi(ctx, `/traces/${encodeURIComponent(String(input.id))}`);
  if (res.status === 404)
    throw refuse(`No trace ${String(input.id)}: it may have been dropped (the last 500 are kept).`);
  const trace = (await res.json()) as TraceWire;
  return {
    ...summary(trace),
    spans: trace.spans.map((span) => ({
      id: span.id,
      parentId: span.parentId,
      name: span.name,
      kind: span.kind,
      startMs: span.startMs,
      durationMs: span.durationMs,
      ...(typeof span.attrs?.rows === "number" ? { rows: span.attrs.rows } : {}),
    })),
  };
}

interface CheckResult {
  status: "not-run" | "pass" | "fail" | "unavailable";
  at: string | null;
  output: string;
}

const lastChecks = new Map<string, CheckResult>();

function findTsc(root: string): string | null {
  let dir = root;
  for (;;) {
    const candidate = join(dir, "node_modules", ".bin", "tsc");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (Object.is(parent, dir)) return null;
    dir = parent;
  }
}

async function runCheck(ctx: ToolContext): Promise<CheckResult> {
  const tsc = findTsc(ctx.root);
  const at = new Date().toISOString();
  if (tsc === null)
    return { status: "unavailable", at, output: "TypeScript is not installed in this app." };
  const types = await runCli(ctx, ["types", ctx.root]);
  if (types.code !== 0)
    return { status: "fail", at, output: (types.err || types.out).slice(-4_000) };
  const proc = Bun.spawn([tsc, "--noEmit", "-p", ctx.root], {
    cwd: ctx.root,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { status: code === 0 ? "pass" : "fail", at, output: `${out}${err}`.slice(-4_000) };
}

async function projectStatus(
  ctx: ToolContext,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const app = readAppStatus(ctx.root);
  const dev = ctx.devServer();
  if (input.runCheck === true && app.state !== "no-app")
    lastChecks.set(ctx.root, await runCheck(ctx));
  return {
    app: {
      state: app.state,
      name: app.name,
      root: app.root,
      routesDir: app.routesDir,
      routeFiles: app.routeFiles,
    },
    devServer: dev ?? { state: "not-supervised", url: null, pid: null, restarts: 0 },
    lastError: ctx.lastError(),
    check: lastChecks.get(ctx.root) ?? { status: "not-run", at: null, output: "" },
  };
}

export function createStudioTools(ctx: ToolContext): McpTool[] {
  const read: McpTool[] = [
    {
      name: "list_routes",
      description:
        "Every route in the app: pages, API handlers, sockets, layouts and middleware, with the path in [id] syntax, the router pattern, render mode, params, methods and file.",
      inputSchema: NO_INPUT,
      run: async () => listRoutes(ctx.root),
    },
    {
      name: "read_schema",
      description:
        "The app's data model from db/index.ts: each entity's table and fields (type: integer, text, real, blob, uuid, boolean, timestamp, json or enum; primary key, not null, unique; default as a literal, defaultSql, defaultNow or defaultUuid; onUpdateNow; an enum's values; json's type; references with table, column, onDelete and onUpdate; checks), and the migration files. Read from source; the app is not run.",
      inputSchema: NO_INPUT,
      run: async () => ({ ...readSchema(ctx.root) }),
    },
    {
      name: "read_config",
      description:
        "The resolved fast.config.ts (defaults filled in), with secret-looking values redacted and listed.",
      inputSchema: NO_INPUT,
      run: () => readConfig(ctx),
    },
    {
      name: "last_error",
      description:
        "The dev server's most recent error, with the app file, line and column it points at and the output around it. Null when there has been none.",
      inputSchema: NO_INPUT,
      run: async () => ({ error: ctx.lastError() }),
    },
    {
      name: "recent_requests",
      description:
        "The dev server's recent requests, newest first: method, path (no query string), status, duration and span count. Timings only, never bodies, headers or cookies.",
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 20." },
          errorsOnly: { type: "boolean", description: "Only responses with status 400 or above." },
        },
        additionalProperties: false,
      },
      run: (input) => recentRequests(ctx, input),
    },
    {
      name: "trace",
      description:
        "One request's spans (middleware, handler, rpc, load, compile, render, sql) with start and duration in milliseconds, by the id recent_requests gives. Timings only.",
      inputSchema: {
        type: "object",
        properties: { id: { type: "string", maxLength: 100 } },
        required: ["id"],
        additionalProperties: false,
      },
      run: (input) => oneTrace(ctx, input),
    },
    {
      name: "project_status",
      description:
        "Whether the app exists and has routes, the supervised dev server's state, the last error, and the last type check. runCheck: true writes route types and runs tsc --noEmit first.",
      inputSchema: {
        type: "object",
        properties: { runCheck: { type: "boolean" } },
        additionalProperties: false,
      },
      run: (input) => projectStatus(ctx, input),
    },
  ];
  return [...read, ...createBuildTools(ctx)];
}
