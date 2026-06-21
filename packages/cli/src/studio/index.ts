// Fast Studio — built-in dev dashboard, mounted same-origin at /__studio.
//
// This module is wired into the dev server only (see cli/src/index.ts). It closes
// over the live route registry, log buffer, and ws-client set so every panel reads
// real in-process state. Nothing here is reachable in a production build.

import type { LogBuffer } from "./logs";
import type { StudioRoute } from "./routes";

const DEFAULT_MOUNT_PATH = "/__studio";

// The raw `studio` field from fast.config.ts. `false` disables Studio; an object
// customises it. `undefined`/`true` means "default on in dev".
type StudioConfigInput = boolean | { path?: string } | undefined;

interface ResolvedStudioConfig {
  enabled: boolean;
  mountPath: string;
}

/**
 * Resolve the effective Studio config. Studio is dev-only: outside dev it is always
 * disabled regardless of the config value.
 */
export function resolveStudioConfig(raw: StudioConfigInput, isDev: boolean): ResolvedStudioConfig {
  if (!isDev || raw === false) return { enabled: false, mountPath: DEFAULT_MOUNT_PATH };
  const mountPath = typeof raw === "object" && raw?.path ? raw.path : DEFAULT_MOUNT_PATH;
  return { enabled: true, mountPath };
}

/**
 * Whether a request pathname belongs to Studio. Matches the exact mount path and any
 * sub-path, but not a prefix-collision like `/__studiofoo`.
 */
export function isStudioPath(pathname: string, mountPath: string): boolean {
  return pathname === mountPath || pathname.startsWith(`${mountPath}/`);
}

export interface StudioContext {
  // isDev && config.studio !== false — when false, studio paths 404 (production safety).
  enabled: boolean;
  // Mount path; defaults to /__studio.
  mountPath?: string;
  // Route Explorer data source (PRD-28 task 2).
  getRoutes?: () => StudioRoute[] | Promise<StudioRoute[]>;
  // Server Logs source — snapshot + live stream (PRD-28 task 3).
  logBuffer?: LogBuffer;
  // Compile + serve a Studio UI client module (PRD-28 task 4). `assetPath` is the path
  // after the `/_client/` segment (e.g. "app.tsx").
  serveClientAsset?: (assetPath: string) => Promise<Response | undefined>;
  // Reactivity graph snapshot + live diff stream (PRD-29 task 4).
  // oxlint-disable-next-line typescript/no-explicit-any -- graph shape lives in core
  getReactivitySnapshot?: () => any;
  // oxlint-disable-next-line typescript/no-explicit-any -- diff shape lives in core
  subscribeReactivity?: (listener: (diffs: any) => void) => () => void;
  // Database panel data + actions (PRD-30). Each call lazily loads the project's
  // db/index.ts; returns an { available: false } shape when no DB is configured.
  dbProvider?: StudioDbProvider;
}

// oxlint-disable-next-line typescript/no-explicit-any -- DB shapes live in cli/studio/db
type Json = any;
export interface StudioDbProvider {
  getInfo(): Promise<Json>;
  getSchema(): Promise<Json>;
  getMigrations(): Promise<Json>;
  runQuery(sql: string, dangerousWrite: boolean): Promise<Json>;
  migrate(): Promise<Json>;
  rollback(): Promise<Json>;
  seed(reset: boolean): Promise<Json>;
}

/**
 * Build the Studio request handler. Returns `undefined` for non-studio requests so the
 * caller's app handler continues; returns a `Response` for studio paths.
 */
