import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createWatchProbe, isWatchProbe } from "../src/watch-probe";

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-watch-probe-")));
  dirs.push(dir);
  return dir;
}

describe("createWatchProbe(): waiting for a watcher to be armed", () => {
  it("resolves true once the watcher reports the probe, and removes the probe", async () => {
    const dir = tempDir();
    const probe = createWatchProbe(dir, "test");
    const others: string[] = [];
    const watcher = watch(dir, { recursive: true }, (_event, filename) => {
      if (filename === null) return;
      if (!probe.claim(filename)) others.push(filename);
    });
    try {
      expect(await probe.armed()).toBe(true);
      expect(readdirSync(dir)).toEqual([]);
      expect(others).toEqual([]);
    } finally {
      watcher.close();
    }
  });

  it("with no watcher: false once the limit passes, and no probe left behind", async () => {
    const dir = tempDir();
    expect(await createWatchProbe(dir, "none").armed(300)).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("remove() on exit: a process that exits mid-probe leaves no probe behind", () => {
    const dir = tempDir();
    const probeModule = join(import.meta.dir, "..", "src", "watch-probe.ts");
    const script = `import { createWatchProbe } from ${JSON.stringify(probeModule)};
const probe = createWatchProbe(${JSON.stringify(dir)}, "exit");
process.once("exit", () => probe.remove());
void probe.armed(10_000);
setTimeout(() => process.exit(0), 150);
`;
    const run = Bun.spawnSync(["bun", "-e", script]);
    expect(run.exitCode).toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("creates the directory it probes, as .fast/ may not exist yet", async () => {
    const dir = join(tempDir(), ".fast");
    await createWatchProbe(dir, "none").armed(50);
    expect(existsSync(dir)).toBe(true);
  });
});

describe("isWatchProbe(): any probe's file", () => {
  it("matches a probe by its basename, in any directory", () => {
    expect(isWatchProbe(".fast/.fast-watch-probe-12-project")).toBe(true);
    expect(isWatchProbe("routes\\.fast-watch-probe-12-routes")).toBe(true);
    expect(isWatchProbe("routes/index.tsx")).toBe(false);
  });
});
