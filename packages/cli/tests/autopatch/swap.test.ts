// PRD-159 task 3: autopatch end to end. A built app under `fast start` (the supervisor), a
// test-key-signed feed in a file, and a local registry serving a patched @fast/core.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Advisory, AdvisoryFeed } from "../../../core/src/advisories/feed";
import { sri512 } from "../../src/autopatch/patch-store";
import {
  coreFiles,
  installCopy,
  installedCoreVersion,
  nextPatch,
  packageFiles,
} from "./installed-app";
import { type Registry, startRegistry } from "./registry-fixture";
import { packageTarball } from "./tar-fixture";

const PRELOAD = join(import.meta.dir, "test-keys-preload.ts");
const INSTALLED = installedCoreVersion();
const PATCHED = nextPatch(INSTALLED);
const MARKER = "x-fast-patched";

let app: string;
let cli: string;
let key: { keyId: string; publicKey: string; privateKey: CryptoKey };
let registry: Registry;
let goodTarball: Uint8Array;

function markedCore(version: string): Uint8Array {
  return packageTarball(
    coreFiles(version, (path, source) =>
      path === "src/security/headers.ts"
        ? source.replace(
            "  const list: [string, string][] = [];\n",
            `  const list: [string, string][] = [["${MARKER}", "${version}"]];\n`,
          )
        : source,
    ),
  );
}

// Starts, but every page render throws: the supervisor's route check must catch it.
function brokenCore(version: string): Uint8Array {
  return packageTarball(
    coreFiles(version, (path, source) =>
      path === "src/ssr/render.ts"
        ? source.replace(
            "): string | Promise<string> {\n",
            '): string | Promise<string> {\n  throw new Error("broken patch");\n',
          )
        : source,
    ),
  );
}

async function signedFeed(
  sequence: number,
  advisories: Advisory[],
  expiresInMs = 86_400_000,
): Promise<string> {
  const now = Date.now();
  const feed: AdvisoryFeed = {
    schema: 1,
    sequence,
    issuedAt: new Date(now - 60_000).toISOString(),
    expiresAt: new Date(now + expiresInMs).toISOString(),
    revokedKeys: [],
    advisories,
  };
  const payload = JSON.stringify(feed);
  const signature = Buffer.from(
    await crypto.subtle.sign("Ed25519", key.privateKey, new TextEncoder().encode(payload)),
  ).toString("base64");
  return JSON.stringify({ payload, signatures: [{ keyId: key.keyId, signature }] });
}

function advisoryFor(tarball: Uint8Array, version = PATCHED): Advisory {
  return {
    id: "FAST-TEST-1",
    severity: "critical",
    package: "@fast/core",
    affected: `<${version}`,
    fixed: version,
    patch: { name: "@fast/core", version, sha512: sri512(tarball) },
  };
}

interface Running {
  origin: string;
  output: () => string;
  stop: () => Promise<number>;
}

async function startApp(
  env: Record<string, string> = {},
  entry: string[] = [cli, "start"],
): Promise<Running> {
  const proc = Bun.spawn(["bun", "--preload", PRELOAD, ...entry], {
    cwd: app,
    env: {
      ...process.env,
      PORT: "0",
      NODE_ENV: "production",
      FAST_ADVISORY_FEED: join(app, "feed.json"),
      FAST_ADVISORY_INTERVAL_MS: "1000",
      FAST_NPM_REGISTRY: registry.url,
      FAST_TEST_ADVISORY_KEYS: JSON.stringify({
        keys: { [key.keyId]: key.publicKey },
        threshold: 1,
      }),
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = Promise.all(
    [proc.stdout, proc.stderr].map(async (stream) => {
      for await (const chunk of stream) out += decoder.decode(chunk);
    }),
  );
  const deadline = Date.now() + 60_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline && proc.exitCode === null) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await Bun.sleep(25);
  }
  if (origin === undefined) {
    proc.kill("SIGKILL");
    await reading;
    throw new Error(`the server did not start:\n${out.slice(-3000)}`);
  }
  return {
    origin,
    output: () => out,
    stop: async () => {
      proc.kill("SIGTERM");
      const code = await proc.exited;
      await reading;
      return code;
    },
  };
}

async function health(origin: string): Promise<{
  running: Record<string, string>;
  installed: Record<string, string>;
  patchedFrom: Record<string, string> | null;
  feed: { stale: boolean; codeSwaps: boolean; sequence: number | null } | null;
}> {
  const local = origin.replace("localhost", "127.0.0.1");
  return await (await fetch(`${local}/__fast/health`)).json();
}

async function waitFor(
  check: () => Promise<boolean> | boolean,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await Bun.sleep(100);
  }
  return false;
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
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-swap-")));
  const scope = join(app, "node_modules", "@fast");
  for (const pkg of ["core", "cli", "compiler"]) installCopy(pkg, scope);
  cli = join(scope, "cli", "src", "index.ts");
  mkdirSync(join(app, "routes", "about"), { recursive: true });
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "swap", type: "module" }));
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(
    join(app, "fast.config.ts"),
    "export default { security: { autoPatch: { critical: true, code: true } } };\n",
  );
  writeFileSync(
    join(app, "routes", "index.tsx"),
    // Declared ssr: a patch that breaks rendering must fail the health check's render.
    'export const renderMode = "ssr";\nexport default function Home() {\n  return <p id="hi">hello</p>;\n}\n',
  );
  writeFileSync(
    join(app, "routes", "about", "index.tsx"),
    "export default function About() {\n  return <p>about</p>;\n}\n",
  );
  const built = Bun.spawnSync(["bun", cli, "build"], { cwd: app, env: { ...process.env } });
  if (built.exitCode !== 0) throw new Error(built.stderr.toString() + built.stdout.toString());
  goodTarball = markedCore(PATCHED);
}, 240_000);

