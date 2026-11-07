import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readAppStatus } from "../src/studio/app-state";
import { resolveBindHost, shouldOpenBrowser } from "../src/studio/bind";
import { createDevChild, type DevChildStatus } from "../src/studio/dev-child";
import { findLastError } from "../src/studio/last-error";

const dirs: string[] = [];
function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-studio-unit-")));
  dirs.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

async function until(check: () => boolean, timeoutMs = 5_000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await Bun.sleep(10);
  }
}

// ---------------------------------------------------------------------------
// The dev server child
// ---------------------------------------------------------------------------

describe("createDevChild(): supervision", () => {
  it("reads the dev server's URL from its output and reports running", async () => {
    const child = createDevChild({
      root: tempDir(),
      command: [
        process.execPath,
        "-e",
        "console.log('🌍 Server active at http://localhost:45678'); setInterval(() => {}, 1000);",
      ],
    });
    child.start();
    await until(() => child.status().state === "running");
    expect(child.status().url).toBe("http://127.0.0.1:45678");
    await child.stop();
    expect(child.status().state).toBe("stopped");
  });

  it("restarts a crashing child with growing delays, and stop() ends the loop", async () => {
    const seen: DevChildStatus[] = [];
    const child = createDevChild({
      root: tempDir(),
      command: [process.execPath, "-e", "console.error('boom'); process.exit(3);"],
      backoff: { baseMs: 20, maxMs: 200, stableMs: 10_000 },
      onChange: (status) => seen.push(status),
    });
    child.start();
    await until(() => child.status().restarts >= 3);
    await child.stop();
    const backoffs = seen.filter((s) => s.state === "backoff");
    expect(backoffs.slice(0, 3).map((s) => s.backoffMs)).toEqual([20, 40, 80]);
    expect(backoffs[0]?.lastExit?.code).toBe(3);
    const restarts = child.status().restarts;
    await Bun.sleep(150);
    expect(child.status().restarts).toBe(restarts);
  });

  it("keeps the child's recent output for last_error", async () => {
    const child = createDevChild({
      root: tempDir(),
      command: [process.execPath, "-e", "console.error('first'); console.error('second');"],
      backoff: { baseMs: 10_000, maxMs: 10_000, stableMs: 10_000 },
    });
    child.start();
    await until(() => child.status().state === "backoff");
    await child.stop();
    expect(child.lines().map((line) => line.text)).toEqual(["first", "second"]);
  });
});

// ---------------------------------------------------------------------------
// The app's state
// ---------------------------------------------------------------------------

describe("readAppStatus(): app state", () => {
  it("no package.json: no-app", () => {
    expect(readAppStatus(tempDir()).state).toBe("no-app");
  });

  it("a package.json without routes/: no-routes", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "shop" }));
    expect(readAppStatus(dir)).toMatchObject({ state: "no-routes", name: "shop", routeFiles: 0 });
  });

  it("routes/ present: ready, counting route files and skipping .d.ts", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "shop" }));
    mkdirSync(join(dir, "routes", "users"), { recursive: true });
    writeFileSync(join(dir, "routes", "index.tsx"), "");
    writeFileSync(join(dir, "routes", "users", "[id].ts"), "");
    writeFileSync(join(dir, "routes", "types.d.ts"), "");
    expect(readAppStatus(dir)).toMatchObject({ state: "ready", routeFiles: 2 });
  });

  it("follows a literal routesDir in fast.config.ts", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "package.json"), "{}");
    writeFileSync(join(dir, "fast.config.ts"), 'export default { routesDir: "app/routes" };\n');
    mkdirSync(join(dir, "app", "routes"), { recursive: true });
    expect(readAppStatus(dir)).toMatchObject({ state: "ready", routesDir: "app/routes" });
  });
});

// ---------------------------------------------------------------------------
// The last error
// ---------------------------------------------------------------------------

describe("findLastError(): dev server output", () => {
  const root = "/work/shop";
  const at = 1_700_000_000_000;

  it("finds the most recent error with the app file and line it points at", () => {
    const lines = [
      "🌍 Server active at http://localhost:3000",
      "[route] Error handling /old: boom",
      "GET / 200",
      "3 | export default function Page() {",
      "4 |   throw new Error('nope');",
      "                ^",
      "error: nope",
      "      at Page (/work/shop/routes/index.tsx:4:9)",
      "      at render (/work/shop/node_modules/@fast/core/src/ssr.ts:10:3)",
    ].map((text) => ({ text, at }));
    expect(findLastError(lines, root)).toEqual({
      message: "error: nope",
      file: "routes/index.tsx",
      line: 4,
      column: 9,
      at,
      excerpt: lines.map((line) => line.text),
    });
  });

  it("an error with no file in the app: file and line are null", () => {
    const lines = [{ text: "✗ fast.config.ts: titleTemplate must contain %s", at }];
    expect(findLastError(lines, root)).toMatchObject({ file: null, line: null });
  });

  it("no error at all: null", () => {
    expect(findLastError([{ text: "GET / 200", at }], root)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// --host
// ---------------------------------------------------------------------------

describe("resolveBindHost(): --host and --unsafe-host", () => {
  it("defaults to 127.0.0.1", () => {
    expect(resolveBindHost({})).toEqual({ ok: true, host: "127.0.0.1", warning: null });
  });

  it("a bracketed IPv6 loopback is bound without its brackets", () => {
    expect(resolveBindHost({ host: "[::1]" })).toEqual({ ok: true, host: "::1", warning: null });
  });

  it("loopback names need no flag", () => {
    expect(resolveBindHost({ host: "localhost" })).toMatchObject({ ok: true, warning: null });
  });

  it("any other interface is refused without --unsafe-host", () => {
    const result = resolveBindHost({ host: "0.0.0.0" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("--unsafe-host");
  });

  it("with --unsafe-host it binds there and warns", () => {
    const result = resolveBindHost({ host: "0.0.0.0", unsafeHost: true });
    expect(result).toMatchObject({ ok: true, host: "0.0.0.0" });
    if (result.ok) expect(result.warning).toContain("0.0.0.0");
  });
});

// ---------------------------------------------------------------------------
// Opening a browser
// ---------------------------------------------------------------------------

describe("shouldOpenBrowser(): only on request, only on a terminal", () => {
  it("never without --open", () => {
    expect(shouldOpenBrowser({ open: false, isTTY: true, env: {} })).toBe(false);
  });

  it("never when stdout is not a terminal, in CI, or with FAST_NO_OPEN", () => {
    expect(shouldOpenBrowser({ open: true, isTTY: false, env: {} })).toBe(false);
    expect(shouldOpenBrowser({ open: true, isTTY: true, env: { CI: "true" } })).toBe(false);
    expect(shouldOpenBrowser({ open: true, isTTY: true, env: { FAST_NO_OPEN: "1" } })).toBe(false);
  });

  it("with --open on a terminal", () => {
    expect(shouldOpenBrowser({ open: true, isTTY: true, env: {} })).toBe(true);
  });
});
