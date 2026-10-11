import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLoadGuard } from "../../../harness/src/load";
import { suites } from "../../../harness/src/suites";
import { runEachGuarded } from "../src/index";
import { checkoutCommit, JFB_COMMIT, JFB_FRAMEWORKS, frameworksFor } from "../src/jfb";

// ---------------------------------------------------------------------------
// Task 3: the client suite is registered, pinned, and runs what it is asked for
// ---------------------------------------------------------------------------

describe("client suite — registration and pins", () => {
  it("is registered with the harness, after self", () => {
    expect(suites.map((suite) => suite.name)).toEqual(["self", "client", "server"]);
  });

  it("pins js-framework-benchmark to one full commit", () => {
    expect(JFB_COMMIT).toMatch(/^[0-9a-f]{40}$/);
  });

  it("compares Fast with the Solid, Svelte, React and Vue keyed entries", () => {
    expect(JFB_FRAMEWORKS).toEqual({
      fast: "fast",
      solid: "solid",
      svelte: "svelte",
      react: "react-hooks",
      vue: "vue",
    });
  });

  it("--only picks frameworks; none means all five", () => {
    expect(frameworksFor([])).toEqual(["fast", "solid", "svelte", "react", "vue"]);
    expect(frameworksFor(["fast"])).toEqual(["fast"]);
    expect(frameworksFor(["vue", "hono"])).toEqual(["vue"]);
  });
});

describe("client suite — the vendored checkout", () => {
  let repo = "";
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );

  function git(...args: string[]): string {
    const proc = Bun.spawnSync(["git", ...args], { cwd: repo, env });
    if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
    return proc.stdout.toString().trim();
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "fast-bench-jfb-checkout-"));
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it("no checkout — null, so the suite clones it", () => {
    expect(checkoutCommit(join(repo, "absent"))).toBeNull();
  });

  it("reads the checked-out commit, ignoring GIT_DIR from a surrounding hook", () => {
    git("init", "-q");
    writeFileSync(join(repo, "a.txt"), "a");
    git("add", "a.txt");
    git("-c", "user.name=bench", "-c", "user.email=bench@example.com", "commit", "-q", "-m", "one");
    const sha = git("rev-parse", "HEAD");
    const previous = process.env.GIT_DIR;
    process.env.GIT_DIR = join(tmpdir(), "not-this-repo");
    try {
      expect(checkoutCommit(repo)).toBe(sha);
    } finally {
      if (previous === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = previous;
    }
  });
});

describe("client suite — load guard", () => {
  it("runs the driver once per framework, each between two load readings", async () => {
    const lines: string[] = [];
    const guard = createLoadGuard({
      log: (line) => lines.push(line),
      threshold: 5,
      cores: 10,
      readLoad: () => 2,
    });
    const ran: string[] = [];
    const failures = await runEachGuarded(["fast", "solid"], guard, async (name) => {
      ran.push(name);
      return [`${name} failure`];
    });
    expect(ran).toEqual(["fast", "solid"]);
    expect(failures).toEqual(["fast failure", "solid failure"]);
    expect(guard.records().map((record) => record.label)).toEqual([
      "fast js-framework-benchmark",
      "solid js-framework-benchmark",
    ]);
  });

  it("a busy machine during one framework — a violation naming it", async () => {
    let load = 2;
    const guard = createLoadGuard({
      log: () => {},
      threshold: 5,
      cores: 10,
      cooldownMs: 0,
      readLoad: () => load,
    });
    await runEachGuarded(["fast", "vue"], guard, async (name) => {
      if (name === "vue") load = 9;
      return [];
    });
    expect(guard.violations()).toEqual([
      "vue js-framework-benchmark: load 9.00 after the run, above 5.00",
    ]);
  });
});
