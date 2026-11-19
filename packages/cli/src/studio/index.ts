// Fast Studio — built-in dev dashboard, mounted same-origin at /__studio.
//
// This module is wired into the dev server only (see cli/src/index.ts). It closes
// over the live route registry, trace buffer, and ws-client set so every panel reads
// real in-process state. Nothing here is reachable in a production build.

import type { DevMailRecord } from "../../../core/src/flow/dev-mail";
import type { TraceBuffer } from "../../../core/src/server/trace";
import {
  _attachInlineSources,
  _INLINE_MARK,
  _sealInline,
} from "../../../core/src/ssr/inline-sources";
import type { RenderModeEdit } from "./apply";
import type { RequestDetails } from "./details";
import type { StudioFlowsProvider } from "./flows";
import type { LiveHub } from "./live";
import type { OpenResult } from "./open-editor";
import {
  type CookieProfile,
  type EndpointCatalog,
  type PlainRequest,
  type PlaygroundOptions,
  type PlaygroundResult,
  resolveCookie,
} from "./playground";
import type { StudioRoute } from "./routes";
import { STUDIO_CSS } from "./shell-styles";
import type { SpeedReport } from "./speed";
import type { SavedCall } from "./test-file";

const DEFAULT_MOUNT_PATH = "/__studio";

// The raw `studio` field from fast.config.ts. `false` disables Studio; an object
// customises it. `undefined`/`true` means "default on in dev".
type StudioConfigInput = boolean | { path?: string; mini?: boolean } | undefined;

interface ResolvedStudioConfig {
  enabled: boolean;
  mountPath: string;
  /** The mini studio overlay in app pages (PRD-85): on with Studio unless `mini: false`. */
  mini: boolean;
}

/**
 * Resolve the effective Studio config. Studio is dev-only: outside dev it is always
 * disabled regardless of the config value.
 */
export function resolveStudioConfig(
  studio: StudioConfigInput,
  isDev: boolean,
): ResolvedStudioConfig {
  if (!isDev || studio === false) {
    return { enabled: false, mountPath: DEFAULT_MOUNT_PATH, mini: false };
  }
  const path = typeof studio === "object" ? (studio as { path?: string }).path : undefined;
  const mini = typeof studio === "object" ? (studio as { mini?: boolean }).mini : undefined;
  const mountPath = path ? path : DEFAULT_MOUNT_PATH;
  return { enabled: true, mountPath, mini: mini !== false };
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
  // Shown in the top bar; the project's package.json name.
  appName?: string;
  /** The app-relative routes directory, for labels in the UI. Defaults to "routes". */
  routesDir?: string;
  // Route Explorer data source (PRD-28 task 2).
  getRoutes?: () => StudioRoute[] | Promise<StudioRoute[]>;
  // Request traces — snapshot, by id, and live stream (PRD-81).
  traceBuffer?: TraceBuffer;
  // Every header, cookie and body of a traced request (PRD-83). Never in a trace.
  getDetails?: (id: string) => RequestDetails | undefined;
  // Speed view: per-page render mode, timings and suggestions (PRD-81 task 4).
  getSpeed?: () => Promise<SpeedReport>;
  // PRD-159 FR4: the security shields in force from the advisory feed, and their hit counts.
  getShields?: () => import("../shield-stage").ShieldStatus[];
  // Playground: the app's endpoints, and server function calls (PRD-81 task 5).
  getCatalog?: () => Promise<EndpointCatalog>;
  // Every Playground request is sent from here, with the chosen profile's cookies (PRD-82).
  callRpc?: (
    id: string,
    args: unknown[],
    cookie: string | null,
    options: PlaygroundOptions,
  ) => Promise<PlaygroundResult>;
  sendRequest?: (
    request: Omit<PlainRequest, "origin" | "cookie">,
    cookie: string | null,
    options: PlaygroundOptions,
  ) => Promise<PlaygroundResult>;
  // Save a Playground call as a bun test in the app's tests/ (PRD-82).
  // `write: false` previews. The cookie is resolved here: "This tab" may be HttpOnly.
  saveTest?: (
    call: SavedCall,
    write: boolean,
  ) => Promise<{ file: string; created?: boolean; exists?: boolean; source?: string }>;
  // Speed's Apply: preview, then write, a page's suggested render mode (PRD-82).
  applyRenderMode?: (path: string, write: boolean) => Promise<RenderModeEdit & { file: string }>;
  // Compile + serve a Studio UI client module (PRD-28 task 4). `assetPath` is the path
  // after the `/_client/` segment (e.g. "app.tsx").
  serveClientAsset?: (assetPath: string) => Promise<Response | undefined>;
  // Reactivity graph snapshot + live diff stream (PRD-29 task 4).
  // oxlint-disable-next-line typescript/no-explicit-any -- graph shape lives in core
  getReactivitySnapshot?: () => any;
  // oxlint-disable-next-line typescript/no-explicit-any -- diff shape lives in core
  subscribeReactivity?: (listener: (diffs: any) => void) => () => void;
  // Each app tab's page, actions, hot updates and errors, and Studio's highlight (PRD-85).
  live?: LiveHub;
  // Open in editor (PRD-85 FR5): whether an editor is set, and opening a file of the app.
  editor?: StudioEditor;
  // Database panel data + actions (PRD-30). Each call lazily loads the project's
  // db/index.ts; returns an { available: false } shape when no DB is configured.
  dbProvider?: StudioDbProvider;
  // Flows panel (PRD-151). Set once the flow runner starts; absent or unavailable
  // hides the panel, so an app without flows sees no trace of it.
  flows?: StudioFlowsProvider;
  // Mail panel (PRD-151 FR5): what devMail.send() caught under `fast dev`.
  mail?: StudioMailProvider;
}

