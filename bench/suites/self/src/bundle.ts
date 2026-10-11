import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import type { Scenario } from "../../../harness/src/runner";
import type { Versioned } from "../../../harness/src/schema";

/** A one-route app whose page is a JSX counter, built by the real `fast build`. */
export const BUNDLE_FIXTURE = join(import.meta.dir, "..", "fixtures", "counter-app");

export interface ClientSizes {
  files: number;
  minifiedBytes: number;
  /** Each file gzipped on its own and summed, as a server would send them. */
  gzipBytes: number;
}

// Chunk names carry a content hash that also depends on the build directory, and
// every work copy has a new one. Same length, so only gzip notices; fix them first.
function withStableHashes(source: string): string {
  return source.replace(/-[a-z0-9]{8}\.(js|css)\b/g, "-00000000.$1");
}

export function clientOutputSizes(clientDir: string): ClientSizes {
  const files = [...new Bun.Glob("**/*.js").scanSync({ cwd: clientDir, dot: true })];
  let minifiedBytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    const source = withStableHashes(readFileSync(join(clientDir, file), "utf8"));
    minifiedBytes += Buffer.byteLength(source);
    gzipBytes += Bun.gzipSync(source).length;
  }
  return { files: files.length, minifiedBytes, gzipBytes };
}

/** Every JS file `fast build` writes for the browser: route entry, boot script and chunks. */
export function bundleScenario(framework: Versioned, repoRoot: string): Scenario {
  const cli = join(repoRoot, "packages", "cli", "src", "index.ts");
  return {
    name: "bundle/counter-app",
    framework,
    warmup: 1,
    iterations: 3,
    metrics: {
      minifiedBytes: { unit: "bytes", better: "lower" },
      gzipBytes: { unit: "bytes", better: "lower" },
    },
    run: () => {
      // A fresh copy per build: fast build writes .fast/ into the app, and two runs
      // (a test and a real run) must not share one. It stays beside the fixture so
      // @fast/core resolves through bench/tsconfig.json the same way.
      const work = mkdtempSync(join(BUNDLE_FIXTURE, "..", ".work-"));
      try {
        cpSync(BUNDLE_FIXTURE, work, { recursive: true });
        const build = Bun.spawnSync([process.execPath, cli, "build", work], { cwd: repoRoot });
        if (build.exitCode !== 0) {
          throw new Error(`bundle/counter-app: fast build failed:\n${build.stderr.toString()}`);
        }
        const sizes = clientOutputSizes(join(work, ".fast", "dist", "client"));
        if (sizes.files === 0) throw new Error("bundle/counter-app: fast build wrote no client JS");
        return { minifiedBytes: sizes.minifiedBytes, gzipBytes: sizes.gzipBytes };
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
  };
}
