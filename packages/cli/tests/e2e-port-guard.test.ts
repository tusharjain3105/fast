import { afterEach, describe, expect, it } from "bun:test";
import { resolve } from "node:path";

import { busyPortMessage, isPortBusy } from "../../../tests/e2e/e2e-port-guard";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const BASE_PORT = 3100;

type Listener = ReturnType<typeof Bun.listen>;
const listeners: Listener[] = [];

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

describe("playwright config: busy port", () => {
  it("fails with the one line and runs no spec", async () => {
    const port = occupyPort();
    const proc = Bun.spawn(
      ["node_modules/.bin/playwright", "test", "--config", "playwright.config.ts", "switch-on"],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, FAST_E2E_PORT_OFFSET: String(port - BASE_PORT), CI: "" },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const output = `${out}${err}`;
    expect(code).not.toBe(0);
    expect(output).toContain(busyPortMessage(port, "playwright.config.ts", REPO_ROOT));
    expect(output).not.toMatch(/Running \d+ test/);
    expect(output.trim().split("\n")).toHaveLength(1);
  }, 30_000);
});
