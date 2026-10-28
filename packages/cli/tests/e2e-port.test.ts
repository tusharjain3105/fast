import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { e2ePort, e2eReuse } from "../../../tests/e2e/e2e-port";

const BASES = [3100, 3101, 3396, 3398];

let savedOffset: string | undefined;
let savedReuse: string | undefined;

beforeEach(() => {
  savedOffset = process.env.FAST_E2E_PORT_OFFSET;
  savedReuse = process.env.FAST_E2E_REUSE;
  delete process.env.FAST_E2E_PORT_OFFSET;
  delete process.env.FAST_E2E_REUSE;
});

afterEach(() => {
  restore("FAST_E2E_PORT_OFFSET", savedOffset);
  restore("FAST_E2E_REUSE", savedReuse);
});

function restore(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

// ---------------------------------------------------------------------------
// Task 1: e2ePort
// ---------------------------------------------------------------------------

describe("e2ePort(): stable per checkout", () => {
  it("same path: same port on every call", () => {
    expect(e2ePort(3100, "/work/fast-main")).toBe(e2ePort(3100, "/work/fast-main"));
  });

  it("default path: stable and not below the base", () => {
    expect(e2ePort(3100)).toBe(e2ePort(3100));
    expect(e2ePort(3100)).toBeGreaterThanOrEqual(3100);
  });

  it("different paths: different ports for at least some pairs", () => {
    const ports = new Set(
      ["/a/fast", "/a/fast-main", "/a/fast-prd138", "/b/fast", "/c/x"].map((p) => e2ePort(3100, p)),
    );
    expect(ports.size).toBeGreaterThan(1);
  });

  it("two typical checkouts land on different ports", () => {
    const main = e2ePort(3100, "/Users/tequity/projects/personal/fast/fast-main");
    const wt = e2ePort(3100, "/Users/tequity/projects/personal/fast/fast-prd138");
    expect(main).not.toBe(wt);
  });
});

describe("e2ePort(): range", () => {
  it("stays within base..base+196 for every base", () => {
    for (let i = 0; i < 500; i++) {
      for (const base of BASES) {
        const port = e2ePort(base, `/checkout/${i}`);
        expect(port).toBeGreaterThanOrEqual(base);
        expect(port).toBeLessThanOrEqual(base + 196);
      }
    }
  });

  it("distinct bases never share a port for any checkout path", () => {
    for (let i = 0; i < 2000; i++) {
      const ports = BASES.map((base) => e2ePort(base, `/checkout/${i}`));
      expect(new Set(ports).size).toBe(BASES.length);
    }
  });

  it("distinct bases never overlap across different checkouts either", () => {
    const seen = new Map<number, number>();
    for (let i = 0; i < 300; i++) {
      for (const base of BASES) {
        const port = e2ePort(base, `/checkout/${i}`);
        const owner = seen.get(port);
        expect(owner === undefined || owner === base).toBe(true);
        seen.set(port, base);
      }
    }
  });
});

describe("e2ePort(): FAST_E2E_PORT_OFFSET", () => {
  it("override: returns base plus offset regardless of path", () => {
    process.env.FAST_E2E_PORT_OFFSET = "7";
    expect(e2ePort(3100, "/a")).toBe(3107);
    expect(e2ePort(3100, "/b")).toBe(3107);
  });

  it("offset 0: restores the base port", () => {
    process.env.FAST_E2E_PORT_OFFSET = "0";
    for (const base of BASES) expect(e2ePort(base, "/any")).toBe(base);
  });

  it("override is not limited to the hash range", () => {
    process.env.FAST_E2E_PORT_OFFSET = "1000";
    expect(e2ePort(3100, "/a")).toBe(4100);
  });

  it("empty value: treated as unset", () => {
    process.env.FAST_E2E_PORT_OFFSET = "";
    expect(e2ePort(3100, "/a")).toBe(e2ePort(3100, "/a"));
    expect(e2ePort(3100, "/a")).toBeLessThanOrEqual(3296);
  });

  it("invalid: rejects non-integers, negatives and ports above 65535", () => {
    for (const bad of ["abc", "1.5", "-1", "1e2", "0x10", " 5", "62436"]) {
      process.env.FAST_E2E_PORT_OFFSET = bad;
      expect(() => e2ePort(3100, "/a")).toThrow(/FAST_E2E_PORT_OFFSET/);
    }
  });

  it("boundary: exactly 65535 is allowed", () => {
    process.env.FAST_E2E_PORT_OFFSET = "62435";
    expect(e2ePort(3100, "/a")).toBe(65535);
  });
});

// ---------------------------------------------------------------------------
// Task 1: e2eReuse
// ---------------------------------------------------------------------------

describe("e2eReuse()", () => {
  it("default: false", () => {
    expect(e2eReuse()).toBe(false);
  });

  it("FAST_E2E_REUSE=1: true", () => {
    process.env.FAST_E2E_REUSE = "1";
    expect(e2eReuse()).toBe(true);
  });

  it("only the exact string 1 turns it on", () => {
    for (const v of ["0", "true", "yes", "", "11", " 1"]) {
      process.env.FAST_E2E_REUSE = v;
      expect(e2eReuse()).toBe(false);
    }
  });
});
