// PRD-160: the render-mode resolver's subprocess. The parent (resolve-render-mode.ts)
// writes one JSON request to stdin; this process imports and renders each page
// with fresh module state, then exits. App modules, their top-level side effects,
// the fetch wrapper and the read probe live and die here, never in a build or dev
// server.
//
// Protocol: every line this process means for the parent starts with LINE_PREFIX,
// so whatever an app module logs is ignored.
//   {"start": i}                       page i begins: the parent's per-page clock starts
//   {"page": i, "results": [...]}      page i's paths, each { file, path, params, mode,
//                                      source, reason?, at? }
//   {"pages": [...]}                   every result, then the process exits 0

import { join } from "node:path";

import { plugin } from "bun";

import type { IconCompileOptions } from "../../compiler/src/icons";
import { createEngine, type PageRequest, type PageResult } from "./render-mode-engine";
import { LINE_PREFIX } from "./resolve-render-mode";

export interface ChildRequest {
  root: string;
  routesDir: string;
  timeoutMs: number;
  pages: PageRequest[];
  /** The compiler options the app's server uses for .tsx, so pages compile as they serve. */
  compile?: { ssr?: boolean; icons?: IconCompileOptions };
}

function say(message: unknown): void {
  process.stdout.write(`${LINE_PREFIX}${JSON.stringify(message)}\n`);
}

const FAST_PACKAGES = join(import.meta.dir, "..", "..");

// Pages import @fast/core and compile with Fast's compiler, as the dev server does.
async function registerCompiler(request: ChildRequest): Promise<void> {
  const { transform } = await import("../../compiler/src/index");
  plugin({
    name: "fast-resolve-runtime",
    setup(build) {
      build.onResolve({ filter: /^@fast\/core(\/.*)?$/ }, (args) => {
        const subpath = args.path.replace(/^@fast\/core/, "");
        return { path: join(FAST_PACKAGES, "core", "src", subpath || "index.ts") };
      });
      build.onLoad({ filter: /\.tsx(\?.*)?$/ }, async (args) => {
        const file = args.path.split("?")[0] ?? args.path;
        const source = await Bun.file(file).text();
        const { code } = transform(file, source, {
          root: request.root,
          ssr: request.compile?.ssr ?? true,
          icons: request.compile?.icons ?? {},
        });
        return { contents: code, loader: "tsx" };
      });
      build.onLoad({ filter: /\.css$/ }, () => ({ contents: "export default {};", loader: "js" }));
    },
  });
}

async function main(): Promise<void> {
  const request = (await Bun.stdin.json()) as ChildRequest;
  await registerCompiler(request);
  const { stripServerExports } = await import("../../compiler/src/index");
  const engine = createEngine({
    root: request.root,
    routesDir: request.routesDir,
    timeoutMs: request.timeoutMs,
    strip: stripServerExports,
  });
  const all: PageResult[] = [];
  for (const [index, page] of request.pages.entries()) {
    say({ start: index });
    const results = await engine.resolvePage(page);
    all.push(...results);
    say({ page: index, results });
  }
  say({ pages: all });
  // A page may leave a timer or a socket open: the answer is in, so this process ends.
  process.exit(0);
}

if (import.meta.main) await main();
