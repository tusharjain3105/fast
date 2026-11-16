import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Advisory, AdvisoryFeed } from "../../../core/src/advisories/feed";
import { PATCH_EXIT, runPatchCommand } from "../../src/patch-command";

const TEST_KEYS = Symbol.for("fast.advisories.testKeySet");

let key: { keyId: string; publicKey: string; privateKey: CryptoKey };
let app: string;
let out: string[];
let err: string[];
let installs: string[];

function gitEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  ) as Record<string, string>;
}

async function writeFeed(advisories: Advisory[]): Promise<string> {
  const feed: AdvisoryFeed = {
    schema: 1,
    sequence: 2,
    issuedAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    revokedKeys: [],
    advisories,
  };
  const payload = JSON.stringify(feed);
  const signature = Buffer.from(
    await crypto.subtle.sign("Ed25519", key.privateKey, new TextEncoder().encode(payload)),
  ).toString("base64");
  const file = join(app, "feed.json");
  writeFileSync(file, JSON.stringify({ payload, signatures: [{ keyId: key.keyId, signature }] }));
  rmSync(join(app, ".fast"), { recursive: true, force: true });
  return file;
}

function advisory(overrides: Partial<Advisory> = {}): Advisory {
  return {
    id: "FAST-2026-0001",
    severity: "critical",
    package: "@fast/core",
    affected: "<0.2.5",
    fixed: "0.2.5",
    summary: "A request-handling flaw",
    shields: [{ action: "reject", match: { path: "/x" } }],
    ...overrides,
  };
}

function installAt(version: string): void {
  for (const pkg of ["core", "cli"]) {
    mkdirSync(join(app, "node_modules", "@fast", pkg), { recursive: true });
    writeFileSync(
      join(app, "node_modules", "@fast", pkg, "package.json"),
      JSON.stringify({ version }),
    );
  }
}

async function run(
  args: string[],
  env: Record<string, string> = {},
  installCode = 0,
): Promise<number> {
  return await runPatchCommand({
    projectPath: app,
    args,
    env: { FAST_ADVISORY_FEED: join(app, "feed.json"), ...env },
    log: (line) => out.push(line),
    error: (line) => err.push(line),
    install: async (cwd) => {
      installs.push(cwd);
      if (installCode !== 0) return { code: installCode, output: "registry down" };
      const manifest = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as {
        dependencies: Record<string, string>;
      };
      installAt((manifest.dependencies["@fast/core"] ?? "").replace(/^[\^~]/, ""));
      return { code: 0, output: "" };
    },
  });
}

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  key = {
    keyId: "test-key",
    publicKey: Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64"),
    privateKey: pair.privateKey,
  };
  (globalThis as Record<symbol, unknown>)[TEST_KEYS] = {
    keys: { [key.keyId]: key.publicKey },
    threshold: 1,
  };
});

afterAll(() => {
  delete (globalThis as Record<symbol, unknown>)[TEST_KEYS];
});

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), "fast-patch-cmd-"));
  out = [];
  err = [];
  installs = [];
  writeFileSync(
    join(app, "package.json"),
    `${JSON.stringify({ name: "app", dependencies: { "@fast/core": "^0.2.3", "@fast/cli": "0.2.3" } }, null, 2)}\n`,
  );
  installAt("0.2.3");
});

