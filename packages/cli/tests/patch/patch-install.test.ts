// PRD-159 task 5: `fast patch` end to end: the CLI, a test-key-signed feed in a file, and a real
// `bun install` from a local registry serving two patch releases of @fast/core.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { AdvisoryFeed } from "../../../core/src/advisories/feed";
import { coreFiles } from "../autopatch/installed-app";
import { type Registry, startRegistry } from "../autopatch/registry-fixture";
import { packageTarball } from "../autopatch/tar-fixture";

const REPO = resolve(import.meta.dir, "..", "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const PRELOAD = join(REPO, "packages", "cli", "tests", "autopatch", "test-keys-preload.ts");

let app: string;
let registry: Registry;
let keys: string;

// Async: the registry answers from this process, which a spawnSync would block.
async function cli(args: string[]): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(["bun", "--preload", PRELOAD, CLI, ...args], {
    cwd: app,
    env: {
      ...process.env,
      FAST_ADVISORY_FEED: join(app, "feed.json"),
      FAST_TEST_ADVISORY_KEYS: keys,
      BUN_CONFIG_REGISTRY: registry.url,
      NPM_CONFIG_REGISTRY: registry.url,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, output: out + err };
}

function installedCore(): string {
  return (
    JSON.parse(
      readFileSync(join(app, "node_modules", "@fast", "core", "package.json"), "utf8"),
    ) as {
      version: string;
    }
  ).version;
}

beforeAll(async () => {
  registry = startRegistry();
  for (const version of ["9.1.0", "9.1.1", "9.2.0"]) {
    registry.publish("@fast/core", version, { tarball: packageTarball(coreFiles(version)) });
  }
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  keys = JSON.stringify({
    keys: {
      k: Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64"),
    },
    threshold: 1,
  });
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-patch-install-")));
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "patched", private: true, dependencies: { "@fast/core": "9.1.0" } }),
  );
  const feed: AdvisoryFeed = {
    schema: 1,
    sequence: 2,
    issuedAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    revokedKeys: [],
    advisories: [
      {
        id: "FAST-INSTALL-1",
        severity: "high",
        package: "@fast/core",
        affected: "<9.1.1",
        fixed: "9.1.1",
      },
    ],
  };
  const payload = JSON.stringify(feed);
  const signature = Buffer.from(
    await crypto.subtle.sign("Ed25519", pair.privateKey, new TextEncoder().encode(payload)),
  ).toString("base64");
  writeFileSync(
    join(app, "feed.json"),
    JSON.stringify({ payload, signatures: [{ keyId: "k", signature }] }),
  );
  const first = Bun.spawn(["bun", "install"], {
    cwd: app,
    env: { ...process.env, BUN_CONFIG_REGISTRY: registry.url, NPM_CONFIG_REGISTRY: registry.url },
    stdout: "pipe",
    stderr: "pipe",
  });
  if ((await first.exited) !== 0) throw new Error(await new Response(first.stderr).text());
}, 120_000);

afterAll(() => {
  registry.stop();
  rmSync(app, { recursive: true, force: true });
});

describe("fast patch with bun install", () => {
  it("--dry-run reports and leaves 9.1.0 installed", async () => {
    expect(installedCore()).toBe("9.1.0");
    const run = await cli(["patch", "--dry-run"]);
    expect(run.code, run.output).toBe(10);
    expect(run.output).toContain("FAST-INSTALL-1");
    expect(installedCore()).toBe("9.1.0");
  }, 60_000);

  it("moves @fast/core to the lowest fixed patch release, not the newer minor", async () => {
    const run = await cli(["patch"]);
    expect(run.code, run.output).toBe(0);
    expect(installedCore()).toBe("9.1.1");
    expect(run.output).toContain("Restart the server to apply");
    const manifest = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies["@fast/core"]).toBe("9.1.1");
    expect(readFileSync(join(app, "bun.lock"), "utf8")).toContain("9.1.1");
    // Nothing left to do.
    expect((await cli(["patch"])).code).toBe(0);
  }, 60_000);
});
