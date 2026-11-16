import { afterEach, describe, expect, it } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { codeSeverities, patchRoot } from "../../src/autopatch/launch";
import { fastHealth, isLoopbackAddress } from "../../src/autopatch/worker";

let dir = "";

afterEach(() => {
  if (dir === "") return;
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
  dir = "";
});

// ---------------------------------------------------------------------------
// Task 3: when a supervisor runs, and what /__fast/health says
// ---------------------------------------------------------------------------

describe("codeSeverities(): only code: true swaps", () => {
  it("the default and shields-only settings swap nothing", () => {
    expect([...codeSeverities(undefined)]).toEqual([]);
    expect([...codeSeverities({ autoPatch: { critical: true, high: true } })]).toEqual([]);
    expect([...codeSeverities({ autoPatch: false })]).toEqual([]);
  });

  it("code: true swaps the enabled severities; true swaps all", () => {
    expect([...codeSeverities({ autoPatch: { high: true, code: true } })]).toEqual([
      "critical",
      "high",
    ]);
    expect([...codeSeverities({ autoPatch: true })]).toEqual(["critical", "high", "medium", "low"]);
  });
});

describe("patchRoot(): where patches are kept", () => {
  it(".fast/patches by default, FAST_PATCH_DIR when set, a temp folder when neither is writable", () => {
    dir = mkdtempSync(join(tmpdir(), "fast-patch-root-"));
    expect(patchRoot(dir, {})).toBe(join(dir, ".fast", "patches"));
    expect(patchRoot(dir, { FAST_PATCH_DIR: "elsewhere" })).toBe(join(dir, "elsewhere"));
    const readOnly = join(dir, "ro");
    mkdirSync(readOnly);
    chmodSync(readOnly, 0o555);
    expect(patchRoot(readOnly, {}).startsWith(tmpdir())).toBe(true);
    chmodSync(readOnly, 0o755);
  });
});

describe("fastHealth(): installed, running, patchedFrom", () => {
  const installed = { "@fast/core": "0.2.3", "@fast/cli": "0.2.3" };

  it("unpatched: running is installed, patchedFrom null", () => {
    expect(fastHealth(installed, undefined, null)).toEqual({
      status: "ok",
      installed,
      running: installed,
      patchedFrom: null,
      feed: null,
    });
  });

  it("patched: the running version and what it was patched from", () => {
    const report = fastHealth(installed, JSON.stringify({ "@fast/core": "0.2.4" }), null);
    expect(report.running).toEqual({ "@fast/core": "0.2.4", "@fast/cli": "0.2.3" });
    expect(report.patchedFrom).toEqual({ "@fast/core": "0.2.3" });
  });

  it("only this machine may ask", () => {
    for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect(isLoopbackAddress(address)).toBe(true);
    }
    for (const address of ["10.0.0.5", "192.168.1.2", "::ffff:10.0.0.5", undefined]) {
      expect(isLoopbackAddress(address)).toBe(false);
    }
  });
});