export function createStudioHandler(
  ctx: StudioContext,
): (req: Request) => Response | Promise<Response> | undefined {
  const mountPath = ctx.mountPath ?? DEFAULT_MOUNT_PATH;

  return function handleStudioRequest(req: Request): Response | Promise<Response> | undefined {
    const { pathname } = new URL(req.url);
    if (!isStudioPath(pathname, mountPath)) return undefined;

    // Reserved prefix, but feature disabled (e.g. production) → hide it entirely.
    if (!ctx.enabled) return notFound();

    // Shell: GET on the mount root (with or without a trailing slash).
    if (req.method === "GET" && (pathname === mountPath || pathname === `${mountPath}/`)) {
      return new Response(renderShell(mountPath), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    // Route Explorer data (PRD-28 task 2).
    if (req.method === "GET" && pathname === `${mountPath}/api/routes` && ctx.getRoutes) {
      return jsonResponse(ctx.getRoutes());
    }

    // Server Logs snapshot (PRD-28 task 3).
    if (req.method === "GET" && pathname === `${mountPath}/api/logs` && ctx.logBuffer) {
      return jsonResponse(ctx.logBuffer.entries());
    }

    // Server Logs live stream (PRD-28 task 3).
    if (req.method === "GET" && pathname === `${mountPath}/events` && ctx.logBuffer) {
      return logEventStream(ctx.logBuffer);
    }

    // Reactivity graph snapshot (PRD-29 task 4).
    if (
      req.method === "GET" &&
      pathname === `${mountPath}/api/reactivity` &&
      ctx.getReactivitySnapshot
    ) {
      return jsonResponse(ctx.getReactivitySnapshot());
    }

    // Reactivity graph live diff stream (PRD-29 task 4).
    if (
      req.method === "GET" &&
      pathname === `${mountPath}/reactivity-events` &&
      ctx.subscribeReactivity
    ) {
      return diffEventStream(ctx.subscribeReactivity);
    }

    // Database panel (PRD-30).
    if (ctx.dbProvider) {
      const db = ctx.dbProvider;
      if (req.method === "GET" && pathname === `${mountPath}/api/db`) {
        return jsonResponse(db.getInfo());
      }
      if (req.method === "GET" && pathname === `${mountPath}/api/db/schema`) {
        return jsonResponse(db.getSchema());
      }
      if (req.method === "GET" && pathname === `${mountPath}/api/db/migrations`) {
        return jsonResponse(db.getMigrations());
      }
      if (req.method === "POST" && pathname === `${mountPath}/api/db/query`) {
        return dbAction(req, (body) =>
          db.runQuery(String(body.sql ?? ""), Boolean(body.dangerousWrite)),
        );
      }
      if (req.method === "POST" && pathname === `${mountPath}/api/db/migrate`) {
        return dbAction(req, () => db.migrate());
      }
      if (req.method === "POST" && pathname === `${mountPath}/api/db/rollback`) {
        return dbAction(req, () => db.rollback());
      }
      if (req.method === "POST" && pathname === `${mountPath}/api/db/seed`) {
        return dbAction(req, (body) => db.seed(Boolean(body.reset)));
      }
    }

    // Studio UI client modules, compiled on the fly (PRD-28 task 4).
    if (
      req.method === "GET" &&
      pathname.startsWith(`${mountPath}/_client/`) &&
      ctx.serveClientAsset
    ) {
      const assetPath = pathname.slice(`${mountPath}/_client/`.length);
      return ctx.serveClientAsset(assetPath).then((res) => res ?? notFound());
    }

    return notFound();
  };
}

function notFound(): Response {
  return new Response("Not Found", { status: 404 });
}

/** Run a DB action that reads a JSON body, returning its result (or a JSON error). */
async function dbAction(
  req: Request,
  // oxlint-disable-next-line typescript/no-explicit-any -- body shape is action-defined
  action: (body: any) => Promise<unknown>,
): Promise<Response> {
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    /* empty/invalid body — actions tolerate defaults */
  }
  try {
    return new Response(JSON.stringify(await action(body)), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), {
      headers: { "Content-Type": "application/json" },
    });
  }
}