afterAll(() => {
  Bun.spawnSync(["chmod", "-R", "u+w", app]);
  rmSync(app, { recursive: true, force: true });
});

beforeEach(() => {
  registry?.stop();
  registry = startRegistry();
});

function reset(): void {
  rmSync(join(app, ".fast", "cache"), { recursive: true, force: true });
  Bun.spawnSync(["chmod", "-R", "u+w", join(app, ".fast", "patches")]);
  rmSync(join(app, ".fast", "patches"), { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Task 3: swap, rollback, boot re-apply
// ---------------------------------------------------------------------------

describe("autopatch: a swap under load", () => {
  it("moves to the patch with zero failed requests", async () => {
    reset();
    registry.publish("@fast/core", PATCHED, { tarball: goodTarball });
    writeFileSync(join(app, "feed.json"), await signedFeed(2, []));
    const server = await startApp();
    let stopLoad = false;
    let ok = 0;
    let patchedAnswers = 0;
    const failures: string[] = [];
    try {
      const before = await health(server.origin);
      expect(before.running["@fast/core"]).toBe(INSTALLED);
      expect(before.patchedFrom).toBeNull();
      expect(before.feed?.codeSwaps).toBe(true);

      // Continuous load: eight clients, each request on whatever connection fetch keeps.
      const clients = Array.from({ length: 8 }, async () => {
        while (!stopLoad) {
          try {
            const res = await fetch(`${server.origin}/`);
            await res.arrayBuffer();
            if (res.status >= 200 && res.status < 300) {
              ok += 1;
              if (res.headers.get(MARKER) === PATCHED) patchedAnswers += 1;
            } else failures.push(`status ${res.status}`);
          } catch (error) {
            failures.push(error instanceof Error ? error.message : String(error));
          }
        }
      });
      await Bun.sleep(500);
      writeFileSync(join(app, "feed.json"), await signedFeed(3, [advisoryFor(goodTarball)]));
      const swapped = await waitFor(
        () => server.output().includes(`now serving @fast/core@${PATCHED}`),
        60_000,
      );
      await Bun.sleep(1000);
      stopLoad = true;
      await Promise.all(clients);
      // For a report of the run: FAST_SWAP_REPORT=1 prints the totals.
      if (process.env.FAST_SWAP_REPORT === "1") {
        console.log(JSON.stringify({ ok, patchedAnswers, failures: failures.length }));
      }
      expect(swapped, server.output().slice(-3000)).toBe(true);
      expect(failures).toEqual([]);
      expect(ok).toBeGreaterThan(100);
      expect(patchedAnswers).toBeGreaterThan(0);

      const after = await health(server.origin);
      expect(after.running["@fast/core"]).toBe(PATCHED);
      expect(after.patchedFrom).toEqual({ "@fast/core": INSTALLED });
      expect(after.installed["@fast/core"]).toBe(INSTALLED);
      const res = await fetch(`${server.origin}/`);
      expect(res.headers.get(MARKER)).toBe(PATCHED);
      expect(existsSync(join(app, ".fast", "patches", PATCHED, "core", "package.json"))).toBe(true);
    } finally {
      stopLoad = true;
      await server.stop();
    }
  }, 180_000);

  it("boot re-apply: a restart serves the stored patch before any download", async () => {
    // The stored patch and cached feed from the swap above; the registry is now empty.
    const server = await startApp();
    try {
      expect((await health(server.origin)).running["@fast/core"]).toBe(PATCHED);
      expect((await fetch(`${server.origin}/`)).headers.get(MARKER)).toBe(PATCHED);
      expect(registry.requests).toEqual([]);
    } finally {
      await server.stop();
    }
  }, 120_000);

  it("the server bundle supervises and re-applies the same way", async () => {
    const server = await startApp({}, [join(app, ".fast", "dist", "server", "index.js")]);
    try {
      expect((await health(server.origin)).running["@fast/core"]).toBe(PATCHED);
      expect((await fetch(`${server.origin}/`)).headers.get(MARKER)).toBe(PATCHED);
    } finally {
      await server.stop();
    }
  }, 120_000);

  it("tampered cache refused: a changed stored file is not run", async () => {
    const stored = join(app, ".fast", "patches", PATCHED, "core", "src", "security", "headers.ts");
    // Read-only on disk; someone with the app's user can still change it.
    chmodSync(join(stored, ".."), 0o755);
    chmodSync(stored, 0o644);
    writeFileSync(stored, readFileSync(stored, "utf8").replace(PATCHED, "evil"));
    const server = await startApp();
    try {
      // The registry is empty now: the tampered tree is refused and removed, and the server
      // serves unpatched while it keeps trying.
      const report = await health(server.origin);
      expect(report.running["@fast/core"]).toBe(INSTALLED);
      const marker = (await fetch(`${server.origin}/`)).headers.get(MARKER);
      expect(marker).toBeNull();
      expect(server.output()).toContain("serving unpatched for now");
      expect(existsSync(stored)).toBe(false);
      expect(marker).not.toBe("evil");
    } finally {
      await server.stop();
    }
  }, 120_000);
});

describe("autopatch: failures keep the old server", () => {
  it("failed health check rolls back, marks the version bad and logs one line", async () => {
    reset();
    const broken = brokenCore(PATCHED);
    registry.publish("@fast/core", PATCHED, { tarball: broken });
    writeFileSync(join(app, "feed.json"), await signedFeed(2, []));
    const server = await startApp();
    try {
      writeFileSync(join(app, "feed.json"), await signedFeed(3, [advisoryFor(broken)]));
      const rolledBack = await waitFor(() => server.output().includes("marked bad"), 60_000);
      expect(rolledBack, server.output().slice(-3000)).toBe(true);
      const res = await fetch(`${server.origin}/`);
      expect(res.status).toBe(200);
      expect((await health(server.origin)).running["@fast/core"]).toBe(INSTALLED);
      const bad = JSON.parse(readFileSync(join(app, ".fast", "cache", "autopatch.json"), "utf8"));
      expect(bad.bad).toEqual([`@fast/core@${PATCHED}`]);
      // Not tried again on the next checks.
      await Bun.sleep(2500);
      expect(server.output().split("marked bad").length - 1).toBe(1);
    } finally {
      await server.stop();
    }
  }, 180_000);

  it("a worker that passes its checks but cannot take the shared port is stopped and marked bad", async () => {
    reset();
    // A @fast/cli patch whose worker exits when told to listen.
    const cliPatch = packageTarball(
      packageFiles("cli", PATCHED, (path, source) =>
        path === "src/autopatch/worker.ts"
          ? source.replace("const port = hooks.listen();", "process.exit(3);")
          : source,
      ),
    );
    registry.publish("@fast/cli", PATCHED, { tarball: cliPatch });
    writeFileSync(join(app, "feed.json"), await signedFeed(2, []));
    const server = await startApp();
    try {
      const advisory: Advisory = {
        id: "FAST-TEST-CLI",
        severity: "critical",
        package: "@fast/cli",
        affected: `<${PATCHED}`,
        fixed: PATCHED,
        patch: { name: "@fast/cli", version: PATCHED, sha512: sri512(cliPatch) },
      };
      writeFileSync(join(app, "feed.json"), await signedFeed(3, [advisory]));
      const marked = await waitFor(() => server.output().includes("marked bad"), 60_000);
      expect(marked, server.output().slice(-3000)).toBe(true);
      expect(server.output()).toContain(`@fast/cli@${PATCHED} not applied`);
      expect((await fetch(`${server.origin}/`)).status).toBe(200);
      expect((await health(server.origin)).running["@fast/cli"]).toBe(INSTALLED);
    } finally {
      await server.stop();
    }
  }, 180_000);

  it("stale feed: no swap, nothing downloaded", async () => {
    reset();
    registry.publish("@fast/core", PATCHED, { tarball: goodTarball });
    // The last good feed names the patch but expired a second ago; the source has nothing newer.
    const stale = await signedFeed(2, [advisoryFor(goodTarball)], -1000);
    mkdirSync(join(app, ".fast", "cache"), { recursive: true });
    writeFileSync(
      join(app, ".fast", "cache", "advisories.json"),
      JSON.stringify({
        version: 1,
        feed: JSON.parse(stale),
        highWater: { sequence: 2, revoked: [] },
      }),
    );
    writeFileSync(join(app, "feed.json"), stale);
    const server = await startApp();
    try {
      await Bun.sleep(2500);
      const report = await health(server.origin);
      expect(report.feed?.stale).toBe(true);
      expect(report.feed?.codeSwaps).toBe(false);
      expect(report.running["@fast/core"]).toBe(INSTALLED);
      expect(registry.requests).toEqual([]);
    } finally {
      await server.stop();
    }
  }, 120_000);

  it("/__fast/health: { ok: true } behind a proxy, details on this machine", async () => {
    reset();
    writeFileSync(join(app, "feed.json"), await signedFeed(2, []));
    const server = await startApp();
    try {
      const url = `${server.origin.replace("localhost", "127.0.0.1")}/__fast/health`;
      const local = await fetch(url);
      expect(local.status).toBe(200);
      expect(local.headers.get("cache-control")).toBe("no-store");
      expect((await local.json()).installed["@fast/core"]).toBe(INSTALLED);
      const proxied = await fetch(url, { headers: { "x-forwarded-for": "203.0.113.9" } });
      expect(await proxied.json()).toEqual({ ok: true });
    } finally {
      await server.stop();
    }
  }, 120_000);
});