export interface StudioEditor {
  available(): boolean;
  open(body: unknown): Promise<OpenResult>;
}

export interface StudioMailProvider {
  /** False hides the panel: no flows and nothing caught. */
  available(): boolean;
  list(): DevMailRecord[];
  clear(): void;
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

    // Studio's writes (migrations, dry runs, flow actions) are for Studio's own page: a
    // page on another origin posting here, a CSRF from any site the developer has open,
    // is refused. A request with no Origin (curl, a test) is not from a browser page.
    if (!SAFE_METHODS.has(req.method) && !sameOrigin(req)) {
      return new Response("Cross-origin Studio request refused", { status: 403 });
    }

    // Shell: GET on the mount root (with or without a trailing slash).
    if (req.method === "GET" && (pathname === mountPath || pathname === `${mountPath}/`)) {
      // Studio's document is made per request, so its inline blocks take a nonce (PRD-77).
      const shell = _sealInline(
        renderShell(mountPath, ctx.appName ?? "app", ctx.routesDir ?? "routes", optionalViews(ctx)),
        "nonce",
      );
      return _attachInlineSources(
        new Response(shell.html, { headers: { "Content-Type": "text/html; charset=utf-8" } }),
        shell.sources,
      );
    }

    // Route Explorer data (PRD-28 task 2).
    if (req.method === "GET" && pathname === `${mountPath}/api/routes` && ctx.getRoutes) {
      return jsonResponse(ctx.getRoutes());
    }

    // Request traces (PRD-81). Plain JSON, so the agent bridge reads what the UI reads.
    if (req.method === "GET" && ctx.traceBuffer) {
      const traces = ctx.traceBuffer;
      if (pathname === `${mountPath}/api/traces`) return jsonResponse(traces.entries());
      if (pathname.startsWith(`${mountPath}/api/traces/`)) {
        const rest = pathname.slice(`${mountPath}/api/traces/`.length);
        if (rest.endsWith("/details")) {
          const details = ctx.getDetails?.(rest.slice(0, -"/details".length));
          return details === undefined ? notFound() : jsonResponse(details);
        }
        const trace = traces.get(rest);
        return trace === undefined ? notFound() : jsonResponse(trace);
      }
      if (pathname === `${mountPath}/trace-events`) return eventStream(traces.subscribe);
    }

