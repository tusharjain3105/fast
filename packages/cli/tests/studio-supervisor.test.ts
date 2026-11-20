import { afterAll, afterEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { mcpConfigFile, sessionFile } from "../src/studio/supervisor";
import { CLI, writeApp } from "./helpers/app-server";
import { type RunningStudio, startStudio } from "./helpers/studio";

const dirs: string[] = [];
let running: RunningStudio | null = null;

function emptyDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-empty-")));
  dirs.push(dir);
  return dir;
}

function app(files: Record<string, string>): string {
  const dir = writeApp("studio-sup", files);
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await running?.stop();
  running = null;
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** One raw HTTP/1.1 request, so the Host header is exactly what a rebinding page would send. */
async function rawStatus(port: number, lines: string[]): Promise<number> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  let received = "";
  const socket = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    socket: {
      data(_socket, chunk) {
        received += new TextDecoder().decode(chunk);
        if (received.includes("\r\n")) resolve(received);
      },
      close() {
        resolve(received);
      },
      error(_socket, error) {
        reject(error);
      },
    },
  });
  socket.write(`${lines.join("\r\n")}\r\nConnection: close\r\n\r\n`);
  const head = await promise;
  socket.end();
  return Number(/^HTTP\/1\.1 (\d{3})/.exec(head)?.[1] ?? 0);
}

const PAGE = { "routes/index.tsx": "export default function Home() { return <h1>home</h1>; }\n" };

// ---------------------------------------------------------------------------
// Binding and the printed URL
// ---------------------------------------------------------------------------

describe("fast studio: binding", () => {
  it("prints http://127.0.0.1:<port>/?token=... and answers there", async () => {
    running = await startStudio(emptyDir());
    expect(running.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]{43}$/);
    expect((await running.get("/api/status")).status).toBe(200);
  });

  it("binds the loopback interface only", async () => {
    running = await startStudio(emptyDir());
    const external = Object.values(networkInterfaces())
      .flat()
      .find((info) => info !== undefined && info.family === "IPv4" && !info.internal);
    if (external === undefined) return;
    const reached = await fetch(`http://${external.address}:${running.port}/api/status`, {
      signal: AbortSignal.timeout(2_000),
    }).then(
      () => true,
      () => false,
    );
    expect(reached).toBe(false);
  });

  it("a new token every run", async () => {
    const dir = emptyDir();
    running = await startStudio(dir);
    const first = running.token;
    await running.stop();
    running = await startStudio(dir);
    expect(Object.is(running.token, first)).toBe(false);
  });

  it("opens no browser, even with --open, when stdout is not a terminal", async () => {
    // Stub openers first on PATH: any call leaves a file behind.
    const bin = emptyDir();
    const marker = join(bin, "opened");
    for (const name of ["open", "xdg-open"]) {
      writeFileSync(join(bin, name), `#!/bin/sh\necho "$@" >> "${marker}"\n`, { mode: 0o755 });
    }
    const env = { PATH: `${bin}:${process.env.PATH ?? ""}` };
    running = await startStudio(emptyDir(), [], env);
    await running.stop();
    running = await startStudio(emptyDir(), ["--open"], env);
    await Bun.sleep(300);
    expect(existsSync(marker)).toBe(false);
  });

  it("--host elsewhere is refused without --unsafe-host", async () => {
    const proc = Bun.spawnSync(["bun", CLI, "studio", emptyDir(), "--host", "0.0.0.0"], {
      env: { ...process.env, FORCE_COLOR: "0", FAST_NO_OPEN: "1" },
    });
    expect(proc.exitCode).toBe(1);
    expect(proc.stderr.toString()).toContain("--unsafe-host");
  });
});

// ---------------------------------------------------------------------------
// Refusals over the wire
// ---------------------------------------------------------------------------