/** JSON response helper that awaits a possibly-async data source. */
async function jsonResponse(data: unknown | Promise<unknown>): Promise<Response> {
  const resolved = await data;
  return new Response(JSON.stringify(resolved), {
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * SSE stream of live log entries. Subscribes to the buffer; each new entry is written
 * as a `data:` event. The subscription is torn down when the client disconnects.
 */
function logEventStream(logBuffer: LogBuffer): Response {
  let unsubscribe: (() => void) | null = null;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      unsubscribe = logBuffer.subscribe((entry) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(entry)}\n\n`));
        } catch {
          // Controller closed (client gone) — drop the subscription.
          unsubscribe?.();
        }
      });
    },
    cancel() {
      unsubscribe?.();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

// Framework module specifiers the Studio UI imports, mapped to the dev server's
// on-the-fly @fast/core source endpoints (same scheme as the app page shell).
const STUDIO_IMPORT_MAP = {
  imports: {
    "@fast/core": "/@fast/core/index.ts",
    "@fast/core/client": "/@fast/core/client.ts",
    "@fast/core/jsx-runtime": "/@fast/core/jsx-runtime.ts",
    "@fast/core/jsx-dev-runtime": "/@fast/core/jsx-dev-runtime.ts",
    "node:async_hooks": "/@fast/core/stubs/async-hooks.ts",
    async_hooks: "/@fast/core/stubs/async-hooks.ts",
    "node:path": "/@fast/core/stubs/node.ts",
    "node:fs": "/@fast/core/stubs/node.ts",
    path: "/@fast/core/stubs/node.ts",
    fs: "/@fast/core/stubs/node.ts",
    "bun:sqlite": "/@fast/core/stubs/bun-sqlite.ts",
  },
};

/**
 * SSE stream of reactivity-graph diffs to the Studio UI. Subscribes to the hub; each
 * batch of diffs is written as a `data:` event. Torn down on client disconnect.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- diff shape lives in core
function diffEventStream(subscribe: (listener: (diffs: any) => void) => () => void): Response {
  let unsubscribe: (() => void) | null = null;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      unsubscribe = subscribe((diffs) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(diffs)}\n\n`));
        } catch {
          unsubscribe?.();
        }
      });
    },
    cancel() {
      unsubscribe?.();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}

/**
 * The Studio HTML shell. Boots the Studio UI (a Fast app) client-side: the import map
 * resolves `@fast/core*` to the dev server's source endpoints, and the entry module is
 * compiled on demand at `{mount}/_client/app.tsx`.
 */
