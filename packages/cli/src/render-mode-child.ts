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
import { sanitizeHtml } from "../../core/src/dom/sanitize-html";
import type { PreferenceSpec } from "../../core/src/preferences/spec";
import type { _RoutesData } from "../../core/src/router/routes-object";
import { createEngine, type PageRequest, type PageResult } from "./render-mode-engine";
import { LINE_PREFIX } from "./resolve-render-mode";

export interface ChildRequest {
  root: string;
  routesDir: string;
  timeoutMs: number;
  pages: PageRequest[];
  /** The compiler options the app's server uses for .tsx, so pages compile as they serve. */
  compile?: { ssr?: boolean; icons?: IconCompileOptions };
  /**
   * Set by `fast build`: render as its static pre-render does, and report the markup of
   * each path resolved static, so the build does not render the page a second time.
   */
  prerender?: PrerenderSettings;
  /** The app's preferences, so a page reading one renders as the server would. */
  preferences?: PreferenceSpec[];
  /** Report each page's files, for the dev server's watcher. */
  reportDeps?: boolean;
  /** The `routes` map the server installs (PRD-161). */
  routes?: _RoutesData | false;
}

export interface PrerenderSettings {
  /** The script sources a JSX `<script src>` is trusted for (security config). */
  scriptSrc: string[];
  /**
   * The build's inline mark (_INLINE_SLOT). Each process draws its own, so the markup
   * this process reports carries the build's, or the build would not seal its blocks.
   */
  inlineSlot: string;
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
      // A .md file compiles to TSX (PRD-164).
      build.onLoad({ filter: /\.(tsx|md)(\?.*)?$/ }, async (args) => {
        const file = args.path.split("?")[0] ?? args.path;
        const source = await Bun.file(file).text();
        const { code } = transform(file, source, {
          root: request.root,
          ssr: request.compile?.ssr ?? true,
          icons: request.compile?.icons ?? {},
          sanitizeHtml,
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
  if (request.prerender !== undefined) {
    const { _trustAppScripts } = await import("../../core/src/ssr/inline-sources");
    _trustAppScripts(request.prerender.scriptSrc);
  }
  if (request.routes !== undefined) {
    const { _installRoutes } = await import("../../core/src/router/routes-object");
    _installRoutes(request.routes);
  }
  if (request.preferences !== undefined) {
    const { _setPreferenceSpecs } = await import("../../core/src/preferences/server");
    _setPreferenceSpecs(request.preferences);
  }
  const engine = createEngine({
    root: request.root,
    routesDir: request.routesDir,
    timeoutMs: request.timeoutMs,
    strip: stripServerExports,
    keepContent: request.prerender !== undefined,
    inlineSlot: request.prerender?.inlineSlot,
    reportDeps: request.reportDeps === true,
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