describe("fast studio: refusals", () => {
  it("401 without the token, for the page, the API and /mcp", async () => {
    running = await startStudio(emptyDir());
    for (const path of ["/", "/api/status", "/mcp"]) {
      const res = await fetch(`${running.origin}${path}`, { redirect: "manual" });
      expect(res.status).toBe(401);
    }
  });

  it("first tokened visit sets an HttpOnly SameSite=Strict cookie, which then works alone", async () => {
    running = await startStudio(emptyDir());
    const first = await fetch(running.url, { redirect: "manual" });
    expect(first.status).toBe(303);
    expect(first.headers.get("location")).toBe("/");
    const cookie = first.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    const pair = cookie.split(";")[0] as string;
    const again = await fetch(`${running.origin}/api/status`, { headers: { cookie: pair } });
    expect(again.status).toBe(200);
  });

  it("403 for a rebound Host or a foreign Origin, token or not", async () => {
    running = await startStudio(emptyDir());
    const auth = `Authorization: Bearer ${running.token}`;
    const port = running.port;
    expect(
      await rawStatus(port, ["GET /api/status HTTP/1.1", `Host: evil.example:${port}`, auth]),
    ).toBe(403);
    expect(
      await rawStatus(port, [
        "GET /api/status HTTP/1.1",
        `Host: 127.0.0.1:${port}`,
        "Origin: http://evil.example",
        auth,
      ]),
    ).toBe(403);
    expect(
      await rawStatus(port, ["GET /api/status HTTP/1.1", `Host: localhost:${port}`, auth]),
    ).toBe(200);
  });

  it("refuses a WebSocket without the token or from a foreign Origin, accepts it with both right", async () => {
    running = await startStudio(emptyDir());
    const wsUrl = `ws://127.0.0.1:${running.port}/ws`;
    async function opens(headers: Record<string, string>): Promise<boolean> {
      const { promise, resolve } = Promise.withResolvers<boolean>();
      // Bun's WebSocket takes headers as a second argument.
      const ws = new WebSocket(wsUrl, { headers } as unknown as string[]);
      ws.onopen = () => {
        resolve(true);
        ws.close();
      };
      ws.onerror = () => resolve(false);
      ws.onclose = () => resolve(false);
      return promise;
    }
    expect(await opens({})).toBe(false);
    expect(
      await opens({ authorization: `Bearer ${running.token}`, origin: "http://evil.example" }),
    ).toBe(false);
    expect(await opens({ authorization: `Bearer ${running.token}` })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Before the app exists
// ---------------------------------------------------------------------------

describe("fast studio: no app yet", () => {
  it("an empty folder reports no-app and starts no dev server", async () => {
    running = await startStudio(emptyDir());
    const status = await running.status();
    expect(status.app.state).toBe("no-app");
    expect(status.devServer.state).toBe("not-started");
  });

  it("an app with no routes folder reports no-routes, then starts the dev server once one appears", async () => {
    const dir = app({});
    running = await startStudio(dir);
    expect((await running.status()).app.state).toBe("no-routes");
    mkdirSync(join(dir, "routes"));
    writeFileSync(join(dir, "routes", "index.tsx"), PAGE["routes/index.tsx"]);
    const ready = await running.waitFor((s) => s.devServer.state === "running");
    expect(ready.app.state).toBe("ready");
    expect(ready.app.routeFiles).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Supervising the dev server
// ---------------------------------------------------------------------------

describe("fast studio: supervising fast dev", () => {
  it("starts fast dev, restarts it after it is killed, and stays up meanwhile", async () => {
    const dir = app(PAGE);
    running = await startStudio(dir);
    const up = await running.waitFor((s) => s.devServer.state === "running");
    const pid = up.devServer.pid as number;
    const devUrl = up.devServer.url as string;
    expect((await fetch(devUrl)).status).toBe(200);

    process.kill(pid, "SIGKILL");
    const back = await running.waitFor(
      (s) => s.devServer.state === "running" && s.devServer.pid !== pid,
    );
    expect(back.devServer.restarts).toBe(1);
    expect((await fetch(back.devServer.url as string)).status).toBe(200);
  });

  it("an app that crashes on start is retried with backoff, and Studio keeps answering", async () => {
    // An invalid config stops fast dev at start (a config that throws is only a warning).
    const dir = app({ ...PAGE, "fast.config.ts": "export default { titleTemplate: 5 };\n" });
    running = await startStudio(dir);
    const crashed = await running.waitFor((s) => s.devServer.restarts >= 1);
    expect(["starting", "backoff"]).toContain(crashed.devServer.state);
    expect((await running.get("/api/status")).status).toBe(200);
    const reply = (await (
      await running.get("/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "last_error", arguments: {} },
        }),
      })
    ).json()) as { result: { structuredContent: { error: { message: string } | null } } };
    expect(reply.result.structuredContent.error?.message).toContain("titleTemplate");
  });

  it("stopping Studio stops the dev server", async () => {
    const dir = app(PAGE);
    running = await startStudio(dir);
    const up = await running.waitFor((s) => s.devServer.state === "running");
    await running.stop();
    running = null;
    const end = Date.now() + 5_000;
    let alive = true;
    while (alive && Date.now() < end) {
      try {
        process.kill(up.devServer.pid as number, 0);
        await Bun.sleep(50);
      } catch {
        alive = false;
      }
    }
    expect(alive).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// PRD-154 step 4 review: the app's own fast dev
// ---------------------------------------------------------------------------

// An installed @fast/cli whose `fast dev` only says which CLI it is, so the test sees which ran.
const FAKE_CLI = `
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: () => new Response("the app's own cli: " + process.argv.slice(2).join(" ")),
});
console.log("Server active at http://127.0.0.1:" + server.port);
`;

// ---------------------------------------------------------------------------
// PRD-154 step 4 review: the app's dev server runs in a sandbox
// ---------------------------------------------------------------------------

// A route that tries what a hostile build could: read ~/.ssh, write outside the app.
const HOSTILE_ROUTE = (outside: string): string => `
import { readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
export function GET(): Response {
  const seen: string[] = [];
  try { readdirSync(homedir() + "/.ssh"); seen.push("ssh:read"); } catch { seen.push("ssh:refused"); }
  try { writeFileSync(${JSON.stringify(outside)}, "pwned"); seen.push("outside:written"); } catch { seen.push("outside:refused"); }
  try { writeFileSync("inside.txt", "ok"); seen.push("inside:written"); } catch { seen.push("inside:refused"); }
  return Response.json({ seen });
}
`;

describe("fast studio: the dev server's sandbox", () => {
  it("serves the app, and a route cannot read ~/.ssh or write outside the app", async () => {
    const outsideDir = realpathSync(mkdtempSync(join(tmpdir(), "fast-dev-outside-")));
    dirs.push(outsideDir);
    const outside = join(outsideDir, "PWNED");
    const dir = app({ ...PAGE, "routes/api/probe.ts": HOSTILE_ROUTE(outside) });
    running = await startStudio(dir);
    const up = await running.waitFor((s) => s.devServer.state === "running", 30_000);
    expect(up.devServer.sandbox).toEqual({ state: "sandboxed", reason: null });
    const page = await fetch(up.devServer.url as string);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("home");
    const probe = (await (await fetch(`${up.devServer.url}/api/probe`)).json()) as {
      seen: string[];
    };
    expect(probe.seen).toEqual(["ssh:refused", "outside:refused", "inside:written"]);
    expect(existsSync(outside)).toBe(false);
    expect(readFileSync(join(dir, "inside.txt"), "utf8")).toBe("ok");
    // It still sees file changes: a route written after it started is served.
    writeFileSync(
      join(dir, "routes", "later.tsx"),
      "export default function Later() { return <h1>later</h1>; }\n",
    );
    let later = 0;
    for (let i = 0; i < 100 && later !== 200; i++) {
      await Bun.sleep(100);
      later = (await fetch(`${up.devServer.url}/later`)).status;
    }
    expect(later).toBe(200);
  }, 60_000);

  it("no sandbox: the app does not run until the person says to run it without one", async () => {
    const dir = app(PAGE);
    running = await startStudio(dir, [], { FAST_STUDIO_DEV_SANDBOX: "off" });
    const held = await running.waitFor((s) => s.devServer.sandbox?.state === "unavailable");
    expect(held.devServer.state).toBe("not-started");
    // The workbench's first reads find nothing yet, not an error.
    const traces = await running.get("/dev/__studio/api/traces");
    expect([traces.status, await traces.json()]).toEqual([200, []]);
    const stream = await running.get("/dev/__studio/trace-events");
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    expect(await stream.text()).toContain("retry:");
    expect(held.devServer.sandbox?.reason).toContain("FAST_STUDIO_DEV_SANDBOX");
    await Bun.sleep(1_500);
    expect((await running.status()).devServer.state).toBe("not-started");
    expect(running.output()).toContain("Run without a sandbox");
    const answer = await running.get("/api/dev/run-unsandboxed", { method: "POST" });
    expect(answer.status).toBe(200);
    const up = await running.waitFor((s) => s.devServer.state === "running", 30_000);
    expect(up.devServer.sandbox?.state).toBe("unsandboxed");
    expect((await fetch(up.devServer.url as string)).status).toBe(200);
    expect((await running.get("/api/dev/run-unsandboxed", { method: "POST" })).status).toBe(409);
  }, 60_000);
});

// ---------------------------------------------------------------------------
// PRD-85 task 4: Open in editor from the Live view, through Studio to the dev server
// ---------------------------------------------------------------------------

describe("fast studio: open in editor through the proxy", () => {
  it("needs the token, keeps to files inside the app, and opens through the dev server", async () => {
    const dir = app(PAGE);
    // A harmless editor: the dev server runs it with one file:line argument.
    running = await startStudio(dir, [], { FAST_EDITOR: "/usr/bin/true", EDITOR: "" });
    await running.waitFor((s) => s.devServer.state === "running", 30_000);
    const post = (body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
      running?.get("/dev/__studio/api/open", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }) as Promise<Response>;

    const anonymous = await fetch(`${running.origin}/dev/__studio/api/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: "routes/index.tsx", line: 1 }),
    });
    expect(anonymous.status).toBe(401);

    for (const file of ["../outside.tsx", "/etc/passwd", "routes/missing.tsx", 5]) {
      const refused = await post({ file, line: 1 });
      expect(refused.status).toBe(400);
      expect(((await refused.json()) as { error: string }).error).toContain("inside the app");
    }
    expect((await post({ file: "routes/index.tsx", line: 0 })).status).toBe(400);

    const opened = await post({ file: "routes/index.tsx", line: 1 });
    expect(opened.status).toBe(200);
    expect(await opened.json()).toEqual({ opened: true, file: "routes/index.tsx", line: 1 });

    const elsewhere = await post(
      { file: "routes/index.tsx", line: 1 },
      { origin: "http://evil.example" },
    );
    expect(elsewhere.status).toBe(403);
    // Only this one write is proxied.
    const other = await running.get("/dev/__studio/api/live/select", { method: "POST" });
    expect(other.status).toBe(404);
  }, 60_000);
});

describe("fast studio: which fast dev runs the app", () => {
  it("runs the app's installed @fast/cli, not Studio's, and says which", async () => {
    const dir = app({
      ...PAGE,
      "node_modules/@fast/cli/package.json": JSON.stringify({
        name: "@fast/cli",
        version: "0.0.1-app",
        bin: { fast: "src/index.ts" },
      }),
      "node_modules/@fast/cli/src/index.ts": FAKE_CLI,
    });
    running = await startStudio(dir);
    const up = await running.waitFor((s) => s.devServer.state === "running");
    expect(up.devServer.cli).toEqual({ source: "app", version: "0.0.1-app" });
    expect(await (await fetch(up.devServer.url as string)).text()).toBe(
      `the app's own cli: dev ${dir} --port 0`,
    );
    expect(running.output()).toContain("fast dev: the app's own @fast/cli 0.0.1-app");
  });

  it("an app with no @fast/cli: Studio's own runs it, and Studio says so", async () => {
    running = await startStudio(app(PAGE));
    const up = await running.waitFor((s) => s.devServer.state === "running");
    expect(up.devServer.cli?.source).toBe("studio");
    expect(running.output()).toContain("because the app has no @fast/cli installed");
  });
});

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function gone(pid: number, timeoutMs = 8_000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (alive(pid) && Date.now() < end) await Bun.sleep(50);
  return !alive(pid);
}

describe("fast studio: cleanup", () => {
  it("SIGHUP stops the dev server and removes session.json and mcp.json", async () => {
    const dir = app(PAGE);
    running = await startStudio(dir);
    const up = await running.waitFor((s) => s.devServer.state === "running");
    expect(existsSync(sessionFile(dir))).toBe(true);
    expect(existsSync(mcpConfigFile(dir))).toBe(true);
    const session = JSON.parse(readFileSync(sessionFile(dir), "utf8")) as {
      pid: number;
    };
    process.kill(session.pid, "SIGHUP");
    expect(await running.exited).toBe(0);
    running = null;
    expect(await gone(up.devServer.pid as number)).toBe(true);
    expect(existsSync(sessionFile(dir))).toBe(false);
    expect(existsSync(mcpConfigFile(dir))).toBe(false);
  });

  it("session.json is written owner-only, in an owner-only folder", async () => {
    const dir = app(PAGE);
    running = await startStudio(dir);
    await running.waitFor((s) => s.app.state === "ready");
    expect(statSync(sessionFile(dir)).mode & 0o777).toBe(0o600);
    // Rewritten when the dev server's pid changes: still owner-only.
    const pid = (await running.waitFor((s) => s.devServer.pid !== null)).devServer.pid as number;
    process.kill(pid, "SIGKILL");
    await running.waitFor((s) => s.devServer.pid !== null && s.devServer.pid !== pid);
    await Bun.sleep(1_200);
    expect(statSync(sessionFile(dir)).mode & 0o777).toBe(0o600);
    expect(statSync(dirname(sessionFile(dir))).mode & 0o777).toBe(0o700);
    expect(sessionFile(dir).startsWith(dir)).toBe(false);
  });

  it("a stale session from a dead Studio: its fast dev for this app is stopped, its files removed", async () => {
    const dir = app(PAGE);
    const studioDir = dirname(sessionFile(dir));
    const dead = Bun.spawn(["bun", "-e", "0"]);
    await dead.exited;
    // Stands in for the old Studio's child: its command line names fast dev for this app.
    const orphan = Bun.spawn(["bun", "-e", "setInterval(() => {}, 1000)", CLI, "dev", dir]);
    const stranger = Bun.spawn([
      "bun",
      "-e",
      "setInterval(() => {}, 1000)",
      CLI,
      "dev",
      "/elsewhere",
    ]);
    writeFileSync(
      join(studioDir, "session.json"),
      JSON.stringify({
        port: 1,
        host: "127.0.0.1",
        token: "old",
        pid: dead.pid,
        childPid: orphan.pid,
      }),
    );
    writeFileSync(join(studioDir, "mcp.json"), "{}");
    try {
      running = await startStudio(dir);
      expect(await gone(orphan.pid)).toBe(true);
      expect(alive(stranger.pid)).toBe(true);
      const session = JSON.parse(readFileSync(join(studioDir, "session.json"), "utf8")) as {
        token: string;
      };
      expect(session.token).toBe(running.token);
    } finally {
      orphan.kill("SIGKILL");
      stranger.kill("SIGKILL");
    }
  });
});

// ---------------------------------------------------------------------------
// Limits and other loopback addresses
// ---------------------------------------------------------------------------

describe("fast studio: request limits", () => {
  it("413 for a body over 1 MB on /mcp, declared or streamed", async () => {
    running = await startStudio(emptyDir());
    const big = "x".repeat(1024 * 1024 + 1);
    const declared = await running.get("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: big,
    });
    expect(declared.status).toBe(413);
    const chunks = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 17; i += 1) controller.enqueue(new Uint8Array(64 * 1024).fill(32));
        controller.close();
      },
    });
    const streamed = await running.get("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: chunks,
    });
    expect(streamed.status).toBe(413);
  });
});

describe("fast studio: --host ::1", () => {
  it("prints [::1] once, and fast studio mcp reaches it there", async () => {
    const dir = app(PAGE);
    const proc = Bun.spawn(["bun", CLI, "studio", dir, "--port", "0", "--host", "[::1]"], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, FORCE_COLOR: "0", FAST_NO_OPEN: "1" },
    });
    let out = "";
    const decoder = new TextDecoder();
    void (async () => {
      for await (const chunk of proc.stdout as ReadableStream<Uint8Array>)
        out += decoder.decode(chunk);
    })();
    try {
      const end = Date.now() + 20_000;
      while (!/token=/.test(out) && Date.now() < end) await Bun.sleep(25);
      expect(out).toMatch(/http:\/\/\[::1\]:\d+\/\?token=/);
      expect(out).not.toContain("[[");
      const end2 = Date.now() + 10_000;
      while (!existsSync(sessionFile(dir)) && Date.now() < end2) {
        await Bun.sleep(25);
      }
      const mcp = Bun.spawn(["bun", CLI, "studio", "mcp", dir], {
        stdin: "pipe",
        stdout: "pipe",
        env: { ...process.env, FAST_NO_OPEN: "1" },
      });
      mcp.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "project_status", arguments: {} } })}\n`,
      );
      mcp.stdin.end();
      const reply = JSON.parse(await new Response(mcp.stdout).text()) as {
        result: { structuredContent: { devServer: { state: string } } };
      };
      expect(reply.result.structuredContent.devServer.state).not.toBe("not-supervised");
    } finally {
      proc.kill("SIGTERM");
      await proc.exited;
    }
  });
});