    if (req.method === "GET" && pathname === `${mountPath}/api/shields`) {
      return jsonResponse({ shields: ctx.getShields?.() ?? [] });
    }
    if (req.method === "GET" && pathname === `${mountPath}/api/speed` && ctx.getSpeed) {
      return jsonResponse(ctx.getSpeed());
    }
    if (req.method === "GET" && pathname === `${mountPath}/api/endpoints` && ctx.getCatalog) {
      return jsonResponse(ctx.getCatalog());
    }
    if (req.method === "POST" && pathname === `${mountPath}/api/playground/rpc` && ctx.callRpc) {
      const call = ctx.callRpc;
      return jsonAction(req, (body) =>
        call(
          String(body.id ?? ""),
          Array.isArray(body.args) ? body.args : [],
          resolveCookie(profileFrom(body.profile), req.headers.get("cookie")),
          { dryRun: body.dryRun === true },
        ),
      );
    }
    if (
      req.method === "POST" &&
      pathname === `${mountPath}/api/playground/save-test` &&
      ctx.saveTest
    ) {
      const save = ctx.saveTest;
      return jsonAction(req, (body) =>
        save(
          {
            ...(body.call as SavedCall),
            cookie: resolveCookie(profileFrom(body.profile), req.headers.get("cookie")),
          },
          body.write === true,
        ),
      );
    }
    if (
      req.method === "POST" &&
      (pathname === `${mountPath}/api/speed/preview` ||
        pathname === `${mountPath}/api/speed/apply`) &&
      ctx.applyRenderMode
    ) {
      const apply = ctx.applyRenderMode;
      const write = pathname.endsWith("/apply");
      return jsonAction(req, (body) => apply(String(body.path ?? ""), write));
    }
    if (
      req.method === "POST" &&
      pathname === `${mountPath}/api/playground/send` &&
      ctx.sendRequest
    ) {
      const send = ctx.sendRequest;
      return jsonAction(req, (body) =>
        send(
          {
            method: String(body.method ?? "GET").toUpperCase(),
            path: String(body.path ?? "/"),
            headers: stringRecord(body.headers),
            body: typeof body.body === "string" ? body.body : undefined,
          },
          resolveCookie(profileFrom(body.profile), req.headers.get("cookie")),
          { dryRun: body.dryRun === true },
        ),
      );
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
      return eventStream(ctx.subscribeReactivity);
    }

    // Live data from the app's tabs (PRD-85 FR2): what Studio and the agent bridge read.
    const live = ctx.live;
    if (live !== undefined) {
      if (req.method === "GET" && pathname === `${mountPath}/api/live`) {
        return jsonResponse(live.live());
      }
      if (req.method === "GET" && pathname === `${mountPath}/live-events`) {
        return eventStream(live.subscribe);
      }
      if (
        req.method === "POST" &&
        (pathname === `${mountPath}/api/live/highlight` ||
          pathname === `${mountPath}/api/live/select`)
      ) {
        return liveCommand(req, live, pathname.endsWith("/select") ? "select" : "highlight");
      }
    }

    // Open in editor (PRD-85 FR5). GET says only whether an editor is set, never which.
    const editor = ctx.editor;
    if (editor !== undefined && pathname === `${mountPath}/api/open`) {
      if (req.method === "GET") return Response.json({ editor: editor.available() });
      if (req.method === "POST") return openInEditorAction(req, editor);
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
        return jsonAction(req, (body) =>
          db.runQuery(String(body.sql ?? ""), Boolean(body.dangerousWrite)),
        );
      }
      if (req.method === "POST" && pathname === `${mountPath}/api/db/migrate`) {
        return jsonAction(req, () => db.migrate());
      }
      if (req.method === "POST" && pathname === `${mountPath}/api/db/rollback`) {
        return jsonAction(req, () => db.rollback());
      }
      if (req.method === "POST" && pathname === `${mountPath}/api/db/seed`) {
        return jsonAction(req, (body) => db.seed(Boolean(body.reset)));
      }
    }

    // Flows panel (PRD-151).
    const flows = ctx.flows;
    if (flows?.available() === true && pathname.startsWith(`${mountPath}/api/flows`)) {
      const rest = pathname.slice(`${mountPath}/api/flows`.length);
      if (req.method === "GET" && rest === "") return guardedJson(() => flows.overview());
      if (req.method === "GET" && rest === "/runs") {
        const params = new URL(req.url).searchParams;
        return guardedJson(() =>
          flows.search({
            q: params.get("q") ?? undefined,
            flow: params.get("flow") ?? undefined,
            state: params.get("state") ?? undefined,
          }),
        );
      }
      const match = /^\/runs\/([^/]+)(?:\/(cancel|retry|send|advance))?$/.exec(rest);
      if (match !== null) {
        let id: string;
        try {
          id = decodeURIComponent(match[1] as string);
        } catch {
          return jsonError(400, `malformed run id ${match[1]}`);
        }
        const action = match[2];
        if (req.method === "GET" && action === undefined) {
          return guardedJson(() => flows.run(id), true);
        }
        if (req.method === "POST" && action === "cancel") {
          return jsonAction(req, () => flows.cancel(id));
        }
        if (req.method === "POST" && action === "retry") {
          return jsonAction(req, (body) => flows.retry(id, String(body.effect ?? "")));
        }
        if (req.method === "POST" && action === "send") {
          return jsonAction(req, (body) => flows.send(id, String(body.event ?? ""), body.input));
        }
        if (req.method === "POST" && action === "advance") {
          return jsonAction(req, (body) => flows.advance(id, String(body.by ?? "")));
        }
      }
    }

    // Mail panel (PRD-151).
    const mail = ctx.mail;
    if (mail?.available() === true) {
      if (req.method === "GET" && pathname === `${mountPath}/api/mail`) {
        return jsonResponse(mail.list());
      }
      if (req.method === "POST" && pathname === `${mountPath}/api/mail/clear`) {
        return jsonAction(req, async () => {
          mail.clear();
          return { ok: true };
        });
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

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (origin === null) return true;
  try {
    return Object.is(new URL(origin).host, new URL(req.url).host);
  } catch {
    // "null" (a sandboxed frame, a file) or garbage: not Studio's page.
    return false;
  }
}

// Views shown only when the app has what they show.
function optionalViews(ctx: StudioContext): string[] {
  const views: string[] = [];
  if (ctx.flows?.available() === true) views.push("flows");
  if (ctx.mail?.available() === true) views.push("mail");
  return views;
}

function profileFrom(value: unknown): CookieProfile {
  const raw = (value ?? {}) as { mode?: unknown; cookie?: unknown };
  if (raw.mode === "none") return { mode: "none" };
  if (raw.mode === "custom") return { mode: "custom", cookie: String(raw.cookie ?? "") };
  return { mode: "tab" };
}

function stringRecord(value: unknown): Record<string, string> {
  if (value === null || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, String(v)]));
}

