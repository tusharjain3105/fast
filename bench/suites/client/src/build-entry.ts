import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type { BunPlugin } from "bun";

/** The committed source of the Fast keyed entry; copied into the vendored checkout per run. */
export const ENTRY_SOURCE = join(import.meta.dir, "..", "fast-entry");

// The same node and bun builtin stubs `fast build` applies to browser bundles, so
// server-only code that @fast/core's index reaches resolves to empty modules.
const BUILTINS =
  /^node:.*$|^bun:.*$|^(async_hooks|path|fs|fs\/promises|crypto|net|tls|os|http|https|stream|buffer|zlib|url|util|punycode|querystring|string_decoder|timers|events|vm|process|perf_hooks|child_process|worker_threads)$/;

function plugins(repoRoot: string): BunPlugin[] {
  const coreSrc = join(repoRoot, "packages", "core", "src");
  const compiler = join(repoRoot, "packages", "compiler", "src", "index.ts");
  return [
    {
      name: "fast-node-stubs",
      setup(build): void {
        build.onResolve({ filter: BUILTINS }, (args) => {
          if (args.path.includes("async_hooks"))
            return { path: join(coreSrc, "stubs", "async-hooks.ts") };
          if (args.path === "bun:sqlite") return { path: join(coreSrc, "stubs", "bun-sqlite.ts") };
          return { path: join(coreSrc, "stubs", "node.ts") };
        });
      },
    },
    {
      name: "fast-compiler",
      setup(build): void {
        build.onLoad({ filter: /\.tsx$/ }, async (args) => {
          const { transform } = (await import(compiler)) as {
            transform: (path: string, source: string) => { code: string };
          };
          return {
            contents: transform(args.path, await Bun.file(args.path).text()).code,
            loader: "tsx",
          };
        });
      },
    },
  ];
}

/** Production bundle of the entry, built the way `fast build` builds client code: compiled, minified. */
export async function buildFastEntry(repoRoot: string, outDir: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(ENTRY_SOURCE, "src", "main.tsx")],
    target: "browser",
    format: "iife",
    minify: true,
    plugins: plugins(repoRoot),
  });
  const output = result.outputs[0];
  if (!result.success || output === undefined) {
    const logs = result.logs.map((log) => log.message).join("\n");
    throw new Error(`client: the Fast entry did not build:\n${logs}`);
  }
  mkdirSync(outDir, { recursive: true });
  const path = join(outDir, "main.js");
  await Bun.write(path, output);
  return path;
}