afterEach(() => {
  rmSync(app, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 5: fast patch
// ---------------------------------------------------------------------------

describe("fast patch: listing", () => {
  it("nothing affects the installed versions: exit 0", async () => {
    await writeFeed([advisory({ affected: "<0.2.3", fixed: "0.2.3" })]);
    expect(await run([])).toBe(PATCH_EXIT.ok);
    expect(out.join("\n")).toContain("No advisory affects");
  });

  it("--dry-run lists severity, fixed version, shield and rebuild, changes nothing, exits 10", async () => {
    await writeFeed([
      advisory(),
      advisory({
        id: "FAST-2",
        severity: "high",
        fixed: "0.2.4",
        affected: "<0.2.4",
        shields: undefined,
        rebuild: true,
      }),
    ]);
    const before = readFileSync(join(app, "package.json"), "utf8");
    expect(await run(["--dry-run"])).toBe(PATCH_EXIT.pending);
    const text = out.join("\n");
    expect(text).toContain(
      "FAST-2026-0001  critical  @fast/core 0.2.3 -> fixed in 0.2.5  shield: yes  rebuild: no",
    );
    expect(text).toContain(
      "FAST-2  high  @fast/core 0.2.3 -> fixed in 0.2.4  shield: no  rebuild: yes",
    );
    expect(text).toContain('@fast/core: "^0.2.3" -> "^0.2.5"');
    expect(text).toContain('@fast/cli: "0.2.3" -> "0.2.5"');
    expect(readFileSync(join(app, "package.json"), "utf8")).toBe(before);
    expect(installs).toEqual([]);
  });

  it("a fix in another minor is listed and never made: exit 10", async () => {
    await writeFeed([advisory({ affected: "<0.3.1", fixed: "0.3.1" })]);
    expect(await run([])).toBe(PATCH_EXIT.pending);
    expect(out.join("\n")).toContain("outside 0.2.x");
    expect(installs).toEqual([]);
  });

  it("no feed: off, or no key pinned: exit 3", async () => {
    await writeFeed([advisory()]);
    expect(await run([], { FAST_ADVISORY_FEED: "off" })).toBe(PATCH_EXIT.noFeed);
    const keys = (globalThis as Record<symbol, unknown>)[TEST_KEYS];
    delete (globalThis as Record<symbol, unknown>)[TEST_KEYS];
    try {
      expect(await run([])).toBe(PATCH_EXIT.noFeed);
      expect(out.join("\n")).toContain("No advisory key is pinned");
    } finally {
      (globalThis as Record<symbol, unknown>)[TEST_KEYS] = keys;
    }
  });

  it("an unknown option: exit 2", async () => {
    expect(await run(["--yes"])).toBe(PATCH_EXIT.usage);
  });
});

describe("fast patch: updating", () => {
  it("moves every @fast/* to the fix, runs bun install, says to restart", async () => {
    await writeFeed([advisory()]);
    expect(await run([])).toBe(PATCH_EXIT.ok);
    const manifest = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies).toEqual({ "@fast/core": "^0.2.5", "@fast/cli": "0.2.5" });
    expect(installs).toEqual([app]);
    const text = out.join("\n");
    expect(text).toContain("@fast/core 0.2.3 -> 0.2.5");
    expect(text).toContain("Restart the server to apply");
  });

  it("refuses with uncommitted package.json or bun.lock changes, unless --force", async () => {
    await writeFeed([advisory()]);
    const git = (args: string[]): void => {
      Bun.spawnSync(["git", ...args], { cwd: app, env: gitEnv() });
    };
    git(["init", "-q"]);
    git(["-c", "user.email=t@t", "-c", "user.name=t", "add", "package.json"]);
    git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]);
    writeFileSync(join(app, "bun.lock"), "{}\n");
    expect(await run([])).toBe(PATCH_EXIT.error);
    expect(err.join("\n")).toContain("uncommitted changes");
    expect(installs).toEqual([]);
    expect(await run(["--force"])).toBe(PATCH_EXIT.ok);
  });

  it("does not rewrite a workspace or file range", async () => {
    await writeFeed([advisory()]);
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({ dependencies: { "@fast/core": "workspace:*" } }),
    );
    expect(await run([])).toBe(PATCH_EXIT.error);
    expect(err.join("\n")).toContain("does not rewrite");
  });

  it("a failed install puts package.json back", async () => {
    await writeFeed([advisory()]);
    const before = readFileSync(join(app, "package.json"), "utf8");
    expect(await run([], {}, 1)).toBe(PATCH_EXIT.error);
    expect(readFileSync(join(app, "package.json"), "utf8")).toBe(before);
    expect(err.join("\n")).toContain("bun install failed");
  });
});

describe("fast patch --status", () => {
  it("a running server's patch level and shield counts, from its local /__fast/health", async () => {
    await writeFeed([advisory()]);
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () =>
        Response.json({
          ok: true,
          installed: { "@fast/core": "0.2.3" },
          running: { "@fast/core": "0.2.5" },
          patchedFrom: { "@fast/core": "0.2.3" },
          feed: { sequence: 2, stale: false, codeSwaps: true },
          shields: [{ shield: "FAST-2026-0001#1", severity: "critical", hits: 7 }],
        }),
    });
    try {
      // Patched in production, but the lockfile still installs 0.2.3: pending.
      expect(await run(["--status", "--port", String(server.port)])).toBe(PATCH_EXIT.pending);
      const text = out.join("\n");
      expect(text).toContain("@fast/core 0.2.5 (patched from 0.2.3; the lockfile lacks it)");
      expect(text).toContain("FAST-2026-0001#1 (critical): 7 hits");
    } finally {
      server.stop(true);
    }
  });

  it("no server: the feed's view", async () => {
    await writeFeed([advisory()]);
    const probe = Bun.serve({ port: 0, fetch: () => new Response("") });
    const port = probe.port ?? 1;
    probe.stop(true);
    expect(await run(["--status", "--port", String(port)])).toBe(PATCH_EXIT.pending);
    expect(out.join("\n")).toContain("No supervised server answered");
    expect(out.join("\n")).toContain("FAST-2026-0001");
  });
});
