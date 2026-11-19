import { afterEach, describe, expect, it } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { codeSeverities, patchRoot } from "../../src/autopatch/launch";
import { checkLoaded } from "../../src/autopatch/supervisor";
import { fastHealth, healthAnswer, mayReadDetails } from "../../src/autopatch/worker";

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
  it(".fast/patches by default, FAST_PATCH_DIR when set, both 0700", () => {
    dir = mkdtempSync(join(tmpdir(), "fast-patch-root-"));
    expect(patchRoot(dir, {})).toBe(join(dir, ".fast", "patches"));
    expect(statSync(join(dir, ".fast", "patches")).mode & 0o777).toBe(0o700);
    expect(patchRoot(dir, { FAST_PATCH_DIR: "elsewhere" })).toBe(join(dir, "elsewhere"));
  });

  it("a folder of ours open to others is tightened to 0700", () => {
    dir = mkdtempSync(join(tmpdir(), "fast-patch-root-"));
    mkdirSync(join(dir, "open"), { mode: 0o777 });
    chmodSync(join(dir, "open"), 0o777);
    expect(patchRoot(dir, { FAST_PATCH_DIR: "open" })).toBe(join(dir, "open"));
    expect(statSync(join(dir, "open")).mode & 0o777).toBe(0o700);
  });

  it("a symlink is refused: the per-user temp folder instead", () => {
    dir = mkdtempSync(join(tmpdir(), "fast-patch-root-"));
    mkdirSync(join(dir, "target"), { mode: 0o700 });
    symlinkSync(join(dir, "target"), join(dir, "link"));
    const chosen = patchRoot(dir, { FAST_PATCH_DIR: "link" });
    expect(chosen.startsWith(join(tmpdir(), `fast-patches-${process.getuid?.()}-`))).toBe(true);
    expect(lstatSync(chosen).isSymbolicLink()).toBe(false);
    rmSync(chosen, { recursive: true, force: true });
  });

  it("read-only: a per-user temp folder; one prepared by someone as a link is not used", () => {
    dir = mkdtempSync(join(tmpdir(), "fast-patch-root-"));
    const readOnly = join(dir, "ro");
    mkdirSync(readOnly);
    chmodSync(readOnly, 0o555);
    const stable = join(
      tmpdir(),
      `fast-patches-${process.getuid?.()}-${Bun.hash(readOnly).toString(16)}`,
    );
    rmSync(stable, { recursive: true, force: true });
    expect(patchRoot(readOnly, {})).toBe(stable);
    expect(statSync(stable).mode & 0o777).toBe(0o700);
    rmSync(stable, { recursive: true, force: true });
    // Planted where the stable folder would go: a link to somewhere else.
    mkdirSync(join(dir, "planted"));
    symlinkSync(join(dir, "planted"), stable);
    const chosen = patchRoot(readOnly, {});
    expect(chosen).not.toBe(stable);
    expect(lstatSync(chosen).isDirectory()).toBe(true);
    rmSync(stable, { force: true });
    rmSync(chosen, { recursive: true, force: true });
    chmodSync(readOnly, 0o755);
  });
});

describe("fastHealth(): installed, running, patchedFrom", () => {
  const installed = { "@fast/core": "0.2.3", "@fast/cli": "0.2.3" };

  it("unpatched: running is installed, patchedFrom null", () => {
    expect(fastHealth(installed, [], null)).toEqual({
      ok: true,
      installed,
      running: installed,
      patchedFrom: null,
      feed: null,
      shields: [],
    });
  });

  it("patched: running is what the overlay served, not what the worker was told", () => {
    const served = [{ name: "@fast/core", version: "0.2.4", patch: "/p/0.2.4/core", modules: 12 }];
    const report = fastHealth(installed, served, null);
    expect(report.running).toEqual({ "@fast/core": "0.2.4", "@fast/cli": "0.2.3" });
    expect(report.patchedFrom).toEqual({ "@fast/core": "0.2.3" });
  });
});

describe("/__fast/health: who sees what", () => {
  const details = () => fastHealth({ "@fast/core": "0.2.3" }, [], null);

  it("anyone: { ok: true }, never cached", async () => {
    for (const address of ["10.0.0.5", "192.168.1.2", "::ffff:10.0.0.5", undefined]) {
      const res = healthAnswer(address, new Headers(), details);
      expect(await res.json()).toEqual({ ok: true });
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("this machine with no proxy in front: the details", async () => {
    for (const address of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect(mayReadDetails(address, new Headers())).toBe(true);
    }
    const res = healthAnswer("127.0.0.1", new Headers(), details);
    expect((await res.json()).installed).toEqual({ "@fast/core": "0.2.3" });
  });

  it("a loopback caller behind a proxy: only { ok: true }", () => {
    const proxies: [string, string][] = [
      ["x-forwarded-for", "203.0.113.9"],
      ["X-Forwarded-Host", "example.com"],
      ["x-forwarded-proto", "https"],
      ["forwarded", "for=203.0.113.9"],
      ["via", "1.1 proxy"],
    ];
    for (const header of proxies) {
      expect(mayReadDetails("127.0.0.1", new Headers([header]))).toBe(false);
    }
  });
});

describe("checkLoaded(): the supervisor confirms what a worker really loaded", () => {
  it("each patch served from its own folder, by real path", () => {
    dir = mkdtempSync(join(tmpdir(), "fast-loaded-"));
    const folder = join(dir, "0.2.4", "core");
    mkdirSync(folder, { recursive: true });
    const real = realpathSync(folder);
    const patch = { name: "@fast/core", version: "0.2.4", dir: folder, files: {} };
    const served = { name: "@fast/core", version: "0.2.4", patch: real, modules: 3 };
    expect(checkLoaded([patch], [served])).toBeNull();
    expect(checkLoaded([patch], [])).toContain("loaded nothing");
    expect(checkLoaded([patch], [{ ...served, modules: 0 }])).toContain("loaded nothing");
    expect(checkLoaded([patch], [{ ...served, patch: "/elsewhere" }])).toContain("not 0.2.4");
    expect(checkLoaded([patch], [{ ...served, version: "0.2.5" }])).toContain("not 0.2.4");
    expect(checkLoaded([], [served])).toContain("not given");
    expect(checkLoaded([], [])).toBeNull();
  });
});
