import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";

import { BATTERIES_SHELL_TAIL, expectedSsrBody } from "../../suites/server/apps/shared/page";

// The server suite's competitor apps copy `fast start`'s document shell byte for
// byte. That conformance test lives under bench/ and needs bench's own install, so
// the root suite never ran it, and every shell change (lang, viewport, hydrate root,
// a new script line) silently dropped Fast from the benchmark. This runs only the
// Fast side, which needs nothing but this repository.

const repoRoot = join(import.meta.dir, "..", "..", "..");
const fastCli = join(repoRoot, "packages", "cli", "src", "index.ts");
const appsDir = join(repoRoot, "bench", "suites", "server", "apps");

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = server.port ?? 0;
  server.stop(true);
  return port;
}

async function waitForServer(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await fetch(url);
      return;
    } catch {
      await Bun.sleep(50);
    }
  }
  throw new Error(`fast start did not answer ${url} within ${timeoutMs}ms`);
}

function describeApp(app: string, expected: () => string): void {
  describe(`bench server suite: ${app} serves the shell the other apps copy`, () => {
    const port = freePort();
    let server: ReturnType<typeof Bun.spawn> | undefined;

    beforeAll(async () => {
      const appDir = join(appsDir, app);
      const build = Bun.spawnSync([process.execPath, fastCli, "build", appDir], {
        cwd: repoRoot,
        stdout: "ignore",
        stderr: "pipe",
      });
      if (build.exitCode !== 0) throw new Error(`fast build ${app}: ${build.stderr.toString()}`);
      server = Bun.spawn([process.execPath, fastCli, "start", appDir, "--port", String(port)], {
        cwd: repoRoot,
        stdout: "ignore",
        stderr: "ignore",
      });
      await waitForServer(`http://127.0.0.1:${port}/plaintext`, 15_000);
    }, 30_000);

    afterAll(() => {
      server?.kill();
    });

    it("GET /ssr: byte-identical to expectedSsrBody()", async () => {
      const body = await (await fetch(`http://127.0.0.1:${port}/ssr`)).text();
      // Strict CSP is on by default (PRD-77): each response carries a fresh nonce, so only its value is ignored.
      // Content hashes change with every build of Fast's code; the shared shell has zeros.
      const fixed = body
        .replaceAll(/ nonce="[A-Za-z0-9+/=]+"/g, "")
        .replaceAll(/-[a-z0-9]{8}\.js"/g, '-00000000.js"');
      expect(fixed).toBe(expected());
    });
  });
}

describeApp("fast", () => expectedSsrBody());
describeApp("fast-batteries", () => expectedSsrBody(BATTERIES_SHELL_TAIL));