function renderShell(mountPath: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Fast Studio</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 13px/1.5 ui-sans-serif, system-ui, sans-serif; background: #0b0d12; color: #e6e8ec; }
    .studio-loading { padding: 2rem; opacity: 0.6; }
    .mono { font-family: ui-monospace, "SF Mono", Menlo, monospace; }
    .dim { color: #8b929e; }
    .shell { display: flex; min-height: 100vh; }
    .sidebar { width: 180px; flex: 0 0 180px; background: #11141b; border-right: 1px solid #1e2230; padding: 12px 8px; display: flex; flex-direction: column; gap: 4px; }
    .brand { font-weight: 600; padding: 8px 10px 14px; font-size: 14px; }
    .nav-item { text-align: left; background: none; border: 0; color: #c2c8d2; padding: 8px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
    .nav-item:hover { background: #1a1f2b; }
    .nav-item.active { background: #2563eb; color: #fff; }
    .main { flex: 1; padding: 20px 24px; overflow: auto; }
    .panel h1 { font-size: 16px; margin: 0 0 16px; display: flex; align-items: center; gap: 8px; }
    .tbl { width: 100%; border-collapse: collapse; }
    .tbl th { text-align: left; font-weight: 500; color: #8b929e; border-bottom: 1px solid #1e2230; padding: 6px 8px; }
    .tbl td { padding: 6px 8px; border-bottom: 1px solid #161a24; }
    .badge { font-size: 11px; padding: 1px 7px; border-radius: 10px; background: #1e2230; text-transform: uppercase; letter-spacing: .03em; }
    .badge-page { background: #1e3a5f; color: #93c5fd; }
    .badge-api { background: #14432f; color: #86efac; }
    .badge-ws { background: #422006; color: #fcd34d; }
    .badge-error { background: #4c1d24; color: #fca5a5; }
    .btn { background: #2563eb; color: #fff; border: 0; border-radius: 6px; padding: 7px 14px; cursor: pointer; font: inherit; }
    .btn-sm { background: #1e2230; color: #c2c8d2; border: 0; border-radius: 5px; padding: 3px 10px; cursor: pointer; font: inherit; font-size: 12px; }
    .btn-sm:hover { background: #2a3040; }
    .empty { color: #8b929e; padding: 24px 0; }
    .filters { display: flex; gap: 8px; margin-bottom: 12px; }
    .filters select, .filters input, .pg-method, .pg-path, textarea { background: #11141b; border: 1px solid #1e2230; color: #e6e8ec; border-radius: 6px; padding: 6px 8px; font: inherit; }
    textarea { width: 100%; resize: vertical; }
    .conn-dot { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; display: inline-block; animation: pulse 2s infinite; }
    @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: .3; } }
    .log-warn td:nth-child(4) { color: #fcd34d; }
    .log-error td:nth-child(4) { color: #fca5a5; }
    .pg-row { display: flex; gap: 8px; margin-bottom: 10px; }
    .pg-path { flex: 1; }
    .pg-types { display: flex; gap: 6px; margin-bottom: 14px; }
    .type-btn { background: #11141b; border: 1px solid #1e2230; color: #c2c8d2; border-radius: 6px; padding: 5px 12px; cursor: pointer; font: inherit; font-size: 12px; }
    .type-btn.active { background: #2563eb; color: #fff; border-color: #2563eb; }
    .pg-label { display: block; color: #8b929e; font-size: 12px; margin: 12px 0 4px; }
    .snippet { background: #11141b; border: 1px solid #1e2230; border-radius: 6px; padding: 10px; overflow-x: auto; white-space: pre-wrap; word-break: break-all; margin: 0; }
    .snippet.error { color: #fca5a5; border-color: #4c1d24; }
    .pg-status { font-weight: 600; margin: 14px 0 4px; }
    .rg-legend { display: flex; gap: 14px; align-items: center; margin-bottom: 12px; font-size: 12px; }
    .rg-key { font-size: 12px; }
    .rg-canvas-wrap { overflow: auto; border: 1px solid #1e2230; border-radius: 8px; background: #0b0d12; max-height: calc(100vh - 140px); }
    .db-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; align-items: start; }
    .db-section h2 { font-size: 13px; margin: 0 0 10px; color: #c2c8d2; }
    .db-section h3 { font-size: 12px; margin: 12px 0 6px; color: #8b929e; }
    .db-tables { display: flex; flex-direction: column; gap: 10px; }
    .db-table { border: 1px solid #1e2230; border-radius: 8px; overflow: hidden; }
    .db-table-head { display: flex; justify-content: space-between; padding: 6px 10px; background: #11141b; border-bottom: 1px solid #1e2230; }
    .db-col { display: flex; gap: 8px; align-items: center; padding: 3px 10px; font-size: 12px; }
    .db-mig { display: flex; gap: 8px; align-items: center; padding: 4px 0; }
    .db-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0; }
    .db-danger { display: flex; gap: 5px; align-items: center; color: #fca5a5; font-size: 12px; }
    .db-result { margin-top: 10px; }
    .db-fks { margin-top: 8px; }
    @media (max-width: 820px) { .db-grid { grid-template-columns: 1fr; } }
  </style>
  <script type="importmap">${JSON.stringify(STUDIO_IMPORT_MAP)}</script>
</head>
<body>
  <div id="studio-root" data-mount-path="${mountPath}">
    <div class="studio-loading">Fast Studio — loading…</div>
  </div>
  <script type="module" src="${mountPath}/_client/app.tsx"></script>
</body>
</html>`;
}
