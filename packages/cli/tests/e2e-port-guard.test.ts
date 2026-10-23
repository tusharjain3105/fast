import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { resolve } from "node:path";

import { busyPortMessage, isPortBusy, requireFreePort } from "../../../tests/e2e/e2e-port-guard";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");

const listeners: Bun.TCPSocketListener<undefined>[] = [];

afterEach(() => {
  for (const listener of listeners.splice(0)) listener.stop(true);
});

function occupyPort(): number {
  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {}, open() {} },
  });
  listeners.push(listener);
  return listener.port;
}

function freePort(): number {
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const port = listener.port;
  listener.stop(true);
  return port;
}

// ---------------------------------------------------------------------------
// Task 2: busy port check
// ---------------------------------------------------------------------------

describe("isPortBusy(): detection", () => {
  it("a port with a listener is busy", () => {
    expect(isPortBusy(occupyPort())).toBe(true);
  });

  it("a port nobody listens on is free", () => {
    expect(isPortBusy(freePort())).toBe(false);
  });
});

describe("busyPortMessage(): wording", () => {
  it("one line naming the port, the config and the checkout", () => {
    const message = busyPortMessage(3107, "playwright.config.ts", "/work/fast-main");
    expect(message.includes("\n")).toBe(false);
    expect(message).toContain("3107");
    expect(message).toContain("playwright.config.ts");
    expect(message).toContain("/work/fast-main");
  });
});

describe("requireFreePort(): skips", () => {
  const savedArgv = process.argv;
  let savedReuse: string | undefined;
  let savedWorker: string | undefined;

  beforeEach(() => {
    savedReuse = process.env.FAST_E2E_REUSE;
    savedWorker = process.env.TEST_WORKER_INDEX;
    delete process.env.FAST_E2E_REUSE;
    delete process.env.TEST_WORKER_INDEX;
  });

  afterEach(() => {
    process.argv = savedArgv;
    restoreEnv("FAST_E2E_REUSE", savedReuse);
    restoreEnv("TEST_WORKER_INDEX", savedWorker);
  });

  // A busy port would call process.exit(1) and kill the test run, so reaching
  // the assertion proves the guard stepped aside.
  it("FAST_E2E_REUSE=1: does not exit on a busy port", () => {
    process.env.FAST_E2E_REUSE = "1";
    requireFreePort(occupyPort(), "playwright.config.ts");
    expect(true).toBe(true);
  });

  it("a Playwright worker: does not exit on a busy port", () => {
    process.env.TEST_WORKER_INDEX = "0";
    requireFreePort(occupyPort(), "playwright.config.ts");
    expect(true).toBe(true);
  });

  it("--list: does not exit on a busy port", () => {
    process.argv = [...savedArgv, "--list"];
    requireFreePort(occupyPort(), "playwright.config.ts");
    expect(true).toBe(true);
  });
});

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

interface PlaywrightRun {
  code: number;
  output: string;
}

async function runPlaywright(
  config: string,
  baseline: number,
  port: number,
  args: string[],
): Promise<PlaywrightRun> {
  const proc = Bun.spawn(["node_modules/.bin/playwright", "test", "--config", config, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, FAST_E2E_PORT_OFFSET: String(port - baseline), CI: "" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, output: `${out}${err}` };
}

describe("playwright config: busy port", () => {
  it.each([
    ["playwright.config.ts", 3100, "switch-on"],
    ["playwright.start.config.ts", 3101, "loader"],
  ])(
    "%s: fails with the one line and runs no spec",
    async (config, baseline, filter) => {
      const port = occupyPort();
      const { code, output } = await runPlaywright(config, baseline, port, [filter]);
      expect(code).not.toBe(0);
      expect(output).toContain(busyPortMessage(port, config, REPO_ROOT));
      expect(output).not.toMatch(/Running \d+ test/);
      expect(output.trim().split("\n")).toHaveLength(1);
    },
    30_000,
  );
});