function notFound(): Response {
  return new Response("Not Found", { status: 404 });
}

/** Run an action that reads a JSON body, returning its result (or a JSON error). */
async function jsonAction(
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

async function liveCommand(
  req: Request,
  live: LiveHub,
  type: "highlight" | "select",
): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, "Expected a JSON body");
  }
  const fields = typeof body === "object" && body !== null ? body : {};
  const delivered = live.command({ ...fields, type });
  if (delivered === null)
    return jsonError(400, "Expected { tab?, target: { component | src } | null }");
  return Response.json({ ok: true, delivered });
}

async function openInEditorAction(req: Request, editor: StudioEditor): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, "Expected a JSON body { file, line }");
  }
  const result = await editor.open(body);
  return "error" in result ? jsonError(400, result.error) : Response.json(result);
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/**
 * A GET's data as JSON; a throw (the runner stopped, the store went away) is a 500 with
 * the message rather than a rejection the server never answers. `nullIsMissing` makes
 * a null result a 404.
 */
async function guardedJson(read: () => Promise<unknown>, nullIsMissing = false): Promise<Response> {
  try {
    const data = await read();
    if (nullIsMissing && data === null) return notFound();
    return await jsonResponse(data);
  } catch (failure) {
    return jsonError(500, failure instanceof Error ? failure.message : String(failure));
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
 * SSE stream: each value the source sends is written as a `data:` event. The
 * subscription is torn down when the client disconnects.
 */
function eventStream<T>(subscribe: (listener: (value: T) => void) => () => void): Response {
  let unsubscribe: (() => void) | null = null;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // A comment line flushes the headers now, so the browser's EventSource opens
      // (and Studio shows "live") before the first event arrives.
      controller.enqueue(encoder.encode(": connected\n\n"));
      unsubscribe = subscribe((value) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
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
 * The Studio HTML shell. Boots the Studio UI (a Fast app) client-side: the import map
 * resolves `@fast/core*` to the dev server's source endpoints, and the entry module is
 * compiled on demand at `{mount}/_client/app.tsx`.
 */
function renderShell(
  mountPath: string,
  appName: string,
  routesDir: string,
  views: readonly string[],
): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Fast Studio</title>
  <script${_INLINE_MARK}>${THEME_BOOTSTRAP}</script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&family=Geist+Mono:wght@400;500&display=swap" />
  <style${_INLINE_MARK}>${STUDIO_CSS}</style>
  <script type="importmap"${_INLINE_MARK}>${JSON.stringify(STUDIO_IMPORT_MAP)}</script>
</head>
<body>
  <div id="studio-root" data-mount-path="${mountPath}" data-app-name="${escapeAttr(appName)}" data-routes-dir="${escapeAttr(routesDir)}" data-views="${escapeAttr(views.join(","))}"></div>
  <script type="module" src="${mountPath}/_client/app.tsx"${_INLINE_MARK}></script>
</body>
</html>`;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

// Runs before the stylesheet applies, so a chosen theme never flashes the other one.
const THEME_BOOTSTRAP = `try{var t=localStorage.getItem("fast-studio-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;
