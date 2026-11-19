import { afterEach, describe, expect, it } from "bun:test";

import { _isDev } from "../../src/reactivity/env";

// _isDev(): read at call time on the server; a client build replaces the read
// with a constant (packages/cli/tests/client-define.test.ts).

const savedProcess = globalThis.process;
const savedNodeEnv = process.env.NODE_ENV;

afterEach(() => {
  globalThis.process = savedProcess;
  process.env.NODE_ENV = savedNodeEnv;
});

describe("_isDev(): the environment", () => {
  it("server: production when NODE_ENV is production, read at call time", () => {
    process.env.NODE_ENV = "production";
    expect(_isDev()).toBe(false);
    process.env.NODE_ENV = "development";
    expect(_isDev()).toBe(true);
  });

  it("server: anything but production is dev", () => {
    process.env.NODE_ENV = "test";
    expect(_isDev()).toBe(true);
  });

  it("no process at all and no build that defined it: dev, without throwing", () => {
    // oxlint-disable-next-line typescript/no-explicit-any -- a browser-shaped global with no process
    (globalThis as any).process = undefined;
    expect(_isDev()).toBe(true);
  });
});
