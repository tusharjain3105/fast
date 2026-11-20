// PRD-154 FR1: `fast studio`, its own process beside the app. It serves Studio's API, the
// Fast MCP server and a status socket on loopback behind a per-run token, and runs the app's
// `fast dev` as a supervised child, so Studio stays up when the app crashes and before it has
// any routes.

import { existsSync, readFileSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

import type { Server, ServerWebSocket } from "bun";

import { readAppStatus } from "./app-state";
import {
  addPreviewWorktree,
  cleanPreviews,
  commitFiles,
  listBuildBranches,
  listHistory,
  removePreviewWorktree,
  rewindTo,
  undoOnly,
} from "./build-git";
import { BUILD_STARTED } from "./build-handoff";
import { type BuildService, createBuildService } from "./build-service";
import { type DevSandbox, devSandbox } from "./check-sandbox";
import { changedSince, headSha } from "./checkpoint";
import { findClaude } from "./claude-bridge";
import { type ClaudeService, createClaudeService } from "./claude-service";
import { createDevChild, type DevChild, type DevChildStatus } from "./dev-child";
import { describeDevCli, type DevCli, resolveDevCli } from "./dev-cli";
import { DEV_SIGN_IN_ENV, SIGN_IN_KEY_ENV, signInKey } from "./dev-users";
import { isStudioBase } from "./fresh-app";
import { allowedHostnames, checkStudioRequest, newStudioToken } from "./guard";
import { createMcpHandler, handleRaw, type McpHandler } from "./mcp";
import { createStudioTools, type DevServerView, type ToolContext } from "./mcp-tools";
import { attachmentLimit, createOnboarding, type EditInput, type Onboarding } from "./onboarding";
import { resolveOpenTarget } from "./open-editor";
import { createProjectSettings, type ProjectSettings } from "./settings";
import { statePath, studioHome, writeStateFile } from "./state-dir";
import { planIssues } from "./ui/onboarding/plan";
import { CORE_PREFIX, createWorkbenchAssets, UI_PREFIX } from "./workbench-assets";
import { renderWorkbenchPage } from "./workbench-page";

/** Studio's session (port, token, pids) for the app, in its state folder outside the app. */
export function sessionFile(root: string): string {
  return statePath(root, "session.json");
}

/** The Claude Code config for Fast's MCP server, beside the session. */
export function mcpConfigFile(root: string): string {
  return statePath(root, "mcp.json");
}

export interface SupervisorOptions {
  root: string;
  host: string;
  /** 0 picks any free port; otherwise the first free one from here up. */
  port: number;
  cliEntry: string;
  version: string;
  /** Echo the dev server's output. */
  onDevLine?: (line: string, stream: "stdout" | "stderr") => void;
  /** Studio's own notes for the terminal, such as which CLI runs `fast dev`. */
  onNote?: (line: string, level: "info" | "warn") => void;
}

export interface Supervisor {
  port: number;
  token: string;
  /** The URL to open, token included. */
  url: string;
  stop(): Promise<void>;
  /** Synchronous last resort for exit handlers: signals the dev server and removes the files. */
  stopNow(): void;
}

const PORT_ATTEMPTS = 50;
const MAX_BODY_BYTES = 1024 * 1024;

/** The body as text, or null once it is over `max` bytes, declared or streamed. */
async function readCapped(req: Request, max: number): Promise<string | null> {
  const bytes = await readCappedBytes(req, max);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

async function readCappedBytes(req: Request, max: number): Promise<Uint8Array | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > max) return null;
  if (req.body === null) return new Uint8Array();
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** A URL host for a bind address: IPv6 in brackets. */
function urlHost(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}
const APP_POLL_MS = 1_000;

/** Whether the dev server runs sandboxed: checking first, then one of the other three. */
export interface DevSandboxView {
  state: "checking" | "sandboxed" | "unavailable" | "unsandboxed";
  /** Why there is no sandbox, when there is none. */
  reason: string | null;
}

function devView(
  status: DevChildStatus | null,
  cli: DevCli | null = null,
  sandbox: DevSandboxView | null = null,
): DevServerView & Record<string, unknown> {
  const cliView = cli === null ? null : { source: cli.source, version: cli.version };
  if (status === null) {
    return {
      state: "not-started",
      url: null,
      pid: null,
      restarts: 0,
      lastExit: null,
      cli: cliView,
      sandbox,
    };
  }
  return {
    state: status.state,
    url: status.url,
    pid: status.pid,
    restarts: status.restarts,
    lastExit: status.lastExit,
    backoffMs: status.backoffMs,
    cli: cliView,
    sandbox,
  };
}

/**
 * Dev server Studio paths the workbench may read through Studio: traces and their details, and
 * the app tabs' live data (PRD-85). Reads only: highlight and select go over postMessage. The
 * one write is Open in editor (`POST /api/open`, below).
 */
const DEV_PROXY_PREFIX = "/dev/__studio";
const DEV_PROXY_PATH =
  /^\/(api\/traces(\/[A-Za-z0-9_-]{1,100}(\/details)?)?|trace-events|api\/live|live-events|api\/open)$/;
const OPEN_BODY_BYTES = 4_096;

/**
 * PRD-85 FR5 from the Live view: checked here first (Studio's token, then the same path rule
 * the dev server applies), and only `{ file, line }` is passed on, so the dev server opens it.
 */
async function proxyOpenInEditor(
  root: string,
  devUrl: string | null,
  req: Request,
): Promise<Response> {
  const raw = await readCapped(req, OPEN_BODY_BYTES);
  if (raw === null) return Response.json({ error: "Body too large" }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Expected a JSON body { file, line }" }, { status: 400 });
  }
  const target = resolveOpenTarget(root, body.file, body.line);
  if ("error" in target) return Response.json({ error: target.error }, { status: 400 });
  if (devUrl === null) {
    return Response.json({ error: "The app's dev server is not running." }, { status: 503 });
  }
  try {
    const answer = await fetch(`${devUrl}/__studio/api/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: body.file, line: target.line }),
    });
    return new Response(answer.body, {
      status: answer.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch {
    return Response.json({ error: "The app's dev server did not answer." }, { status: 502 });
  }
}
const EVENT_STREAMS = new Set(["/trace-events", "/live-events"]);

async function proxyDevStudio(
  devUrl: string | null,
  rest: string,
  req: Request,
): Promise<Response> {
  if (devUrl === null) {
    // Before the dev server is up (its sandbox takes a moment), the workbench's first reads
    // find nothing yet rather than an error: no traces, and a stream that asks to come back.
    if (Object.is(rest, "/api/traces")) return Response.json([]);
    if (Object.is(rest, "/api/live")) return Response.json({ connected: 0, tabs: [] });
    if (EVENT_STREAMS.has(rest)) {
      return new Response("retry: 1000\n\n", {
        headers: { "content-type": "text/event-stream", "cache-control": "no-store" },
      });
    }
    return Response.json({ error: "The app's dev server is not running." }, { status: 503 });
  }
  try {
    // Nothing of the browser's request is passed on: no cookie, no token, no body.
    const answer = await fetch(`${devUrl}/__studio${rest}`, {
      headers: { accept: req.headers.get("accept") ?? "*/*" },
      signal: req.signal,
    });
    const headers: Record<string, string> = { "cache-control": "no-store" };
    const type = answer.headers.get("content-type");
    if (type !== null) headers["content-type"] = type;
    if (rest.endsWith("/details") && answer.ok) {
      return Response.json(redactStudioCookies(await answer.json()), { headers });
    }
    return new Response(answer.body, { status: answer.status, headers });
  } catch {
    return Response.json({ error: "The app's dev server did not answer." }, { status: 502 });
  }
}

const STUDIO_COOKIE = /^fast_studio_\d+$/;
const HIDDEN = "[hidden by Studio]";

/** A request's details with any Studio cookie's value hidden, in the header and the list. */
export function redactStudioCookies(details: unknown): unknown {
  if (typeof details !== "object" || details === null) return details;
  const request = (details as { request?: { headers?: unknown; cookies?: unknown } }).request;
  if (request === undefined) return details;
  if (Array.isArray(request.headers)) {
    request.headers = request.headers.map((entry: unknown) => {
      if (!Array.isArray(entry) || String(entry[0]).toLowerCase() !== "cookie") return entry;
      const value = String(entry[1])
        .split(";")
        .map((part) => {
          const at = part.indexOf("=");
          const name = part.slice(0, at).trim();
          return at !== -1 && STUDIO_COOKIE.test(name) ? ` ${name}=${HIDDEN}` : part;
        })
        .join(";")
        .trim();
      return [entry[0], value];
    });
  }
  if (Array.isArray(request.cookies)) {
    request.cookies = request.cookies.map((entry: unknown) =>
      Array.isArray(entry) && STUDIO_COOKIE.test(String(entry[0])) ? [entry[0], HIDDEN] : entry,
    );
  }
  return details;
}

type JsonBody = Record<string, unknown>;

function parseJsonBody(raw: string): JsonBody | null {
  if (raw.trim() === "") return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as JsonBody)
      : null;
  } catch {
    return null;
  }
}

function answerOf(answer: { ok: boolean; status?: number; error?: string }): Response {
  if (answer.ok) return Response.json(answer);
  return Response.json({ ok: false, error: answer.error }, { status: answer.status ?? 400 });
}

export async function startSupervisor(options: SupervisorOptions): Promise<Supervisor> {
  const { root } = options;
  const token = newStudioToken();
  let child: DevChild | null = null;
  // Which CLI runs the app's `fast dev`, resolved each time the dev server is created.
  let devCli: DevCli | null = null;
  // The dev server's sandbox, found once before its first start. Without one, the dev server
  // waits until the person says to run it unsandboxed (POST /api/dev/run-unsandboxed).
  let devBox: DevSandbox | null = null;
  let devBoxView: DevSandboxView = { state: "checking", reason: null };
  let devBoxPending = false;
  let unsandboxedOk = false;
  const studioCli = { entry: options.cliEntry, version: options.version };
  const sockets = new Set<ServerWebSocket<undefined>>();

  // PRD-159 FR5: the app's advisories and patch drift, from the feed its dev server caches.
  let securityWarnings: string[] = [];
  async function refreshSecurity(): Promise<void> {
    const drift = await import("../patch-advisories");
    const { advisoryKeySet } = await import("../../../core/src/advisories/keys");
    const feed = await drift.readCachedFeed(root, advisoryKeySet());
    const next = drift.driftWarnings(
      feed,
      drift.readInstalledFast(root),
      drift.patchesFolder(root, process.env),
    );
    if (JSON.stringify(next) === JSON.stringify(securityWarnings)) return;
    securityWarnings = next;
    broadcast();
  }
  void refreshSecurity().catch(() => undefined);
  setInterval(() => void refreshSecurity().catch(() => undefined), 30_000).unref();

  // PRD-154 step 5: the untouched base `bun create fast --studio` wrote gets onboarding too.
  let studioBase = false;
  async function refreshBase(): Promise<void> {
    const next = await isStudioBase(root).catch(() => false);
    if (next === studioBase) return;
    studioBase = next;
    broadcast();
  }

  function status(): Record<string, unknown> {
    const app = readAppStatus(root);
    return {
      security: { warnings: securityWarnings },
      app: {
        fresh: studioBase,
        state: app.state,
        name: app.name,
        root,
        routesDir: app.routesDir,
        routeFiles: app.routeFiles,
      },
      devServer: devView(child?.status() ?? null, devCli, devBoxView),
    };
  }

  function send(message: Record<string, unknown>): void {
    if (sockets.size === 0) return;
    const text = JSON.stringify(message);
    for (const socket of sockets) socket.send(text);
  }

  function broadcast(): void {
    send({ type: "status", ...status() });
  }

  const claude: ClaudeService = createClaudeService({
    root,
    mcpConfig: mcpConfigFile(root),
    broadcast: send,
  });
  const assets = createWorkbenchAssets();
  // Set once the tools exist, below; Build it only runs after startup.
  let build: BuildService | null = null;
  let settings: ProjectSettings | null = null;
  const onboarding: Onboarding = createOnboarding({
    root,
    broadcast: send,
    findBin: () => findClaude(),
    availability: () => claude.availability(),
    handOff: async (doc) => {
      if (build === null || settings === null) {
        return { ok: false, status: 503, error: "Studio is starting." };
      }
      const extension = settings.extension();
      const started = await build.start(doc, null, extension);
      if (started.ok && extension !== null) settings.extensionStarted();
      return started.ok ? { ok: true, message: BUILD_STARTED } : started;
    },
  });

  const ctx: ToolContext = {
    root,
    cliEntry: options.cliEntry,
    devServer: () => (child === null ? devView(null) : devView(child.status())),
    lastError: () => child?.lastError() ?? null,
  };
  const tools = createStudioTools(ctx);
  const mcp: McpHandler = createMcpHandler({ tools, version: options.version });
  const listRoutes = tools.find((tool) => Object.is(tool.name, "list_routes"));
  // PRD-154 step 4: the dev server signs Studio's frame in as a dev user with tickets this key
  // signs; it is derived from the token, so the token itself never reaches the app's process.
  const ticketKey = signInKey(token);
  // Held off while a build scaffolds and installs the app, so it does not start half-written.
  let devHold = false;
  build = createBuildService({
    root,
    claude,
    tools,
    broadcast: (message) => {
      send(message);
      // A build scaffolds, branches, keeps and discards: whether the app is still the base.
      void refreshBase();
    },
    holdDev: (hold) => {
      devHold = hold;
      if (!hold) tick();
    },
    devUrl: () => child?.status().url ?? null,
    ensureSession: () => {
      if (!existsSync(join(root, "package.json"))) return;
      writeSession();
      sessionWritten = true;
      recordedChildPid = child?.status().pid ?? null;
    },
    signInKey: ticketKey,
    reopenPlan: () => {
      onboarding.reopen();
    },
  });
  const builder: BuildService = build;
  const projectSettings: ProjectSettings = createProjectSettings({
    root,
    appName: () => readAppStatus(root).name ?? basename(root),
    onboarding,
    broadcast: send,
    findBin: () => findClaude(),
    availability: () => claude.availability(),
    buildBusy: () => {
      if (builder.busy()) return "A build is running.";
      return builder.state() === null ? null : "Keep or discard the current build first.";
    },
  });
  settings = projectSettings;

  // History's "Preview here": one commit at a time in a worktree, on a dev server of its own.
  let preview: { sha: string; dir: string; child: DevChild; box: DevSandbox } | null = null;
  function previewView(): Record<string, unknown> | null {
    if (preview === null) return null;
    const previewStatus = preview.child.status();
    return { sha: preview.sha, state: previewStatus.state, url: previewStatus.url };
  }
  async function stopPreview(): Promise<void> {
    if (preview === null) return;
    const { dir, child: previewChild, box } = preview;
    preview = null;
    await previewChild.stop();
    box.cleanup();
    await removePreviewWorktree(root, dir).catch(() => undefined);
    send({ type: "preview", preview: null });
  }
  async function startPreview(sha: string): Promise<Record<string, unknown>> {
    await stopPreview();
    const dir = await addPreviewWorktree(root, sha);
    // The preview lives in Studio's state folder, which the sandbox otherwise keeps unreadable.
    const box = await devSandbox(dir, { name: "preview", stateRoot: root, readable: [dir] });
    if (box.kind === "none" && !unsandboxedOk) {
      await removePreviewWorktree(root, dir).catch(() => undefined);
      throw new Error(`There is no sandbox for the preview's dev server: ${box.reason}`);
    }
    const previewChild = createDevChild({
      root: dir,
      command: box.command([
        process.execPath,
        resolveDevCli(dir, studioCli).entry,
        "dev",
        dir,
        "--port",
        "0",
      ]),
      env: {
        FORCE_COLOR: "0",
        FAST_STUDIO_ORIGINS: studioOrigins().join(" "),
        [DEV_SIGN_IN_ENV]: "1",
        ...box.env,
      },
      onChange: () => send({ type: "preview", preview: previewView() }),
    });
    preview = { sha, dir, child: previewChild, box };
    previewChild.start();
    return previewView() ?? {};
  }

  let port = 0;
  let hostnames: string[] = allowedHostnames(options.host);

  async function fetchHandler(
    req: Request,
    server: Server<undefined>,
  ): Promise<Response | undefined> {
    const guard = checkStudioRequest(req, { token, port, hostnames });
    if (!guard.ok) return new Response(guard.reason, { status: guard.status });
    const extra: Record<string, string> =
      guard.setCookie === undefined ? {} : { "set-cookie": guard.setCookie };
    if (guard.redirect !== undefined) {
      return new Response(null, { status: 303, headers: { location: guard.redirect, ...extra } });
    }
    const { pathname } = new URL(req.url);
    if (Object.is(pathname, "/ws")) {
      if (server.upgrade(req, { headers: extra, data: undefined })) return undefined;
      return new Response("WebSocket upgrade expected", { status: 426 });
    }
    if (Object.is(pathname, "/mcp")) {
      if (req.method !== "POST") {
        return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST" } });
      }
      const body = await readCapped(req, MAX_BODY_BYTES);
      if (body === null) return new Response("Payload Too Large", { status: 413 });
      const answer = await handleRaw(mcp, body);
      if (answer === null) return new Response(null, { status: 202 });
      return Response.json(answer, { headers: extra });
    }
    const json = (data: unknown, init: ResponseInit = {}): Response =>
      Response.json(data, {
        ...init,
        headers: { "cache-control": "no-store", ...extra, ...(init.headers as object) },
      });
    if (req.method === "POST" && Object.is(pathname, `${DEV_PROXY_PREFIX}/api/open`)) {
      return proxyOpenInEditor(root, child?.status().url ?? null, req);
    }
    if (req.method === "GET" && pathname.startsWith(DEV_PROXY_PREFIX)) {
      const rest = pathname.slice(DEV_PROXY_PREFIX.length);
      if (!DEV_PROXY_PATH.test(rest)) return new Response("Not Found", { status: 404 });
      return proxyDevStudio(child?.status().url ?? null, rest, req);
    }
    for (const [prefix, serve] of [
      [UI_PREFIX, assets.ui],
      [CORE_PREFIX, assets.core],
    ] as const) {
      if (req.method !== "GET" || !pathname.startsWith(prefix)) continue;
      let path: string;
      try {
        path = decodeURIComponent(pathname.slice(prefix.length));
      } catch {
        return new Response("Bad Request", { status: 400 });
      }
      return (await serve(path)) ?? new Response("Not Found", { status: 404 });
    }

    if (req.method === "POST" && Object.is(pathname, "/api/plan/attachments")) {
      // The type's own limit, from Content-Length and while it streams: no reading 5 MB of text.
      const limit = attachmentLimit(req.headers.get("content-type") ?? "");
      const bytes = await readCappedBytes(req, limit.bytes);
      if (bytes === null) return json({ ok: false, error: limit.error }, { status: 413 });
      return answerOf(
        await onboarding.attach({
          name: new URL(req.url).searchParams.get("name") ?? "attachment",
          type: req.headers.get("content-type") ?? "",
          bytes,
        }),
      );
    }

    let body: JsonBody = {};
    if (pathname.startsWith("/api/") && req.method !== "GET" && req.method !== "HEAD") {
      const raw = await readCapped(req, MAX_BODY_BYTES);
      if (raw === null) return new Response("Payload Too Large", { status: 413 });
      const parsed = parseJsonBody(raw);
      if (parsed === null)
        return json({ ok: false, error: "Expected a JSON object" }, { status: 400 });
      body = parsed;
    }
    const route = `${req.method} ${pathname}`;
    if (Object.is(route, "GET /api/status")) return json(status());
    if (Object.is(route, "GET /api/routes")) {
      return json(listRoutes === undefined ? { routes: [] } : await listRoutes.run({}));
    }
    if (Object.is(route, "GET /api/claude")) {
      const refresh = new URL(req.url).searchParams.has("refresh");
      return json({ availability: await claude.availability(refresh), running: claude.running() });
    }
    if (Object.is(route, "GET /api/threads")) {
      return json({ threads: claude.listThreads(), running: claude.running() });
    }
    const threadMatch = /^GET \/api\/threads\/([0-9a-f-]{36})$/.exec(route);
    if (threadMatch !== null) {
      const thread = claude.getThread(threadMatch[1] as string);
      return thread === null ? json({ error: "No such thread" }, { status: 404 }) : json(thread);
    }
    if (Object.is(route, "POST /api/claude/turn")) {
      return answerOf(
        await claude.send({
          threadId: typeof body.threadId === "string" ? body.threadId : null,
          prompt: typeof body.prompt === "string" ? body.prompt : "",
          context: typeof body.context === "string" ? body.context : null,
        }),
      );
    }
    if (Object.is(route, "POST /api/claude/stop"))
      return json({ ok: true, stopped: claude.stop() });
    if (Object.is(route, "POST /api/claude/undo")) {
      if (typeof body.threadId !== "string" || !Number.isInteger(body.turn)) {
        return json({ ok: false, error: "threadId and turn are required" }, { status: 400 });
      }
      return answerOf(await claude.undo(body.threadId, body.turn as number));
    }
    if (route.startsWith("GET /api/settings") || route.startsWith("POST /api/settings/")) {
      const answer = await settingsRoute(projectSettings, route, body);
      if (answer !== null) return answer;
    }
    if (Object.is(route, "POST /api/plan/reset") && projectSettings.extension() !== null) {
      return json(
        { ok: false, error: "The plan holds a proposal from Settings: go back to Settings first." },
        { status: 409 },
      );
    }
    if (route.startsWith("GET /api/plan") || route.startsWith("POST /api/plan/")) {
      const answer = planRoute(onboarding, route, body);
      if (answer !== null) return answer instanceof Promise ? await answer : answer;
    }
    if (route.startsWith("GET /api/build") || route.startsWith("POST /api/build/")) {
      const answer = await buildRoute(builder, route, body, new URL(req.url));
      if (answer !== null) return answer;
    }
    if (route.startsWith("POST /api/history/") || Object.is(route, "GET /api/history/files")) {
      const writing = route.startsWith("POST /api/history/") && !route.endsWith("/stop");
      if (writing && (builder.busy() || claude.running() !== null)) {
        return json(
          { ok: false, error: "Wait for Claude and the build to finish." },
          { status: 409 },
        );
      }
      const sha =
        typeof body.sha === "string" ? body.sha : (new URL(req.url).searchParams.get("sha") ?? "");
      try {
        if (Object.is(route, "GET /api/history/files")) {
          return json({ ok: true, files: await commitFiles(root, sha) });
        }
        if (Object.is(route, "POST /api/history/undo")) {
          return json({ ok: true, ...(await undoOnly(root, sha)) });
        }
        if (Object.is(route, "POST /api/history/rewind")) {
          const result = await rewindTo(root, sha);
          return json({ ok: true, saved: result.saved, files: result.files.length });
        }
        if (Object.is(route, "POST /api/history/preview")) {
          return json({ ok: true, preview: await startPreview(sha) });
        }
        if (Object.is(route, "POST /api/history/preview/stop")) {
          await stopPreview();
          return json({ ok: true });
        }
      } catch (error) {
        return json(
          { ok: false, error: error instanceof Error ? error.message : String(error) },
          { status: 409 },
        );
      }
    }
    if (Object.is(route, "GET /api/git")) return json(await claude.git());
    if (Object.is(route, "POST /api/git/init")) return answerOf(await claude.initGit());
    if (Object.is(route, "POST /api/dev/run-unsandboxed")) {
      if (devBoxView.state !== "unavailable") {
        return answerOf({
          ok: false,
          status: 409,
          error: "The dev server is not waiting for that.",
        });
      }
      // The person's word, for this Studio run: the app's dev server and its previews.
      unsandboxedOk = true;
      devBoxView = { state: "unsandboxed", reason: devBoxView.reason };
      broadcast();
      tick();
      return answerOf({ ok: true });
    }
    if (Object.is(route, "GET /api/history")) {
      const head = await headSha(root).catch(() => null);
      const pending = head === null ? 0 : (await changedSince(root, head).catch(() => [])).length;
      return json({
        checkpoints: await claude.history(),
        entries: await listHistory(root),
        branches: await listBuildBranches(root),
        git: await claude.git(),
        pending,
        preview: previewView(),
      });
    }
    if (Object.is(pathname, "/") && req.method === "GET") {
      const app = readAppStatus(root);
      const page = renderWorkbenchPage({
        appName: app.name ?? "app",
        root,
        port,
        appState: studioBase ? "no-app" : app.state,
      });
      return new Response(page.html, {
        headers: { ...page.headers, ...extra },
      });
    }
    return new Response("Not Found", { status: 404, headers: extra });
  }

  let server: Server<undefined> | null = null;
  const first = options.port;
  const attempts = first === 0 ? 1 : PORT_ATTEMPTS;
  let lastError: unknown = null;
  for (let i = 0; i < attempts && server === null; i += 1) {
    try {
      server = Bun.serve<undefined>({
        hostname: options.host,
        port: first === 0 ? 0 : first + i,
        fetch: fetchHandler,
        websocket: {
          open(ws) {
            sockets.add(ws);
            ws.send(JSON.stringify({ type: "status", ...status() }));
          },
          message() {},
          close(ws) {
            sockets.delete(ws);
          },
        },
      });
    } catch (error) {
      lastError = error;
    }
  }
  if (server === null) {
    throw new Error(
      `No free port from ${first} to ${first + attempts - 1}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
  }
  port = server.port as number;
  hostnames = allowedHostnames(options.host);
  const url = `http://${urlHost(options.host)}:${port}/?token=${token}`;

  // The token sits on disk only in Studio's state folder outside the app, owner-readable, so
  // `fast studio mcp` started by Claude Code finds this Studio without the token on its
  // command line, and nothing a turn runs inside the app can read or replace it.
  function writeSession(): void {
    if (!existsSync(join(root, "package.json"))) return;
    const childPid = child?.status().pid ?? null;
    // Created 0600 under a new name and renamed into place: never readable by others, not even
    // for the moment between a write and a chmod.
    writeStateFile(
      sessionFile(root),
      JSON.stringify({ port, host: options.host, token, pid: process.pid, childPid }),
    );
    const mcpConfig = {
      mcpServers: {
        fast: {
          command: process.execPath,
          args: [options.cliEntry, "studio", "mcp", root],
          // So `fast studio mcp` finds this session wherever Studio keeps its state.
          env: { FAST_STUDIO_HOME: studioHome() },
        },
      },
    };
    writeStateFile(mcpConfigFile(root), `${JSON.stringify(mcpConfig, null, 2)}\n`);
  }

  let sessionWritten = false;
  let recordedChildPid: number | null = null;
  function tick(): void {
    const childPid = child?.status().pid ?? null;
    const stale = sessionWritten && !Object.is(childPid, recordedChildPid);
    if ((!sessionWritten || stale) && existsSync(join(root, "package.json"))) {
      writeSession();
      sessionWritten = true;
      recordedChildPid = childPid;
    }
    if (child !== null || devHold) return;
    if (readAppStatus(root).state !== "ready") return;
    if (devBox === null) {
      if (devBoxPending) return;
      devBoxPending = true;
      void devSandbox(root, { name: "dev" }).then((box) => {
        devBox = box;
        devBoxPending = false;
        devBoxView =
          box.kind === "srt"
            ? { state: "sandboxed", reason: null }
            : { state: "unavailable", reason: box.reason };
        if (box.kind === "none") {
          options.onNote?.(
            `The app's dev server has no sandbox here (${box.reason}); Studio waits for "Run without a sandbox".`,
            "warn",
          );
        }
        broadcast();
        tick();
      });
      return;
    }
    if (devBox.kind === "none" && !unsandboxedOk) return;
    const box = devBox;
    const cli = resolveDevCli(root, studioCli);
    if (devCli === null || !Object.is(cli.entry, devCli.entry)) {
      options.onNote?.(describeDevCli(cli), cli.source === "app" ? "info" : "warn");
    }
    devCli = cli;
    child = createDevChild({
      root,
      // The app path in argv names whose dev server this is, for stale-session cleanup.
      command: box.command([process.execPath, cli.entry, "dev", root, "--port", "0"]),
      // The app's pages may be framed by this Studio only, and report Alt-clicks to it.
      env: {
        FORCE_COLOR: "0",
        FAST_STUDIO_ORIGINS: studioOrigins().join(" "),
        [SIGN_IN_KEY_ENV]: ticketKey,
        [DEV_SIGN_IN_ENV]: "1",
        ...box.env,
      },
      onLine: options.onDevLine,
      onChange: (devStatus) => {
        broadcast();
        if (!Object.is(devStatus.pid, recordedChildPid) && sessionWritten) tick();
      },
    });
    child.start();
  }
  function studioOrigins(): string[] {
    const hosts = ["127.0.0.1", "localhost"];
    if (options.host.includes(":")) hosts.push(urlHost(options.host));
    return hosts.map((host) => `http://${host}:${port}`);
  }

  cleanStaleSession(root, [options.cliEntry, resolveDevCli(root, studioCli).entry]);
  await refreshBase();
  await cleanPreviews(root).catch(() => undefined);
  tick();
  const poll = setInterval(tick, APP_POLL_MS);

  return {
    port,
    token,
    url,
    async stop(): Promise<void> {
      clearInterval(poll);
      projectSettings.shutdown();
      await Promise.all([claude.shutdown(), onboarding.shutdown(), stopPreview()]);
      for (const socket of sockets) socket.close();
      await child?.stop();
      devBox?.cleanup();
      server?.stop(true);
      removeSessionFiles(root);
    },
    stopNow(): void {
      clearInterval(poll);
      claude.stopNow();
      onboarding.stopNow();
      projectSettings.shutdown();
      const pid = child?.status().pid ?? null;
      if (pid !== null) killQuietly(pid, "SIGTERM");
      const previewPid = preview?.child.status().pid ?? null;
      if (previewPid !== null) killQuietly(previewPid, "SIGTERM");
      removeSessionFiles(root);
    },
  };
}

/** The build API: its state, and each thing the person does to it. Null for an unknown path. */
async function buildRoute(
  build: BuildService,
  route: string,
  body: JsonBody,
  url: URL,
): Promise<Response | null> {
  const json = (data: unknown): Response =>
    Response.json(data, { headers: { "cache-control": "no-store" } });
  switch (route) {
    case "GET /api/build":
      return json({ build: build.state() });
    case "GET /api/build/diff":
      return answerOf(await build.diff());
    case "GET /api/build/patch":
      return answerOf(await build.patch(url.searchParams.get("path") ?? ""));
    case "POST /api/build/stop":
      return json({ ok: true, stopped: build.stop() });
    case "POST /api/build/keep":
      return answerOf(await build.keep());
    case "POST /api/build/discard":
      return answerOf(await build.discard());
    case "POST /api/build/changes":
      return answerOf(build.askForChanges());
    case "POST /api/build/back":
      return answerOf(build.back());
    case "POST /api/build/run-checks":
      return answerOf(build.runChecksUnsandboxed());
    case "POST /api/build/sign-in":
      if (body.role !== null && typeof body.role !== "string") {
        return answerOf({ ok: false, status: 400, error: "role is a role name or null" });
      }
      return answerOf(build.signIn(body.role as string | null));
    default:
      return null;
  }
}

/** Project settings' API (PRD-154 step 5). Null for an unknown path. */
async function settingsRoute(
  settings: ProjectSettings,
  route: string,
  body: JsonBody,
): Promise<Response | null> {
  const json = (data: unknown): Response =>
    Response.json(data, { headers: { "cache-control": "no-store" } });
  switch (route) {
    case "GET /api/settings":
      return json({ settings: settings.view(), capabilities: settings.capabilities() });
    case "POST /api/settings/propose":
      return answerOf(await settings.propose(textOf(body.text)));
    case "POST /api/settings/discard":
      return answerOf(settings.discard());
    case "POST /api/settings/plan":
      return answerOf(settings.planIt());
    case "POST /api/settings/back":
      return answerOf(settings.back());
    case "POST /api/settings/stop":
      return json({ ok: true, stopped: settings.stop() });
    case "POST /api/settings/capability":
      if (typeof body.on !== "boolean") {
        return answerOf({ ok: false, status: 400, error: "on is true or false" });
      }
      return answerOf(settings.setCapability(textOf(body.id), body.on));
    default:
      return null;
  }
}

const EDIT_KINDS = new Set(["route", "entity", "flow"]);

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The onboarding API: the plan, and each thing the user does to it. Null for an unknown path. */
function planRoute(
  onboarding: Onboarding,
  route: string,
  body: JsonBody,
): Response | Promise<Response> | null {
  const json = (data: unknown): Response =>
    Response.json(data, { headers: { "cache-control": "no-store" } });
  switch (route) {
    case "GET /api/plan": {
      const plan = onboarding.plan();
      return json({ plan, issues: planIssues(plan) });
    }
    case "POST /api/plan/start":
      return onboarding
        .start({
          description: textOf(body.description),
          likeSite: typeof body.likeSite === "string" ? body.likeSite : null,
        })
        .then(answerOf);
    case "POST /api/plan/mode":
      if (body.mode !== "forms" && body.mode !== "describe") {
        return answerOf({ ok: false, status: 400, error: "mode is forms or describe" });
      }
      return answerOf(onboarding.setMode(body.mode));
    case "POST /api/plan/answer":
      return answerOf(
        onboarding.answer(textOf(body.question), {
          option: typeof body.option === "string" ? body.option : undefined,
          later: body.later === true,
        }),
      );
    case "POST /api/plan/reply":
      return answerOf(onboarding.reply(textOf(body.text)));
    case "POST /api/plan/setting":
      return answerOf(onboarding.setAnswer(textOf(body.id), body.value ?? null));
    case "POST /api/plan/edit": {
      if (typeof body.kind !== "string" || !EDIT_KINDS.has(body.kind)) {
        return answerOf({ ok: false, status: 400, error: "kind is route, entity or flow" });
      }
      const input: EditInput = {
        kind: body.kind as EditInput["kind"],
        key: typeof body.key === "string" ? body.key : null,
        value: body.value ?? null,
      };
      if (input.key === null && input.value === null) {
        return answerOf({ ok: false, status: 400, error: "Nothing to add" });
      }
      return answerOf(onboarding.edit(input));
    }
    case "POST /api/plan/name":
      return answerOf(onboarding.rename(textOf(body.name)));
    case "POST /api/plan/build":
      return onboarding.build().then(answerOf);
    case "POST /api/plan/reopen":
      return answerOf(onboarding.reopen());
    case "POST /api/plan/retry":
      return answerOf(onboarding.retry());
    case "POST /api/plan/stop":
      return json({ ok: true, stopped: onboarding.stop() });
    case "POST /api/plan/reset":
      return answerOf(onboarding.reset());
    case "POST /api/plan/attachments/remove":
      return answerOf(onboarding.detach(textOf(body.id)));
    default:
      return null;
  }
}

/**
 * A dev server leads its own process group (dev-child.ts), so the whole group is signalled; one
 * an older Studio started may not, so then the process alone.
 */
function killQuietly(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Already gone.
    }
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function removeSessionFiles(root: string): void {
  rmSync(sessionFile(root), { force: true });
  rmSync(mcpConfigFile(root), { force: true });
}

/**
 * A session left by a Studio that died without cleaning up: its dev server may still be running.
 * It is stopped only when its command line is still `fast dev` for this app, so a recycled pid
 * is never killed, and the old files are removed. A live Studio's session is left alone.
 */
export function cleanStaleSession(root: string, cliEntries: readonly string[]): void {
  const path = sessionFile(root);
  if (!existsSync(path)) return;
  let session: { pid?: unknown; childPid?: unknown };
  try {
    session = JSON.parse(readFileSync(path, "utf8")) as typeof session;
  } catch {
    removeSessionFiles(root);
    return;
  }
  if (typeof session.pid === "number" && isAlive(session.pid)) return;
  if (typeof session.childPid === "number" && isAlive(session.childPid)) {
    const ps = Bun.spawnSync(["ps", "-o", "command=", "-p", String(session.childPid)]);
    const command = ps.stdout.toString();
    if (cliEntries.some((entry) => command.includes(`${entry} dev ${root}`))) {
      killQuietly(session.childPid, "SIGTERM");
    }
  }
  removeSessionFiles(root);
}

/**
 * Stops the dev server and removes the session files however Studio ends: a signal (SIGINT,
 * SIGTERM, SIGHUP when the terminal closes), an uncaught error, or a plain exit.
 */
export function attachProcessCleanup(supervisor: Supervisor): void {
  let stopping = false;
  const graceful = (): void => {
    if (stopping) return;
    stopping = true;
    void supervisor.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, graceful);
  const crashed = (error: unknown): void => {
    console.error(error);
    supervisor.stopNow();
    process.exit(1);
  };
  process.on("uncaughtException", crashed);
  process.on("unhandledRejection", crashed);
  process.on("exit", () => supervisor.stopNow());
}

/**
 * `fast studio mcp [dir]`: MCP over stdio for Claude Code's --mcp-config. With a Studio running
 * for the app, each message is passed to its /mcp, so the tools see the supervised dev server;
 * without one, the tools run here and report that no dev server is supervised.
 */
export async function serveMcpStdio(o: {
  root: string;
  cliEntry: string;
  version: string;
}): Promise<void> {
  const local = createMcpHandler({
    tools: createStudioTools({
      root: o.root,
      cliEntry: o.cliEntry,
      devServer: () => null,
      lastError: () => null,
    }),
    version: o.version,
  });
  const remote = await findRunningStudio(o.root);
  const handle = async (raw: string): Promise<unknown> => {
    if (remote === null) return handleRaw(local, raw);
    const res = await fetch(`${remote.base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${remote.token}`, "content-type": "application/json" },
      body: raw,
    });
    if (res.status === 202) return null;
    return (await res.json()) as unknown;
  };

  const decoder = new TextDecoder();
  let buffered = "";
  let queue = Promise.resolve();
  const answer = (line: string): void => {
    if (line.trim() === "") return;
    queue = queue.then(async () => {
      const reply = await handle(line);
      if (reply !== null) process.stdout.write(`${JSON.stringify(reply)}\n`);
    });
  };
  for await (const chunk of Bun.stdin.stream()) {
    buffered += decoder.decode(chunk, { stream: true });
    let newline = buffered.indexOf("\n");
    while (newline !== -1) {
      answer(buffered.slice(0, newline));
      buffered = buffered.slice(newline + 1);
      newline = buffered.indexOf("\n");
    }
  }
  answer(buffered);
  await queue;
}

async function findRunningStudio(root: string): Promise<{ base: string; token: string } | null> {
  const file = Bun.file(sessionFile(root));
  if (!(await file.exists())) return null;
  try {
    const session = (await file.json()) as { port: number; token: string; host: string };
    // Dial the address Studio bound, and only a loopback one: the token never leaves the machine.
    if (!["127.0.0.1", "::1"].includes(session.host)) return null;
    const base = `http://${urlHost(session.host)}:${session.port}`;
    const res = await fetch(`${base}/api/status`, {
      headers: { authorization: `Bearer ${session.token}` },
      signal: AbortSignal.timeout(1_000),
    });
    return res.ok ? { base, token: session.token } : null;
  } catch {
    return null;
  }
}
