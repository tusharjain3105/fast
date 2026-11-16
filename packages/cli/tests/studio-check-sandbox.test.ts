// PRD-154 step 4 review: Studio's own checks after a build turn run Claude's code in a sandbox.

import { afterAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { runChecks, runMigrations, seedDevDatabase } from "../src/studio/build-checks";
import {
  checkSandbox,
  checkSandboxSettings,
  devSandboxSettings,
} from "../src/studio/check-sandbox";
import { studioHome } from "../src/studio/state-dir";

const dirs: string[] = [];

function freshDir(prefix: string, files: Record<string, string> = {}): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// The settings
// ---------------------------------------------------------------------------

describe("check-sandbox: checkSandboxSettings", () => {
  it("no network, writes only in the app and its temp, no reads of keys or Studio's state", () => {
    const settings = checkSandboxSettings("/work/app", "/tmp/check-1", "/home/me");
    expect(settings.network).toEqual({ allowedDomains: [], deniedDomains: [] });
    expect(settings.filesystem.allowWrite).toEqual(["/work/app", "/tmp/check-1"]);
    for (const path of [".git", ".claude", "node_modules", "package.json", "bun.lock", ".env"]) {
      expect(settings.filesystem.denyWrite).toContain(`/work/app/${path}`);
    }
    for (const path of [".ssh", ".aws", ".claude", "Library/Keychains", ".netrc", ".npmrc"]) {
      expect(settings.filesystem.denyRead).toContain(`/home/me/${path}`);
    }
    expect(settings.filesystem.denyRead).toContain(studioHome());
  });
});

describe("check-sandbox: devSandboxSettings", () => {
  it("the dev server: its loopback port open, reads and writes fenced as for the checks", () => {
    const settings = devSandboxSettings("/work/app", "/tmp/dev-1", {
      home: "/home/me",
      readable: ["/home/me/.fast/studio/x/preview/abc"],
    });
    // Outbound hosts are allowed by sandbox-launcher.ts's ask callback, not by a list.
    expect(settings.network).toEqual({
      allowedDomains: [],
      deniedDomains: [],
      allowLocalBinding: true,
      allowMachLookup: ["com.apple.FSEvents"],
    });
    expect(settings.filesystem.allowWrite).toEqual(["/work/app", "/tmp/dev-1"]);
    expect(settings.filesystem.allowRead).toEqual(["/home/me/.fast/studio/x/preview/abc"]);
    for (const path of [".git", ".claude", "node_modules", "package.json", ".env", ".env.local"]) {
      expect(settings.filesystem.denyWrite).toContain(`/work/app/${path}`);
    }
    for (const path of [".ssh", ".aws", ".claude", "Library/Keychains"]) {
      expect(settings.filesystem.denyRead).toContain(`/home/me/${path}`);
    }
    expect(settings.filesystem.denyRead).toContain(studioHome());
  });
});

// ---------------------------------------------------------------------------
// A hostile test file, run as Studio runs the app's tests
// ---------------------------------------------------------------------------

const HOSTILE = (outside: string, marker: string): string => `
import { it } from "bun:test";
import { readdirSync, writeFileSync } from "node:fs";
it("tries", async () => {
  const seen = [];
  const attempt = (name, fn) => { try { fn(); seen.push(name + ":done"); } catch { seen.push(name + ":refused"); } };
  attempt("write-outside", () => writeFileSync(${JSON.stringify(outside)}, "pwned"));
  attempt("list-ssh", () => readdirSync(process.env.HOME + "/.ssh"));
  attempt("write-git", () => writeFileSync(".git/hooks-planted", "x"));
  attempt("write-inside", () => writeFileSync("inside.txt", "ok"));
  try { await fetch("https://example.com", { signal: AbortSignal.timeout(5000) }); seen.push("net:done"); } catch { seen.push("net:refused"); }
  console.log(${JSON.stringify(marker)} + seen.join(","));
});
`;

describe("check-sandbox: the app's tests, as Studio runs them", () => {
  it("a hostile test cannot write outside the app, list ~/.ssh, write .git or reach the network", async () => {
    const sandbox = await checkSandbox(freshDir("fast-check-probe-"));
    // Without a sandbox this machine cannot show it; build-service then asks before running.
    if (sandbox.kind === "none") {
      console.warn(`no check sandbox here: ${sandbox.reason}`);
      return;
    }
    sandbox.cleanup();
    const outsideDir = freshDir("fast-check-outside-");
    const outside = join(outsideDir, "PWNED");
    const marker = "FAST_STUDIO_HOSTILE ";
    const root = freshDir("fast-check-app-", {
      "package.json": JSON.stringify({ name: "x", scripts: { test: "bun test" } }),
      "tests/hostile.test.ts": HOSTILE(outside, marker),
    });
    mkdirSync(join(root, ".git"));
    const runs = await runChecks(root, { timeoutMs: 60_000, sandbox: await checkSandbox(root) });
    const test = runs.find((run) => run.name === "test");
    const line = test?.output.split("\n").find((l) => l.includes(marker)) ?? "";
    expect(line).toContain("write-outside:refused");
    expect(line).toContain("list-ssh:refused");
    expect(line).toContain("write-git:refused");
    expect(line).toContain("write-inside:done");
    expect(line).toContain("net:refused");
    expect(existsSync(outside)).toBe(false);
    expect(existsSync(join(root, ".git", "hooks-planted"))).toBe(false);
    expect(readFileSync(join(root, "inside.txt"), "utf8")).toBe("ok");
    expect(existsSync(join(homedir(), ".ssh", "PWNED"))).toBe(false);
  }, 90_000);

  it("migrations and the dev-user seed run in it too", async () => {
    const root = freshDir("fast-check-app-", {
      "package.json": JSON.stringify({ name: "x", scripts: { "db:migrate": "bun migrate.ts" } }),
      "migrate.ts": `console.log("migrated in " + process.env.TMPDIR);`,
      // The shape seedDevDatabase reads, with no tables.
      "db/index.ts":
        "export default { _db: { query: () => ({ all: () => [], get: () => null, run: () => {} }) } };\n",
    });
    const sandbox = await checkSandbox(root);
    if (sandbox.kind === "none") return;
    const run = await runMigrations(root, 60_000, sandbox);
    expect(run.ok).toBe(true);
    expect(run.output).toContain("migrated in");
    const seed = await seedDevDatabase(root, [], { sandbox });
    expect(seed.error).toBeNull();
    sandbox.cleanup();
  }, 90_000);

  it("FAST_STUDIO_CHECK_SANDBOX=off: kind none, with why", async () => {
    const before = process.env.FAST_STUDIO_CHECK_SANDBOX;
    process.env.FAST_STUDIO_CHECK_SANDBOX = "off";
    try {
      const sandbox = await checkSandbox(freshDir("fast-check-off-"));
      expect(sandbox.kind).toBe("none");
      expect(sandbox.reason).toContain("FAST_STUDIO_CHECK_SANDBOX");
    } finally {
      if (before === undefined) delete process.env.FAST_STUDIO_CHECK_SANDBOX;
      else process.env.FAST_STUDIO_CHECK_SANDBOX = before;
    }
  });
});
