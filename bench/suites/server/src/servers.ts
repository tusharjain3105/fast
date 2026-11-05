import { cpSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { Versioned } from "../../../harness/src/schema";
import { freePort } from "../../client/src/jfb";
import { PUBLIC_DIR } from "../apps/shared/page";

const appsDir = join(import.meta.dir, "..", "apps");
const repoRoot = join(import.meta.dir, "..", "..", "..", "..");
const fastCli = join(repoRoot, "packages", "cli", "src", "index.ts");

export interface ServerTarget {
  /** Unique per framework and runtime, e.g. express-node. */
  id: string;
  framework: Versioned;
  runtime: Versioned;
  cwd: string;
  command: (port: number) => string[];
  /** Install or build, once per suite run, before conformance. */
  prepare?: () => void;
  /**
   * The app with request id, CORS, logging, timing, session auth, body validation and an
   * error handler on every request: loaded with the session cookie, plus a /me route.
   */
  batteries?: boolean;
  /** Serves /ws-echo and /ws-broadcast; only these targets get the ws scenarios. */
  sockets?: boolean;
  /**
   * "full-stack": /ssr is checked for the rendered list inside the framework's own document
   * (FULL_STACK_PROFILE). Default "exact": every body byte for byte.
   */
  conformance?: "exact" | "full-stack";
  /** Added to the server's environment. */
  env?: Record<string, string>;
}

export interface RunningServer {
  url: string;
  stop: () => Promise<void>;
}

function nodeVersion(): string {
  const proc = Bun.spawnSync(["node", "--version"], { stderr: "ignore" });
  return proc.exitCode === 0 ? proc.stdout.toString().trim().replace(/^v/, "") : "unavailable";
}

function pinned(app: string, dependency: string): string {
  const manifest = JSON.parse(readFileSync(join(appsDir, app, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
  };
  const version = manifest.dependencies[dependency];
  if (version === undefined)
    throw new Error(`server: ${app}/package.json does not pin ${dependency}`);
  return version;
}

function run(command: string[], cwd: string, what: string, env: Record<string, string> = {}): void {
  const proc = Bun.spawnSync(command, {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(
      `server: ${what} failed:\n${(proc.stdout.toString() + proc.stderr.toString()).trim()}`,
    );
  }
}

/** Each competitor installs from its own lockfile, inside bench/ only. */
function installApp(app: string): () => void {
  return () => {
    const cwd = join(appsDir, app);
    if (existsSync(join(cwd, "node_modules"))) return;
    run(["bun", "install", "--frozen-lockfile"], cwd, `${app} install`);
  };
}

// No usage report to Vercel from the build or the server under test.
const NEXT_ENV = { NEXT_TELEMETRY_DISABLED: "1" };

/**
 * A full-stack app: install, copy the shared static files into its own public/ (the
 * framework serves them from there), then its production build, on Node as deployed.
 */
function buildFullStackApp(
  app: string,
  build: string[],
  env: Record<string, string> = {},
): () => void {
  return () => {
    installApp(app)();
    const cwd = join(appsDir, app);
    cpSync(PUBLIC_DIR, join(cwd, "public"), { recursive: true });
    run(["node", ...build], cwd, `${app} build`, { ...env, NODE_ENV: "production" });
  };
}

function fastVersion(): string {
  const manifest = join(repoRoot, "packages", "core", "package.json");
  return (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version;
}

const bun: Versioned = { name: "bun", version: Bun.version };
const fastApp = join(appsDir, "fast");
const fastBatteriesApp = join(appsDir, "fast-batteries");

export const SERVER_TARGETS: ServerTarget[] = [
  {
    id: "fast",
    framework: { name: "fast", version: fastVersion() },
    runtime: bun,
    cwd: repoRoot,
    // A production build of the current source, served by `fast start` as users run it.
    prepare: () => run([process.execPath, fastCli, "build", fastApp], repoRoot, "fast build"),
    command: (port) => [process.execPath, fastCli, "start", fastApp, "--port", String(port)],
    sockets: true,
  },
  {
    id: "elysia",
    framework: { name: "elysia", version: pinned("elysia", "elysia") },
    runtime: bun,
    cwd: join(appsDir, "elysia"),
    prepare: installApp("elysia"),
    command: () => [process.execPath, "server.tsx"],
    sockets: true,
  },
  {
    id: "hono",
    framework: { name: "hono", version: pinned("hono", "hono") },
    runtime: bun,
    cwd: join(appsDir, "hono"),
    prepare: installApp("hono"),
    command: () => [process.execPath, "server.tsx"],
  },
  {
    id: "express-node",
    framework: { name: "express", version: pinned("express", "express") },
    runtime: { name: "node", version: nodeVersion() },
    cwd: join(appsDir, "express"),
    prepare: installApp("express"),
    // Node 24 strips the types itself; no build step, as on Bun.
    command: () => ["node", "server.ts"],
  },
  {
    id: "express-bun",
    framework: { name: "express", version: pinned("express", "express") },
    runtime: bun,
    cwd: join(appsDir, "express"),
    prepare: installApp("express"),
    command: () => [process.execPath, "server.ts"],
  },
  {
    id: "nextjs",
    framework: { name: "nextjs", version: pinned("nextjs", "next") },
    runtime: { name: "node", version: nodeVersion() },
    cwd: join(appsDir, "nextjs"),
    conformance: "full-stack",
    env: NEXT_ENV,
    prepare: buildFullStackApp("nextjs", ["node_modules/next/dist/bin/next", "build"], NEXT_ENV),
    command: (port) => ["node", "node_modules/next/dist/bin/next", "start", "--port", String(port)],
  },
  {
    id: "solid-start",
    framework: { name: "solid-start", version: pinned("solid-start", "@solidjs/start") },
    runtime: { name: "node", version: nodeVersion() },
    cwd: join(appsDir, "solid-start"),
    conformance: "full-stack",
    prepare: buildFullStackApp("solid-start", ["node_modules/vite/bin/vite.js", "build"]),
    // Nitro's node-server output; it reads PORT.
    command: () => ["node", ".output/server/index.mjs"],
  },
  {
    id: "fast-batteries",
    framework: { name: "fast", version: fastVersion() },
    runtime: bun,
    cwd: repoRoot,
    batteries: true,
    prepare: () =>
      run([process.execPath, fastCli, "build", fastBatteriesApp], repoRoot, "fast build"),
    command: (port) => [
      process.execPath,
      fastCli,
      "start",
      fastBatteriesApp,
      "--port",
      String(port),
    ],
  },
  {
    id: "elysia-batteries",
    framework: { name: "elysia", version: pinned("elysia-batteries", "elysia") },
    runtime: bun,
    cwd: join(appsDir, "elysia-batteries"),
    batteries: true,
    prepare: installApp("elysia-batteries"),
    command: () => [process.execPath, "server.tsx"],
  },
  {
    id: "hono-batteries",
    framework: { name: "hono", version: pinned("hono-batteries", "hono") },
    runtime: bun,
    cwd: join(appsDir, "hono-batteries"),
    batteries: true,
    prepare: installApp("hono-batteries"),
    command: () => [process.execPath, "server.tsx"],
  },
  {
    // Bun only: the shared log sink is a Bun FileSink.
    id: "express-batteries",
    framework: { name: "express", version: pinned("express-batteries", "express") },
    runtime: bun,
    cwd: join(appsDir, "express-batteries"),
    batteries: true,
    prepare: installApp("express-batteries"),
    command: () => [process.execPath, "server.ts"],
  },
];

export function prepareTarget(target: ServerTarget): void {
  target.prepare?.();
}

async function waitUntilListening(
  url: string,
  exited: () => boolean,
  stderr: () => string,
): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (exited()) throw new Error(`server exited before listening:\n${stderr()}`);
    try {
      if ((await fetch(`${url}/plaintext`)).status < 500) return;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(100);
  }
  throw new Error(`server did not answer ${url} within 20s:\n${stderr()}`);
}

const running = new Set<Bun.Subprocess>();
let signalsHooked = false;

// A run stopped with Ctrl-C or SIGTERM skips every teardown; without this the
// server under test outlives it and loads the machine for the next run.
function stopOnSignals(): void {
  if (signalsHooked) return;
  signalsHooked = true;
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const) {
    process.once(signal, () => {
      for (const child of running) child.kill();
      process.exit(code);
    });
  }
}

/** Starts one server on a free port; nothing else from this suite is running. */
export async function startServer(target: ServerTarget): Promise<RunningServer> {
  const port = await freePort();
  const child = Bun.spawn(target.command(port), {
    cwd: target.cwd,
    env: { ...process.env, ...target.env, PORT: String(port), NODE_ENV: "production" },
    // `fast start` prints a line per page request; under load an unread pipe would stall it.
    stdout: "ignore",
    stderr: "pipe",
  });
  stopOnSignals();
  running.add(child);
  let stderr = "";
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) stderr = (stderr + decoder.decode(chunk)).slice(-4000);
  })();
  const url = `http://127.0.0.1:${port}`;
  const stop = async (): Promise<void> => {
    child.kill();
    await child.exited;
    running.delete(child);
  };
  try {
    await waitUntilListening(
      url,
      () => child.exitCode !== null,
      () => stderr,
    );
  } catch (error) {
    await stop();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`${target.id}: ${reason}`);
  }
  return { url, stop };
}
