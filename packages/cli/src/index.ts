#!/usr/bin/env bun
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import kleur from "kleur";

import type { TableDef } from "../../core/src/db";
import { FLOW_LINK_PATH } from "../../core/src/flow/link";
// PRD-140: the server renders cookie-persisted state per request, so it has persist's code
// from the start; a browser page gets it only when the app uses it.
import "../../core/src/reactivity/persist";
import { escapeAttr } from "../../core/src/dom/escape";
import { sanitizeHtml } from "../../core/src/dom/sanitize-html";
import { FLOW_EVENT_PATH } from "../../core/src/flow/payload-key";
import { _flowPageTitle, _flowStepClaimed, _markFlowStep } from "../../core/src/flow/steps";
import { createMiddlewareDispatch } from "../../core/src/middleware/dispatch";
import { _setMiddlewarePrefixes, middlewarePrefixes } from "../../core/src/middleware/prefixes";
import { redirectResponse, toNavRedirect } from "../../core/src/middleware/redirect";
import { coveredPrefixes, isCoveredPath, resolveChain } from "../../core/src/middleware/resolve";
import {
  loadMiddlewareEntries,
  type MiddlewareSource,
  scanMiddleware,
} from "../../core/src/middleware/scan";
import type { MiddlewareEntry } from "../../core/src/middleware/types";
import { layoutChain } from "../../core/src/router/layout-chain";
import { LOADER_STATE_KEY, pageProps } from "../../core/src/router/loader";
import {
  matchPath,
  matchSegments,
  pathSegments,
  type RouteParams,
} from "../../core/src/router/match-path";
import { canonicalUrl, type PageSeo, resolveSeo, seoHeadHtml } from "../../core/src/router/seo";
import {
  assertTitleTemplate,
  DEFAULT_TITLE,
  resolveTitle,
  type TitleConfig,
} from "../../core/src/router/title";
import { lazyRequestContext, withRequestContext } from "../../core/src/rpc/context";
import { handleRpcRequest, RPC_PATH } from "../../core/src/rpc/endpoint";
import {
  _csrfIssued,
  _responseSetCookies,
  type ResponseCookies,
} from "../../core/src/server/cookie";
import { _csrfRefusal, _hasValidCsrfToken, _needsCsrfCheck } from "../../core/src/server/csrf";
// Also installs the hooks <Form> renders the CSRF token and a posted form's state through.
import { _formPostState, answerFormPost, isFormBody } from "../../core/src/server/form-post";
import {
  errorDetail,
  GENERIC_ERROR_MESSAGE,
  newRequestId,
} from "../../core/src/server/hidden-error";
import {
  type HttpError,
  httpErrorJson,
  httpErrorPage,
  isHttpError,
  isRedirectError,
} from "../../core/src/server/http-error";
import { _responseScope, _runInResponseScope } from "../../core/src/server/response-scope";
import {
  annotateTrace,
  createTraceBuffer,
  currentTraceId,
  enableTracing,
  span,
} from "../../core/src/server/trace";
import { _setPublisher } from "../../core/src/socket/publish";
import { _openPageScope, runWithServerUrl } from "../../core/src/ssr/server-url";
import { hiddenResponseFailure, isOwnResponseFailure } from "../../core/src/validation/response";
import cliPackage from "../package.json" with { type: "json" };
import { readVerbatimModuleSyntax, transpileForBrowser } from "./browser-transpile";
import { clientDefine, serverDefine, serverDefineFlags } from "./build-define";
import {
  auditClientBundle,
  collectAuditInput,
  formatFindings,
  readAuditAllowList,
} from "./bundle-audit";
import { createViolationLog, CSP_REPORT_PATH, receiveViolationRequest } from "./csp-violations";
import { fastUpdateNoticeEnabled } from "./dev-config";
import { ERROR_OVERLAY_SCRIPT, renderErrorPage } from "./error-overlay";
import {
  fastPackageRoots,
  fastUpdateNotice,
  fastUpdateNoticeScript,
  watchFastUpdates,
} from "./fast-update-notice";
import { buildFlowModuleStub, isFlowModuleSpecifier } from "./flow-modules";
import {
  clientScript as hmrClientScript,
  compileErrorModuleSource,
  cssImportModule,
  encode as encodeHmr,
  type HmrMessage,
  mergePending,
  planChange,
  planProjectChange,
  shouldIgnore as shouldIgnoreChange,
  stampImports,
  styleTag as hmrStyleTag,
  watchesOutsideRoutes,
} from "./hmr";
import { HMR_REGISTRY_STUB, isHmrRegistryModule } from "./hmr-stub";
import { ImportGraph, projectImports } from "./import-graph";
import { compileProxyTrust } from "./proxy-resolution";
import { readLatestRelease, shouldCheckForUpdate, updateNotice } from "./releases";
import { resolveRelativeImport, resolveSourceFile } from "./resolve-source";
import { cachedRenderMode, modeSource } from "./resolved-render-mode";
import { loaderReply, navPartialReply, runLoader } from "./route-loader";
import { routeRegistrations } from "./route-registrations";
import {
  findServerModules,
  moduleNameFor,
  registerServerModules,
  rpcIdsPlugin,
  withRpcIds,
} from "./rpc-modules";
import { hasDotSegment } from "./served-paths";
import { evictServerModules } from "./server-module-cache";
import { buildServerModuleStub, isServerModuleSpecifier } from "./server-modules";
import {
  admitsUpgrade,
  createServerSocket,
  decodeIncoming,
  guardSocket,
  readSocketDefinition,
  runUpgrade as runSocketUpgrade,
  type UserSocketData,
} from "./socket-runtime";
import { withTracing } from "./studio/tracing";
import { runUpgrade } from "./upgrade";

// Imported by name from the entrypoint that `fast build --compile` generates, as
// a string, further down this file. A search for callers finds none because the
// only reference lives inside a template literal. Do not delete as dead code.
export const _isFastCLI = true;

// Sibling packages, found from this file rather than from a repo root. The
// monorepo's packages/{core,cli,...} and an install's node_modules/@fast/{core,
// cli,...} have the same shape, so one relative path serves both.
const pkgCliDir = resolve(import.meta.dir, "..");
const pkgCoreDir = resolve(pkgCliDir, "..", "core");
const pkgCompilerDir = resolve(pkgCliDir, "..", "compiler");
const pkgAuthDir = resolve(pkgCliDir, "..", "auth");

/** Where an app replaces Fast's link pages: `routes/_flow-link.<ext>`. */
const FLOW_LINK_PAGE_EXTENSIONS = ["tsx", "ts", "jsx", "js"] as const;

/** An error(4xx) a page render threw on purpose: answered with its status, not logged. */
function isClientHttpError(error: unknown): error is HttpError {
  return isHttpError(error) && error.status < 500;
}

const { positionals, values: globalValues } = parseArgs({
  args: process.argv.slice(2),
  allowPositionals: true,
  strict: false,
  options: {
    port: { type: "string", short: "p" },
    // Skips the client-bundle audit that `fast build` runs before it succeeds.
    "no-audit": { type: "boolean" },
    version: { type: "boolean", short: "v" },
    // `fast config --json` prints the resolved object instead of the table.
    json: { type: "boolean" },
    // `fast env example --check` compares instead of writing.
    check: { type: "boolean" },
  },
});

const command = positionals[0];

// dev, build and start run from the app's directory, or Bun ignores its tsconfig.
{
  const { RERUN_ENV, rerunInApp } = await import("./run-in-app");
  const rerun = rerunInApp({
    args: process.argv.slice(2),
    positionals,
    cwd: process.cwd(),
    env: process.env,
  });
  if (rerun !== null) {
    const { forwardedExecArgv } = await import("./run-in-app");
    const bunFlags = forwardedExecArgv(process.execArgv, process.cwd());
    const child = Bun.spawn(
      [process.execPath, ...bunFlags, process.argv[1] as string, ...rerun.args],
      {
        cwd: rerun.cwd,
        env: { ...process.env, [RERUN_ENV]: "1" },
        stdio: ["inherit", "inherit", "inherit"],
      },
    );
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.on(signal, () => child.kill(signal));
    }
    process.exit(await child.exited);
  }
}

// Imported, not read from disk: a `fast build --compile` binary has no package.json beside it.
const cliVersion = cliPackage.version;

if (globalValues.version === true) {
  console.log(cliVersion);
  process.exit(0);
}

if (shouldCheckForUpdate(command)) {
  const notice = updateNotice(cliVersion, readLatestRelease());
  if (notice !== null) console.log(kleur.yellow(`\n${notice}\n`));
}

if (!command) {
  console.log(kleur.blue("\n⚡ Fast CLI\n"));
  console.log("Usage: fast <command> [options]\n");
  console.log("Commands:");
  console.log("  create   Create a new Fast project");
  console.log("  dev      Start development server");
  console.log("  build    Build for production");
  console.log("  config   Print the resolved fast.config.ts (--json for an object)");
  console.log("  types    Write .fast/routes.d.ts and ./$types for tsc, then exit");
  console.log("  env      Write .env.example from env.ts (env example [--check])");
  console.log("  db       Database management");
  // PRD-151: offered only to an app with flows; `fast flows --db <path>` still works anywhere.
  const { findFlowFiles } = await import("./flows");
  if (findFlowFiles(process.cwd()).length > 0) {
    console.log("  flows    Flow runs: list, show, retry, cancel, send, advance, upgrade");
  }
  console.log("  patch    Security advisories for the installed @fast/*: list, --status, update");
  console.log("  studio   Open Fast Studio");
  console.log("  upgrade  Move this app to the newest local Fast release\n");
  process.exit(0);
}

// Cache for CSS processing (PostCSS/Tailwind is expensive)
const cssCache = new Map<string, string>();

// Every stylesheet SSR has imported, for the life of the process. Not per
// request: Bun loads a CSS module once and caches it, and its loader runs
// outside the request's async context, so Fast.server is unset there.
const ssrStylesheets = new Set<string>();

/**
 * True when `css` is built from the project's source rather than written by hand.
 *
 * Tailwind generates its rules from the class names it scans out of every file
 * it is pointed at, so a stylesheet importing it changes whenever any component
 * changes. A hand-written stylesheet only changes when someone edits it.
 */
function isGeneratedFromSource(css: string): boolean {
  return css.includes('@import "tailwindcss"') || css.includes("@tailwind");
}

/**
 * The generated stylesheets under `routesDir`, as paths relative to it.
 *
 * Relative to the routes directory because that is what the watcher reports and
 * what a css message already carries, so the client resolves both the same way.
 */
async function findGeneratedStylesheets(routesDir: string): Promise<string[]> {
  const found: string[] = [];
  try {
    const glob = new Bun.Glob("**/*.css");
    for await (const file of glob.scan({ cwd: routesDir })) {
      if (isGeneratedFromSource(await Bun.file(join(routesDir, file)).text())) found.push(file);
    }
  } catch {
    // A project with no stylesheet has nothing to refresh, which is the empty
    // list this already returns.
  }
  return found;
}

async function processCSS(filePath: string, projectRoot: string): Promise<string> {
  try {
    const file = Bun.file(filePath);
    if (!(await file.exists())) return "";
    let css = await file.text();

    // Optional PostCSS/Tailwind processing
    if (isGeneratedFromSource(css)) {
      const cached = cssCache.get(filePath);
      if (cached) {
        css = cached;
      } else {
        try {
          // Resolve PostCSS and Tailwind relative to the project being served
          const postcssPath = Bun.resolveSync("postcss", projectRoot);
          const tailwindPath = Bun.resolveSync("@tailwindcss/postcss", projectRoot);

          const postcss = (await import(postcssPath)).default;
          const tailwind = (await import(tailwindPath)).default;
          const result = await postcss([tailwind]).process(css, { from: filePath });
          css = result.css;
          cssCache.set(filePath, css);
        } catch {
          // Fallback to raw CSS if tools are missing
          console.warn(
            kleur.yellow(
              `[css] Tailwind detected but postcss/@tailwindcss/postcss not found in ${projectRoot}. Serving raw CSS.`,
            ),
          );
        }
      }
    }
    return css;
  } catch (e) {
    console.error(kleur.red(`[css] Failed to process CSS ${filePath}: ${e}`));
    return "";
  }
}

// The dev page's import map entries for @fast/core: one URL per module, so every importer,
// a prebundled npm package included, shares one instance.
const DEV_CORE_IMPORTS: Record<string, string> = {
  "@fast/core": "/@fast/core/index.ts",
  "@fast/core/client": "/@fast/core/client.ts",
  "@fast/core/studio-bridge": "/@fast/core/studio-bridge.ts",
  "@fast/core/server": "/@fast/core/server.ts",
  "@fast/core/jsx-runtime": "/@fast/core/jsx-runtime.ts",
  "@fast/core/jsx-dev-runtime": "/@fast/core/jsx-dev-runtime.ts",
};

// --- Shared Plugins for Bun.build ---

const monorepoStubPlugin: import("bun").BunPlugin = {
  name: "monorepo-resolver",
  setup(build) {
    build.onResolve({ filter: /^@fast\/core(\/.*)?$/ }, (args) => {
      const subpath = args.path.replace(/^@fast\/core/, "");
      const target = join(pkgCoreDir, "src", subpath || "index.ts");
      // Never a directory: `@fast/core/server` has both server.ts and
      // server/ beside it, and returning the directory is EISDIR at build time.
      return { path: resolveSourceFile(target) };
    });

    // Also catch relative imports from cli/src to core/src
    build.onResolve({ filter: /^\.\.\/\.\.\/core\/src\// }, (args) => {
      const relPath = args.path.replace(/^\.\.\/\.\.\/core\/src\//, "");
      const target = join(pkgCoreDir, "src", relPath);
      // Never a directory: `@fast/core/server` has both server.ts and
      // server/ beside it, and returning the directory is EISDIR at build time.
      return { path: resolveSourceFile(target) };
    });
    build.onResolve({ filter: /^@fast\/compiler(\/.*)?$/ }, (args) => {
      const subpath = args.path.replace(/^@fast\/compiler/, "");
      const target = join(pkgCompilerDir, "src", subpath || "index.ts");
      // Never a directory: `@fast/core/server` has both server.ts and
      // server/ beside it, and returning the directory is EISDIR at build time.
      return { path: resolveSourceFile(target) };
    });
    build.onResolve({ filter: /^@fast\/auth(\/.*)?$/ }, (args) => {
      const subpath = args.path.replace(/^@fast\/auth/, "");
      const target = join(pkgAuthDir, "src", subpath || "index.ts");
      // Never a directory: `@fast/core/server` has both server.ts and
      // server/ beside it, and returning the directory is EISDIR at build time.
      return { path: resolveSourceFile(target) };
    });
  },
};

// PRD-154 step 4: Studio's dev-only sign-in endpoint stays out of a `--compile` binary, which
// bundles the CLI. The server bundle no longer holds the CLI at all (PRD-159): it loads
// @fast/cli from node_modules, where `fast start` never imports the endpoint (dev only).
const devOnlyStubPlugin: import("bun").BunPlugin = {
  name: "fast-dev-only",
  setup(build) {
    build.onResolve({ filter: /(^|\/)studio\/dev-sign-in$|^\.\/dev-sign-in$/ }, (args) => ({
      path: args.path,
      namespace: "fast-dev-only",
    }));
    build.onLoad({ filter: /.*/, namespace: "fast-dev-only" }, () => ({
      contents: "export function withStudioFrame(options) { return options; }\n",
      loader: "js",
    }));
  },
};

const _nodeStubPlugin: import("bun").BunPlugin = {
  name: "node-stubs",
  setup(build) {
    build.onResolve(
      {
        filter:
          /^node:.*$|^bun:.*$|^(async_hooks|path|fs|fs\/promises|crypto|net|tls|os|http|https|stream|buffer|zlib|url|util|punycode|querystring|string_decoder|timers|events|vm|process|perf_hooks|child_process|worker_threads)$/,
      },
      (args) => {
        if (args.path.includes("async_hooks")) {
          return { path: join(pkgCoreDir, "src/stubs/async-hooks.ts") };
        }
        if (args.path === "bun:sqlite") {
          return { path: join(pkgCoreDir, "src/stubs/bun-sqlite.ts") };
        }
        return { path: join(pkgCoreDir, "src/stubs/node.ts") };
      },
    );
  },
};

/**
 * Registers the SSR-side Bun plugin that applies the Fast compiler to .tsx.
 *
 * This used to be registered inside the render branch, on the first request
 * that rendered a page. Bun caches a module the first time it is imported, so
 * anything that imported a .tsx before that point cached it *untransformed*,
 * and the render then reused that copy. The server and the browser end up
 * compiling the same file two different ways, control-flow marker ids diverge,
 * and hydration fails with a DOM insertBefore error far from the cause.
 *
 * Nothing exercised that ordering until the route table began importing page
 * modules to classify them. Registering once at startup removes the ordering
 * question entirely, and stops the plugin being re-registered per request.
 */
// Server modules compile their markup to string templates (@fast/compiler's SSR
// target) unless fast.config.ts or FAST_SSR_TEMPLATES turns it off. Each command
// sets it from ssr-templates-config.ts before the first server module loads.
let ssrTemplates = true;
// PRD-131: `icons` from fast.config.ts, for every compile of an app module.
let iconOptions: import("../../compiler/src/icons").IconCompileOptions = {};

// The page still renders correctly, through the JSX runtime, so this is a
// warning; it names the file so the template compiler's gap can be reported.
function warnSsrConfig(message: string): void {
  console.warn(kleur.yellow(`[ssr] ${message}`));
}

function warnSsrFallback(file: string, reason: string | undefined): void {
  if (reason === undefined) return;
  console.warn(
    kleur.yellow(`[ssr] ${file} renders without SSR templates (compile failed: ${reason}).`),
  );
}

// The compiler's message already names file:line:col; the terminal gets the same
// text the dev error page or the failed build shows.
function compileError(error: unknown): Error {
  const err = error instanceof Error ? error : new Error(String(error));
  console.error(kleur.red(`[fast] ${err.message}`));
  return err;
}

// A browser module that fails to compile is answered with a module that throws the
// compiler's message, which the dev error overlay shows. Status 200 because a
// browser will not run a module script from an error response, and would report
// only "failed to load".
function compileErrorModule(error: unknown): Response {
  const err = compileError(error);
  return new Response(compileErrorModuleSource(err.message), {
    headers: { "Content-Type": "application/javascript" },
  });
}

// PRD-129: a bundled server's boot module imports env.ts ahead of its routes, with
// defineEnv() deferring, so `fast start` lists every problem rather than the first import
// throwing. Nothing when the app has no env.ts.
function envBootImports(pkgCoreDir: string, projectPath: string): string {
  const envFile = join(projectPath, "env.ts");
  if (!existsSync(envFile)) return "";
  const defer = join(pkgCoreDir, "src", "env", "defer.ts");
  return `import ${JSON.stringify(defer)};\nimport ${JSON.stringify(envFile)};\n`;
}

let _ssrPluginReady: Promise<void> | null = null;
function ensureSsrPlugin(
  pkgCoreDir: string,
  pkgCompilerDir: string,
  devtoolsEnabled: boolean,
  projectPath: string,
): Promise<void> {
  _ssrPluginReady ??= (async () => {
    if (process.env.FAST_TRACE_PLUGIN === "1") console.log("[ssr-plugin] registering");
    const { plugin } = await import("bun");
    const { transform } = await import("../../compiler/src/index");
    // Ahead of the .tsx loader below: Bun hands a file to the first onLoad that matches.
    plugin(
      rpcIdsPlugin(projectPath, (path, source) => {
        const { code, ssrFallback } = transform(path, source, {
          devtools: devtoolsEnabled,
          ssr: ssrTemplates,
          icons: iconOptions,
        });
        warnSsrFallback(path, ssrFallback);
        return code;
      }),
    );
    plugin({
      name: "monorepo-runtime-ssr",
      setup(build) {
        // Reuse monorepo resolution
        build.onResolve({ filter: /^@fast\/core(\/.*)?$/ }, (args) => {
          const subpath = args.path.replace(/^@fast\/core/, "");
          return { path: join(pkgCoreDir, "src", subpath || "index.ts") };
        });
        build.onResolve({ filter: /^@fast\/compiler(\/.*)?$/ }, (args) => {
          const subpath = args.path.replace(/^@fast\/compiler/, "");
          return { path: join(pkgCompilerDir, "src", subpath || "index.ts") };
        });
        // Apply the Fast compiler to .tsx during SSR so server-rendered
        // output matches the client: compute-wrapping of store/.value/
        // expression bindings (and event prop handling) must be identical
        // on both sides or the reactive-text marker IDs diverge and
        // hydration silently fails to re-subscribe.
        // Filter allows the dev cache-buster query (index.tsx?update=…);
        // strip it before reading the file from disk. A .md file compiles to TSX (PRD-164).
        build.onLoad({ filter: /\.(tsx|md)(\?.*)?$/ }, async (args) => {
          if (process.env.FAST_TRACE_PLUGIN === "1") console.log("[ssr-plugin] onLoad", args.path);
          const filePathOnly = args.path.split("?")[0];
          const source = await Bun.file(filePathOnly).text();
          try {
            const { transform } = await import("../../compiler/src/index");
            // devtools must match the client-serving pipeline exactly.
            // Pass 0 rewrites `const x = state(...)` into
            // `(__fastDevName("x"), state(...))`, so running it on one
            // side only means the server and the browser compile the
            // same file two different ways, the divergence this
            // onLoad hook exists to prevent.
            // root too: the dev source tags name files relative to it, and
            // hydration adopts the server's markup only if both sides agree.
            const { code, ssrFallback } = transform(filePathOnly, source, {
              devtools: devtoolsEnabled,
              root: projectPath,
              ssr: ssrTemplates,
              icons: iconOptions,
              sanitizeHtml,
            });
            warnSsrFallback(filePathOnly, ssrFallback);
            return { contents: code, loader: "tsx" };
          } catch (error) {
            // Never the untransformed source: it renders without its compute()
            // wraps and fails far away in the browser. The import fails instead,
            // so the request answers with the dev error page.
            throw compileError(error);
          }
        });
        build.onLoad({ filter: /\.css$/ }, (args) => {
          ssrStylesheets.add(args.path);
          return { contents: "export default {};", loader: "js" };
        });
      },
    });
  })();
  return _ssrPluginReady;
}

const fastCompilerPlugin: import("bun").BunPlugin = {
  name: "fast-compiler",
  setup(build) {
    build.onLoad({ filter: /\.(tsx|md)$/ }, async (args: { path: string }) => {
      const source = await Bun.file(args.path).text();
      try {
        const { transform } = await import("../../compiler/src/index");
        const { code, ssrFallback } = transform(args.path, source, {
          ssr: ssrTemplates,
          icons: iconOptions,
          sanitizeHtml,
        });
        warnSsrFallback(args.path, ssrFallback);
        return { contents: code, loader: "tsx" };
      } catch (error) {
        throw compileError(error);
      }
    });
  },
};

// PRD-152: the compile build's loader. The app's own modules get their import.meta paths
// pointed at the app folder the binary finds at runtime; every .tsx is compiled as by
// fastCompilerPlugin. One plugin, because Bun gives a file to the first onLoad that matches.
function binaryAppPlugin(projectPath: string): import("bun").BunPlugin {
  const appPrefix = `${projectPath}/`;
  const LOADERS = { ts: "ts", tsx: "tsx", js: "js", mjs: "js", jsx: "jsx", md: "tsx" } as const;
  return {
    name: "fast-binary-app",
    setup(build) {
      build.onLoad({ filter: /\.(tsx|ts|jsx|js|mjs|md)$/ }, async (args: { path: string }) => {
        const extension = args.path.slice(args.path.lastIndexOf(".") + 1) as keyof typeof LOADERS;
        let source = await Bun.file(args.path).text();
        const inApp =
          args.path.startsWith(appPrefix) &&
          !args.path.includes("/node_modules/") &&
          !args.path.startsWith(`${appPrefix}.fast/`);
        if (inApp && extension !== "md") {
          const { rewriteImportMeta } = await import("./binary-paths");
          source = rewriteImportMeta(source, args.path.slice(appPrefix.length));
          // A .server module's rpc() exports carry their ids, as under fast start (PRD-49).
          if (isServerModuleSpecifier(args.path))
            source = withRpcIds(projectPath, args.path, source);
        }
        if (extension !== "tsx" && extension !== "md") {
          return { contents: source, loader: LOADERS[extension] };
        }
        try {
          const { transform } = await import("../../compiler/src/index");
          const { code, ssrFallback } = transform(args.path, source, {
            ssr: ssrTemplates,
            icons: iconOptions,
            sanitizeHtml,
          });
          warnSsrFallback(args.path, ssrFallback);
          return { contents: code, loader: "tsx" };
        } catch (error) {
          throw compileError(error);
        }
      });
    },
  };
}

// Resolve the SQLite file path the project's db/index.ts is configured with, so
// `db:migrate`/`db:rollback` target the SAME database the app and Studio read. Falls
// back to <projectRoot>/db.sqlite when there is no db/index.ts.
async function resolveDbPath(projectRoot: string): Promise<string> {
  return (await resolveDbConfig(projectRoot)).dbPath;
}

// The schema rides along so db:migrate can say when db/index.ts is ahead of the database.
async function resolveDbConfig(
  projectRoot: string,
): Promise<{ dbPath: string; schema?: Record<string, TableDef> }> {
  const { join } = await import("node:path");
  const { existsSync } = await import("node:fs");
  const dbIndex = join(projectRoot, "db", "index.ts");
  if (existsSync(dbIndex)) {
    try {
      const mod = await import(dbIndex);
      const dbConfig = mod.default?._config as
        { url?: string; schema?: Record<string, TableDef> } | undefined;
      if (dbConfig?.url) return { dbPath: dbConfig.url, schema: dbConfig.schema };
    } catch {
      /* fall through to default */
    }
  }
  return { dbPath: join(projectRoot, "db.sqlite") };
}

switch (command) {
  // -----------------------------------------------------------------------
  // fast create <name>
  // -----------------------------------------------------------------------
  case "create": {
    const { join } = await import("node:path");
    const { mkdirSync, writeFileSync, existsSync } = await import("node:fs");

    const projectName = positionals[1];
    if (!projectName) {
      console.log(kleur.red("Error: project name is required."));
      console.log(kleur.dim("Usage: fast create <name>\n"));
      process.exit(1);
    }

    // Resolve the project directory relative to current working directory
    const projectDir = join(process.cwd(), projectName);

    if (existsSync(projectDir)) {
      console.log(kleur.red(`Error: ${projectName} already exists.\n`));
      process.exit(1);
    }

    console.log(kleur.blue(`\n⚡ Creating Fast project: ${kleur.bold(projectName)}\n`));

    // Create directory structure
    mkdirSync(join(projectDir, "routes"), { recursive: true });

    // package.json
    writeFileSync(
      join(projectDir, "package.json"),
      `${JSON.stringify(
        {
          name: projectName,
          version: "0.0.1",
          private: true,
          scripts: {
            dev: "bun run ../../packages/cli/src/index.ts dev",
          },
          dependencies: {
            "@fast/core": "workspace:*",
            "@fast/compiler": "workspace:*",
            "@fast/cli": "workspace:*",
          },
        },
        null,
        2,
      )}\n`,
    );

    // tsconfig.json
    writeFileSync(
      join(projectDir, "tsconfig.json"),
      `${JSON.stringify(
        {
          compilerOptions: {
            jsx: "react-jsx",
            jsxImportSource: "@fast/core",
            moduleResolution: "bundler",
            target: "ESNext",
            module: "ESNext",
            strict: true,
            paths: {
              "@fast/core": ["../../packages/core/src/index.ts"],
              "@fast/core/*": ["../../packages/core/src/*"],
              "@fast/compiler": ["../../packages/compiler/src/index.ts"],
              "@fast/compiler/*": ["../../packages/compiler/src/*"],
            },
          },
          include: ["routes/**/*.tsx", "routes/**/*.ts", ".fast/routes.d.ts", ".fast/icons.d.ts"],
        },
        null,
        2,
      )}\n`,
    );

    // routes/index.tsx: demo page
    writeFileSync(
      join(projectDir, "routes", "index.tsx"),
      `import { state, store, compute } from "@fast/core";

export default function Page() {
  // --- state() demo: simple counter ---
  const count = state(0);

  // --- store() demo: reactive user profile ---
  const user = store({ name: "World", theme: "dark" });

  // --- compute() demo: derived greeting ---
  const greeting = compute(
    () => \`Hello, \${user.name}! Count is \${count.value}\`,
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "100vh",
        fontFamily: "system-ui, -apple-system, sans-serif",
        background: "#0f172a",
        color: "#e2e8f0",
        padding: "2rem",
        gap: "2rem",
      }}
    >
      <h1 style={{ fontSize: "3rem", color: "#38bdf8", margin: "0" }}>
        ⚡ Fast
      </h1>
      <p style={{ fontSize: "1.1rem", color: "#94a3b8", margin: "0" }}>
        Fine-grained reactivity, zero effort.
      </p>

      {/* state() counter */}
      <div
        style={{
          background: "#1e293b",
          borderRadius: "1rem",
          padding: "2rem",
          width: "100%",
          maxWidth: "400px",
          textAlign: "center",
        }}
      >
        <h2 style={{ color: "#38bdf8", marginTop: "0", fontSize: "1.2rem" }}>
          state() — Counter
        </h2>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "1rem",
            marginTop: "1rem",
          }}
        >
          <button
            type="button"
            onClick={() => count.value--}
            style={{
              padding: "0.5rem 1.25rem",
              fontSize: "1.25rem",
              background: "#475569",
              border: "none",
              borderRadius: "0.5rem",
              color: "white",
              cursor: "pointer",
            }}
          >
            −
          </button>
          <span
            style={{ fontSize: "2rem", fontWeight: "bold", minWidth: "3rem" }}
          >
            {count}
          </span>
          <button
            type="button"
            onClick={() => count.value++}
            style={{
              padding: "0.5rem 1.25rem",
              fontSize: "1.25rem",
              background: "#38bdf8",
              border: "none",
              borderRadius: "0.5rem",
              color: "#0f172a",
              fontWeight: "bold",
              cursor: "pointer",
            }}
          >
            +
          </button>
        </div>
      </div>

      {/* store() user profile */}
      <div
        style={{
          background: "#1e293b",
          borderRadius: "1rem",
          padding: "2rem",
          width: "100%",
          maxWidth: "400px",
          textAlign: "center",
        }}
      >
        <h2 style={{ color: "#a78bfa", marginTop: "0", fontSize: "1.2rem" }}>
          store() — User Profile
        </h2>
        <div style={{ marginTop: "1rem" }}>
          <input
            type="text"
            value={user.name}
            onInput={(e: any) => {
              user.name = e.target.value;
            }}
            style={{
              padding: "0.75rem 1rem",
              fontSize: "1rem",
              background: "#334155",
              border: "1px solid #475569",
              borderRadius: "0.5rem",
              color: "white",
              width: "80%",
              outline: "none",
            }}
          />
          <p style={{ color: "#94a3b8", marginTop: "0.75rem" }}>
            Type to update the name — compute() reacts!
          </p>
        </div>
      </div>

      {/* compute() derived value */}
      <div
        style={{
          background: "#1e293b",
          borderRadius: "1rem",
          padding: "2rem",
          width: "100%",
          maxWidth: "400px",
          textAlign: "center",
        }}
      >
        <h2 style={{ color: "#34d399", marginTop: "0", fontSize: "1.2rem" }}>
          compute() — Derived
        </h2>
        <p
          style={{
            fontSize: "1.25rem",
            color: "#fbbf24",
            fontWeight: "bold",
            marginTop: "1rem",
          }}
        >
          {greeting}
        </p>
      </div>
    </div>
  );
}
`,
    );

    console.log(kleur.green("  ✓ Created package.json"));
    console.log(kleur.green("  ✓ Created tsconfig.json"));
    console.log(kleur.green("  ✓ Created routes/index.tsx"));
    console.log();
    console.log(kleur.cyan("Next steps:"));
    console.log(kleur.dim(`  cd ${projectName}`));
    console.log(kleur.dim("  bun install"));
    console.log(kleur.dim("  bun dev"));
    console.log();
    break;
  }

  // -----------------------------------------------------------------------
  // fast dev [project-path] | fast start [project-path]
  // -----------------------------------------------------------------------
  case "dev":
  case "start": {
    const isDev = command === "dev";
    if (!isDev) {
      const { defaultStartEnv } = await import("./start-env");
      defaultStartEnv(process.env);
    }
    const { watch } = await import("node:fs");
    const { resolve: pathResolve } = await import("node:path");
    const { createRouteIndex, flowStepCollisions } = await import("../../core/src/router/scanner");
    const {
      privateIfCookie,
      readCacheConfig,
      readFillOrigin,
      renderForMode,
      STATIC_CACHE_CONTROL,
    } = await import("./render-modes");
    const {
      _cachedISRData,
      _clearISRCache,
      DEFAULT_CACHE_MAX_ENTRIES,
      pageCacheKey,
      setISRCacheLimit,
    } = await import("../../core/src/ssr/isr");
    const { createLruCache } = await import("../../core/src/ssr/lru");
    const { isConstantRouteSource, prebuildResponse, readConstantRoutes, readsPlainContext } =
      await import("./constant-routes");
    const { _leaveUncompressed, createCompressor, createStaticBudget, readCompression } =
      await import("./compression");
    const { negotiateFormat } = await import("../../core/src/server/markdown-negotiation");
    const {
      MARKDOWN_DIST_DIR,
      isMarkdownRouteFile,
      markdownDistName,
      markdownResponse,
      pageRequest,
      readMarkdownSwitch,
      varyAccept,
    } = await import("./markdown-serve");
    const { trackRequestReads } = await import("../../core/src/ssr/request-reads");
    const { serverStorage } = await import("../../core/src/server/context");
    // PRD-35.5 — production static-file serving + immutable client-asset caching.
    const {
      staticFilePath,
      IMMUTABLE_CACHE_CONTROL,
      bootScriptFor,
      builtModuleUrl,
      HYDRATE_ROOT_ATTRIBUTE,
      modulePreloadLinks,
      PROD_BOOT_SCRIPT,
      INLINE_SOURCES_FILE,
      readClientManifest,
      readInlineSourcesFile,
    } = await import("./build");
    // PRD-77: Fast's inline blocks are marked as the document is built, then
    // sealed per response with a nonce or hashes.
    const {
      _attachInlineSources,
      _INLINE_MARK,
      _inlinePolicyFor,
      _inlineSourcesOf,
      _trustAppScripts,
      _fillMarks,
      _mergeInlineSources,
      _newNonce,
      _sealInline,
      _sealUnmarked,
      _splitAtMarks,
      _unmarkInline,
    } = await import("../../core/src/ssr/inline-sources");
    type InlineSources = import("../../core/src/ssr/inline-sources").InlineSources;
    const { _setSecurityHeaders, commonSecurityHeaders, createCspHeaders, isHtmlResponse } =
      await import("../../core/src/security/headers");
    type CspAdditions = import("../../core/src/security/headers").CspAdditions;
    const {
      appScriptSources,
      readBodyLimit,
      readCsrf,
      readHideErrors,
      readJsonLimits,
      readSecurityConfig,
    } = await import("./security-config");
    const { configureJsonGuard } = await import("../../core/src/validation/body-guard");
    const { configureValidation } = await import("../../core/src/validation/mode");
    const {
      createDevEndpointCheck,
      problemSummary,
      readValidationConfig,
      validationOverlayScript,
    } = await import("./validation-check");
    type EndpointProblem = import("./validation-check").EndpointProblem;
    const { bunMaxRequestBodySize, limitBody, passesUnread } = await import("./body-limit");
    const { parseRequestBody } = await import("./request-body");
    // Imported once here, not per request: an import() of a loaded module still
    // resolves the specifier and awaits a promise on every call.
    const { getRequestType } = await import("../../core/src/server/request-type");
    const { isNavigationPath, navigationRequest } = await import("../../core/src/router/nav-url");
    const { _routes, matchRoute, registerRoutes } = await import("../../core/src/router/routes");
    const { _setSSRUrl } = await import("../../core/src/router/url");
    const { _renderOutletSSR } = await import("../../core/src/dom/layout-outlet");
    const { _scriptTrustMarks } = await import("../../core/src/dom/h");
    const { _pageResultSSR } = await import("../../core/src/dom/page-result");
    const { _renderPageInScope, _splitStateScript, renderToString } =
      await import("../../core/src/ssr/render");
    const {
      apiResponse,
      bunMatchFor,
      bunRoutePattern,
      decideApi,
      isStaticPattern,
      isThenable,
      listFiles,
      paramsFromBun,
      patternsOverlap,
      plainPathname,
      planPath,
    } = await import("./dispatch-plan");

    // Accept optional project path argument (e.g. `fast dev examples/my-app`)
    const projectPath = positionals[1] ? pathResolve(process.cwd(), positionals[1]) : process.cwd();
    // PRD-159: a production server never runs on two copies of @fast/core. A binary holds
    // its one copy inside, whatever sits on disk beside it.
    if (!isDev) {
      const { embeddedApp } = await import("./embedded-app");
      const { duplicateCoreProblem } = await import("./core-identity");
      const problem = embeddedApp() === null ? duplicateCoreProblem(projectPath, pkgCoreDir) : null;
      if (problem !== null) {
        console.error(kleur.red(`✗ ${problem}`));
        process.exit(1);
      }
    }
    const { loadFastConfig, pagesIgnoredHint, resolveRoutesDir } = await import("./routes-dir");
    const { isInvalidConfig } = await import("./config");
    let fastConfig: Record<string, unknown> | undefined;
    try {
      fastConfig = await loadFastConfig(projectPath);
    } catch (e) {
      // PRD-126: a config that loads but does not validate stops the server; one that
      // throws while loading stays a warning, and the defaults apply.
      if (isInvalidConfig(e)) {
        console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
        process.exit(1);
      }
      console.warn(kleur.yellow(`[config] Failed to load fast.config.ts: ${e}`));
    }
    // PRD-159 FR3: when advisories may swap code, `fast start` supervises the server as a
    // worker process it can replace with a patched one (autopatch/supervisor.ts). Never in
    // `fast dev`, never for a --compile binary, never inside a worker.
    // PRD-159: a worker of the autopatch supervisor. Read once and removed, so nothing this
    // process starts (a flow step, a child process the app spawns) believes it is a worker.
    const workerRole = !isDev && process.env.FAST_WORKER === "1";
    const workerSharedPort = process.env.FAST_WORKER_PORT;
    delete process.env.FAST_WORKER;
    delete process.env.FAST_WORKER_PORT;
    if (!isDev && !workerRole) {
      const { startSupervisorIfWanted } = await import("./autopatch/launch");
      await startSupervisorIfWanted({
        projectPath,
        config: fastConfig,
        port: parseInt((globalValues.port as string | undefined) ?? process.env.PORT ?? "3000", 10),
        packageDirs: {
          "@fast/core": pkgCoreDir,
          "@fast/cli": pkgCliDir,
          "@fast/compiler": pkgCompilerDir,
        },
        log: (line) => console.warn(kleur.yellow(line)),
      });
    }
    // PRD-128: each app icon must be in public/. `fast start` serves the copy the build checked.
    const appManifest = await import("./app-manifest");
    const { checkAppIconFiles } = appManifest;
    if (isDev) {
      try {
        checkAppIconFiles(fastConfig, projectPath);
      } catch (e) {
        console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
        process.exit(1);
      }
    }
    // PRD-129: env.ts is checked before any route loads, and a bad environment stops the
    // server. A bundled server imported env.ts in its boot module, ahead of its routes.
    const {
      ENV_FILE,
      envClientModule,
      envFilePath,
      envModuleMatcher,
      envOverlayScript,
      isDotenvFile,
      loadAppEnv,
      recordedEnv,
    } = await import("./env-check");
    const { _envState } = await import("../../core/src/env");
    let appEnv =
      (globalThis as Record<string, unknown>).__FAST_MANIFEST__ === undefined
        ? await loadAppEnv(projectPath)
        : recordedEnv();
    _envState().mode = "throw";
    if (appEnv !== null && appEnv.problem !== null) {
      console.error(kleur.red(appEnv.problem));
      process.exit(1);
    }
    // In dev, an edit to .env or env.ts re-runs the check into this, which the overlay shows.
    let envProblem: string | null = null;
    // PRD-117 and PRD-116: before any route or store module loads, since the
    // shared-state check is decided when each state() or store() is made.
    // `fast start` never warns.
    {
      const { constantStateEnabled, sharedStateWarningEnabled } = await import("./dev-config");
      let constant = true;
      try {
        constant = constantStateEnabled(fastConfig);
      } catch (e) {
        console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
        process.exit(1);
      }
      const { _setConstantState, _setServerWriteWarning } =
        await import("../../core/src/reactivity/server-writes");
      _setConstantState(constant);
      if (isDev && sharedStateWarningEnabled(fastConfig)) {
        _setServerWriteWarning(true);
        const { _setSharedStateWarning } = await import("../../core/src/reactivity/shared-state");
        _setSharedStateWarning(true);
      }
    }
    // PRD-133: the server marks active links as the client entry does.
    const { ariaCurrentEnabled, ariaCurrentStatements } = await import("./active-link-config");
    const { setAriaCurrent } = await import("../../core/src/dom/active-link");
    setAriaCurrent(ariaCurrentEnabled(fastConfig));
    // PRD-125: a bad title or titleTemplate stops the server before it serves a page.
    const { readTitleConfig, titleConfigStatements, titleTag } = await import("./title-config");
    let titleConfig: TitleConfig = {};
    try {
      titleConfig = readTitleConfig(fastConfig);
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    // PRD-127: the seo block; null leaves every shell, partial and client entry as it was.
    const { readSeoConfig, seoConfigStatements } = await import("./seo-config");
    const siteSeo = readSeoConfig(fastConfig);
    // PRD-128: the app block; null leaves every shell as it was and serves no manifest.
    const siteApp = appManifest.readAppConfig(fastConfig);
    const appTags = appManifest.appHeadTags(siteApp);
    // PRD-126: `<html lang>` and the viewport meta in every shell.
    const { htmlOpenTag, readDocumentConfig, ssrHtmlOpenTag, viewportTag } =
      await import("./document-config");
    const documentConfig = readDocumentConfig(fastConfig);
    const htmlOpen = htmlOpenTag(documentConfig);
    const viewportMeta = viewportTag(documentConfig);
    // PRD-144: preference(name) on the server reads the declared preferences.
    const { _setPreferenceSpecs } = await import("../../core/src/preferences/server");
    _setPreferenceSpecs(documentConfig.preferences);
    let routesDirInfo: import("./routes-dir").RoutesDir;
    const { readIconConfig } = await import("./icon-config");
    let iconSets: string[] | undefined;
    try {
      ({ compile: iconOptions, sets: iconSets } = readIconConfig(fastConfig));
      routesDirInfo = resolveRoutesDir(projectPath, fastConfig?.routesDir);
      const { resolveSsrTemplates, resolveStartSsrTemplates } =
        await import("./ssr-templates-config");
      // A bundled server (dist/server, the binary) already holds compiled pages.
      const bundled = (globalThis as Record<string, unknown>).__FAST_MANIFEST__ !== undefined;
      if (isDev) {
        ssrTemplates = resolveSsrTemplates(fastConfig, process.env, warnSsrConfig);
      } else if (bundled) {
        if ((process.env.FAST_SSR_TEMPLATES ?? "") !== "") {
          warnSsrConfig(
            "FAST_SSR_TEMPLATES has no effect on a bundled server; set it for fast build.",
          );
        }
      } else {
        ssrTemplates = resolveStartSsrTemplates(
          pathResolve(projectPath, ".fast", "dist"),
          fastConfig,
          process.env,
          warnSsrConfig,
        );
      }
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    let cacheConfig: import("./render-modes").CacheConfig;
    // What a cache fill sees as its request's origin, in place of the Host header.
    let fillOrigin: string | null;
    // PRD-68: whether `fast start` may serve handlers proven constant as static Responses.
    let constantRoutes: boolean;
    // PRD-143: whether `fast start` compresses text responses. `fast dev` never does.
    let compression: boolean;
    // PRD-165: whether a page with a .md file is also served as markdown.
    let markdownOn: boolean;
    try {
      cacheConfig = readCacheConfig(fastConfig?.cache, DEFAULT_CACHE_MAX_ENTRIES);
      fillOrigin = readFillOrigin(fastConfig?.server);
      constantRoutes = readConstantRoutes(fastConfig?.server);
      compression = readCompression(fastConfig?.server);
      markdownOn = readMarkdownSwitch(fastConfig?.markdown);
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    const resolvePeer = compileProxyTrust(
      (fastConfig?.server as { trustProxy?: unknown } | undefined)?.trustProxy,
    );
    // Capture the original connection before navigation or body handling replaces the Request.
    function responseCookies(request: Request, server: AppServer): ResponseCookies {
      const address = server.requestIP(request)?.address;
      const peer = address
        ? resolvePeer(address, request.url.startsWith("https:") ? "https" : "http", request.headers)
        : undefined;
      return { request, jar: undefined, peer };
    }
    const routesDir = routesDirInfo.dir;
    // The URL segment the browser imports route modules under, in dev and in a
    // build, where the client output mirrors the project layout.
    const routesName = routesDirInfo.name;
    const coreSrcDir = join(pkgCoreDir, "src");
    // Read at startup: changing verbatimModuleSyntax takes a dev server restart.
    const appTranspile = { verbatimModuleSyntax: readVerbatimModuleSyntax(projectPath) };

    if (isDev) {
      const hint = pagesIgnoredHint(projectPath, fastConfig?.routesDir);
      if (hint !== null) console.log(kleur.yellow(hint));
      console.log(kleur.green(`🚀 Starting Fast development server in ${routesDir}...`));
    } else {
      console.log(kleur.green(`🚀 Starting Fast production server in ${projectPath}...`));
    }

    const manifestPath = pathResolve(projectPath, ".fast/dist/manifest.ts");
    // The server bundle (.fast/dist/server/index.js) embeds an already compiled
    // manifest; importing the source one over it would undo that.
    const manifestPreset = (globalThis as Record<string, unknown>).__FAST_MANIFEST__ !== undefined;
    // manifest.ts imports every route source, and without one routes load from
    // source, so the compiler plugin has to be in place first or Bun caches them
    // under its plain JSX transform.
    if (!isDev && !manifestPreset)
      await ensureSsrPlugin(pkgCoreDir, pkgCompilerDir, false, projectPath);
    if (!isDev && !manifestPreset && existsSync(manifestPath)) {
      try {
        const manifestMod = await import(manifestPath);
        (globalThis as Record<string, unknown>).__FAST_MANIFEST__ = manifestMod;
      } catch (e) {
        // The app's server modules failed at import (e.g. a missing production secret).
        // Serving 500s on every request would hide that, so refuse to start.
        const reason = e instanceof Error ? e.message : String(e);
        console.error(
          kleur.red(`\n✗ Could not start: the app threw while loading.\n\n  ${reason}\n`),
        );
        process.exit(1);
      }
    }

    type PageModule = Record<string, unknown>;
    type LoadableRoute = import("../../core/src/router/scanner").ScannedRoute & {
      load?: () => Promise<PageModule>;
    };
    interface FastManifest {
      routes: LoadableRoute[];
      /** Each layout file, project-relative, to its module (PRD-110). */
      layouts?: Record<string, { filePath: string; load: () => PageModule | Promise<PageModule> }>;
      /** `routes/_flow-link.tsx`, the app's own email link page (PRD-150), when it has one. */
      flowLinkPage?: { filePath: string; load: () => PageModule | Promise<PageModule> } | null;
    }
    const manifest = (globalThis as Record<string, unknown>).__FAST_MANIFEST__ as
      FastManifest | undefined;
    const { writeRouteMap } = await import("./route-map");
    const { writeIconTypes } = await import("./icon-types");
    const { noteLegacyAliases } = await import("./route-table");
    const aliasHintsSeen = new Set<string>();
    const { createUnknownExportNotifier, noteStrayMarkdown } =
      await import("./route-export-warnings");
    const strayMarkdownSeen = new Set<string>();
    const noteRouteExports = createUnknownExportNotifier(
      fastConfig,
      routesDir,
      routesName,
      (line) => console.log(kleur.yellow(line)),
    );
    // Dev parses the routes directory once and then re-reads one changed file at a time. A
    // conflict or a parse error at boot stops the server naming the files.
    const routeIndex = isDev ? createRouteIndex(routesDir, routesName) : null;
    // PRD-161: dev holds the `routes` map here, installs it on the server and writes it into
    // the browser's routes-object.ts; a built server installs the one its build made.
    const routesDelivery = await import("./routes-object-delivery");
    const { _installRoutes } = await import("../../core/src/router/routes-object");
    const typedObject = routesDelivery.typedObjectEnabled(fastConfig);
    let devRoutesMap: import("../../core/src/router/routes-object")._RoutesData | false | null =
      null;
    let devRoutesJson = "";
    // True when the map changed, which the browsers then hear about.
    function refreshRoutesMap(): boolean {
      if (routeIndex === null) return false;
      const next = routesDelivery.routesRuntimeData(routeIndex.files(), fastConfig);
      const json = JSON.stringify(next);
      if (Object.is(json, devRoutesJson)) return false;
      devRoutesMap = next;
      devRoutesJson = json;
      _installRoutes(next);
      return true;
    }
    if (routeIndex !== null) {
      try {
        routeIndex.entries();
      } catch (e) {
        console.error(kleur.red(`[routes] ${e instanceof Error ? e.message : String(e)}`));
        process.exit(1);
      }
      writeRouteMap(projectPath, routeIndex.files(), { typedObject });
      refreshRoutesMap();
      writeIconTypes(projectPath, { sets: iconSets });
      noteLegacyAliases(
        [...routeIndex.files(), ...routeIndex.legacyFiles()],
        routesDir,
        aliasHintsSeen,
        (line) => console.log(kleur.yellow(line)),
        routesName,
      );
      noteRouteExports(routeIndex);
      noteStrayMarkdown(
        routeIndex.files(),
        routesDir,
        strayMarkdownSeen,
        (line) => console.log(kleur.yellow(line)),
        routesName,
      );
    }
    let devGeneration = 0;

    // ---- PRD-106: public/ (see public-dir.ts) ----
    const publicDir = await import("./public-dir");
    let publicServer: import("./public-dir").PublicServer | null = null;
    try {
      publicServer =
        routeIndex === null
          ? publicDir.startPublicServer(
              pathResolve(projectPath, ".fast", "dist"),
              fastConfig?.publicMaxMemoryBytes,
            )
          : publicDir.devPublicServer({
              projectPath,
              configured: fastConfig?.publicDir,
              routesDir,
              routes: () =>
                routeIndex.entries().map((entry) => ({ path: entry.path, file: entry.filePath })),
            });
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }

    // ---- PRD-127: generated sitemap.xml and robots.txt in `fast dev` ----
    const seoNoticesShown = new Set<string>();
    function devSeoPlan(): import("./seo-files").SeoFilesPlan | null {
      if (!isDev || siteSeo === null) return null;
      const publicFolder = publicDir.resolvePublicDir(projectPath, fastConfig?.publicDir);
      const plan = seoFilesModule.planSeoFiles({
        sitemap: siteSeo.sitemap,
        robots: siteSeo.robots,
        origin: siteSeo.config.origin,
        publicDir: publicFolder,
        publicName: publicFolder === null ? "public" : relative(projectPath, publicFolder),
        // Reached only when no route answered the path.
        routeAt: () => false,
      });
      for (const file of plan.overridden) {
        if (seoNoticesShown.has(file)) continue;
        seoNoticesShown.add(file);
        console.log(kleur.dim(`[seo] ${file} is served in place of the generated one.`));
      }
      return plan;
    }
    const seoFilesModule = await import("./seo-files");
    devSeoPlan();

    async function devSeoFile(req: Request, pathname: string): Promise<Response | null> {
      if (req.method !== "GET" && req.method !== "HEAD") return null;
      const isSitemap = pathname === seoFilesModule.SITEMAP_PATH;
      if (!isSitemap && pathname !== seoFilesModule.ROBOTS_PATH) return null;
      const plan = devSeoPlan();
      const origin = siteSeo?.config.origin;
      if (plan === null) return null;
      if (isSitemap) {
        if (!plan.sitemap || origin === undefined) return null;
        const paths = await seoFilesModule.sitemapPaths(
          routes.map((r) => ({
            path: r.path,
            load: async () => {
              const mod = await loadRouteModule(r.filePath);
              return { params: mod.params, sitemap: mod.sitemap };
            },
          })),
          // Once per message: the sitemap is rebuilt on every request.
          (message) => {
            if (seoNoticesShown.has(message)) return;
            seoNoticesShown.add(message);
            console.warn(kleur.yellow(message));
          },
        );
        return new Response(seoFilesModule.sitemapXml(paths, origin), {
          headers: { "Content-Type": "application/xml; charset=utf-8" },
        });
      }
      if (!plan.robots) return null;
      return new Response(seoFilesModule.robotsTxt(plan.sitemapUrl), {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    // ---- PRD-128: the generated manifest.webmanifest in `fast dev` ----
    let manifestNoticeShown = false;
    function devManifestPlan(): boolean {
      const publicFolder = publicDir.resolvePublicDir(projectPath, fastConfig?.publicDir);
      const plan = appManifest.planManifest({
        publicDir: publicFolder,
        publicName: publicFolder === null ? "public" : relative(projectPath, publicFolder),
        // Reached only when no route answered the path.
        routeAt: () => false,
      });
      if (plan.overridden !== null && !manifestNoticeShown) {
        manifestNoticeShown = true;
        console.log(kleur.dim(`[app] ${plan.overridden} is served in place of the generated one.`));
      }
      return plan.generate;
    }
    if (isDev && siteApp !== null) devManifestPlan();

    function devManifest(req: Request, pathname: string): Response | null {
      if (siteApp === null || pathname !== appManifest.MANIFEST_PATH) return null;
      if (req.method !== "GET" && req.method !== "HEAD") return null;
      if (!devManifestPlan()) return null;
      return new Response(appManifest.manifestJson(siteApp), {
        headers: { "Content-Type": "application/manifest+json; charset=utf-8" },
      });
    }

    const GENERATED_PATHS = new Set([
      seoFilesModule.SITEMAP_PATH,
      seoFilesModule.ROBOTS_PATH,
      appManifest.MANIFEST_PATH,
    ]);

    /**
     * A generated file in `fast dev`, unless a route has exactly its path, as the build
     * decides. A pattern route such as `/:slug` does not claim it; a public file wins later.
     */
    async function devGeneratedFile(req: Request, pathname: string): Promise<Response | null> {
      if (!GENERATED_PATHS.has(pathname)) return null;
      if (routes.some((route) => route.path === pathname)) return null;
      const table = await routeTableFor().catch((): RouteEntry[] => []);
      if (table.some((entry) => entry.path === pathname)) return null;
      if (siteSeo !== null) {
        const generated = await devSeoFile(req, pathname);
        if (generated !== null) return generated;
      }
      return devManifest(req, pathname);
    }

    function placeholderPage(): null {
      return null;
    }

    // `fast dev` names each route shadowing a urls flow's step once; `fast build` fails on it.
    const stepCollisionsShown = new Set<string>();
    function pageRoutesFrom(
      entries: import("../../core/src/router/scanner").ScannedRouteEntry[],
    ): LoadableRoute[] {
      const stepProblems = entries.flatMap((entry) => entry.flowStepProblems ?? []);
      for (const line of [...flowStepCollisions(entries), ...stepProblems]) {
        if (stepCollisionsShown.has(line)) continue;
        stepCollisionsShown.add(line);
        console.warn(kleur.yellow(`[flows] ${line}`));
      }
      return entries
        .filter((entry) => entry.hasPage)
        .map((entry) => ({
          path: entry.path,
          filePath: entry.filePath,
          page: placeholderPage as unknown as LoadableRoute["page"],
          serverNav: entry.navigation === "server",
          loader: entry.hasLoader,
          ...(entry.flowSteps === undefined ? {} : { flowSteps: entry.flowSteps }),
        }));
    }

    // Handler-only routes are in the manifest too, and must not reach the page matcher.
    // The manifest carries the parsed `navigation` literal, so serverNav comes from it.
    let routes: LoadableRoute[] = manifest
      ? manifest.routes
          .filter((r) => (r as { hasPage?: boolean }).hasPage !== false)
          .map((r) => ({
            ...r,
            serverNav: (r as { navigation?: string }).navigation === "server",
            loader: (r as { hasLoader?: boolean }).hasLoader === true,
          }))
      : pageRoutesFrom(routeIndex?.entries() ?? []);
    // ---- Live Reload via WebSocket ----
    const HMR_PATH = "/__fast_hmr";

    // Discriminated union for all WebSocket connection flavours.
    // Used as the generic data type for Bun.serve<WsData>() so that
    // ws.data is always well-typed instead of `never`.
    // PRD-85: one reactivity socket per app tab; `tab` is the id the tab asked for, `liveTab`
    // the one the live hub gave it.
    type ReactivitySocketData = {
      isReactivity: true;
      tab: string | null;
      liveTab?: string;
      liveSend?: (data: string) => void;
    };
    type WsData = { isHMR: true } | ReactivitySocketData | UserSocketData;

    async function socketDefinitionFor(
      file: string,
    ): Promise<ReturnType<typeof readSocketDefinition>> {
      return readSocketDefinition(await loadRouteModule(file), file);
    }

    const wsClients = new Set<import("bun").ServerWebSocket<WsData>>();

    function broadcastHmr(message: HmrMessage) {
      broadcastRaw(encodeHmr(message));
    }

    function broadcastRaw(payload: string): void {
      for (const ws of wsClients) {
        if ("isHMR" in ws.data) {
          try {
            ws.send(payload);
          } catch {
            /* client disconnected */
          }
        }
      }
    }

    // Debounce file change events (OS can fire multiple for a single save).
    // A reload supersedes a queued css swap: if both a stylesheet and a module
    // changed in the same window, only the reload is correct.
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    let pending: HmrMessage | null = null;
    function scheduleHmr(message: HmrMessage) {
      pending = mergePending(pending, message);
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        if (pending !== null) broadcastHmr(pending);
        pending = null;
        reloadTimer = null;
      }, 100);
    }

    // PRD-122: set once Fast's own server code changed under this process.
    let fastUpdateNoticeText: string | null = null;

    // Inline script injected into every HTML response
    const LIVE_RELOAD_SCRIPT = isDev ? hmrClientScript(HMR_PATH) : "";
    // First in the head, so an error or CSP violation while the page parses is caught.
    // Empty in production, which keeps its HTML byte for byte as before.
    const DEV_HEAD_SCRIPT = isDev ? `\n    ${ERROR_OVERLAY_SCRIPT}` : "";
    // PRD-77 FR5: what the dev client reports, printed once per violation.
    const violationLog = createViolationLog((line) => console.warn(kleur.yellow(`[fast] ${line}`)));

    const port = parseInt(
      (globalValues.port as string | undefined) ?? process.env.PORT ?? "3000",
      10,
    );

    // --- Fast Studio (dev-only dashboard, mounted same-origin) ---
    const { createStudioHandler, isStudioPath, resolveStudioConfig } = await import("./studio");
    const studioConfigInput = fastConfig?.studio;
    const studioCfg = resolveStudioConfig(
      studioConfigInput as boolean | { path?: string; mini?: boolean } | undefined,
      isDev,
    );
    // PRD-154: under `fast studio`, its origins may frame the app's pages and hear its Alt-clicks.
    // Loopback origins only, whatever the environment says.
    const studioFrameOrigins = isDev
      ? (process.env.FAST_STUDIO_ORIGINS ?? "")
          .split(/\s+/)
          .filter((origin) => /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/.test(origin))
      : [];
    // PRD-154 step 4: Studio's "Viewing as" signs the framed app in through a dev-only endpoint
    // keyed by Studio. The key is taken out of the environment before any app code loads.
    const studioSignInKey = process.env.FAST_STUDIO_SIGN_IN_KEY ?? "";
    delete process.env.FAST_STUDIO_SIGN_IN_KEY;
    const studioFrame =
      studioFrameOrigins.length === 0 ? null : await import("./studio/dev-sign-in");
    const studioFrameImport =
      studioFrameOrigins.length === 0
        ? ""
        : `import { startStudioFrame } from "/@fast/core/devtools/studio-frame.ts";\n        startStudioFrame(${JSON.stringify(studioFrameOrigins)});\n        `;

    // PRD-85 FR3: the mini studio, injected into every dev page when Studio is on, in place
    // of the old launcher. Never under `fast studio`, whose frame shows the app with its own
    // tools, and never in a build (Studio is dev-only). A module, so the page's CSP admits it
    // through the nonce on this tag and 'strict-dynamic' for what it imports.
    const miniStudioScript =
      studioCfg.enabled && studioCfg.mini && studioFrameOrigins.length === 0
        ? `<script type="module"${_INLINE_MARK}>import { startMiniStudio } from "/@fast/core/devtools/mini/index.ts";
startMiniStudio(${JSON.stringify({ mount: studioCfg.mountPath })});</script>`
        : "";
    // Request traces for Studio (PRD-81). Only a dev server with Studio on records
    // them: a built server never calls enableTracing, so span() stays a no-op.
    const traceBuffer = studioCfg.enabled ? createTraceBuffer() : null;
    if (traceBuffer !== null) enableTracing(traceBuffer);
    // With tracing off span() is the bare call and annotateTrace() a no-op, so
    // their labels and arguments are not built at all.
    const tracing = traceBuffer !== null;

    /** The request's trace names the app file and line a server error was thrown at. */
    function noteErrorAt(error: unknown): void {
      const at = errorLocation(error, projectPath);
      if (at !== null) annotateTrace({ attrs: { errorAt: at } });
    }

    // Reactivity hub — receives the app page's live signal graph over a WebSocket and
    // relays it to the Studio Reactivity Graph panel (PRD-29 task 4).
    const { createReactivityHub } = await import("./studio/reactivity");
    const reactivityHub = studioCfg.enabled ? createReactivityHub() : null;
    const reactivityWsPath = `${studioCfg.mountPath}/reactivity`;
    // PRD-85 FR2: the same socket carries each tab's page, actions, hot updates and errors.
    const { allowStudioSocket, createLiveHub } = await import("./studio/live");
    const { editorArgv, openInEditor } = await import("./studio/open-editor");
    const { errorLocation } = await import("./studio/error-location");
    const liveHub = studioCfg.enabled ? createLiveHub() : null;
    // The tab whose graph the reactivity hub holds: one graph, from the tab that sent it last.
    let graphTab: string | null = null;

    function ingestBridgeMessage(tab: string | null, raw: string): void {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return; // malformed bridge message, ignore
      }
      const message = parsed as { type?: unknown; messages?: unknown } | null;
      const batch =
        message?.type === "batch" && Array.isArray(message.messages) ? message.messages : [parsed];
      for (const item of batch) {
        const type = (item as { type?: unknown } | null)?.type;
        try {
          if (type === "snapshot") {
            graphTab = tab;
            reactivityHub?.ingest(item as import("./studio/reactivity").BridgeMessage);
          } else if (type === "diffs") {
            // Another tab's diffs would land on a graph they do not belong to.
            if (Object.is(graphTab, tab)) {
              reactivityHub?.ingest(item as import("./studio/reactivity").BridgeMessage);
            }
          } else if (tab !== null) {
            liveHub?.ingest(tab, item);
          }
        } catch {
          // A malformed graph message: the next snapshot puts the graph right.
        }
      }
    }

    // Compile + serve a Studio UI client module from the CLI package. Studio UI files
    // import only bare @fast/core specifiers (resolved by the shell's import map), so
    // we run the Fast compiler + browser transpile + import re-injection — no
    // relative-path remapping needed. Directory-confined to prevent traversal.
    const studioUiDir = join(pkgCliDir, "src", "studio", "ui");
    const serveStudioClientAsset = async (assetPath: string): Promise<Response | undefined> => {
      const requested = pathResolve(studioUiDir, assetPath);
      if (!requested.startsWith(studioUiDir)) return undefined;
      // Studio UI modules import each other without extensions, as TypeScript expects.
      let resolved = "";
      for (const candidate of [requested, `${requested}.tsx`, `${requested}.ts`]) {
        if (/\.tsx?$/.test(candidate) && (await Bun.file(candidate).exists())) {
          resolved = candidate;
          break;
        }
      }
      if (resolved === "") return undefined;
      const file = Bun.file(resolved);
      try {
        const { injectFastImports } = await import("./studio/compile");
        let source = await file.text();
        if (resolved.endsWith(".tsx")) {
          const { transform: compilerTransform } = await import(join(pkgCompilerDir, "src/index"));
          source = compilerTransform(resolved, source).code;
        }
        const loader = resolved.endsWith(".tsx") ? "tsx" : "ts";
        const js = await transpileForBrowser(source, loader);
        return new Response(injectFastImports(js), {
          headers: { "Content-Type": "application/javascript" },
        });
      } catch (e) {
        console.error(kleur.red(`[studio] Failed to compile ${assetPath}: ${e}`));
        return new Response(`/* studio compile error: ${e} */`, {
          status: 500,
          headers: { "Content-Type": "application/javascript" },
        });
      }
    };

    // Database panel provider — lazily loads the project's db/index.ts (memoized).
    // Every method degrades to { available: false } when no database is configured.
    const dbMigrationsDir = pathResolve(projectPath, "db", "migrations");
    let _dbInstance: import("../../core/src/db").DbInstance | null | undefined;
    const loadDbInstance = async (): Promise<import("../../core/src/db").DbInstance | null> => {
      if (_dbInstance !== undefined) return _dbInstance;
      const dbIndexPath = pathResolve(projectPath, "db", "index.ts");
      if (!existsSync(dbIndexPath)) {
        _dbInstance = null;
        return null;
      }
      const mod = await import(dbIndexPath);
      _dbInstance = (mod.default ?? null) as import("../../core/src/db").DbInstance | null;
      return _dbInstance;
    };
    const studioDbProvider = {
      async getInfo() {
        const db = await loadDbInstance();
        if (!db) return { available: false };
        return { available: true, adapter: "sqlite", url: db._config.url };
      },
      async getSchema() {
        const db = await loadDbInstance();
        if (!db) return { available: false };
        const { collectSchema } = await import("./studio/db");
        return { available: true, ...collectSchema(db) };
      },
      async getMigrations() {
        const db = await loadDbInstance();
        if (!db) return { available: false };
        const { listMigrations } = await import("./studio/db");
        return { available: true, migrations: listMigrations(dbMigrationsDir, db) };
      },
      async runQuery(sql: string, dangerousWrite: boolean) {
        const db = await loadDbInstance();
        if (!db) return { available: false };
        const { runQuery } = await import("./studio/db");
        return runQuery(db, sql, { dangerousWrite });
      },
      async migrate() {
        const db = await loadDbInstance();
        if (!db) return { available: false };
        const { dbMigrate } = await import("./db");
        await dbMigrate({ dbPath: db._config.url, migrationsDir: dbMigrationsDir });
        return { ok: true };
      },
      async rollback() {
        const db = await loadDbInstance();
        if (!db) return { available: false };
        const { dbRollback } = await import("./db");
        await dbRollback({ dbPath: db._config.url, migrationsDir: dbMigrationsDir });
        return { ok: true };
      },
      async seed(reset: boolean) {
        const db = await loadDbInstance();
        if (!db) return { available: false };
        const { dbSeed } = await import("./db");
        await dbSeed({ projectRoot: projectPath, reset });
        return { ok: true };
      },
    };

    const studioContext: import("./studio").StudioContext = {
      appName: (() => {
        try {
          const pkg = JSON.parse(readFileSync(join(projectPath, "package.json"), "utf8")) as {
            name?: string;
          };
          return pkg.name ?? relative(dirname(projectPath), projectPath);
        } catch {
          return relative(dirname(projectPath), projectPath);
        }
      })(),
      enabled: studioCfg.enabled,
      mountPath: studioCfg.mountPath,
      routesDir: routesName,
      traceBuffer: traceBuffer ?? undefined,
      dbProvider: studioCfg.enabled ? studioDbProvider : undefined,
      serveClientAsset: studioCfg.enabled ? serveStudioClientAsset : undefined,
      getReactivitySnapshot: reactivityHub ? () => reactivityHub.snapshot() : undefined,
      subscribeReactivity: reactivityHub ? (fn) => reactivityHub.subscribe(fn) : undefined,
      live: liveHub ?? undefined,
      // Read per request, so an editor set in the shell after the server started still counts.
      editor: studioCfg.enabled
        ? {
            available: () => editorArgv(process.env) !== null,
            open: (body) => openInEditor(projectPath, body),
          }
        : undefined,
      getRoutes: studioCfg.enabled
        ? async () => {
            const { collectRoutes } = await import("./studio/routes");
            const pages = routes.map((r) => ({ path: r.path, filePath: r.filePath }));
            const apiHandlers = (routeIndex?.entries() ?? []).flatMap((entry) =>
              (
                Object.entries(entry.methods) as [
                  import("../../core/src/router/routes").HttpMethod,
                  string,
                ][]
              ).map(([method, filePath]) => ({ path: entry.path, method, filePath })),
            );

            // Tally live user-WS connections per route path from the shared set.
            const wsConnectionCounts: Record<string, number> = {};
            for (const ws of wsClients) {
              if ("isUserWS" in ws.data && ws.data.isUserWS) {
                wsConnectionCounts[ws.data.path] = (wsConnectionCounts[ws.data.path] ?? 0) + 1;
              }
            }

            // Best-effort: import each page module to read its metadata exports.
            // A failed import just falls back to defaults — Studio never breaks.
            const pageMeta: Record<
              string,
              {
                renderMode?: import("../../core/src/router/routes").RenderMode;
                navigation?: string;
                hasGuard?: boolean;
              }
            > = {};
            await Promise.all(
              pages.map(async (p) => {
                try {
                  const mod = (await import(`${p.filePath}?update=${Date.now()}`)) as Record<
                    string,
                    unknown
                  >;
                  pageMeta[p.filePath] = {
                    renderMode: mod.renderMode as
                      import("../../core/src/router/routes").RenderMode | undefined,
                    navigation: mod.navigation as string | undefined,
                    hasGuard: typeof mod.guard === "function",
                  };
                } catch {
                  /* leave defaults */
                }
              }),
            );

            const wsRoutes = (routeIndex?.entries() ?? []).flatMap((entry) =>
              entry.socketFile === undefined
                ? []
                : [{ path: entry.path, filePath: entry.socketFile }],
            );
            return collectRoutes({ pages, apiHandlers, wsRoutes, wsConnectionCounts, pageMeta });
          }
        : undefined,
    };

    // Speed and Playground read the same route list the Studio route API serves.
    const studioRoutes = async (): Promise<import("./studio/routes").StudioRoute[]> =>
      (await studioContext.getRoutes?.()) ?? [];

    // Full request and response details for Requests (PRD-83). In memory, dev only,
    // and apart from traces, which hold no values.
    const { captureDetails, createDetailsStore } = await import("./studio/details");
    const requestDetails = studioCfg.enabled ? createDetailsStore() : null;
    const captureRequestDetails = async (req: Request, res: Response) => {
      const { decode } = await import("../../core/src/rpc/codec");
      return captureDetails(req, res, { decode });
    };
    if (requestDetails !== null) studioContext.getDetails = (id) => requestDetails.get(id);

    // Playground dry runs (PRD-82): one at a time, other app requests held meanwhile.
    const { createRequestGate, DRY_RUN_HEADER, runInRollback } = await import("./studio/dry-run");
    const dryRunGate = createRequestGate();

    function withHeaders(init: RequestInit, extra: Record<string, string>): RequestInit {
      return { ...init, headers: { ...(init.headers as Record<string, string>), ...extra } };
    }

    async function playgroundCall(
      options: import("./studio/playground").PlaygroundOptions,
      run: (
        headers: Record<string, string>,
      ) => Promise<import("./studio/playground").PlaygroundResult>,
    ): Promise<import("./studio/playground").PlaygroundResult> {
      if (!options.dryRun) return run({});
      const db = await loadDbInstance();
      if (db === null) {
        throw new Error("Dry run needs a database, and this app has no db/index.ts.");
      }
      return dryRunGate.hold(async (token, isolation) => {
        const result = await runInRollback(db._db, () => run({ [DRY_RUN_HEADER]: token }));
        return { ...result, dryRun: { rolledBack: true, isolated: !isolation.breached } };
      });
    }

    if (studioCfg.enabled && traceBuffer !== null) {
      const traces = traceBuffer;
      studioContext.getSpeed = async () => {
        const { buildSpeedReport, localImportSources } = await import("./studio/speed");
        const { stripServerExports } = await import(join(pkgCompilerDir, "src/index"));
        const readIfFile = (path: string): string | null => {
          try {
            return readFileSync(path, "utf8");
          } catch {
            return null;
          }
        };
        const pages = await Promise.all(
          (await studioRoutes())
            .filter((r) => r.kind === "page")
            .map(async (r) => {
              const source = await Bun.file(r.filePath)
                .text()
                .catch(() => "");
              const resolution = cachedRenderMode(
                r.filePath,
                r.renderModeDeclared === true ? r.renderMode : undefined,
              );
              return {
                path: r.path,
                file: relative(projectPath, r.filePath),
                renderMode: resolution.mode,
                declared: r.renderModeDeclared ?? false,
                resolution,
                hasGuard: r.hasGuard ?? false,
                source,
                layoutSources: layoutChain(routesDir, r.filePath)
                  .map(readIfFile)
                  .filter((text): text is string => text !== null),
                dependencySources: localImportSources(r.filePath, source, readIfFile),
              };
            }),
        );
        const { readRenderDefault } = await import("./build-render-modes");
        return buildSpeedReport(pages, traces.entries(), stripServerExports, {
          renderDefault: readRenderDefault(fastConfig),
        });
      };
      studioContext.getCatalog = async () => {
        const { buildCatalog } = await import("./studio/playground");
        const { lookupRpc, registeredRpcIds } = await import("../../core/src/rpc/registry");
        const rpcs = registeredRpcIds().flatMap((id) => {
          const entry = lookupRpc(id);
          return entry === undefined
            ? []
            : [{ id, describe: entry.describe, modulePath: entry.modulePath }];
        });
        // Read from source for the Playground's typed forms; never by running the module.
        const { rpcSignatures } = await import(join(pkgCompilerDir, "src/index"));
        const signatures: Record<string, ReturnType<typeof rpcSignatures>> = {};
        for (const modulePath of new Set(rpcs.map((r) => r.modulePath))) {
          const file = Bun.file(pathResolve(projectPath, modulePath));
          if (await file.exists())
            signatures[modulePath] = rpcSignatures(modulePath, await file.text());
        }
        return buildCatalog(await studioRoutes(), rpcs, projectPath, signatures);
      };
      studioContext.callRpc = async (id, args, cookie, options) => {
        const { callRpc } = await import("./studio/playground");
        const { decode, encode } = await import("../../core/src/rpc/codec");
        return playgroundCall(options, (headers) =>
          callRpc(
            { origin: `http://localhost:${server.port}`, id, args, cookie },
            {
              fetch: (url, init) => fetch(url, withHeaders(init, headers)),
              encode: (v) => encode(v),
              decode,
            },
          ),
        );
      };
      studioContext.sendRequest = async (request, cookie, options) => {
        const { sendRequest } = await import("./studio/playground");
        return playgroundCall(options, (headers) =>
          sendRequest(
            { ...request, origin: `http://localhost:${server.port}`, cookie },
            { fetch: (url, init) => fetch(url, withHeaders(init, headers)) },
          ),
        );
      };
      studioContext.saveTest = async (call, write) => {
        const { previewTest, writeTest } = await import("./studio/test-file");
        return write
          ? writeTest(projectPath, call, routesName)
          : previewTest(projectPath, call, routesName);
      };
      studioContext.applyRenderMode = async (path, write) => {
        // The mode is the one Speed suggests now, never one the browser names.
        const report = await studioContext.getSpeed?.();
        const row = report?.pages.find((p) => p.path === path);
        if (row?.suggestion == null) throw new Error(`Speed has no suggestion for ${path}.`);
        const { applyRenderMode, previewRenderMode } = await import("./studio/apply");
        const edit = (write ? applyRenderMode : previewRenderMode)(
          projectPath,
          row.file,
          row.suggestion.mode,
          routesName,
        );
        return { ...edit, file: row.file };
      };
    }

    const studioHandler = createStudioHandler(studioContext);

    // Static pages keyed by pathname, PPR shells by path plus sorted query, each
    // under its own bound. Cleared on every HMR event so edits always produce
    // fresh HTML.
    const pageCaches = {
      pages: createLruCache<import("./render-modes").CachedPage>(cacheConfig.maxEntries),
      shells: createLruCache<import("./render-modes").CachedPage>(cacheConfig.maxEntries),
    };
    setISRCacheLimit(cacheConfig.maxEntries);

    /** A cached page's loader data, for a client navigation's data request. */
    function cachedLoaderData(
      mode: string,
      cacheKey: string,
      revalidate: number,
    ): { found: true; data: unknown } | { found: false } {
      if (mode === "isr") return _cachedISRData(cacheKey, revalidate);
      const cache =
        mode === "static" ? pageCaches.pages : mode === "ppr" ? pageCaches.shells : null;
      const entry = cache?.get(cacheKey);
      return entry === undefined ? { found: false } : { found: true, data: entry.data };
    }

    const warnedFlowRoutes = new Set<string>();
    /**
     * Once per page, `fast dev`: the render used a flow on a route the client navigates
     * to without a server partial (the flow came through a layout or an imported
     * component), so a client navigation could not bring the visitor's run (PRD-150).
     */
    function warnFlowWithoutServerNav(file: string, html: string): void {
      if (warnedFlowRoutes.has(file)) return;
      const names = new Set<string>();
      for (const script of html.matchAll(
        /<script[^>]*id="fast-(?:flow-)?state"[^>]*>([\s\S]*?)<\/script>/g,
      )) {
        for (const key of script[1].matchAll(/"flow:([A-Za-z][\w-]*)/g)) names.add(key[1]);
      }
      if (Object.is(names.size, 0)) return;
      warnedFlowRoutes.add(file);
      const flows = [...names].map((name) => `"${name}"`).join(", ");
      console.warn(
        kleur.yellow(
          `[flows] ${file} renders flow ${flows} through a layout or an imported component, ` +
            `so a client navigation to it cannot bring the visitor's run. ` +
            `Add export const navigation = "server" to ${file}.`,
        ),
      );
    }

    const warnedRequestReads = new Set<string>();
    /** Once per page: a cache fill read the request, so it was not cached. */
    function warnRequestRead(
      file: string,
      mode: string,
      reads: readonly string[],
      phase: import("./render-modes").RequestReadPhase | "late",
    ): void {
      // Late reads are a development hint only.
      if (phase === "late" && !isDev) return;
      const id = `${file}:${phase}`;
      if (warnedRequestReads.has(id)) return;
      warnedRequestReads.add(id);
      // Production: one line, so an operator can see which pages never cache.
      if (phase === "fill" && !isDev) {
        console.warn(`[cache] ${file} served BYPASS: its cache fill read ${reads.join(", ")}`);
        return;
      }
      const outcome =
        phase === "fill"
          ? "while filling the cache, so it is not cached (X-Fast-Cache: BYPASS)"
          : phase === "regeneration"
            ? "in a background regeneration, so the entry was dropped and the next request fills it again"
            : "after its cache fill had finished, so the cached copy may not reflect it";
      console.warn(
        kleur.yellow(
          `[cache] ${file} has renderMode "${mode}" and read ${reads.join(", ")} ${outcome}. ` +
            `Use renderMode "ssr", or move per-user parts into <Dynamic>.`,
        ),
      );
    }
    const npmCache = new Map<string, string>();
    // Which module imports which, recorded as modules are served, so a change to
    // a shared helper can name the components that render through it.
    const importGraph = new ImportGraph();

    // Middleware is loaded once at start and again when routes change in dev.
    // Not per request: re-importing every _middleware.ts on every request would
    // reset module state a middleware legitimately holds, such as a counter.
    //
    // A built server reads the manifest, like its routes, so a compiled binary
    // with no routes directory on disk still has its middleware. Finding none there would
    // serve every protected path unguarded.
    async function loadMiddleware(): Promise<MiddlewareEntry[]> {
      const fromManifest = (
        manifest as unknown as {
          middleware?: {
            prefix: string;
            file: string;
            routes?: string[];
            load: () => unknown;
          }[];
        } | null
      )?.middleware;
      if (!isDev && fromManifest !== undefined) {
        const sources: MiddlewareSource[] = fromManifest.map((item) => ({
          filePath: item.file,
          prefix: item.prefix,
          ...(item.routes === undefined ? {} : { routes: item.routes }),
          load: item.load,
        }));
        return loadMiddlewareEntries(sources);
      }
      return scanMiddleware(routesDir, {
        bustCache: isDev,
        routeFiles: () => (routeIndex ?? createRouteIndex(routesDir, routesName)).files(),
      });
    }

    let middlewareEntries: MiddlewareEntry[] = [];
    // Set while a _middleware.ts cannot be loaded. Every app path refuses until
    // it is fixed, because the alternative is serving the paths it covers
    // without it.
    let middlewareLoadError: unknown = null;
    function setMiddleware(entries: MiddlewareEntry[]): void {
      middlewareEntries = entries;
      // What the client is told comes from the same entries the server runs.
      _setMiddlewarePrefixes(coveredPrefixes(entries));
    }
    try {
      setMiddleware(await loadMiddleware());
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      if (!isDev) {
        console.error(kleur.red(`\n✖ ${detail}\n`));
        process.exit(1);
      }
      console.error(kleur.red(`[middleware] ${detail}`));
      middlewareLoadError = error;
    }

    let middlewareRevision = 0;
    let activeMiddlewareReload = Promise.resolve();
    function reloadMiddleware(): Promise<void> {
      activeMiddlewareReload = applyMiddlewareReload(++middlewareRevision);
      return activeMiddlewareReload;
    }

    async function waitForMiddlewareReload(): Promise<void> {
      let current: Promise<void>;
      do {
        current = activeMiddlewareReload;
        await current;
      } while (current !== activeMiddlewareReload);
    }

    async function applyMiddlewareReload(revision: number): Promise<void> {
      try {
        const entries = await loadMiddleware();
        if (revision !== middlewareRevision) return;
        setMiddleware(entries);
        middlewareLoadError = null;
      } catch (error: unknown) {
        if (revision !== middlewareRevision) return;
        console.error(
          kleur.red(`[middleware] ${error instanceof Error ? error.message : String(error)}`),
        );
        middlewareLoadError = error;
      }
    }

    // Framework-owned paths never run user middleware. A root middleware that
    // refuses an unauthenticated caller would otherwise brick the dev tools, and
    // the first workaround anyone reaches for is to weaken the middleware. They
    // are answered before any app branch anyway; listing them here keeps that
    // true if the order of the fetch ever changes.
    // PRD-78: fast start answers an unexpected throw generically; the log keeps the detail.
    const hideErrors = !isDev && readHideErrors(fastConfig?.security);
    // PRD-145 FR4: the limits every JSON body is checked against, here and in rpc().
    configureJsonGuard(readJsonLimits(fastConfig?.security));
    // PRD-145 FR3: false ignores every schema, { responses: false } response schemas.
    const validationConfig = readValidationConfig(fastConfig?.validation);
    configureValidation(validationConfig);
    // fast dev names each endpoint that takes input without a schema, in the terminal and
    // in an overlay on every page, and keeps serving it: only fast build refuses.
    const devRouteIndex = routeIndex;
    const endpointCheck =
      isDev && validationConfig.mode === "required" && devRouteIndex !== null
        ? createDevEndpointCheck({
            projectPath,
            routeFiles: () => devRouteIndex.files().map((file) => file.filePath),
          })
        : null;
    let endpointIssues: EndpointProblem[] = [];
    let endpointCheckedAt = 0;
    /** Rereads changed endpoint files, at most once a second unless `now`. */
    function refreshEndpointIssues(now = false): void {
      if (endpointCheck === null) return;
      // `now` is startup and the file watcher: a server module may have been added.
      if (now) endpointCheck.invalidate();
      if (!now && Date.now() - endpointCheckedAt < 1000) return;
      endpointCheckedAt = Date.now();
      const problems = endpointCheck.check();
      const report = problems.map((problem) => problem.text).join("\n");
      if (report === endpointIssues.map((problem) => problem.text).join("\n")) return;
      const hadIssues = endpointIssues.length > 0;
      endpointIssues = problems;
      // A cached page carries the overlay it was rendered with.
      pageCaches.pages.clear();
      pageCaches.shells.clear();
      if (problems.length === 0) {
        if (hadIssues)
          console.log(kleur.green("[validation] every endpoint that takes input has a schema"));
        return;
      }
      for (const problem of problems) console.error(kleur.red(problem.text));
      console.error(kleur.red(`[validation] ${problemSummary(problems)}`));
    }
    refreshEndpointIssues(true);

    /** Logs a failure under the request id its hidden answer names, when there is one. */
    function logFailure(label: string, error: unknown, requestId: string | undefined): void {
      const prefix = requestId === undefined ? label : `${label} request ${requestId}:`;
      console.error(kleur.red(prefix), errorDetail(error));
    }

    const dispatchMiddleware = createMiddlewareDispatch({
      entries: () => middlewareEntries,
      reservedPrefixes: [
        studioCfg.mountPath,
        "/.fast/",
        HMR_PATH,
        RPC_PATH,
        reactivityWsPath,
        ...(isDev ? [CSP_REPORT_PATH] : []),
      ],
      onError: (describe, error, requestId) =>
        logFailure(`[middleware] ${describe}`, error, requestId),
      hideErrors,
    });

    let warnedApiHook = false;

    /** Runs the chain covering this request around an app response. */
    function withMiddleware(
      req: Request,
      handler: () => Response | Promise<Response>,
    ): Response | Promise<Response> {
      if (middlewareLoadError !== null) {
        return errorResponse(middlewareLoadError);
      }
      // No chain can cover any path, so the dispatch would only call the handler,
      // and a synchronous answer stays synchronous.
      if (middlewareEntries.length === 0) return handler();
      return dispatchMiddleware(req, () => {
        // A promise either way, as an async wrapper made it, without a frame of its own.
        try {
          return Promise.resolve(handler());
        } catch (error: unknown) {
          return Promise.reject(error);
        }
      });
    }

    const { devLoader, fromManifest, loadExport, manifestLoader, readExport, tableFromEntries } =
      await import("./route-table");
    type RouteEntry = import("./route-table").RouteEntry;
    const manifestModules =
      (
        manifest as unknown as {
          routes?: { modules?: { file: string; load: () => unknown }[] }[];
        }
      )?.routes ?? [];
    // Every route module import goes through here: dev needs the compiler
    // plugin registered before the first .tsx import, and a built server can
    // reach modules only through the manifest.
    const devModules = devLoader(() => devGeneration);
    const loadRouteModule: import("./route-table").ModuleLoader = isDev
      ? async (file) => {
          await ensureSsrPlugin(pkgCoreDir, pkgCompilerDir, studioCfg.enabled, projectPath);
          return devModules(file);
        }
      : manifestLoader(manifestModules);

    // ---- fast start: what a request would otherwise redo, done once here ----
    // A built app's routes, modules and files are fixed for the life of the
    // process, so none of this is looked up again per request.
    let prodTable: RouteEntry[] | null = null;
    // A manifest this version cannot read fails every request, as it always has,
    // rather than refusing to start.
    let prodTableError: unknown = null;
    const prodModules = new Map<string, Record<string, unknown>>();
    if (!isDev) {
      const loaded = manifest as unknown as import("./route-table").RouteManifest | null;
      try {
        prodTable = loaded?.routes === undefined ? [] : fromManifest(loaded).routes;
      } catch (e) {
        prodTableError = e;
      }
      for (const route of manifestModules) {
        for (const mod of route.modules ?? []) {
          try {
            prodModules.set(mod.file, (await mod.load()) as Record<string, unknown>);
          } catch {
            // Left to the request path, which loads it again and reports the failure.
          }
        }
      }
      // PRD-125: the build checks a literal titleTemplate; a computed one is checked here,
      // once, rather than failing every request under the layout.
      for (const [file, layout] of Object.entries(manifest?.layouts ?? {})) {
        let layoutModule: PageModule;
        try {
          layoutModule = await layout.load();
        } catch {
          continue;
        }
        if (layoutModule.titleTemplate === undefined) continue;
        try {
          assertTitleTemplate(layoutModule.titleTemplate, `${file} titleTemplate`);
        } catch (e) {
          console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
          process.exit(1);
        }
      }
    }

    // ---- PRD-130: server.health, answered ahead of everything else ----
    const healthModule = await import("./health");
    let health: import("./health").HealthRoute | null = null;
    {
      const healthPath = healthModule.readHealthPath(fastConfig?.server);
      if (healthPath !== null) {
        const table =
          routeIndex !== null ? tableFromEntries(routeIndex.entries()).routes : (prodTable ?? []);
        const conflict = healthModule.healthConflict(
          healthPath,
          table.map((entry) => ({
            path: entry.path,
            file: entry.file.startsWith(projectPath)
              ? relative(projectPath, entry.file)
              : entry.file,
          })),
        );
        // Checked once at startup: a route or public file added under a running fast dev is
        // shadowed by the health route until the next start.
        const publicFolder = isDev
          ? publicDir.resolvePublicDir(projectPath, fastConfig?.publicDir)
          : pathResolve(projectPath, ".fast", "dist", publicDir.BUILT_PUBLIC_DIR);
        const publicClash =
          publicFolder === null
            ? null
            : healthModule.healthPublicConflict(
                healthPath,
                publicDir.listPublicFiles(publicFolder).map((file) => file.url),
                isDev ? relative(projectPath, publicFolder) : "public",
              );
        for (const problem of [conflict, publicClash]) {
          if (problem === null) continue;
          console.error(kleur.red(`✗ ${problem}`));
          process.exit(1);
        }
        health = healthModule.createHealthRoute(healthPath);
      }
    }

    async function routeTableFor(): Promise<RouteEntry[]> {
      if (routeIndex !== null) return tableFromEntries(routeIndex.entries()).routes;
      if (prodTableError !== null) throw prodTableError;
      return prodTable ?? [];
    }

    const apiHookPath = pathResolve(routesDir, "api.ts");
    // A built app's layout module, where the client output mirrors the project.
    function builtLayoutPath(file: string): string {
      return pathResolve(
        projectPath,
        ".fast/dist/client",
        relative(projectPath, file).replace(/\.tsx$/, ".js"),
      );
    }

    /** The layout files around a page, absolute, outermost first (PRD-110). */
    function layoutFilesFor(route: LoadableRoute): string[] {
      if (routeIndex !== null) {
        const known = new Set(routeIndex.layoutFiles());
        return layoutChain(routesDir, route.filePath, (file) => known.has(file));
      }
      const pageFile = pathResolve(projectPath, route.filePath);
      const built = manifest?.layouts;
      if (built !== undefined) {
        return layoutChain(routesDir, pageFile, (file) => relative(projectPath, file) in built);
      }
      return layoutChain(routesDir, pageFile, (file) => existsSync(builtLayoutPath(file)));
    }

    /**
     * The dev boot script's route registrations (PRD-69): `current` and its layouts are
     * imported up front, every other route registers a loader for when it is visited.
     */
    function devRouteRegistrations(
      current: LoadableRoute,
      browserPath: (file: string) => string,
    ): { imports: string[]; entries: string[] } {
      const pageExports = new Map(
        (routeIndex?.files() ?? []).map((file) => [file.filePath, file.exports.names]),
      );
      return routeRegistrations(
        routes.map((r) => ({
          path: r.path,
          file: r.filePath,
          layouts: layoutFilesFor(r),
          serverNav: r.serverNav === true,
          loader: r.loader === true,
          flowSteps: r.flowSteps,
        })),
        {
          specifier: browserPath,
          preloadUrl: browserPath,
          exportsOf: (file) => pageExports.get(file) ?? routeIndex?.layoutExports(file) ?? [],
          seo: siteSeo !== null,
          eager: routes.findIndex(
            (r) => Object.is(r.filePath, current.filePath) && Object.is(r.path, current.path),
          ),
        },
      );
    }

    /** A built page's boot script, with its route and layout chunks preloaded (PRD-69). */
    function prodBootScript(route: LoadableRoute): string {
      // A build from before the client manifest boots from its unhashed entry, unpreloaded.
      if (clientManifest === null) return PROD_BOOT_SCRIPT;
      const files = [pathResolve(projectPath, route.filePath), ...layoutFilesFor(route)];
      const urls = files.flatMap((file) => builtModuleUrl(clientManifest, projectPath, file) ?? []);
      return modulePreloadLinks(urls) + bootScriptFor(clientManifest.entry);
    }

    /** Loads a layout file's module: from source in dev, from the build otherwise. */
    function loadLayoutModule(file: string): PageModule | Promise<PageModule> {
      if (isDev) return import(`${file}?update=${Date.now()}`);
      const built = manifest?.layouts?.[relative(projectPath, file)];
      if (built !== undefined) return built.load();
      return import(builtLayoutPath(file));
    }

    /** A layout module's component; the route table already refused a file without one. */
    type LayoutComponent = (props: { children: unknown }) => Node;
    function layoutComponent(module: PageModule, file: string): LayoutComponent {
      const Layout = module.default;
      if (typeof Layout !== "function") {
        throw new Error(`${relative(projectPath, file)} is a layout but has no default export.`);
      }
      return Layout as LayoutComponent;
    }

    /**
     * The page's document title (PRD-125), from its own `title`, its layouts' `title` and
     * `titleTemplate` (outermost first), the params, the loader data and the config.
     */
    function pageTitle(
      pageModule: PageModule,
      layoutModules: readonly PageModule[],
      layoutFiles: readonly string[],
      params: RouteParams,
      data: unknown,
    ): string | undefined {
      // A flow step's own title (PRD-150) stands in for the page's, under the same templates.
      const request = serverStorage.getStore()?.request;
      const stepTitle = request === undefined ? undefined : _flowPageTitle(request);
      return resolveTitle({
        page: { title: stepTitle ?? pageModule.title },
        layouts: layoutModules.map((layoutModule, i) => ({
          title: layoutModule.title,
          titleTemplate: layoutModule.titleTemplate,
          file: relative(projectPath, layoutFiles[i] ?? ""),
        })),
        params,
        data,
        config: titleConfig,
      });
    }

    /**
     * The page's description and image (PRD-127), resolved like its title; undefined
     * without a seo block, so nothing is resolved or cached for an app that has none.
     */
    function pageSeo(
      pageModule: PageModule,
      layoutModules: readonly PageModule[],
      params: RouteParams,
      data: unknown,
    ): PageSeo | undefined {
      if (siteSeo === null) return undefined;
      return resolveSeo({
        page: { description: pageModule.description, image: pageModule.image },
        layouts: layoutModules.map((layoutModule) => ({
          description: layoutModule.description,
          image: layoutModule.image,
        })),
        params,
        data,
        config: siteSeo.config,
      });
    }

    /** The shell's SEO tags for a page at `pathname`; empty without a seo block. */
    function seoTagsFor(
      title: string | undefined,
      seo: PageSeo | undefined,
      pathname: string,
    ): string {
      if (siteSeo === null) return "";
      return seoHeadHtml({
        title: title ?? DEFAULT_TITLE,
        ...seo,
        url: canonicalUrl(pathname, siteSeo.config.origin),
      });
    }

    const prodApiHook = !isDev && existsSync(apiHookPath);
    const clientDistDir = pathResolve(projectPath, ".fast", "dist", "client");
    const staticDistDir = pathResolve(projectPath, ".fast", "dist", "static");
    const clientFiles = isDev ? new Set<string>() : listFiles(clientDistDir);
    // PRD-69: the hashed entry and chunk URLs `fast build` wrote, and which files are hashed.
    const clientManifest = isDev
      ? null
      : readClientManifest(pathResolve(projectPath, ".fast", "dist"));
    const hashedClientFiles = new Set(
      (clientManifest?.hashed ?? []).map((url) => join(clientDistDir, url)),
    );
    const staticFiles = isDev ? new Set<string>() : listFiles(staticDistDir);
    // PRD-160: the modes `fast build` resolved, so an auto-static page is served as a
    // declared static one, and Studio and the MCP tools name its mode.
    if (!isDev) {
      const { loadRenderModes } = await import("./build-render-modes");
      loadRenderModes(pathResolve(projectPath, ".fast", "dist"), projectPath);
    }
    // The hashes `fast build` took from each pre-rendered page's bytes.
    const prerenderedSources = isDev ? {} : readInlineSourcesFile(staticDistDir);
    type InlineSourceList = (typeof prerenderedSources)[string];
    // Links to the CSS chunks `fast build` wrote, put in every production page.
    let prodCssLinks = "";
    if (!isDev) {
      try {
        const glob = new Bun.Glob("**/*.css");
        for await (const file of glob.scan({ cwd: clientDistDir })) {
          prodCssLinks += `    <link rel="stylesheet" href="/${file}">\n`;
        }
      } catch {
        // Ignore missing CSS
      }
      _routes.length = 0;
      registerRoutes(routes);
    }

    const ASSET_TYPES: Record<string, string> = {
      js: "application/javascript",
      css: "text/css",
      html: "text/html",
      json: "application/json",
    };

    function serveClientFile(distPath: string, req: Request): Response {
      const ext = distPath.split(".").pop();
      const headers: Record<string, string> = {
        "Content-Type": ASSET_TYPES[ext ?? ""] ?? "application/octet-stream",
      };
      // Only a name that changes with its content may be cached forever. Anything else
      // (a build from before hashing, a hand-copied file) is revalidated on every use, or
      // a returning visitor would mix chunks from two builds.
      if (hashedClientFiles.has(distPath)) {
        headers["Cache-Control"] = IMMUTABLE_CACHE_CONTROL;
        return new Response(Bun.file(distPath), { headers });
      }
      const stats = statSync(distPath);
      const etag = `W/"${stats.size.toString(36)}-${Math.floor(stats.mtimeMs).toString(36)}"`;
      headers["Cache-Control"] = "no-cache";
      headers.ETag = etag;
      if (Object.is(req.headers.get("if-none-match"), etag)) {
        return new Response(null, { status: 304, headers });
      }
      return new Response(Bun.file(distPath), { headers });
    }

    const PRERENDERED_HEADERS = {
      "Content-Type": "text/html",
      "Cache-Control": STATIC_CACHE_CONTROL,
      "X-Fast-Cache": "HIT",
    };

    // One init for every pre-rendered response: Response copies the headers it is given.
    const PRERENDERED_INIT: ResponseInit = { headers: PRERENDERED_HEADERS };

    // A page the build listed no hashes for (a build from before them), sealed
    // once from its file: every block in it was written by the build.
    const unlistedPages = new Map<string, ReturnType<typeof _sealUnmarked>>();
    for (const file of staticFiles) {
      if (!file.endsWith(".html") || prerenderedSourcesOf(file) !== undefined) continue;
      unlistedPages.set(file, _sealUnmarked(readFileSync(file, "utf8")));
    }
    if (unlistedPages.size > 0) {
      const count = unlistedPages.size;
      console.warn(
        kleur.yellow(
          `[fast] ${count} pre-rendered page${count === 1 ? " has" : "s have"} no CSP hashes in ` +
            `${INLINE_SOURCES_FILE}, so every script and style in ${count === 1 ? "it" : "them"} ` +
            `was hashed at startup. Run fast build again.`,
        ),
      );
    }

    function prerenderedSourcesOf(file: string): InlineSourceList | undefined {
      return prerenderedSources[relative(staticDistDir, file).split("\\").join("/")];
    }

    function prerenderedResponse(body: BodyInit, file: string): Response {
      const sealed = unlistedPages.get(file);
      if (sealed !== undefined) {
        return _attachInlineSources(new Response(sealed.html, PRERENDERED_INIT), sealed.sources);
      }
      const response = new Response(body, PRERENDERED_INIT);
      const sources = prerenderedSourcesOf(file);
      return sources === undefined ? response : _attachInlineSources(response, sources);
    }

    // PRD-77: read once; the headers wrap and every sealed page use it.
    const security = readSecurityConfig(fastConfig?.security);
    // A JSX <script src> on this origin or a listed one renders with Fast's mark.
    _trustAppScripts(appScriptSources(security));

    /**
     * A 500: the dev error page, sealed like a page; in production a terse page, naming the
     * request id the log line carries when errors are hidden.
     */
    function errorResponse(error: unknown, req?: Request): Response {
      // A flow page with urls sending the visitor to the current step (PRD-150). A client
      // navigation cannot act on a 302 (fetch follows it), so it gets the redirect as JSON.
      if (isRedirectError(error)) {
        const redirect = redirectResponse(error.location, error.status);
        return req !== undefined && isNavigationFetch(req) ? toNavRedirect(redirect) : redirect;
      }
      // error(404) thrown while a page renders, such as a flow's use() refusing a run. A 5xx
      // keeps the generic answer below: its message may hold internals.
      if (isClientHttpError(error)) return httpErrorPage(error);
      const init = { status: 500, headers: { "Content-Type": "text/html; charset=utf-8" } };
      if (isDev) return sealedPage(renderErrorPage(error), "ssr", init);
      if (!hideErrors) return new Response(GENERIC_ERROR_MESSAGE, init);
      const requestId = newRequestId();
      logFailure("[page]", error, requestId);
      const title = `500 ${GENERIC_ERROR_MESSAGE}`;
      return new Response(
        `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>` +
          `<body><h1>${title}</h1><p>Request id: <code>${requestId}</code></p></body></html>`,
        init,
      );
    }

    /** A page document, its marked inline blocks sealed for this response. */
    function sealedPage(html: string, renderMode: string, init: ResponseInit): Response {
      // PRD-153: with no policy to name them, a nonce or hash would only be noise in the page.
      if (!isDev && security.csp === false) return new Response(_unmarkInline(html), init);
      // In dev a hashed page lends its dev tooling a nonce: HMR rewrites style text.
      const sealed = _sealInline(html, _inlinePolicyFor(renderMode), { lendNonce: isDev });
      return _attachInlineSources(new Response(sealed.html, init), sealed.sources);
    }

    /**
     * A client navigation asking for a page's data or partial, which only the
     * route answers. The client asks through /__fast/nav and /__fast/data, which
     * the fetch turns into these headers; the headers sent straight to a page
     * URL are the pre-PRD-68 protocol, honoured on this dynamic path for one
     * release. A natively served page (prebuiltPage) no longer reads them.
     */
    function isNavigationFetch(req: Request): boolean {
      return req.headers.has("x-fast-loader") || req.headers.has("x-fast-nav");
    }

    /** privateIfCookie once the chain has answered, without an await when it answered at once. */
    function afterChain(response: Response | Promise<Response>): Response | Promise<Response> {
      return response instanceof Promise
        ? response.then(privateIfCookie)
        : privateIfCookie(response);
    }

    // ---- PRD-165: a page backed by a .md file, served as markdown ----
    // `fast build` copies each .md route as written, so `fast start` serves what the app was
    // built from even where its sources are not deployed.
    const markdownDistDir = pathResolve(projectPath, ".fast", "dist", MARKDOWN_DIST_DIR);
    const markdownFiles = isDev || !markdownOn ? new Set<string>() : listFiles(markdownDistDir);
    // Whether any built page has a markdown twin: with none, no page response varies by Accept.
    const prodHasMarkdown =
      !isDev && markdownOn && routes.some((r) => isMarkdownRouteFile(r.filePath));

    /** The file holding a .md route's markdown, or null for a route that is not backed by one. */
    function markdownFileOf(route: LoadableRoute): string | null {
      if (!isMarkdownRouteFile(route.filePath)) return null;
      const source = pathResolve(projectPath, route.filePath);
      if (isDev) return source;
      const built = pathResolve(markdownDistDir, markdownDistName(projectPath, source));
      return markdownFiles.has(built) ? built : null;
    }

    /** The page's own response, for a route with a twin, saying it varies by Accept. */
    function withTwinVary(
      route: LoadableRoute | undefined,
      req: Request,
      response: Response | Promise<Response>,
    ): Response | Promise<Response> {
      if (route === undefined || !isMarkdownRouteFile(route.filePath)) return response;
      // A Fast navigation's partial is the same whatever Accept says.
      if (isNavigationFetch(req)) return response;
      return response instanceof Promise ? response.then(varyAccept) : varyAccept(response);
    }

    /**
     * The markdown answer for a request, or null when the page dispatch answers it as before:
     * no .md suffix and no Accept for markdown, no twin, or a suffix no page claims (a file, a
     * handler or a plain 404, which the dispatch already answers). The chain runs on the page's
     * own URL, so a guard on /private/plan also guards /private/plan.md.
     */
    function answerMarkdown(req: Request, url: URL): Response | Promise<Response> | null {
      if (!Object.is(req.method, "GET") && !Object.is(req.method, "HEAD")) return null;
      // Dev rescans replace the route list; the matcher reads the registry.
      let registered = !isDev;
      const twinFor = (pathname: string): string | null => {
        if (!registered) {
          _routes.length = 0;
          registerRoutes(routes);
          registered = true;
        }
        // A dotfile is never served as a page, so it has no twin either.
        if (pathname.split("/").some((segment) => segment.startsWith("."))) return null;
        const match = matchRoute(pathname);
        if (match === null) return null;
        return markdownFileOf(match.route as LoadableRoute);
      };
      const found: { file: string | null } = { file: null };
      const decision = negotiateFormat(url.pathname, req.headers, {
        enabled: true,
        hasTwin: (pathname) => {
          found.file = twinFor(pathname);
          return found.file !== null;
        },
      });
      if (Object.is(decision.format, "html")) return null;
      if (Object.is(decision.format, "not-found")) {
        // Only a param or catch-all page would have rendered this URL as html; an exact route
        // (a handler, feed.md.ts, or a page, y.md.tsx) owns its URL and is answered as before.
        const claimed = matchRoute(url.pathname);
        if (claimed === null || isStaticPattern(claimed.route.path)) return null;
        return afterChain(withMiddleware(req, () => new Response("Not Found", { status: 404 })));
      }
      const file = found.file as string;
      return afterChain(
        withMiddleware(pageRequest(req, url, decision.pathname), async () => {
          try {
            return markdownResponse(await Bun.file(file).text());
          } catch {
            return new Response("Not Found", { status: 404 });
          }
        }),
      );
    }

    // A failure names the path, parsed only then on the paths that never parse it.
    // `handler` is the route handler answering, when one ran: only its own response check
    // is answered with declared fields.
    function routeFailed(at: URL | Request, e: unknown, handler?: unknown): Response {
      const { pathname } = at instanceof URL ? at : new URL(at.url);
      if (tracing) {
        annotateTrace({ attrs: { error: e instanceof Error ? e.message : String(e) } });
        noteErrorAt(e);
      }
      if (hideErrors) {
        const requestId = newRequestId();
        // PRD-145: a response that failed its schema is sent with only its declared fields.
        if (isOwnResponseFailure(e, typeof handler === "function" ? handler : undefined)) {
          const { response, logged } = hiddenResponseFailure(e, requestId);
          logFailure(`[route] Error handling ${pathname},`, logged, requestId);
          return response;
        }
        logFailure(`[route] Error handling ${pathname},`, e, requestId);
        return Response.json({ error: GENERIC_ERROR_MESSAGE, requestId }, { status: 500 });
      }
      console.error(kleur.red(`[route] Error handling ${pathname}: ${e}`));
      return new Response(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    function apiFailure(at: URL | Request, e: unknown, handler?: unknown): Response {
      return isHttpError(e) ? httpErrorJson(e) : routeFailed(at, e, handler);
    }

    function settleApi(
      at: URL | Request,
      result: unknown,
      handler: unknown,
    ): Response | Promise<Response> {
      if (isThenable(result)) {
        return Promise.resolve(result).then(
          (value) => settleApi(at, value, handler),
          (e: unknown) => apiFailure(at, e, handler),
        );
      }
      try {
        return ownJson(result);
      } catch (e) {
        return apiFailure(at, e, handler);
      }
    }

    function queryOf(url: URL): Record<string, string> {
      return Object.is(url.search, "") ? {} : Object.fromEntries(url.searchParams);
    }

    /**
     * A handler's context whose `url` and `query` are parsed on first read. Both
     * are taken together, so `query` is the URL as it was before the handler
     * could change it, as when both were built up front.
     */
    function lazyContext(
      req: Request,
      params: RouteParams,
      body: unknown,
    ): Record<string, unknown> {
      let url: URL | undefined;
      let query: Record<string, string> = {};
      function parse(): URL {
        if (url === undefined) {
          url = new URL(req.url);
          query = queryOf(url);
        }
        return url;
      }
      return {
        request: req,
        ..._responseScope()?.cookies?.peer,
        get url(): URL {
          return parse();
        },
        set url(value: URL) {
          parse();
          url = value;
        },
        params,
        get query(): Record<string, string> {
          parse();
          return query;
        },
        set query(value: Record<string, string>) {
          parse();
          query = value;
        },
        body,
        locals: {},
      };
    }

    type ApiHandler = (ctx: unknown) => unknown;

    /** A handler's context for a URL already parsed: `query` is built on first read (PRD-88). */
    function urlContext(
      req: Request,
      url: URL,
      params: RouteParams,
      body: unknown,
    ): Record<string, unknown> {
      // As the URL was before the handler could change it, as when it was built up front.
      const search = url.search;
      let query: Record<string, string> | undefined;
      return {
        request: req,
        ..._responseScope()?.cookies?.peer,
        url,
        params,
        get query(): Record<string, string> {
          query ??= Object.is(search, "") ? {} : Object.fromEntries(new URLSearchParams(search));
          return query;
        },
        set query(value: Record<string, string>) {
          query = value;
        },
        body,
        locals: {},
      };
    }

    /** Runs a route handler with `Fast.server`: the middleware's scope, or one of its own. */
    function inRequestScope<T>(req: Request, fn: () => T): T {
      if (serverStorage.getStore() !== undefined) return fn();
      return serverStorage.run(lazyRequestContext(req), fn);
    }

    function invokeApi(
      handler: ApiHandler,
      ctx: unknown,
      method: string,
      handlerFile: string,
    ): unknown {
      const request = (ctx as { request: Request }).request;
      if (!tracing) return inRequestScope(request, () => handler(ctx));
      annotateTrace({ kind: "api" });
      const routeFile = relative(projectPath, resolve(projectPath, handlerFile));
      return inRequestScope(request, () =>
        span(`${method} ${routeFile}`, "handler", () => handler(ctx)),
      );
    }

    /**
     * Runs a route handler. A GET whose handler returns a plain value answers
     * synchronously: no promise between Bun and the Response.
     */
    function callApi(
      req: Request,
      url: URL,
      params: RouteParams,
      method: string,
      handlerFile: string,
      handler: unknown,
      readsBody: boolean,
    ): Response | Promise<Response> {
      try {
        if (typeof handler !== "function") {
          throw new Error(`${handlerFile} exports ${method}, but not as a function.`);
        }
        const fn = handler as ApiHandler;
        if (readsBody && !Object.is(method, "GET") && !Object.is(method, "HEAD")) {
          return callApiWithBody(req, url, params, method, handlerFile, fn);
        }
        const ctx = urlContext(req, url, params, undefined);
        return settleApi(url, invokeApi(fn, ctx, method, handlerFile), fn);
      } catch (e) {
        return apiFailure(url, e, handler);
      }
    }

    function callApiWithBody(
      req: Request,
      url: URL,
      params: RouteParams,
      method: string,
      handlerFile: string,
      handler: ApiHandler,
    ): Promise<Response> {
      const at = url;
      const failed = (e: unknown): Response => apiFailure(at, e, handler);
      let parsing: Promise<Awaited<ReturnType<typeof parseRequestBody>>>;
      try {
        parsing = parseRequestBody(req);
      } catch (e) {
        return Promise.resolve(failed(e));
      }
      return parsing
        .then((parsed) => {
          if ("refused" in parsed) return parsed.refused;
          const ctx = urlContext(req, url, params, parsed.body);
          return settleApi(at, invokeApi(handler, ctx, method, handlerFile), handler);
        })
        .then(undefined, failed);
    }

    /**
     * A handler `fast start` resolved at startup, for a static path with no
     * page competing for the method: nothing is matched or parsed before it
     * runs, and any middleware chain runs around it (answerDirectChained). `plain` says the handler was proven to
     * read no url or query, so its context needs no lazy accessors.
     */
    function answerDirect(
      req: Request,
      method: string,
      handler: ApiHandler,
      plain: boolean,
      readsBody: boolean,
    ): Response | Promise<Response> {
      if (readsBody && !Object.is(method, "GET") && !Object.is(method, "HEAD")) {
        return answerDirectWithBody(req, handler, plain);
      }
      try {
        return settleApi(
          req,
          inRequestScope(req, () => handler(directContext(req, undefined, plain))),
          handler,
        );
      } catch (e) {
        return apiFailure(req, e, handler);
      }
    }

    /** answerDirect inside the chain covering the request, as the planned route runs it. */
    function answerDirectChained(
      req: Request,
      method: string,
      handler: ApiHandler,
      plain: boolean,
      readsBody: boolean,
    ): Response | Promise<Response> {
      if (middlewareEntries.length === 0)
        return answerDirect(req, method, handler, plain, readsBody);
      return withMiddleware(req, () => answerDirect(req, method, handler, plain, readsBody));
    }

    function directContext(req: Request, body: unknown, plain: boolean): unknown {
      return plain
        ? { ..._responseScope()?.cookies?.peer, request: req, params: {}, body, locals: {} }
        : lazyContext(req, {}, body);
    }

    // As callApiWithBody with no tracing and no URL, on one step after the body is read.
    // settleApi already catches, so its result is returned rather than awaited.
    function answerDirectWithBody(
      req: Request,
      handler: ApiHandler,
      plain: boolean,
    ): Promise<Response> {
      return parseRequestBody(req).then((parsed) => {
        if ("refused" in parsed) return parsed.refused;
        try {
          return settleApi(
            req,
            inRequestScope(req, () => handler(directContext(req, parsed.body, plain))),
            handler,
          );
        } catch (e) {
          return apiFailure(req, e, handler);
        }
      });
    }

    /** Whether `method`'s handler on `entry` may read `body`; unknown is yes (PRD-88 FR4). */
    function readsBodyOf(entry: RouteEntry | undefined, method: string): boolean {
      type Method = import("../../core/src/router/routes").HttpMethod;
      return entry?.ignoresBody?.includes(method as Method) !== true;
    }

    function answerApi(
      req: Request,
      url: URL,
      params: RouteParams,
      method: string,
      handlerFile: string,
      readsBody: boolean,
    ): Response | Promise<Response> {
      const preloaded = prodModules.get(handlerFile);
      if (preloaded === undefined) {
        return loadExport(loadRouteModule, handlerFile, method).then(
          (handler) => callApi(req, url, params, method, handlerFile, handler, readsBody),
          (e: unknown) => apiFailure(url, e),
        );
      }
      let handler: unknown;
      try {
        handler = readExport(preloaded, handlerFile, method);
      } catch (e) {
        return apiFailure(url, e);
      }
      return callApi(req, url, params, method, handlerFile, handler, readsBody);
    }

    // The route exists but does not answer this method. 405 with an Allow
    // header says so; falling through would render the page for a DELETE,
    // which is worse than an honest refusal.
    function refuseMethod(method: string, url: URL, allow: string[]): Response {
      if (Object.is(method, "OPTIONS")) {
        return new Response(null, {
          status: 204,
          headers: { Allow: allow.join(", ") },
        });
      }
      return new Response(
        JSON.stringify({ error: `${method} is not allowed on ${url.pathname}.` }),
        {
          status: 405,
          headers: {
            Allow: allow.join(", "),
            "Content-Type": "application/json",
          },
        },
      );
    }

    /** A copy per request, so a handler that edits its params cannot leak them into the next. */
    function freshParams(params: RouteParams): RouteParams {
      const copy: RouteParams = {};
      for (const key in params) {
        const value = params[key] as string | string[];
        copy[key] = Array.isArray(value) ? value.slice() : value;
      }
      return copy;
    }

    type PathPlan = import("./dispatch-plan").PathPlan;
    type ProdPlan = PathPlan & {
      /** The built client file this pathname names, when there is one. */
      clientFile: string | null;
      /** The pre-rendered page this pathname names, when there is one. */
      staticHtml: string | null;
      page: {
        route: LoadableRoute;
        params: RouteParams;
        step?: { readonly base: string; readonly name: string };
      } | null;
    };

    /**
     * The plan for a pathname. The file and page lookups are made on first read: a request a
     * route handler answers never reads them.
     */
    function prodPlanFor(pathname: string): ProdPlan {
      return withLookups(planPath(prodTable ?? [], routes, pathname), pathname);
    }

    function withLookups(plan: PathPlan, pathname: string): ProdPlan {
      let clientFile: string | null | undefined;
      let staticHtml: string | null | undefined;
      let page: ProdPlan["page"] | undefined;
      return {
        ...plan,
        get clientFile(): string | null {
          if (clientFile === undefined) {
            const distPath = pathResolve(clientDistDir, pathname.replace(/^\/+/, ""));
            clientFile =
              distPath.startsWith(clientDistDir) && clientFiles.has(distPath) ? distPath : null;
          }
          return clientFile;
        },
        get staticHtml(): string | null {
          if (staticHtml === undefined) {
            const file = staticFilePath(pathname, staticDistDir);
            staticHtml = file !== null && staticFiles.has(file) ? file : null;
          }
          return staticHtml;
        },
        get page(): ProdPlan["page"] {
          if (page === undefined) {
            const match = matchRoute(pathname);
            page =
              match === null
                ? null
                : {
                    route: match.route as LoadableRoute,
                    params: match.params as RouteParams,
                    step: match.step,
                  };
          }
          return page;
        },
      };
    }

    // Every static path the table knows, planned once.
    const prodPlans = new Map<string, ProdPlan>();
    for (const entry of prodTable ?? []) {
      if (isStaticPattern(entry.path)) prodPlans.set(entry.path, prodPlanFor(entry.path));
    }

    /**
     * The production app dispatch, in the order the dev dispatch runs it: route
     * handlers and 405s, then built client files, pre-rendered pages, server
     * rendered pages, and 404.
     */
    // A plan with no file and page lookups gets them only once the dispatch reaches them: a
    // request a route handler answers never builds them (PRD-153).
    function answerPlanned(
      req: Request,
      url: URL,
      plan: ProdPlan | PathPlan,
    ): Response | Promise<Response> {
      const method = req.method.toUpperCase();
      if (isPageFormPost(req, plan)) {
        return afterChain(
          withMiddleware(req, () =>
            answerPagePost(req, url, () => refuseMethod(method, url, plan.allow)),
          ),
        );
      }
      // Before the html/api split: markdown is a third answer for the same URL (PRD-165).
      if (markdownOn) {
        const markdown = answerMarkdown(req, url);
        if (markdown !== null) return markdown;
      }
      const decision = decideApi(plan, method, () => getRequestType(req));
      if (decision.kind === "handler") {
        const params = freshParams(plan.params);
        const exported = decision.exportName ?? method;
        const readsBody = readsBodyOf(plan.entry, exported);
        return withMiddleware(req, () =>
          answerApi(req, url, params, exported, decision.file, readsBody),
        );
      }
      if (decision.kind !== "none") {
        return withMiddleware(req, () => refuseMethod(method, url, decision.allow));
      }
      return answerUnhandled(
        req,
        url,
        "clientFile" in plan ? plan : withLookups(plan, url.pathname),
      );
    }

    /** answerPlanned past the route handlers: built files, pre-rendered and rendered pages. */
    function answerUnhandled(req: Request, url: URL, plan: ProdPlan): Response | Promise<Response> {
      if (plan.clientFile !== null) return serveClientFile(plan.clientFile, req);
      // A client navigation's data or partial request is answered by the route, not the file.
      if (plan.staticHtml !== null && !isNavigationFetch(req)) {
        const htmlFile = Bun.file(plan.staticHtml);
        // A pre-rendered page is still a page, so its chain still runs.
        const prerendered = afterChain(
          withMiddleware(req, () => prerenderedResponse(htmlFile, plan.staticHtml as string)),
        );
        return prodHasMarkdown ? withTwinVary(plan.page?.route, req, prerendered) : prerendered;
      }
      if (plan.page !== null) {
        const { route, step } = plan.page;
        const params = freshParams(plan.page.params);
        // After the chain: a middleware may have set a cookie on a cacheable page.
        const rendered = afterChain(
          withMiddleware(req, () => renderMatched(req, url, route, params, step)),
        );
        return prodHasMarkdown ? withTwinVary(route, req, rendered) : rendered;
      }
      // Paths no route claims still run their chain: a middleware adding
      // security headers or refusing a caller has to cover the 404 too.
      return withMiddleware(req, () => new Response("Not Found", { status: 404 }));
    }

    // Dev asset helpers, declared once rather than inside fetch on every request.

    /**
     * Prepares a project module for the browser.
     *
     * Two jobs, both about keeping server code out of the bundle:
     *
     *   - a `*.server.*` module is replaced wholesale by stand-ins carrying
     *     its export names, so the importer still links and every export
     *     throws on first use;
     *   - a route module under the routes directory loses its GET/POST/... exports, since
     *     co-locating a handler with a page would otherwise drag the
     *     handler's imports into the client build.
     *
     * The strip is scoped to the routes directory: elsewhere an uppercase `GET` export is
     * just a name, and removing it would be wrong.
     */
    async function toClientSource(filePath: string, raw: string): Promise<string> {
      if (isServerModuleSpecifier(filePath)) {
        const shown = filePath.startsWith(projectPath)
          ? filePath.slice(projectPath.length).replace(/^[/\\]/, "")
          : filePath;
        return buildServerModuleStub(shown, raw, "/@fast/core/stubs/server-module.ts");
      }
      if (isFlowModuleSpecifier(filePath)) {
        const shown = filePath.startsWith(projectPath)
          ? filePath.slice(projectPath.length).replace(/^[/\\]/, "")
          : filePath;
        return buildFlowModuleStub(shown, raw, "/@fast/core/flow/client-handle.ts");
      }
      // PRD-129: env.ts reaches the browser as its client values only.
      const envPath = appEnv === null ? null : envFilePath(projectPath);
      if (appEnv !== null && envPath !== null && Object.is(filePath, envPath)) {
        return envClientModule(appEnv.client);
      }
      let source = raw;
      if (filePath.startsWith(routesDir) && process.env.FAST_NO_STRIP !== "1") {
        // No fallback to the raw source: it would ship the handlers' server code to
        // the browser. A parse error throws, and the caller answers with it.
        const { stripServerExports } = await import(join(pkgCompilerDir, "src/index"));
        source = (stripServerExports(filePath, raw) as { code: string }).code;
      }
      if (appEnv === null || envPath === null) return source;
      const { inlineEnvReads } = await import("../../compiler/src/index");
      return inlineEnvReads(relative(projectPath, filePath), source, {
        isEnvModule: envModuleMatcher(envPath, filePath),
        client: appEnv.client,
        serverKeys: appEnv.serverKeys,
      }).code;
    }

    function remapImports(code: string, currentFilePath: string): string {
      let result = code;

      // Resolve relative imports (./ or ../) to their absolute project-root relative path.
      // This allows the browser to handle deep directory structures correctly.
      //
      // Both `import ... from` AND `export ... from` re-exports must be rewritten:
      // index.ts/client.ts are almost entirely `export { x } from "./y"`. If those
      // keep extensionless paths while `import` paths get `.ts`, the SAME module loads
      // at two URLs (/foo and /foo.ts) → two module instances → split module-level
      // state (e.g. the hydration registry), which silently breaks hydration.
      //
      // A directory import (`"."`, `".."`, `"./ui"`) is legal for TypeScript and Bun
      // but not for the browser, which rejects `"."` outright and fetches `/ui` as a
      // file. So every relative specifier is resolved to its file as Bun resolves it.
      result = result.replace(
        /((?:import|export)\b[^'"]*?\bfrom\s*['"]|import\s*['"])(\.\.?(?:\/[^'"]*)?)(['"])/g,
        (_match, p1: string, specifier: string, p3: string) => {
          const resolved = resolveRelativeImport(specifier, currentFilePath);

          // Correctly map monorepo source directories to their server-side aliases
          const monorepoMappings = [
            { dir: join(pkgCoreDir, "src"), alias: "/@fast/core" },
            { dir: join(pkgAuthDir, "src"), alias: "/@fast/auth" },
            { dir: join(pkgCompilerDir, "src"), alias: "/@fast/compiler" },
          ];

          let projectRelative = "";
          for (const mapping of monorepoMappings) {
            if (resolved.startsWith(mapping.dir)) {
              projectRelative = resolved.replace(mapping.dir, mapping.alias);
              break;
            }
          }

          // Fallback to project-relative resolution if not in a monorepo package
          if (!projectRelative) {
            projectRelative = resolved.replace(projectPath, "");
            // Ensure it's absolute from the root (not a bare specifier)
            if (!projectRelative.startsWith("/")) projectRelative = `/${projectRelative}`;
          }

          return `${p1}${projectRelative}${p3}`;
        },
      );

      // Rewrite .css imports to .css?import
      // Simple regex to find "import ... from '...css'" or "import '...css'"
      result = result.replace(
        /(import\s+.*from\s+['"])(.*\.css)(['"])/g,
        (_match, p1, p2, p3) => `${p1}${p2}?import${p3}`,
      );
      result = result.replace(
        /(import\s*)(['"])(.*\.css)(['"])/g,
        (_match, p1, p2, p3, p4) => `${p1}${p2}${p3}?import${p4}`,
      );

      // Note: we no longer use regex to rewrite bare specifiers or node: stubs.
      // This is now handled elegantly and natively by the injected <script type="importmap">.

      // Inject JSX runtime import if Bun transpiler generated jsxDEV_* calls.
      // The transpiler creates a mangled name like jsxDEV_7x81h0kn but doesn't
      // generate the import in browser target mode: we must add it.
      const jsxMatch = result.match(/\b(jsxDEV_[a-z0-9]+)\(/);
      if (jsxMatch && !result.includes("import { jsxDEV")) {
        const fnName = jsxMatch[1];
        result = `import { jsxDEV as ${fnName} } from "@fast/core/jsx-dev-runtime";\n${result}`;
      }

      // Likewise inject the Fragment binding when the transpiler emitted a
      // mangled Fragment_* reference (e.g. from <> … </> in compiler-thunked
      // <Show>/<Match> children): browser target does not generate its import.
      const fragMatch = result.match(/\b(Fragment_[a-z0-9]+)\b/);
      if (fragMatch && !result.includes("import { Fragment")) {
        const fragName = fragMatch[1];
        result = `import { Fragment as ${fragName} } from "@fast/core/jsx-dev-runtime";\n${result}`;
      }

      // Auto-inject compiler-generated symbol imports (compute, registerEvent, etc.)
      {
        // All symbols the compiler may emit: checked against the transformed output.
        const AUTO_INJECT_SYMBOLS = [
          "compute",
          "_bindSource",
          "registerEvent",
          "registerLifecycle",
          "registerValueChange",
          "registerDebouncedChange",
          "registerDebouncedClick",
          "registerClickOutside",
          "registerVisible",
          "registerHidden",
          "registerResize",
          "registerFocusWithin",
          "registerBlurWithin",
        ];

        const needed = AUTO_INJECT_SYMBOLS.filter(
          (sym) =>
            new RegExp(`\\b${sym}\\(`).test(result) &&
            !new RegExp(`\\bimport\\b[^;]*\\b${sym}\\b`).test(result) &&
            !new RegExp(`\\bfunction\\s+${sym}\\b`).test(result),
        );

        if (needed.length > 0) {
          result = `import { ${needed.join(", ")} } from "@fast/core";\n${result}`;
        }
      }

      return result;
    }

    // One log line per page render. On in dev; a production server writes one
    // only when asked, since formatting and writing it costs every request.
    const logRenders = isDev || process.env.FAST_LOG_RENDERS === "1";

    // A page's project-relative file, for traces and cache warnings; worked out once per route.
    const pageFiles = new WeakMap<LoadableRoute, string>();
    function pageFileOf(route: LoadableRoute): string {
      let file = pageFiles.get(route);
      if (file === undefined) {
        file = relative(projectPath, route.filePath);
        pageFiles.set(route, file);
      }
      return file;
    }

    interface DocumentShell {
      head: string;
      tail: string;
    }

    /**
     * An ssr page's `<html>`: the preferences the request's cookies choose (PRD-144). A
     * cached page keeps the plain tag and leaves them to the head script.
     */
    function ssrHtmlOpen(req: Request): string {
      if (documentConfig.preferences.length === 0) return htmlOpen;
      const styleAttributes = security.csp === false || security.csp.styleAttributes;
      return ssrHtmlOpenTag(documentConfig, req.headers.get("cookie"), { styleAttributes });
    }

    /**
     * The document a page's markup goes into: everything before it, and everything after.
     * `hydrate` marks the root so the built client entry hydrates it instead of mounting.
     * `title` is the page's resolved raw title; undefined is "Fast App". `html` replaces
     * the opening `<html>` tag. The preferences head script comes first in `<head>`.
     */
    function devEnvScript(): string {
      const script = isDev ? envOverlayScript(envProblem) : "";
      return script === "" ? "" : `\n    ${script}`;
    }

    function devValidationScript(): string {
      if (endpointCheck === null) return "";
      refreshEndpointIssues();
      const script = validationOverlayScript(endpointIssues);
      return script === "" ? "" : `\n    ${script}`;
    }

    /**
     * PRD-85 FR2: the dev page names the trace that served it, with its route and render mode,
     * for the Studio bridge's `page` message. Studio is dev-only, so a build never has it.
     */
    type ShellPage = { route: string; mode: string; source?: string | null };

    function traceMeta(page: ShellPage | undefined): string {
      if (!studioCfg.enabled) return "";
      const id = currentTraceId();
      if (id === null) return "";
      const source =
        page?.source === null || page?.source === undefined
          ? ""
          : ` data-mode-source="${escapeAttr(page.source)}"`;
      const about =
        page === undefined
          ? ""
          : ` data-route="${escapeAttr(page.route)}" data-mode="${escapeAttr(page.mode)}"${source}`;
      return `\n    <meta name="fast-trace" content="${escapeAttr(id)}"${about}>`;
    }

    function documentShell(
      ssrStyles: string,
      importMap: { imports: Record<string, string> } | null,
      spaBootScript: string,
      options: {
        hydrate?: boolean;
        title?: string;
        seoTags?: string;
        html?: string;
        page?: ShellPage;
      } = {},
    ): DocumentShell {
      const { hydrate = false, title, seoTags = "", html = htmlOpen, page } = options;
      return {
        head: `
<!DOCTYPE html>
${html}
<head>
    <meta charset="UTF-8">${documentConfig.preferenceHead}${DEV_HEAD_SCRIPT}${devValidationScript()}${devEnvScript()}
    ${viewportMeta}
    ${titleTag(title)}${seoTags}${appTags}
    ${ssrStyles}
${prodCssLinks}    <style${_INLINE_MARK}>
      a.active { color: #fbbf24 !important; }
    </style>
    ${importMap ? `<script type="importmap"${_INLINE_MARK}>${JSON.stringify(importMap, null, 2)}</script>` : ""}
    ${studioCfg.enabled ? `<script${_INLINE_MARK}>window.__FAST_DEVTOOLS__=true</script>${traceMeta(page)}` : ""}
</head>
<body style="margin:0">
    <div id="root"${hydrate ? ` ${HYDRATE_ROOT_ATTRIBUTE}` : ""}>`,
        tail: `</div>
    ${spaBootScript}
    ${LIVE_RELOAD_SCRIPT}
    ${fastUpdateNoticeScript(fastUpdateNoticeText)}
    ${miniStudioScript}
</body>
</html>`,
      };
    }

    type ServedMode = { mode: string | null; source: string | null };

    /**
     * PRD-85: with Studio on, a page's response (a document, a navigation partial or loader
     * data) names its route and render mode, so the bridge's `page` after a client navigation
     * says what the server served, beside the response's trace id.
     */
    function withPageHeaders(res: Response, route: string, served: ServedMode): Response {
      const named = (target: Response): Response => {
        target.headers.set("X-Fast-Route", route);
        if (served.mode !== null) target.headers.set("X-Fast-Render-Mode", served.mode);
        // PRD-160: declared, auto, or resolving (served ssr until the first resolution lands).
        if (served.source !== null) target.headers.set("X-Fast-Render-Mode-Source", served.source);
        return target;
      };
      try {
        return named(res);
      } catch {
        // Response.redirect() and fetched responses have immutable headers.
        return named(new Response(res.body, res));
      }
    }

    /** Server-renders a page into the document shell. */
    function renderPage(
      req: Request,
      url: URL,
      route: LoadableRoute,
      routeParams: RouteParams,
    ): Promise<Response> {
      if (!studioCfg.enabled) return renderPageResponse(req, url, route, routeParams, null);
      const served: ServedMode = { mode: null, source: null };
      return renderPageResponse(req, url, route, routeParams, served).then((res) =>
        withPageHeaders(res, route.path, served),
      );
    }

    function renderPageResponse(
      req: Request,
      url: URL,
      route: LoadableRoute,
      routeParams: RouteParams,
      // Filled with the render mode once the page module says it, for withPageHeaders.
      served: ServedMode | null,
    ): Promise<Response> {
      return runWithServerUrl(req, route.path, async (): Promise<Response> => {
        const tTotalStart = performance.now();
        try {
          let tCompile = 0;

          // SSR: render every layout above the matched Page around it
          const layoutFiles = layoutFilesFor(route);
          // Loaded once per request: the render and the title both read them.
          let layoutModulesLoad: Promise<PageModule[]> | undefined;
          const loadLayoutModules = (): Promise<PageModule[]> => {
            layoutModulesLoad ??= (async () => {
              const modules: PageModule[] = [];
              for (const file of layoutFiles) {
                const loadLayout = async (): Promise<PageModule> => await loadLayoutModule(file);
                modules.push(
                  tracing
                    ? await span(relative(projectPath, file), "compile", loadLayout)
                    : await loadLayout(),
                );
              }
              return modules;
            })();
            return layoutModulesLoad;
          };

          if (isDev) {
            await ensureSsrPlugin(pkgCoreDir, pkgCompilerDir, studioCfg.enabled, projectPath);
          }

          // Populate Fast.url (href + route pattern → params/query) BEFORE evaluating
          // the page module, so module-level query() getters can read url.params etc.
          _setSSRUrl(url.pathname + url.search, route.path);

          const loadPageModule = async () => {
            if (route.load) return await route.load();
            const manifestRoute = manifest?.routes.find((r) => r.path === route.path);
            if (manifestRoute?.load) return await manifestRoute.load();
            const modulePath = isDev
              ? route.filePath
              : pathResolve(
                  projectPath,
                  ".fast/dist/client",
                  // Manifest paths are project-relative ("routes/x/index.tsx")
                  // and the client output mirrors the project, so no
                  // build-machine prefix has to match at runtime.
                  route.filePath.replace(/\.tsx?$/, ".js"),
                );
            return await import(isDev ? `${modulePath}?update=${Date.now()}` : modulePath);
          };
          const pageFile = pageFileOf(route);
          const metaModule = tracing
            ? await span(pageFile, "load", loadPageModule)
            : await loadPageModule();
          // PRD-49: a form post's render is this visitor's alone, whatever the page caches.
          const formPostStatus = formPostRenders.get(req);
          const resolvedMode =
            formPostStatus === undefined
              ? cachedRenderMode(
                  pathResolve(projectPath, route.filePath),
                  metaModule.renderMode || undefined,
                  url.pathname,
                )
              : null;
          const pageRenderMode = resolvedMode?.mode ?? "ssr";
          if (served !== null) {
            served.mode = pageRenderMode;
            served.source = resolvedMode === null ? null : modeSource(resolvedMode);
          }
          if (tracing) {
            annotateTrace({
              kind: "page",
              attrs: {
                file: pageFile,
                renderMode: pageRenderMode,
                renderModeDeclared: typeof metaModule.renderMode === "string",
                layout: layoutFiles.length > 0,
              },
            });
          }
          const patchDelay = metaModule.pprPatchDelay || 0;
          // Not `||`: revalidate = 0 means render on every request.
          const revalidate = typeof metaModule.revalidate === "number" ? metaModule.revalidate : 60;

          const isStaticPage = pageRenderMode === "static";
          const isCachedPage = isStaticPage || pageRenderMode === "isr" || pageRenderMode === "ppr";
          // Static: one page per path. ISR and PPR: the path plus sorted query.
          const cacheKey =
            pageRenderMode === "isr" || pageRenderMode === "ppr" ? pageCacheKey(url) : url.pathname;
          // The href the loader data is recorded under, matching what was cached.
          const loaderHref = isCachedPage ? cacheKey : url.pathname + url.search;

          // A static page ignores the query string, so its loader never sees one.
          const loaderArgs = {
            get ip() {
              return serverStorage.getStore()?.ip;
            },
            get protocol() {
              return serverStorage.getStore()?.protocol;
            },
            url: isStaticPage ? new URL(url.pathname, url.origin) : url,
            params: routeParams,
            query: isStaticPage ? {} : Object.fromEntries(url.searchParams),
            request: req,
            locals: {},
          };

          // A client navigation to a route with a loader asks for its data alone.
          if (req.headers.get("x-fast-loader") === "1") {
            const cached = isCachedPage
              ? cachedLoaderData(pageRenderMode, cacheKey, revalidate)
              : { found: false as const };
            if (cached.found) return loaderReply({ kind: "data", data: cached.data });
            return loaderReply(await runLoader(metaModule, loaderArgs, route.path));
          }

          // PRD-33.4: server-driven navigation. A Fast nav request
          // (X-Fast-Nav: 1) to a route that opted in (navigation === "server")
          // receives a JSON partial: the page rendered WITHOUT its layout,
          // plus the resolved title and hydration state. The client swaps it
          // into the Outlet, keeping the layout (and its state) mounted.
          //
          // A covered path gets the partial whatever the page declared: the
          // client forces nav-fetch there so the middleware sees the
          // navigation, and must be answered in the shape it asked for.
          const coveredByMiddleware = isCoveredPath(middlewarePrefixes(), url.pathname);
          if (
            req.headers.get("x-fast-nav") === "1" &&
            // A page that renders a flow is server-nav whatever it exports: the route
            // table marks it, and only the partial carries the visitor's run (PRD-150).
            (metaModule.navigation === "server" ||
              Object.is(route.serverNav, true) ||
              coveredByMiddleware)
          ) {
            const Page = metaModule.default;
            if (Page) {
              // Await module-level query() promises so server data is ready.
              const navPromises: Promise<void>[] = [];
              const navKeyed: { key: string; peek: () => unknown }[] = [];
              for (const key of Object.keys(metaModule)) {
                const val = metaModule[key];
                if (val && typeof val === "object" && val._ssrPromise instanceof Promise) {
                  navPromises.push(val._ssrPromise);
                  if (typeof val._ssrKey === "string") {
                    navKeyed.push({ key: val._ssrKey, peek: () => val.data.peek() });
                  }
                }
              }
              if (navPromises.length > 0) await Promise.allSettled(navPromises);
              const navQueryState: Record<string, unknown> = {};
              for (const q of navKeyed) navQueryState[`q:${q.key}`] = q.peek();

              const navStyles = new Set<string>();
              const navLoad = await runLoader(metaModule, loaderArgs, route.path);
              if (navLoad.kind === "response" || navLoad.kind === "error") {
                return loaderReply(navLoad);
              }
              if (navLoad.kind === "data") {
                navQueryState[LOADER_STATE_KEY] = {
                  href: url.pathname + url.search,
                  data: navLoad.data,
                };
              }
              const full = await renderToString(
                () => _pageResultSSR(Page(pageProps(routeParams, navLoad.data))),
                { styles: navStyles, state: navQueryState },
              );

              // Split the appended <script id="fast-state"> from the markup: only the
              // trailing one is Fast's, never one inside innerHTML content.
              let navState: Record<string, unknown> = {};
              const { markup, stateJson } = _splitStateScript(full);
              if (stateJson !== null) {
                try {
                  navState = JSON.parse(stateJson);
                } catch {
                  navState = {};
                }
              }
              // Inserted as inert HTML, so its scripts never run and it needs no nonce.
              const partialHtml = _unmarkInline(markup);

              const navLayouts = await loadLayoutModules();
              const navData = navLoad.kind === "data" ? navLoad.data : undefined;
              const title = pageTitle(metaModule, navLayouts, layoutFiles, routeParams, navData);
              const seo = pageSeo(metaModule, navLayouts, routeParams, navData);

              return navPartialReply({
                html: partialHtml,
                // The default too, so a client navigation never keeps the last page's title.
                head: { title: title ?? DEFAULT_TITLE, ...seo },
                state: navState,
              });
            }
          }

          // Filled in by renderFactory while it awaits the page module's
          // queries, then embedded in the page's hydration state below.
          const hydrationState: Record<string, unknown> = {};
          // The posted values and errors, so a page whose script did load keeps showing them.
          if (formPostStatus !== undefined) Object.assign(hydrationState, _formPostState());

          // A cache fill is served to every later visitor, so what its loader
          // and render read from the request is recorded and makes the result
          // uncacheable. A static page's fill sees the request without its query.
          // The URL is not recorded as a read, so its origin is the configured
          // one, never the Host header this visitor sent: a fill that renders
          // the origin would otherwise hand that host to everyone.
          const trackFill = (): import("./render-modes").FillTracker => {
            const fillUrl = new URL(
              url.pathname + (isStaticPage ? "" : url.search),
              fillOrigin ?? server.url.origin,
            );
            const tracked = trackRequestReads(req, serverStorage.getStore(), fillUrl.href);
            const scope = tracked.context;
            return {
              request: tracked.request,
              run: (fn) => (scope === undefined ? fn() : serverStorage.run(scope, fn)),
              reads: tracked.reads,
              seal: () =>
                tracked.seal((what) => warnRequestRead(pageFile, pageRenderMode, [what], "late")),
            };
          };

          // Runs only when the page actually renders: a cached page's HTML
          // already carries the loader data in its hydration state.
          const loadPage = async (
            fillRequest?: Request,
          ): Promise<import("./render-modes").PageLoad> => {
            const pageLoad = await runLoader(
              metaModule,
              fillRequest === undefined
                ? loaderArgs
                : {
                    params: loaderArgs.params,
                    query: loaderArgs.query,
                    locals: loaderArgs.locals,
                    get ip() {
                      return loaderArgs.ip;
                    },
                    get protocol() {
                      return loaderArgs.protocol;
                    },
                    request: fillRequest,
                    url: new URL(fillRequest.url),
                  },
              route.path,
            );
            // A loader may answer for the page: a redirect, a 404.
            if (pageLoad.kind === "response") {
              return { kind: "answer", response: pageLoad.response };
            }
            if (pageLoad.kind === "error") {
              return { kind: "answer", response: httpErrorPage(pageLoad.error) };
            }
            if (pageLoad.kind === "data") {
              hydrationState[LOADER_STATE_KEY] = isStaticPage
                ? { href: loaderHref, data: pageLoad.data, pathOnly: true }
                : { href: loaderHref, data: pageLoad.data };
            }
            return { kind: "data", data: pageLoad.data };
          };

          const renderFactory = async (pageData: unknown) => {
            const tCompStart = performance.now();
            const module = tracing
              ? await span(pageFile, "compile", loadPageModule)
              : await loadPageModule();
            const Page = module.default;
            if (!Page) throw new Error("Default export missing in page");

            // Await any module-level query() _ssrPromises so data is ready
            // before renderToString executes the component tree.
            const ssrPromises: Promise<void>[] = [];
            const keyedQueries: { key: string; peek: () => unknown }[] = [];
            for (const key of Object.keys(module)) {
              const val = module[key];
              if (val && typeof val === "object" && val._ssrPromise instanceof Promise) {
                ssrPromises.push(val._ssrPromise);
                // A query given a hydration key hands its result to the
                // browser through the page's state, so the client's first
                // render matches this one. Without that the trees diverge and
                // every hydration id after the divergence shifts.
                if (typeof val._ssrKey === "string") {
                  keyedQueries.push({ key: val._ssrKey, peek: () => val.data.peek() });
                }
              }
            }
            if (ssrPromises.length > 0) {
              if (tracing) {
                await span("module queries", "load", () => Promise.allSettled(ssrPromises), {
                  count: ssrPromises.length,
                });
              } else {
                await Promise.allSettled(ssrPromises);
              }
            }
            for (const q of keyedQueries) {
              hydrationState[`q:${q.key}`] = q.peek();
            }

            const layoutModules = await loadLayoutModules();
            const layouts = layoutModules.map((layoutModule, i) =>
              layoutComponent(layoutModule, layoutFiles[i] as string),
            );
            tCompile += performance.now() - tCompStart;

            // Render through the Outlet's SSR helper so the server HTML
            // carries <!--outlet-N-start/end--> anchors. The client Outlet
            // adopts these during hydration to enable SPA route-swapping.
            return _renderOutletSSR({
              layouts,
              page: Page as (props: Record<string, unknown>) => Node,
              params: routeParams,
              data: pageData,
            });
          };

          // The request scope's own set, so the render runs in that scope instead of a copy.
          const collectedStyles = serverStorage.getStore()?.styles ?? new Set<string>();
          const tSsrStart = performance.now();
          const render = (): ReturnType<typeof renderForMode> =>
            renderForMode(renderFactory, pageRenderMode as import("./render-modes").DevRenderMode, {
              caches: pageCaches,
              cacheKey,
              styles: collectedStyles,
              patchDelay,
              revalidate,
              hydrationState,
              load: loadPage,
              track: isCachedPage ? trackFill : undefined,
              markInline: true,
              title: async (data) =>
                pageTitle(metaModule, await loadLayoutModules(), layoutFiles, routeParams, data),
              seo:
                siteSeo === null
                  ? undefined
                  : async (data) =>
                      pageSeo(metaModule, await loadLayoutModules(), routeParams, data),
              onRequestRead: (reads, phase) =>
                warnRequestRead(pageFile, pageRenderMode, reads, phase),
            });
          const rendered = tracing
            ? await span(pageRenderMode, "render", render, { renderMode: pageRenderMode })
            : await render();
          if (rendered.answer !== undefined) return rendered.answer;
          const ssrContent = rendered.content;
          if (
            isDev &&
            !Object.is(route.serverNav, true) &&
            !Object.is(metaModule.navigation, "server") &&
            !coveredByMiddleware
          ) {
            warnFlowWithoutServerNav(pageFile, ssrContent);
          }
          const tSsr = performance.now() - tSsrStart - tCompile;

          // Client-side route registrations, for the dev boot script only; a build boots
          // from client-entry.js. This page's route and its layouts are imported up front,
          // every other route when it is visited (PRD-69).
          const browserPath = (file: string): string =>
            `/${routesName}${file.replace(routesDir, "").split("\\").join("/")}`;
          const { imports: routeImports, entries: routeEntries } = isDev
            ? devRouteRegistrations(route, browserPath)
            : { imports: [], entries: [] };

          const layoutImport = [
            ...titleConfigStatements(titleConfig),
            ...seoConfigStatements(siteSeo),
            ...ariaCurrentStatements(fastConfig),
          ].join("\n        ");

          // Static, ISR and PPR pages hydrate like SSR pages: hydration adopts
          // the cached HTML instead of re-rendering it (PRD-103). A page that
          // exports `hydrate = false` gets no client script at all.
          const hydratePage = metaModule.hydrate !== false;

          // --- Generate Native Import Map ---
          let importMap: { imports: Record<string, string> } | null = null;
          if (isDev && hydratePage) {
            importMap = {
              imports: {
                ...DEV_CORE_IMPORTS,

                // Node sub stubs
                "node:async_hooks": "/@fast/core/stubs/async-hooks.ts",
                async_hooks: "/@fast/core/stubs/async-hooks.ts",
                "node:path": "/@fast/core/stubs/node.ts",
                "node:fs": "/@fast/core/stubs/node.ts",
                "node:fs/promises": "/@fast/core/stubs/node.ts",
                "fs/promises": "/@fast/core/stubs/node.ts",
                path: "/@fast/core/stubs/node.ts",
                fs: "/@fast/core/stubs/node.ts",

                // Bun-only API stubs
                "bun:sqlite": "/@fast/core/stubs/bun-sqlite.ts",

                // Stand-ins for *.server.* modules in the client build.
                "@fast/core/stubs/server-module": "/@fast/core/stubs/server-module.ts",
              },
            };

            // Dynamically load project dependencies
            try {
              const pkgJsonStr = await Bun.file(resolve(projectPath, "package.json")).text();
              const pkgJson = JSON.parse(pkgJsonStr);
              const allDeps = {
                ...(pkgJson.dependencies || {}),
                ...(pkgJson.devDependencies || {}),
              };

              for (const dep of Object.keys(allDeps)) {
                if (importMap.imports[dep]) continue; // Skip if manually mapped (e.g. @fast/core)
                // Map the exact package name
                importMap.imports[dep] = `/@npm/${dep}`;
                // Map subpaths (deep imports like "prismjs/components/...")
                importMap.imports[`${dep}/`] = `/@npm/${dep}/`;
              }
            } catch (e) {
              console.warn(`[fast] Failed to read package.json for import map generation: ${e}`);
            }
          }
          // --- End Import Map ---

          let spaBootScript = "";

          // Studio devtools: a side-effecting import placed BEFORE the page modules so
          // the reactivity collector is installed before any app signal is created.
          const studioBridgeImport = studioCfg.enabled
            ? `import "@fast/core/studio-bridge";\n        `
            : "";
          // PRD-85: how long hydration (or the client mount) took, for the bridge's page message.
          const hydratedEvent =
            'window.dispatchEvent(new CustomEvent("fast:hydrated", { detail: performance.now() - hydrateStart }));';

          if (hydratePage) {
            if (isDev) {
              if (pageRenderMode === "ssr" || isCachedPage) {
                spaBootScript = `<script type="module"${_INLINE_MARK}>
        // Records every mounted component instance so a later edit can swap it.
        // This has to run before hydration: an instance that mounts while the
        // registry is off is invisible to the swap, and the update then reports
        // success having replaced nothing.
        import { _setHmrEnabled } from "/@fast/core/hmr/registry.ts";
        // Persist sets up synchronously in dev, as in a build of an app that uses it (PRD-140).
        import "/@fast/core/reactivity/persist.ts";
        _setHmrEnabled(true);
        ${studioFrameImport}${studioBridgeImport}import { _loadRouteFor, registerRoutes, hydrateApp, initRouter, Outlet } from "@fast/core/client";
        ${layoutImport}
        ${routeImports.join("\n        ")}

        // Every file route, for client-side navigation: this page's is imported above, the
        // others load when visited (PRD-69).
        registerRoutes([${routeEntries.join(", ")}]);

        if (await _loadRouteFor(location.pathname)) {
          // Intercept same-origin <a> clicks for SPA navigation (no full reload)
          initRouter();

          // Hydrate the existing SSR DOM instead of wiping it
          ${studioCfg.enabled ? "const hydrateStart = performance.now();" : ""}
          hydrateApp(Outlet);
          ${studioCfg.enabled ? hydratedEvent : ""}

          console.log("⚡ Fast: Hydrated!");
        }
    </script>`;
              } else {
                spaBootScript = `<script type="module"${_INLINE_MARK}>
        // Records every mounted component instance so a later edit can swap it.
        // This has to run before hydration: an instance that mounts while the
        // registry is off is invisible to the swap, and the update then reports
        // success having replaced nothing.
        import { _setHmrEnabled } from "/@fast/core/hmr/registry.ts";
        // Persist sets up synchronously in dev, as in a build of an app that uses it (PRD-140).
        import "/@fast/core/reactivity/persist.ts";
        _setHmrEnabled(true);
        ${studioFrameImport}${studioBridgeImport}import { _loadRouteFor, registerRoutes, Outlet } from "@fast/core/client";
        ${layoutImport}
        ${routeImports.join("\n        ")}

        // Every file route, for client-side navigation: this page's is imported above, the
        // others load when visited (PRD-69).
        registerRoutes([${routeEntries.join(", ")}]);

        if (await _loadRouteFor(location.pathname)) {
          // Mount SPA (Wipe DOM - CSR mode)
          const root = document.getElementById("root");
          root.innerHTML = "";
          ${studioCfg.enabled ? "const hydrateStart = performance.now();" : ""}
          root.appendChild(Outlet());
          ${studioCfg.enabled ? hydratedEvent : ""}

          console.log("⚡ Fast: SPA mounted!");
        }
    </script>`;
              }
            } else {
              spaBootScript = prodBootScript(route);
            }
          }

          // Process all CSS files collected during SSR (Dev). Production links the
          // CSS chunks 'fast build' wrote, listed once at startup (prodCssLinks).
          let ssrStyles = "";

          if (isDev) {
            const stylePaths = Array.from(new Set([...ssrStylesheets, ...collectedStyles]));
            const contents = await Promise.all(
              stylePaths.map((path) => processCSS(path, projectPath)),
            );
            ssrStyles = contents
              .map((css: string, i: number) => {
                if (!css) return "";
                // Relative to the project so the client can refetch it by URL.
                const href = relative(projectPath, stylePaths[i] as string);
                return hmrStyleTag(href, css);
              })
              .filter(Boolean)
              .join("\n");
          }

          const shell = documentShell(ssrStyles, importMap, spaBootScript, {
            hydrate: hydratePage && (pageRenderMode === "ssr" || isCachedPage),
            title: rendered.title,
            seoTags: seoTagsFor(rendered.title, rendered.seo, url.pathname),
            html: pageRenderMode === "ssr" ? ssrHtmlOpen(req) : htmlOpen,
            page: { route: route.path, mode: pageRenderMode, source: served?.source ?? null },
          });
          const html = shell.head + ssrContent + shell.tail;

          if (logRenders) {
            const tTotal = performance.now() - tTotalStart;
            console.log(
              kleur.dim(`[200] ${req.method} ${url.pathname} — `) +
                kleur.cyan(`Compile: ${Math.round(tCompile)}ms`) +
                kleur.dim(" | ") +
                kleur.magenta(`SSR: ${Math.round(tSsr)}ms`) +
                kleur.dim(" | ") +
                kleur.green(`Total: ${Math.round(tTotal)}ms`),
            );
          }
          if (tracing) {
            annotateTrace({
              attrs: {
                htmlBytes: Buffer.byteLength(html),
                hydrationStateBytes: Buffer.byteLength(JSON.stringify(hydrationState)),
              },
            });
          }

          if (formPostStatus !== undefined) {
            return sealedPage(html, pageRenderMode, {
              status: formPostStatus,
              headers: { "Content-Type": "text/html", "Cache-Control": "private, no-store" },
            });
          }
          return sealedPage(html, pageRenderMode, {
            headers: { ...rendered.headers, "Content-Type": "text/html" },
          });
        } catch (err) {
          // Hidden, errorResponse logs it under the request id it answers with.
          if (!hideErrors && !isClientHttpError(err) && !isRedirectError(err)) console.error(err);
          annotateTrace({
            attrs: { error: err instanceof Error ? err.message : String(err) },
          });
          if (tracing) noteErrorAt(err);
          // Dev: return a styled error page with message + source-mapped stack.
          // Production: a terse 500 (no internals leaked).
          return errorResponse(err, req);
        }
      });
    }

    /**
     * The app's own link page, `routes/_flow-link.tsx` (PRD-150, 12a): its default export,
     * given the page's props, rendered on the server alone. Null when the app has none.
     */
    function flowLinkPage():
      | ((props: import("../../core/src/flow/link-endpoint").FlowLinkPageProps) => Promise<string>)
      | undefined {
      // A built server reads it from the manifest, which a binary without sources carries.
      const built = isDev ? undefined : (manifest?.flowLinkPage ?? undefined);
      const file =
        built?.filePath ??
        FLOW_LINK_PAGE_EXTENSIONS.map((ext) => join(routesDir, `_flow-link.${ext}`)).find(
          (candidate) => existsSync(candidate),
        );
      if (file === undefined) return undefined;
      return async (props) => {
        if (isDev)
          await ensureSsrPlugin(pkgCoreDir, pkgCompilerDir, studioCfg.enabled, projectPath);
        const module = (await (built
          ? built.load()
          : import(isDev ? `${file}?update=${Date.now()}` : file))) as { default?: unknown };
        if (typeof module.default !== "function") {
          throw new Error(`${file} has no default export to render.`);
        }
        const { h } = await import("../../core/src/dom/h");
        const Component = module.default as (props: unknown) => Node;
        const html = await renderToString(() => h(Component as never, props as never) as Node);
        return _splitStateScript(html).markup;
      };
    }

    /**
     * renderPage for a match, which may have come through a flow step (PRD-150 urls):
     * `<page>/<step>` renders the page, and is a 404 unless a flow on it took the step.
     */
    async function renderMatched(
      req: Request,
      url: URL,
      route: LoadableRoute,
      params: RouteParams,
      step: { readonly base: string; readonly name: string } | undefined,
    ): Promise<Response> {
      if (step === undefined) return renderPage(req, url, route, params);
      _markFlowStep(req, step.base, step.name);
      const response = await renderPage(req, url, route, params);
      if (_flowStepClaimed(req)) return response;
      return new Response("Not Found", { status: 404 });
    }

    // Settles once every .server module is registered. The server listens before the
    // modules finish importing, and a call in that gap would find no function: a 400.
    let rpcModulesReady: Promise<unknown> = Promise.resolve();

    // ---- PRD-49: a <Form> posted without JavaScript ----
    // The status a form post's render answers with; its render is never cached.
    const formPostRenders = new WeakMap<Request, number>();

    /** A form-encoded POST to a page no POST handler answers: a <Form> posted natively. */
    function isPageFormPost(req: Request, plan: PathPlan): boolean {
      return (
        Object.is(req.method.toUpperCase(), "POST") &&
        plan.hasPage &&
        plan.entry?.methods.POST === undefined &&
        isFormBody(req)
      );
    }

    /**
     * Answers a <Form> post (CSRF and the body limit already passed): the action id is
     * looked up before any app code runs, then core decodes, validates and calls it.
     * A body naming no action keeps the answer the page gave before PRD-49.
     */
    async function answerPagePost(
      req: Request,
      url: URL,
      refuse: () => Response,
    ): Promise<Response> {
      await rpcModulesReady;
      const match = matchRoute(url.pathname);
      if (match === null) return refuse();
      const route = match.route as LoadableRoute;
      // Each render gets the post's own copy (its body still readable), forced fresh.
      const render = (status: number, fresh: Request): Promise<Response> => {
        formPostRenders.set(fresh, status);
        return renderMatched(
          fresh,
          url,
          route,
          freshParams(match.params as RouteParams),
          match.step,
        );
      };
      const answered = await answerFormPost(req, {
        page: route.path,
        discover: async (fresh) => {
          await render(200, fresh);
        },
        render,
        hideErrors,
        onError: (error, requestId) =>
          logFailure(`[form] ${url.pathname} action threw`, error, requestId),
      });
      return answered ?? refuse();
    }

    // PRD-150: the flow event endpoint, set once flows have started; an app with no flow
    // has no such route, so the path falls through to the app like any other.
    let flowEvents: ((req: Request) => Promise<Response>) | null = null;
    // The email links a flow's link() makes land under /_fast/link/ (PRD-150 FR6).
    const isFlowEventPath = (pathname: string): boolean =>
      flowEvents !== null &&
      (pathname.startsWith(`${FLOW_EVENT_PATH}/`) || pathname.startsWith(`${FLOW_LINK_PATH}/`));

    // Studio's own paths and HMR are skipped so traces show only what the app answered.
    const untracedPrefixes = [studioCfg.mountPath, HMR_PATH, CSP_REPORT_PATH];
    const serveOptions: Parameters<typeof Bun.serve<WsData>>[0] = {
      port,
      async fetch(incoming, server) {
        let req = incoming;
        let url = new URL(req.url);
        // A client navigation's /__fast/nav or /__fast/data URL is answered as
        // the page's own URL with the navigation headers, so everything below
        // (middleware included) sees the request it always saw.
        const navigation = navigationRequest(req, url);
        if (navigation instanceof Response) return navigation;
        if (navigation !== null) {
          req = navigation;
          url = new URL(req.url);
        }

        // Fast Studio reactivity bridge — the app page streams its signal graph here.
        // Upgraded before the studio handler (which would 404 unknown studio paths).
        if (reactivityHub && url.pathname === reactivityWsPath) {
          // Only the app's own pages: another site the developer has open could otherwise feed
          // Studio made-up actions, or hear its highlights. Compared by host, so a TLS-terminating
          // proxy in front of `fast dev` still works; a client with no Origin is not a browser
          // page and must be on this machine.
          const allowed = allowStudioSocket(
            req.headers.get("origin"),
            req.headers.get("host") ?? url.host,
            server.requestIP(req)?.address ?? null,
          );
          if (!allowed) {
            return new Response("Cross-origin Studio socket refused", { status: 403 });
          }
          const ok = server.upgrade(req, {
            data: { isReactivity: true, tab: url.searchParams.get("tab") },
          });
          return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
        }

        // Fast Studio — same-origin dashboard. Handled before app routing so the
        // reserved /__studio prefix can never be shadowed by a user route.
        if (isStudioPath(url.pathname, studioCfg.mountPath)) {
          const studioRes = studioHandler(req);
          if (studioRes) return studioRes;
        }

        // A socket shares its URL with the page and the handlers, so only a real
        // upgrade request is claimed; a plain GET still renders the page.
        if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
          const table = await routeTableFor();
          const entry = table.find(
            (e) => e.socketFile !== undefined && matchPath(e.path, url.pathname) !== null,
          );
          const socketFile = entry?.socketFile;
          if (entry !== undefined && socketFile !== undefined) {
            const params = matchPath(entry.path, url.pathname) ?? {};
            const definition = await socketDefinitionFor(socketFile);
            const accepted: { ok: boolean; data: unknown } = { ok: false, data: undefined };
            const proceed = new Response(null, { status: 204 });
            // The hook runs inside the middleware chain, so a middleware that
            // refuses this URL refuses the socket.
            const response = await withMiddleware(req, async () => {
              const outcome = await runSocketUpgrade(
                definition,
                {
                  request: req,
                  url,
                  params,
                  query: Object.fromEntries(url.searchParams),
                  locals: {},
                },
                (error) => console.error(kleur.red(`[ws] upgrade for ${entry.path} threw:`), error),
              );
              if (!outcome.ok) return outcome.response;
              accepted.ok = true;
              accepted.data = outcome.data;
              return proceed;
            });
            if (!admitsUpgrade(response, accepted.ok)) {
              if (isDev) {
                console.warn(
                  kleur.yellow(
                    `[ws] ${url.pathname}: upgrade request answered ${response.status}, not upgraded`,
                  ),
                );
              }
              return response;
            }
            const upgraded = server.upgrade(req, {
              data: { isUserWS: true, path: entry.path, file: socketFile, data: accepted.data },
            });
            return upgraded ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
          }
        }

        // Every server function a browser can reach arrives here. One path for
        // the whole application, so there is one place to apply authentication
        // and, when PRD-48 lands, middleware.
        if (url.pathname === RPC_PATH) {
          // No chain to select while a middleware cannot load, so no call runs.
          if (middlewareLoadError !== null) {
            return Response.json({ ok: false, error: "Internal Server Error" }, { status: 500 });
          }
          return rpcModulesReady.then(() =>
            handleRpcRequest(req, {
              withContext: withRequestContext,
              // Registered module paths are project-relative, so the pages
              // directory is too, or every function would map to the root chain.
              middleware: {
                entries: middlewareEntries,
                routesDir: relative(projectPath, routesDir),
              },
              // The client is told the message, or with errors hidden a request id, so the
              // server log is the only place the rest of it exists.
              onError: (describe, error, requestId) => {
                // The mini studio's error card names where it was thrown (PRD-85).
                if (tracing) noteErrorAt(error);
                logFailure(`[rpc] ${describe} threw`, error, requestId);
              },
              hideErrors,
            }),
          );
        }

        // PRD-150: a page's flow events, checked for CSRF, from, access() and input, and
        // GET /_fast/flow/<name>, the live stream of its run.
        if (isFlowEventPath(url.pathname)) {
          if (middlewareLoadError !== null) {
            return Response.json({ ok: false, error: "Internal Server Error" }, { status: 500 });
          }
          return (flowEvents as (req: Request) => Promise<Response>)(req);
        }

        // WebSocket upgrade for live reload
        if (url.pathname === HMR_PATH) {
          const ok = server.upgrade(req, { data: { isHMR: true } });
          return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
        }

        if (isDev && url.pathname === CSP_REPORT_PATH && req.method === "POST") {
          return receiveViolationRequest(req, violationLog);
        }

        // PRD-106: in `fast start` Bun's router serves public files; this catches
        // only the names it cannot key. Dev looks below, after its own handlers.
        if (!isDev) {
          const publicFile = publicServer?.answer(req, url.pathname) ?? null;
          if (publicFile !== null) return publicFile;
        }

        // --- API Middleware Hook ---
        // Runs ahead of the middleware chain, as it always ran ahead of
        // everything, which is one reason it is on its way out.
        // Dev looks for the file per request, so adding one takes effect; a
        // built app's files are fixed, so `fast start` looked once at startup.
        if (isDev ? existsSync(apiHookPath) : prodApiHook) {
          if (!warnedApiHook) {
            warnedApiHook = true;
            console.warn(
              kleur.yellow(
                `[api] ${routesName}/api.ts is deprecated. Move it to ${routesName}/_middleware.ts; ` +
                  "this hook is removed in PRD-56.",
              ),
            );
          }
          try {
            const apiMod = await import(`${apiHookPath}?update=${Date.now()}`);
            if (apiMod.default && typeof apiMod.default === "function") {
              const res = await span(`${routesName}/api.ts`, "handler", () =>
                apiMod.default(req, server),
              );
              if (res instanceof Response) {
                annotateTrace({ kind: "api" });
                return res;
              }
            }
          } catch (e) {
            console.error(kleur.red(`[api] Error in ${routesName}/api.ts: ${e}`));
            annotateTrace({
              kind: "api",
              attrs: { error: e instanceof Error ? e.message : String(e) },
            });
          }
        }

        if (prodTable !== null) {
          return answerPlanned(
            req,
            url,
            prodPlans.get(url.pathname) ?? planPath(prodTable ?? [], routes, url.pathname),
          );
        }

        // PRD-127 and PRD-128: ahead of the pattern routes, which would otherwise shadow
        // them, as the built copies are ahead of them in `fast start`.
        if (isDev) {
          const generated = await devGeneratedFile(req, url.pathname);
          if (generated !== null) return generated;
        }

        // PRD-165: a page with a .md file, as markdown. Ahead of the handler dispatch, as
        // getRequestType's html/api split would otherwise decide first.
        if (isDev && markdownOn) {
          const markdown = answerMarkdown(req, url);
          if (markdown !== null) return markdown;
        }

        // --- File-based API routes (GET/POST/... exports) ---
        // Dispatch a matching route handler. For GET, defer to the page when one
        // exists at this path and the client wants HTML (dual-response GET, PRD-25).
        {
          // Decided before the chain runs, and answered inside it. The chain
          // must wrap only what the app answers: a request that falls through to
          // an asset below must not be refused by a middleware meant for pages.
          let answer: (() => Response | Promise<Response>) | undefined;
          try {
            // The isDev gate is on how the table is sourced, never on the
            // dispatch itself. Two dispatchers kept in step by hand is how
            // dual-response GET, Sec-Fetch-Dest discrimination and 405 all came
            // to work in dev and silently not in production. Both decide
            // through planPath and decideApi.
            //
            // Never swallowed into an empty list either: one module that throws
            // at import used to 404 every API route with nothing logged.
            const table = await routeTableFor().catch((e: unknown) => {
              const detail = e instanceof Error ? e.message : String(e);
              console.error(kleur.red(`[routes] route table failed to build: ${detail}`));
              throw e;
            });

            const method = req.method.toUpperCase();
            const plan = planPath(table, routes, url.pathname);
            const decision = decideApi(plan, method, () => getRequestType(req));
            if (isPageFormPost(req, plan)) {
              const refuse = (): Response => refuseMethod(method, url, plan.allow);
              answer = () => answerPagePost(req, url, refuse).then(privateIfCookie);
            } else if (decision.kind === "handler") {
              const exported = decision.exportName ?? method;
              const readsBody = readsBodyOf(plan.entry, exported);
              answer = () => answerApi(req, url, plan.params, exported, decision.file, readsBody);
            } else if (decision.kind !== "none") {
              answer = () => refuseMethod(method, url, decision.allow);
            }
          } catch (e) {
            return routeFailed(url, e);
          }
          // PRD-106: a public file wins over a pattern route, as in `fast start`.
          if (answer !== undefined) {
            return publicServer?.answer(req, url.pathname) ?? withMiddleware(req, answer);
          }
        }

        // Serve static production assets built by fast build. Reached only when
        // the manifest could not be read; otherwise answerPlanned served them.
        if (!isDev) {
          const plan = prodPlanFor(url.pathname);
          if (plan.clientFile !== null) return serveClientFile(plan.clientFile, req);
          // PRD-35.2/35.5 — serve pre-rendered static pages directly (no SSR).
          // A request for a route path (e.g. /about) maps to
          // .fast/dist/static/about/index.html when that route was pre-rendered.
          // A client navigation's data or partial request is answered by the route, not the file.
          if (plan.staticHtml !== null && !isNavigationFetch(req)) {
            const htmlFile = plan.staticHtml;
            // A pre-rendered page is still a page, so its chain still runs.
            return privateIfCookie(
              await withMiddleware(req, () => prerenderedResponse(Bun.file(htmlFile), htmlFile)),
            );
          }
        }

        // --- DEV MODE ASSET SERVING ---
        // Match dev requests or fallthrough
        if (isDev) {
          // Serve @fast/core source for client-side hydration
          if (url.pathname.startsWith("/@fast/core/")) {
            const subPath = url.pathname.replace("/@fast/core/", "");
            const basePath = pathResolve(pkgCoreDir, "src", subPath);

            // Try the exact path first, then with .ts extension (Bun strips extensions)
            const candidates = [basePath, `${basePath}.ts`, `${basePath}.tsx`];

            for (const filePath of candidates) {
              try {
                const file = Bun.file(filePath);
                if (await file.exists()) {
                  let contents = await file.text();
                  // PRD-161: the map as dev holds it now, and the hook a route change reaches.
                  if (routesDelivery.isRoutesObjectModule(filePath)) {
                    contents = routesDelivery.devRoutesObjectSource(contents, devRoutesMap);
                  }
                  const loader = filePath.endsWith(".tsx") ? "tsx" : "ts";
                  const js = await transpileForBrowser(contents, loader);
                  return new Response(remapImports(js, filePath), {
                    headers: { "Content-Type": "application/javascript" },
                  });
                }
              } catch {
                // Try next candidate
              }
            }

            return new Response(`// Module not found: ${subPath}\nexport default {};`, {
              headers: { "Content-Type": "application/javascript" },
            });
          }

          // No handler below serves a dotfile: .env files, .git, .fast internals.
          if (hasDotSegment(url.pathname)) return new Response("Not Found", { status: 404 });

          // Serve CSS files and CSS imports
          if (
            url.pathname.endsWith(".css") ||
            (url.searchParams.has("import") && url.pathname.endsWith(".css"))
          ) {
            const isImport = url.searchParams.has("import");
            const filePath = resolve(projectPath, url.pathname.slice(1));

            try {
              const file = Bun.file(filePath);
              if (await file.exists()) {
                const css = await processCSS(filePath, projectPath);

                if (isImport) {
                  const js = cssImportModule(url.pathname, css);
                  return new Response(js, {
                    headers: { "Content-Type": "application/javascript" },
                  });
                } else {
                  return new Response(css, {
                    headers: { "Content-Type": "text/css" },
                  });
                }
              }
            } catch (e) {
              console.error(kleur.red(`[css] Failed to serve CSS ${url.pathname}: ${e}`));
            }
          }

          // Serve NPM modules
          if (url.pathname.startsWith("/@npm/")) {
            const pkgPath = url.pathname.replace("/@npm/", "");
            if (npmCache.has(pkgPath)) {
              return new Response(npmCache.get(pkgPath), {
                headers: { "Content-Type": "application/javascript" },
              });
            }

            try {
              // Resolve the package entry point or specific file
              const resolvedPath = Bun.resolveSync(pkgPath, projectPath);

              // Use Bun.build to convert to ESM for the browser
              // This handles CJS -> ESM and resolves internal dependencies.
              // By NOT marking everything external, we bundle the package's
              // internal files together, making standard requires work.
              const build = await Bun.build({
                entrypoints: [resolvedPath],
                target: "browser",
                format: "esm",
                define: clientDefine("development"),
                plugins: [
                  routesDelivery.prebundleCoreExternalPlugin(Object.keys(DEV_CORE_IMPORTS)),
                  monorepoStubPlugin,
                  _nodeStubPlugin,
                ],
              });

              if (build.success && build.outputs.length > 0) {
                const output = build.outputs[0];
                const contents = await output.text();
                const js = remapImports(contents, resolvedPath);

                npmCache.set(pkgPath, js);
                console.log(kleur.dim(`[@npm] built & served: ${pkgPath} -> ${resolvedPath}`));
                return new Response(js, {
                  headers: { "Content-Type": "application/javascript" },
                });
              }

              console.log(
                kleur.yellow(
                  `[@npm] Build failed for ${pkgPath}:\n${build.logs.map((l) => `  - ${l.message}`).join("\n")}`,
                ),
              );
            } catch (e) {
              const errorMsg = e instanceof Error ? e.message : String(e);
              const detail =
                e && typeof e === "object" && "errors" in e
                  ? (e as any).errors.map((err: any) => `  - ${err.message}`).join("\n")
                  : "";

              console.error(
                kleur.red(
                  `[@npm] Failed to resolve/build "${pkgPath}" in ${projectPath}: ${errorMsg}`,
                ),
              );
              if (detail) console.error(kleur.dim(detail));
            }
            return new Response(`// NPM module not found or build failed: ${pkgPath}`, {
              status: 404,
              headers: { "Content-Type": "application/javascript" },
            });
          }

          // Serve page components for client-side hydration
          if (url.pathname.startsWith(`/${routesName}/`)) {
            const subPath = url.pathname.slice(routesName.length + 2);
            const basePath = resolve(routesDir, subPath);

            // Try exact path first, then .ts/.tsx extensions for extensionless imports
            const candidates = [basePath, `${basePath}.ts`, `${basePath}.tsx`];
            let resolved: string | null = null;
            let contents: string | null = null;
            for (const candidate of candidates) {
              try {
                const file = Bun.file(candidate);
                if (await file.exists()) {
                  resolved = candidate;
                  contents = await file.text();
                  break;
                }
              } catch {
                // Try next candidate
              }
            }

            if (resolved && contents) {
              try {
                // Run compiler reactive transform on TSX source before Bun transpilation.
                // This wraps store/state reads in JSX children with compute().
                // A .md file compiles to TSX in the transform below (PRD-164).
                const markdown = resolved.endsWith(".md");
                let source: string;
                try {
                  source = markdown ? contents : await toClientSource(resolved, contents);
                } catch (error) {
                  return compileErrorModule(error);
                }
                if (resolved.endsWith(".tsx") || markdown) {
                  try {
                    const { transform: compilerTransform } = await import(
                      join(pkgCompilerDir, "src/index")
                    );
                    const { code } = compilerTransform(resolved, source, {
                      devtools: studioCfg.enabled,
                      // The ids and signatures the hot swap matches on. Dev only:
                      // the build strips the registry, so these would be dead
                      // weight in a production bundle.
                      hmr: true,
                      // Where a hydration mismatch happened, for its dev warning.
                      sourceRoot: projectPath,
                      root: projectPath,
                      icons: iconOptions,
                      sanitizeHtml,
                    });
                    source = code;
                  } catch (error) {
                    return compileErrorModule(error);
                  }
                }
                const loader = resolved.endsWith(".tsx") || markdown ? "tsx" : "ts";
                const js = await transpileForBrowser(source, loader, appTranspile);
                let out = remapImports(js, resolved);
                const moduleId = url.pathname.slice(1);
                importGraph.record(moduleId, projectImports(out));
                // A re-import carries the update's version, and every project
                // import inside it has to carry the same one or the browser
                // answers from its cache with the code we are replacing.
                const version = url.searchParams.get("v");
                if (version !== null) out = stampImports(out, version);
                return new Response(out, {
                  headers: { "Content-Type": "application/javascript" },
                });
              } catch {
                return new Response("Not Found", { status: 404 });
              }
            }
          }

          // Serve other project files (like /store.ts).
          //
          // The test used to be "no dot, or ends in .ts/.tsx", which reads any
          // dot as an extension. A specifier such as `./lib/db.server` or
          // `./utils.helper` therefore fell through to a 404, and because the
          // client bootstrap imports every route module, one 404 here takes the
          // whole module graph down and nothing on the page hydrates, with only
          // a bare "Failed to load resource" to go on.
          //
          // Asking the opposite question is more robust: a request is a module
          // unless its extension names a real asset type. This block is the
          // last resort in the chain, so widening it cannot shadow an earlier
          // handler.
          const lastSegment = url.pathname.split("/").pop() ?? "";
          const isAssetRequest =
            /\.(css|json|png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|map|txt|xml|wasm|mp[34]|webm|pdf)$/i.test(
              lastSegment,
            );
          if (!isAssetRequest) {
            const subPath = url.pathname.replace(/^\//, "");
            const basePath = resolve(projectPath, subPath);

            const candidates = [
              basePath,
              `${basePath}.ts`,
              `${basePath}.tsx`,
              join(basePath, "index.ts"),
              join(basePath, "index.tsx"),
            ];
            for (const filePath of candidates) {
              try {
                const file = Bun.file(filePath);
                if (await file.exists()) {
                  // A .md file compiles to TSX in the transform below (PRD-164).
                  const markdown = filePath.endsWith(".md");
                  let source: string;
                  try {
                    const raw = await file.text();
                    source = markdown ? raw : await toClientSource(filePath, raw);
                  } catch (error) {
                    return compileErrorModule(error);
                  }
                  const loader = filePath.endsWith(".tsx") || markdown ? "tsx" : "ts";
                  // Run compiler reactive transform on TSX files
                  if (loader === "tsx") {
                    try {
                      const { transform: compilerTransform } = await import(
                        join(pkgCompilerDir, "src/index")
                      );
                      const { code } = compilerTransform(filePath, source, {
                        devtools: studioCfg.enabled,
                        hmr: true,
                        sourceRoot: projectPath,
                        root: projectPath,
                        icons: iconOptions,
                        sanitizeHtml,
                      });
                      source = code;
                    } catch (error) {
                      return compileErrorModule(error);
                    }
                  }
                  const js = await transpileForBrowser(source, loader, appTranspile);
                  let out = remapImports(js, filePath);
                  importGraph.record(url.pathname.slice(1), projectImports(out));
                  const version = url.searchParams.get("v");
                  if (version !== null) out = stampImports(out, version);
                  return new Response(out, {
                    headers: { "Content-Type": "application/javascript" },
                  });
                }
              } catch {
                // Try next candidate
              }
            }
          }
          // End isDev check for dynamic asset serving
        }
        // Match SSR routes — serve a SPA shell
        // Populate the private routes array for matching. Dev does it per request
        // because a rescan replaces `routes`; a build registered them at startup.
        if (isDev) {
          _routes.length = 0; // Clear existing
          registerRoutes(routes);
        }

        // PRD-106: past the dev module, stylesheet and npm handlers, so none of
        // their URLs can be shadowed and none pays for a disk lookup.
        const publicFile = publicServer?.answer(req, url.pathname) ?? null;
        if (publicFile !== null) return publicFile;

        const match = matchRoute(url.pathname);
        const route = match?.route as LoadableRoute | undefined;

        if (route) {
          const routeParams = (match?.params ?? {}) as RouteParams;
          const pageResponse = await withMiddleware(req, () =>
            renderMatched(req, url, route, routeParams, match?.step),
          );
          // After the chain: a middleware may have set a cookie on a cacheable page.
          const page = privateIfCookie(pageResponse);
          return markdownOn ? withTwinVary(route, req, page) : page;
        }

        // Paths no route claims still run their chain: a middleware adding
        // security headers or refusing a caller has to cover the 404 too.
        return withMiddleware(req, async () => new Response("Not Found", { status: 404 }));
      },
      websocket: {
        async open(ws) {
          if ("isHMR" in ws.data) {
            wsClients.add(ws);
            return;
          }
          if ("isReactivity" in ws.data) {
            const send = (data: string): void => {
              ws.send(data);
            };
            ws.data.liveSend = send;
            ws.data.liveTab = liveHub?.connect(ws.data.tab, send, () =>
              ws.close(4001, "Too many app tabs connected to Studio"),
            );
            return;
          }
          if (!("isUserWS" in ws.data)) return;
          wsClients.add(ws);
          const userWs = ws as import("bun").ServerWebSocket<UserSocketData>;

          // Heartbeat: a silent peer behind a proxy is dropped rather than kept forever.
          const interval = 30000;
          const timeout = 5000;
          let lastPong = Date.now();
          const pingInterval = setInterval(() => {
            if (Date.now() - lastPong > interval + timeout) {
              userWs.close(1001, "Heartbeat timeout");
              clearInterval(pingInterval);
              return;
            }
            userWs.ping();
          }, interval);
          userWs.data._pingInterval = pingInterval;
          userWs.data._updatePong = () => {
            lastPong = Date.now();
          };

          // Loading the module sits inside the guard too: a socket file that fails
          // to import, or no longer exports socket, drops this connection with 1011.
          await guardSocket(
            "open",
            userWs,
            async () => {
              const definition = await socketDefinitionFor(userWs.data.file);
              await definition.open?.(serverSocketFor(userWs, definition));
            },
            reportSocketError,
          );
        },
        async message(ws, raw) {
          if ("isReactivity" in ws.data) {
            if (typeof raw === "string") ingestBridgeMessage(ws.data.liveTab ?? null, raw);
            return;
          }
          if (!("isUserWS" in ws.data)) return;
          const userWs = ws as import("bun").ServerWebSocket<UserSocketData>;
          // A receive schema can throw as well as fail, so decoding is guarded too.
          await guardSocket(
            "message",
            userWs,
            async () => {
              const definition = await socketDefinitionFor(userWs.data.file);
              const onMessage = definition.message;
              if (onMessage === undefined) return;
              const incoming = await decodeIncoming(definition, raw);
              if (!incoming.ok) {
                userWs.send(JSON.stringify({ error: "invalid message", issues: incoming.issues }));
                return;
              }
              await onMessage(serverSocketFor(userWs, definition), incoming.value);
            },
            reportSocketError,
          );
        },
        async close(ws, code, reason) {
          if ("isHMR" in ws.data) {
            wsClients.delete(ws);
            return;
          }
          if ("isReactivity" in ws.data) {
            const tab = ws.data.liveTab ?? null;
            const send = ws.data.liveSend;
            if (tab !== null && send !== undefined) liveHub?.disconnect(tab, send);
            if (Object.is(graphTab, tab)) {
              graphTab = null;
              reactivityHub?.clear();
            }
            return;
          }
          wsClients.delete(ws);
          const userWs = ws as import("bun").ServerWebSocket<UserSocketData>;
          if (userWs.data._pingInterval) clearInterval(userWs.data._pingInterval);
          await guardSocket(
            "close",
            userWs,
            async () => {
              const definition = await socketDefinitionFor(userWs.data.file);
              await definition.close?.(serverSocketFor(userWs, definition), code, reason);
            },
            reportSocketError,
          );
        },
        async pong(ws) {
          if ("isUserWS" in ws.data) ws.data._updatePong?.();
        },
      },
    };
    type AppServer = import("bun").Server<WsData>;
    type AppAnswer = Response | undefined | Promise<Response | undefined>;
    const fetchApp = serveOptions.fetch as (req: Request, server: AppServer) => AppAnswer;

    // Paths the fetch answers before any app route: Studio's, rpc and live reload.
    function isFrameworkPath(pathname: string): boolean {
      return (
        isStudioPath(pathname, studioCfg.mountPath) ||
        pathname === RPC_PATH ||
        isFlowEventPath(pathname) ||
        isNavigationPath(pathname) ||
        pathname === HMR_PATH
      );
    }

    /**
     * `fast start` hands each route path to Bun's router. A static path answers
     * from the plan made for it at startup; a pattern plans per request, with
     * Fast's own matcher, so Bun's looser param matching never decides anything.
     * Whatever a route cannot vouch for goes to the full fetch, which also
     * serves every path Bun does not route.
     */
    type AppRoute = (req: Request, server: AppServer) => AppAnswer;

    // A path's routes per method: Bun dispatches on the method itself, and any
    // method not listed reaches the fetch, which plans it as a route would.
    // A Response is Bun's static route: served from memory, with no JS per request.
    type MethodRoutes = Partial<Record<(typeof ROUTED_METHODS)[number], AppRoute | Response>>;
    const ROUTED_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

    function prodRoutes(): Record<string, AppRoute | MethodRoutes> | null {
      // The api.ts hook runs ahead of every route, and only the fetch runs it.
      if (prodTable === null || prodApiHook || tracing) return null;
      const hasSockets = prodTable.some((entry) => entry.socketFile !== undefined);
      // Methods a static path answers straight from its handler. Unknown when a
      // page could claim a GET by request type. With middleware, the chain runs around the
      // handler as the planned route runs it (PRD-153).
      // Per method: the handler, and whether a plain context serves it.
      function directHandlers(plan: ProdPlan | null): Map<string, [ApiHandler, boolean, boolean]> {
        const direct = new Map<string, [ApiHandler, boolean, boolean]>();
        if (plan === null || plan.entry === undefined) return direct;
        if (middlewareLoadError !== null) return direct;
        for (const [method, file] of Object.entries(plan.entry.methods)) {
          if (file === undefined || (Object.is(method, "GET") && plan.hasPage)) continue;
          const handler = prodModules.get(file)?.[method];
          if (typeof handler !== "function") continue;
          // The bundled server's sources on disk may not be what it runs.
          const plain =
            !manifestPreset && readsPlainContext(pathResolve(projectPath, file), method);
          direct.set(method, [handler as ApiHandler, plain, readsBodyOf(plan.entry, method)]);
        }
        // HEAD with no export of its own and no page runs GET, as decideApi says.
        const get = direct.get("GET");
        if (get !== undefined && plan.entry.methods.HEAD === undefined && !plan.hasPage) {
          direct.set("HEAD", get);
        }
        return direct;
      }
      // Whether a socket route could ask for an upgrade on a path this pattern matches.
      function socketCouldMatch(pattern: string): boolean {
        return (prodTable ?? []).some(
          (entry) => entry.socketFile !== undefined && patternsOverlap(entry.path, pattern),
        );
      }
      /**
       * `path` is the static path a plan was made for. With one, only a socket that could
       * match it sends an upgrade to the fetch: for any other, the fetch would find no socket
       * and answer as this route does, so the Upgrade header is not read (PRD-153).
       */
      function routeFor(
        plan: ProdPlan | null,
        path: string | null,
      ): (req: Request, server: AppServer) => AppAnswer {
        const direct = directHandlers(plan);
        const upgrades = path === null ? hasSockets : socketCouldMatch(path);
        return (req, server) => {
          // Only the fetch upgrades a socket.
          if (upgrades && Object.is(req.headers.get("upgrade")?.toLowerCase(), "websocket")) {
            return fetchApp(req, server);
          }
          const handler = direct.get(req.method);
          if (handler !== undefined) {
            return answerDirectChained(req, req.method, handler[0], handler[1], handler[2]);
          }
          const url = new URL(req.url);
          if (plan !== null) return answerPlanned(req, url, plan);
          if (isFrameworkPath(url.pathname)) return fetchApp(req, server);
          return answerPlanned(
            req,
            url,
            prodPlans.get(url.pathname) ?? planPath(prodTable ?? [], routes, url.pathname),
          );
        };
      }
      /**
       * A pre-rendered page no handler, middleware or socket can intercept,
       * read once and handed to Bun as a static Response: no JS runs per
       * request, and Bun answers HEAD and If-None-Match itself. A navigation
       * fetch has its own URL (nav-url.ts), so the page URL has one answer;
       * every method but GET and HEAD still reaches the planned route. With no
       * middleware nothing can add a cookie, so the public Cache-Control and
       * X-Fast-Cache headers stand.
       */
      function prebuiltPage(path: string, plan: ProdPlan): MethodRoutes | null {
        if (plan.staticHtml === null || plan.clientFile !== null) return null;
        // A static Response cannot vary by Accept: a page with a markdown twin is planned.
        if (prodHasMarkdown && isTwinPlan(plan)) return null;
        // A server-nav page answers a navigation with a partial: the planned route tells them apart.
        if (Object.is(plan.page?.route.serverNav, true)) return null;
        if (plan.entry?.methods.GET !== undefined || plan.entry?.methods.HEAD !== undefined) {
          return null;
        }
        if (middlewareLoadError !== null || resolveChain(middlewareEntries, path).length > 0) {
          return null;
        }
        if (
          prodTable?.some((e) => e.socketFile !== undefined && matchPath(e.path, path) !== null)
        ) {
          return null;
        }
        const page = prerenderedResponse(readFileSync(plan.staticHtml), plan.staticHtml);
        return byMethod(routeFor(plan, path), { GET: page, HEAD: page });
      }

      function isTwinPlan(plan: ProdPlan): boolean {
        return plan.page !== null && isMarkdownRouteFile(plan.page.route.filePath);
      }

      type PageComponent = (props: Record<string, unknown>) => Node;
      // sealedPage's init for an ssr page; Bun copies it into each response.
      const CHAINED_PAGE_INIT: ResponseInit = { headers: { "Content-Type": "text/html" } };

      /** `planned` for every routed method, but those `answers` covers. */
      function byMethod(planned: AppRoute, answers: MethodRoutes): MethodRoutes {
        const routesByMethod: MethodRoutes = {};
        for (const method of ROUTED_METHODS) routesByMethod[method] = answers[method] ?? planned;
        return routesByMethod;
      }

      // A built manifest's load() returns the module itself; a promise means
      // the module is not loaded yet, and the route keeps the general path.
      function loadedNow(loaded: unknown): Record<string, unknown> | null {
        if (loaded === null || typeof loaded !== "object") return null;
        if (typeof (loaded as { then?: unknown }).then === "function") return null;
        return loaded as Record<string, unknown>;
      }

      // What renderPage would do for this module, with nothing to await: an
      // "ssr" page with a default export, no loader and no module query.
      function isPlainSsrPage(
        module: Record<string, unknown>,
        file: string,
        path: string,
      ): boolean {
        // As renderPage reads it: any falsy renderMode is undeclared.
        const mode = cachedRenderMode(file, module.renderMode || undefined, path).mode;
        if (!module.default || !Object.is(mode, "ssr")) return false;
        if (typeof module.loader === "function") return false;
        for (const key of Object.keys(module)) {
          const value = module[key];
          if (value !== null && typeof value === "object" && "_ssrPromise" in value) return false;
        }
        return true;
      }

      /**
       * A server-rendered page answered without renderPage's general pipeline,
       * for a page with nothing to load or await and no socket or handler that
       * could claim the request. Its document shell is built once, and a
       * synchronous render answers synchronously. A navigation fetch and every
       * method but GET still take the planned route. Under middleware the chain
       * runs around the render, and the page is answered as renderPage answers
       * it: no headers until the chain is done, its nonce attached (PRD-153).
       */
      function ssrPage(path: string, plan: ProdPlan): MethodRoutes | null {
        if (plan.page === null || plan.clientFile !== null || plan.staticHtml !== null) return null;
        if (prodHasMarkdown && isTwinPlan(plan)) return null;
        if (logRenders || manifest === undefined) return null;
        if (middlewareLoadError !== null) return null;
        if (plan.entry?.methods.GET !== undefined || plan.entry?.methods.HEAD !== undefined) {
          return null;
        }
        if (
          prodTable?.some((e) => e.socketFile !== undefined && matchPath(e.path, path) !== null)
        ) {
          return null;
        }
        const { route, params } = plan.page;
        // A flow page's title and redirects depend on its run (PRD-150): the general path.
        if (Object.is(route.serverNav, true)) return null;
        const pageModule = loadedNow(route.load?.());
        if (
          pageModule === null ||
          !isPlainSsrPage(pageModule, pathResolve(projectPath, route.filePath), path)
        )
          return null;
        const layouts: LayoutComponent[] = [];
        const layoutModules: PageModule[] = [];
        const layoutFiles = layoutFilesFor(route);
        for (const file of layoutFiles) {
          const layoutModule = loadedNow(loadLayoutModule(file));
          if (layoutModule === null) return null;
          layouts.push(layoutComponent(layoutModule, file));
          layoutModules.push(layoutModule);
        }
        const Page = pageModule.default as PageComponent;
        // A static path with no loader: the title is the same on every request.
        let title: string | undefined;
        let seoTags: string;
        try {
          title = pageTitle(pageModule, layoutModules, layoutFiles, freshParams(params), undefined);
          const seo = pageSeo(pageModule, layoutModules, freshParams(params), undefined);
          seoTags = seoTagsFor(title, seo, path);
        } catch {
          // A malformed layout titleTemplate: the general path reports it per request.
          return null;
        }
        const { head, tail } = documentShell(
          "",
          null,
          pageModule.hydrate === false ? "" : prodBootScript(route),
          { hydrate: pageModule.hydrate !== false, title, seoTags },
        );
        const planned = routeFor(plan, path);

        // With no preferences the shell is the same on every request: split at its marks
        // once, it is sealed by joining the parts with the response's nonce (PRD-153).
        const shell =
          documentConfig.preferences.length === 0
            ? { head: _splitAtMarks(head), tail: _splitAtMarks(tail) }
            : null;

        const chained = middlewareEntries.length > 0;
        const plainShell =
          shell === null ? null : { head: shell.head.join(""), tail: shell.tail.join("") };

        // Under middleware: the page as sealedPage makes it, its sources attached for the
        // headers the server adds once the chain has answered.
        function respondChained(
          content: string,
          marked: boolean,
          parts: { head: string[]; tail: string[] },
          plain: { head: string; tail: string },
        ): Response {
          if (security.csp === false) {
            const unmarked = marked ? _unmarkInline(content) : content;
            return new Response(plain.head + unmarked + plain.tail, CHAINED_PAGE_INIT);
          }
          const nonce = _newNonce();
          const attribute = ` nonce="${nonce}"`;
          const html =
            parts.head.join(attribute) +
            (marked ? _fillMarks(content, attribute) : content) +
            parts.tail.join(attribute);
          const source = `'nonce-${nonce}'`;
          return _attachInlineSources(new Response(html, CHAINED_PAGE_INIT), {
            scriptSrc: [source],
            styleSrc: [source],
          });
        }

        // `marksBefore`: the script marks count when the render began. Unchanged, the
        // content has no mark of its own and is not searched for one.
        function respond(content: string, request: Request, marksBefore: number): Response {
          if (shell !== null && plainShell !== null && chained) {
            return respondChained(content, _scriptTrustMarks() !== marksBefore, shell, plainShell);
          }
          if (shell !== null) {
            if (security.csp === false) {
              const unmarked =
                _scriptTrustMarks() !== marksBefore ? _unmarkInline(content) : content;
              return ownPage(shell.head.join("") + unmarked + shell.tail.join(""), null);
            }
            const nonce = _newNonce();
            const attribute = ` nonce="${nonce}"`;
            const marked = _scriptTrustMarks() !== marksBefore;
            const html =
              shell.head.join(attribute) +
              (marked ? _fillMarks(content, attribute) : content) +
              shell.tail.join(attribute);
            return ownPage(html, nonce);
          }
          // The shell is made once per route; only its <html> tag follows the request. Split,
          // not String.replace: the tag holds cookie values, where "$'" would be a pattern.
          const at = head.indexOf(htmlOpen);
          const opened =
            documentConfig.preferences.length === 0 || at === -1
              ? head
              : head.slice(0, at) + ssrHtmlOpen(request) + head.slice(at + htmlOpen.length);
          return sealedPage(opened + content + tail, "ssr", {
            headers: { "Content-Type": "text/html" },
          });
        }
        function renderFailed(err: unknown): Response {
          if (!hideErrors && !isClientHttpError(err)) console.error(err);
          return errorResponse(err);
        }
        function render(
          url: URL,
          scope: import("../../core/src/server/context").FastServerContext,
        ): Response | Promise<Response> {
          try {
            _setSSRUrl(url.pathname + url.search, route.path);
            const marksBefore = _scriptTrustMarks();
            const content = _renderPageInScope(
              () => _renderOutletSSR({ layouts, page: Page, params: freshParams(params) }),
              { styles: scope.styles, state: {} },
            );
            return typeof content === "string"
              ? respond(content, scope.request, marksBefore)
              : content.then((html) => respond(html, scope.request, marksBefore), renderFailed);
          } catch (err) {
            return renderFailed(err);
          }
        }
        function answer(req: Request): Response | Promise<Response> {
          const url = new URL(req.url);
          const scope = _openPageScope(req, route.path, url);
          return serverStorage.run(scope, () => render(url, scope));
        }
        return byMethod(planned, {
          GET: (req, server) => {
            if (isNavigationFetch(req)) return planned(req, server);
            if (!chained) return answer(req);
            // After the chain: a middleware may have set a cookie on the page.
            return afterChain(withMiddleware(req, () => answer(req)));
          },
        });
      }

      /**
       * A GET handler proven constant (constant-routes.ts), called once here
       * and handed to Bun as a static Response, which also answers HEAD and
       * If-None-Match. Only where nothing else could answer the request: no
       * middleware, socket, page or HEAD export at the path. The bundled
       * server is skipped because its sources on disk may not be what it runs.
       */
      function constantRoute(path: string, plan: ProdPlan): MethodRoutes | null {
        if (!constantRoutes || manifestPreset) return null;
        const entry = plan.entry;
        const file = entry?.methods.GET;
        if (entry === undefined || file === undefined || plan.hasPage) return null;
        if (entry.methods.HEAD !== undefined || entry.socketFile !== undefined) return null;
        if (middlewareLoadError !== null || resolveChain(middlewareEntries, path).length > 0) {
          return null;
        }
        if (
          prodTable?.some((e) => e.socketFile !== undefined && matchPath(e.path, path) !== null)
        ) {
          return null;
        }
        const handler = prodModules.get(file)?.GET;
        if (typeof handler !== "function") return null;
        if (!isConstantRouteSource(pathResolve(projectPath, file), "GET")) return null;
        const response = prebuildResponse(() =>
          (handler as ApiHandler)(
            lazyContext(new Request(`http://localhost${path}`), {}, undefined),
          ),
        );
        if (response === null) return null;
        const others = methodRoutes(path, plan) ?? byMethod(routeFor(plan, path), {});
        return { ...others, GET: response, HEAD: response };
      }

      /**
       * A static path whose handlers `fast start` resolved: each of them is
       * Bun's route for its method, so nothing reads the method or looks it
       * up first. The other methods take the planned route. Not used where a
       * socket could ask for an upgrade, which only the fetch performs.
       */
      function methodRoutes(path: string, plan: ProdPlan): MethodRoutes | null {
        if (socketCouldMatch(path)) return null;
        const direct = directHandlers(plan);
        if (direct.size === 0) return null;
        const answers: MethodRoutes = {};
        for (const [method, [handler, plain, readsBody]] of direct) {
          if (!(ROUTED_METHODS as readonly string[]).includes(method)) continue;
          answers[method as (typeof ROUTED_METHODS)[number]] = (req) =>
            answerDirectChained(req, method, handler, plain, readsBody);
        }
        return byMethod(routeFor(plan, path), answers);
      }

      /**
       * A pattern's handlers answered from Bun's match (PRD-153): where no other route, page
       * or socket could claim a path the pattern matches, every such path plans to this
       * entry, so its params come from this pattern alone instead of the whole table. A
       * middleware chain runs around the handler as the planned route runs it. A path its matcher refuses (an empty segment, a bad escape), a method it
       * does not answer and a framework path take the planned route, as before.
       */
      function patternRoute(entry: RouteEntry): AppRoute | null {
        if (entry.hasPage || middlewareLoadError !== null) return null;
        const table = prodTable ?? [];
        if (table.some((other) => other !== entry && patternsOverlap(other.path, entry.path))) {
          return null;
        }
        if (entry.socketFile !== undefined) return null;
        const pages = routes;
        if (pages.some((page) => patternsOverlap(page.path, entry.path))) return null;
        // Per method: the export that answers it, its file, the handler, and whether it
        // may read the body.
        const handlers = new Map<string, [string, string, ApiHandler, boolean]>();
        for (const [method, file] of Object.entries(entry.methods)) {
          const handler = file === undefined ? undefined : prodModules.get(file)?.[method];
          if (file === undefined || typeof handler !== "function") continue;
          handlers.set(method, [method, file, handler as ApiHandler, readsBodyOf(entry, method)]);
        }
        // HEAD with no export of its own and no page runs GET, as decideApi says.
        const get = handlers.get("GET");
        if (get !== undefined && entry.methods.HEAD === undefined) handlers.set("HEAD", get);
        if (handlers.size === 0) return null;
        const planned = routeFor(null, null);
        const bunMatch = bunMatchFor(entry.path);
        // A request with no body to read, its pathname read straight from the URL where the
        // parser would give the same one: the context parses the URL only if the handler
        // reads it, as a static path's does (PRD-153).
        function answerUnparsed(
          req: Request,
          pathname: string,
          handler: ApiHandler,
        ): Response | Promise<Response> | null {
          if (isFrameworkPath(pathname)) return null;
          const segments = pathSegments(pathname);
          const params = segments === null ? null : matchSegments(entry.path, segments);
          if (params === null) return null;
          return answerMatched(req, params, handler);
        }
        function answerMatched(
          req: Request,
          params: RouteParams,
          handler: ApiHandler,
        ): Response | Promise<Response> {
          const run = (): Response | Promise<Response> => {
            try {
              return settleApi(
                req,
                inRequestScope(req, () => handler(lazyContext(req, params, undefined))),
                handler,
              );
            } catch (e) {
              return apiFailure(req, e, handler);
            }
          };
          return middlewareEntries.length === 0 ? run() : withMiddleware(req, run);
        }
        return (req, server) => {
          const direct = handlers.get(req.method);
          // A flows reload replaces the page list this was proven against.
          if (direct === undefined || routes !== pages) return planned(req, server);
          const bodiless =
            !direct[3] || Object.is(req.method, "GET") || Object.is(req.method, "HEAD");
          // Bun's own params, where they are provably Fast's: no URL read at all (PRD-153).
          const fromBun =
            bodiless && bunMatch !== null
              ? paramsFromBun(
                  bunMatch,
                  (req as Request & { params?: Record<string, string> }).params,
                  req.headers.get("host"),
                )
              : null;
          if (fromBun !== null && !isFrameworkPath(fromBun.pathname)) {
            return answerMatched(req, fromBun.params, direct[2]);
          }
          const plain = bodiless ? plainPathname(req.url) : null;
          if (plain !== null) return answerUnparsed(req, plain, direct[2]) ?? planned(req, server);
          const url = new URL(req.url);
          if (isFrameworkPath(url.pathname)) return planned(req, server);
          const segments = pathSegments(url.pathname);
          const params = segments === null ? null : matchSegments(entry.path, segments);
          if (params === null) return planned(req, server);
          const [method, file, handler, readsBody] = direct;
          if (middlewareEntries.length === 0) {
            return callApi(req, url, params, method, file, handler, readsBody);
          }
          // The chain runs around the handler as the planned route runs it.
          return withMiddleware(req, () =>
            callApi(req, url, params, method, file, handler, readsBody),
          );
        };
      }

      const table: Record<string, AppRoute | MethodRoutes> = {};
      for (const entry of prodTable) {
        const key = bunRoutePattern(entry.path);
        if (key === null || key in table) continue;
        if (!isStaticPattern(entry.path)) {
          table[key] = patternRoute(entry) ?? routeFor(null, null);
          continue;
        }
        const plan = prodPlans.get(entry.path);
        // Bun matches a static key only on that exact path, so the plan made
        // for the table's spelling of it must be the one served.
        if (plan === undefined || key !== entry.path || isFrameworkPath(key)) continue;
        table[key] =
          prebuiltPage(key, plan) ??
          ssrPage(key, plan) ??
          constantRoute(key, plan) ??
          methodRoutes(key, plan) ??
          routeFor(plan, key);
      }
      return table;
    }

    // ---- PRD-77: security headers, outermost of everything the server answers ----
    // Wraps the fetch (and with it the middleware chain, Studio and every framework
    // path) and each of fast start's routes, so no path is answered without them.
    const securityHeaders = commonSecurityHeaders(security, !isDev);
    const pageCsp = createCspHeaders(security);

    // Only the origins Fast's own dev tooling needs: the HMR and Studio sockets on
    // this host, and the fonts Studio's page loads.
    function devAdditions(req: Request): CspAdditions | undefined {
      if (!isDev) return undefined;
      const url = new URL(req.url);
      const socket = `${Object.is(url.protocol, "https:") ? "wss" : "ws"}://${url.host}`;
      if (!isStudioPath(url.pathname, studioCfg.mountPath)) {
        return studioFrameOrigins.length === 0
          ? { connectSrc: [socket] }
          : { connectSrc: [socket], frameAncestors: studioFrameOrigins };
      }
      return {
        connectSrc: [socket],
        styleSrc: ["https://fonts.googleapis.com"],
        fontSrc: ["https://fonts.gstatic.com"],
      };
    }

    // A route or middleware that sets its own CSP keeps it, but that policy cannot
    // hold the nonce or hashes Fast sealed this page with. Said once per path.
    const warnedOwnPolicy = new Set<string>();
    function warnOwnPolicy(req: Request, response: Response): void {
      if (security.csp === false) return;
      const name = security.csp.reportOnly
        ? "Content-Security-Policy-Report-Only"
        : "Content-Security-Policy";
      if (!response.headers.has(name)) return;
      const { pathname } = new URL(req.url);
      if (warnedOwnPolicy.has(pathname)) return;
      warnedOwnPolicy.add(pathname);
      console.warn(
        kleur.yellow(
          `[fast] ${pathname} sets its own ${name}, so Fast left it as it is. It does not have ` +
            `this page's nonce or hashes, so the browser will block the page's scripts and ` +
            `hydration. Add sources with security.csp in fast.config.ts instead.`,
        ),
      );
    }

    function secured(
      response: Response,
      collected: readonly InlineSources[],
      req: Request | null,
    ): Response {
      if (!isHtmlResponse(response)) return _setSecurityHeaders(response, securityHeaders);
      // A middleware that copied the response took the attached sources off it;
      // what was collected for the request still has them.
      const inline = _inlineSourcesOf(response) ?? _mergeInlineSources(collected);
      if (isDev && req !== null && inline !== undefined) warnOwnPolicy(req, response);
      const extra = req === null ? undefined : devAdditions(req);
      return _setSecurityHeaders(response, [...pageCsp(inline, extra), ...securityHeaders]);
    }

    /**
     * PRD-78 FR3b: the cookies the request's contexts wrote, one Set-Cookie each after any
     * the response set itself. Such a response is per visitor, so no shared cache keeps it.
     */
    function withSetCookies(response: Response, cookies: ResponseCookies): Response {
      const values = _responseSetCookies(cookies);
      if (values.length === 0) return response;
      let target = response;
      try {
        for (const value of values) target.headers.append("Set-Cookie", value);
      } catch {
        // An immutable response (a redirect, a fetched one): copied, with what it already had.
        target = new Response(response.body, response);
        for (const value of values) target.headers.append("Set-Cookie", value);
      }
      const cacheControl = target.headers.get("cache-control") ?? "";
      if (!/\b(?:private|no-store)\b/i.test(cacheControl)) {
        target.headers.set("Cache-Control", "private, no-store");
      }
      return target;
    }

    /** `response` with `Cache-Control: private, no-store`, copied when its headers are fixed. */
    function privateResponse(response: Response): Response {
      try {
        response.headers.set("Cache-Control", "private, no-store");
        return response;
      } catch {
        const copy = new Response(response.body, response);
        copy.headers.set("Cache-Control", "private, no-store");
        return copy;
      }
    }

    function secureAnswer<A extends [AppServer, ...unknown[]]>(
      answer: (req: Request, ...rest: A) => AppAnswer,
    ): (req: Request, ...rest: A) => AppAnswer {
      return (req, ...rest) => {
        const collected: InlineSources[] = [];
        const cookies = responseCookies(req, rest[0]);
        // One scope for the jar and the inline sources (PRD-153).
        const result = _runInResponseScope({ cookies, inline: collected }, () =>
          answer(req, ...rest),
        );
        const finish = (response: Response | undefined): Response | undefined =>
          finishSecured(req, response, cookies, collected);
        return result instanceof Promise ? result.then(finish) : finish(result);
      };
    }

    /** What secureAnswer does with the response once the app has answered. */
    function finishSecured(
      req: Request,
      response: Response | undefined,
      cookies: ResponseCookies,
      collected: readonly InlineSources[],
    ): Response | undefined {
      if (response === undefined) return undefined;
      // PRD-143: a response holding the visitor's CSRF token is theirs alone: no shared
      // cache keeps it, cookie or not, and it is never compressed (BREACH).
      const issued = _csrfIssued(cookies);
      if (ownResponses.has(response)) {
        const noCookie = cookies.jar === undefined || _responseSetCookies(cookies).length === 0;
        if (!issued && noCookie) return response;
        // Now the visitor's own, answered as any response: the compressor leaves it
        // alone, so it gets no Vary.
        ownResponses.delete(response);
        if (ownVary.length > 0) response.headers.delete("Vary");
      }
      const own = withSetCookies(response, cookies);
      const answered = secured(issued ? privateResponse(own) : own, collected, req);
      return issued ? _leaveUncompressed(answered) : answered;
    }

    // ---- PRD-78: request bodies over security.bodyLimit are a 413, inside the headers ----
    const bodyLimit = readBodyLimit(fastConfig?.security);

    function limited<A extends unknown[]>(
      answer: (req: Request, ...rest: A) => AppAnswer,
    ): (req: Request, ...rest: A) => AppAnswer {
      if (bodyLimit === false) return answer;
      const limit = bodyLimit;
      return (req, ...rest) => {
        // Studio is dev tooling with its own requests; the app it calls is still capped.
        if (isDev && isStudioPath(new URL(req.url).pathname, studioCfg.mountPath)) {
          return answer(req, ...rest);
        }
        const checked = limitBody(req, limit);
        if (checked === req) return answer(req, ...rest);
        if (checked instanceof Response) return checked;
        if (checked instanceof Request) return answer(checked, ...rest);
        return checked.then((next) => (next instanceof Response ? next : answer(next, ...rest)));
      };
    }

    // ---- PRD-78: a form post without the visitor's CSRF token is a 403 ----
    const csrf = readCsrf(fastConfig?.security);

    // Fast's own endpoints refuse anything but JSON themselves; Studio is dev tooling, and
    // its path is exempt only while it is served, never a user route at that path.
    function csrfExempt(pathname: string): boolean {
      if (Object.is(pathname, RPC_PATH)) return true;
      // The flow endpoint checks the token itself, first, before any other refusal.
      if (isFlowEventPath(pathname)) return true;
      if (isDev && Object.is(pathname, CSP_REPORT_PATH)) return true;
      return studioCfg.enabled && isStudioPath(pathname, studioCfg.mountPath);
    }

    /**
     * Planned before the token is checked (decision 2b): a method no handler takes answers
     * 405 as it always did, and `export const csrf = false` on the handler that would
     * answer (a webhook) skips the check.
     */
    async function csrfAppliesTo(req: Request, pathname: string): Promise<boolean> {
      try {
        const table = await routeTableFor();
        const plan = planPath(table, routes, pathname);
        // PRD-49: a <Form> posted to its page is checked like any form post.
        if (isPageFormPost(req, plan)) return true;
        const decision = decideApi(plan, req.method.toUpperCase(), () => getRequestType(req));
        if (Object.is(decision.kind, "not-allowed")) return false;
        if (decision.kind !== "handler") return true;
        const routeModule =
          prodModules.get(decision.file) ?? (await loadRouteModule(decision.file));
        return !Object.is(routeModule.csrf, false);
      } catch {
        // A route that cannot load is answered (and reported) by the dispatch, still checked.
        return true;
      }
    }

    function csrfChecked<A extends unknown[]>(
      answer: (req: Request, ...rest: A) => AppAnswer,
    ): (req: Request, ...rest: A) => AppAnswer {
      if (!csrf) return answer;
      return (req, ...rest) => {
        if (!_needsCsrfCheck(req)) return answer(req, ...rest);
        const { pathname } = new URL(req.url);
        if (csrfExempt(pathname)) return answer(req, ...rest);
        return csrfAppliesTo(req, pathname)
          .then((applies) => !applies || _hasValidCsrfToken(req))
          .then((allowed) => (allowed ? answer(req, ...rest) : _csrfRefusal()));
      };
    }

    // ---- PRD-143: compression, on what sealing and the headers finished ----
    const compressor = !isDev && compression ? createCompressor() : null;

    // ---- PRD-153: the responses Fast builds itself, built whole ----
    // A route handler's JSON and a plain ssr page are made with the headers the wrapping
    // below would add. With no middleware nothing can change one before it is sent, so the
    // wrapping takes it as finished: no header is read or set again. With one, the
    // headers are still made up front and the wrapping checks them as before.
    const ownResponses = new WeakSet<Response>();
    const ownFinished = !isDev && middlewareEntries.length === 0 && middlewareLoadError === null;
    // Compression adds Vary to every text response it may encode; up front only where the
    // response is finished, since a cookie or a middleware can still take it out of that.
    const ownVary: [string, string][] =
      ownFinished && compressor !== null ? [["Vary", "Accept-Encoding"]] : [];
    const ownJsonHeaders = new Headers([
      ["Content-Type", "application/json"],
      ...securityHeaders,
      ...ownVary,
    ]);
    const ownJsonInit: ResponseInit = { headers: ownJsonHeaders };

    /** apiResponse, with the security headers (and Vary) already on a JSON answer. */
    function ownJson(result: unknown): Response {
      if (isDev || result instanceof Response) return apiResponse(result);
      const response = new Response(JSON.stringify(result), ownJsonInit);
      if (ownFinished) ownResponses.add(response);
      return response;
    }

    /** A plain ssr page under `fast start`, its policy (when on) for `nonce`, finished. */
    function ownPage(html: string, nonce: string | null): Response {
      const source = nonce === null ? null : `'nonce-${nonce}'`;
      const policy = source === null ? [] : pageCsp({ scriptSrc: [source], styleSrc: [source] });
      const response = new Response(html, {
        headers: [["Content-Type", "text/html"], ...policy, ...securityHeaders, ...ownVary],
      });
      ownResponses.add(response);
      return response;
    }

    function compressedAnswer<A extends unknown[]>(
      answer: (req: Request, ...rest: A) => AppAnswer,
    ): (req: Request, ...rest: A) => AppAnswer {
      if (compressor === null) return answer;
      const encoder = compressor;
      return (req, ...rest) => {
        const result = answer(req, ...rest);
        const finish = (
          response: Response | undefined,
        ): Response | Promise<Response> | undefined =>
          response === undefined ? undefined : finishCompressed(encoder, req, response);
        return result instanceof Promise ? result.then(finish) : finish(result);
      };
    }

    function finishCompressed(
      encoder: import("./compression").Compressor,
      req: Request,
      response: Response,
    ): Response | Promise<Response> {
      return ownResponses.has(response)
        ? encoder.respondFinished(req, response)
        : encoder.respond(req, response);
    }

    /**
     * A route's request in one closure (PRD-153): the CSRF check, the body cap, the response
     * scope, the headers and compression, as the general path applies them, without a
     * closure per layer. A GET or HEAD is never checked for CSRF and Bun reads no body for
     * it. A request the CSRF check applies to, or one whose body the cap must refuse or
     * count, takes the general path, which answers it as before.
     */
    function directRoute(answer: AppRoute, general: AppRoute): AppRoute {
      const encoder = compressor;
      const limit = bodyLimit;
      return (req, server) => {
        const method = req.method;
        if (Object.is(method, "GET") || Object.is(method, "HEAD")) {
          if (limit !== false && req.headers.get("content-length") !== null) {
            return general(req, server);
          }
        } else {
          if (csrf && _needsCsrfCheck(req)) return general(req, server);
          if (limit !== false && !passesUnread(req, limit)) return general(req, server);
        }
        const collected: InlineSources[] = [];
        const cookies = responseCookies(req, server);
        const result = _runInResponseScope({ cookies, inline: collected }, () =>
          answer(req, server),
        );
        const finish = (
          response: Response | undefined,
        ): Response | Promise<Response> | undefined => {
          const answered = finishSecured(req, response, cookies, collected);
          if (answered === undefined || encoder === null) return answered;
          return finishCompressed(encoder, req, answered);
        };
        return result instanceof Promise ? result.then(finish) : finish(result);
      };
    }

    function secureRoute<R extends AppRoute | Response>(route: R): R {
      if (route instanceof Response) return secured(route, [], null) as R;
      const general = compressedAnswer(secureAnswer(limited(csrfChecked(route as AppRoute))));
      return directRoute(route as AppRoute, general) as R;
    }

    /** Bun's static Responses, each compressed once now and answered per encoding. */
    async function compressedRoutes<R extends AppRoute | Response>(
      table: Record<string, R | Partial<Record<string, R>>>,
    ): Promise<Record<string, R | Partial<Record<string, R>>>> {
      if (compressor === null) return table;
      const encoder = compressor;
      // PRD-106's budget: what the public files already hold, and what is kept here.
      const budget = createStaticBudget(
        publicDir.readMemoryLimits(fastConfig?.publicMaxMemoryBytes),
        publicServer?.heldBytes() ?? 0,
      );
      // GET and HEAD often share one Response; it is compressed once.
      const done = new Map<Response, R>();
      async function once(route: R): Promise<R> {
        if (!(route instanceof Response)) return route;
        const known = done.get(route);
        if (known !== undefined) return known;
        const answered = (await encoder.staticRoute(route, budget)) as R;
        done.set(route, answered);
        return answered;
      }
      const out: Record<string, R | Partial<Record<string, R>>> = {};
      for (const [key, route] of Object.entries(table)) {
        if (typeof route === "function" || route instanceof Response) {
          out[key] = await once(route as R);
          continue;
        }
        const byMethod: Partial<Record<string, R>> = {};
        for (const [method, answer] of Object.entries(route)) {
          if (answer !== undefined) byMethod[method] = await once(answer);
        }
        out[key] = byMethod;
      }
      return out;
    }

    // Bun's static routes are headed once here: their headers are the same on every request.
    function secureRoutes<R extends AppRoute | Response>(
      table: Record<string, R | Partial<Record<string, R>>>,
    ): Record<string, R | Partial<Record<string, R>>> {
      const out: Record<string, R | Partial<Record<string, R>>> = {};
      for (const [key, route] of Object.entries(table)) {
        if (typeof route === "function" || route instanceof Response) {
          out[key] = secureRoute(route as R);
          continue;
        }
        const byMethod: Partial<Record<string, R>> = {};
        const done = new Map<R, R>();
        for (const [method, answer] of Object.entries(route)) {
          if (answer === undefined) continue;
          // GET and HEAD often share one Response; it is headed once.
          const secure = done.get(answer) ?? secureRoute(answer);
          done.set(answer, secure);
          byMethod[method] = secure;
        }
        out[key] = byMethod;
      }
      return out;
    }

    const securedOptions = {
      ...serveOptions,
      fetch: compressedAnswer(
        secureAnswer(
          limited(
            csrfChecked(serveOptions.fetch as (req: Request, server: AppServer) => AppAnswer),
          ),
        ),
      ),
      maxRequestBodySize: bunMaxRequestBodySize(bodyLimit),
    } as typeof serveOptions;

    // PRD-151: under fast dev, devMail.send() lands in .fast/dev-mail.jsonl for Studio's
    // Mail panel; installed before the runner starts so the first effects are caught.
    let devMailFile: import("./dev-mail-store").DevMailFile | null = null;
    if (isDev) {
      const { createDevMailFile } = await import("./dev-mail-store");
      const { _setDevMailSink } = await import("../../core/src/flow/dev-mail");
      const caught = createDevMailFile(projectPath);
      _setDevMailSink({ save: (record) => caught.save(record) });
      devMailFile = caught;
    }

    // Run on SIGINT and SIGTERM before the process exits, within SHUTDOWN_LIMIT_MS.
    const shutdownTasks: (() => Promise<void>)[] = [];
    const SHUTDOWN_LIMIT_MS = 5000;

    // PRD-149: before the server answers, so a route's flow.start() wakes the runner.
    const { isFlowsRefusal, startFlows } = await import("./flows");
    let flowsRuntime: Awaited<ReturnType<typeof startFlows>> = null;
    const startFlowsOptions: Parameters<typeof startFlows>[0] = {
      projectPath,
      config: fastConfig,
      mode: isDev ? "dev" : "start",
      onImportError: (file, error) => {
        console.error(kleur.red(`[flows] could not load ${file}:`), error);
      },
      onNotice: (line) => console.warn(kleur.yellow(`[flows] ${line}`)),
      // A page's step paths are read from the flow files it imports: re-read them.
      onReload: () => {
        try {
          routes = pageRoutesFrom(routeIndex?.entries() ?? []);
        } catch (e) {
          console.error(kleur.red(`[routes] ${e instanceof Error ? e.message : String(e)}`));
        }
      },
    };
    try {
      flowsRuntime = await startFlows(startFlowsOptions);
    } catch (error) {
      if (!isFlowsRefusal(error)) throw error;
      for (const line of error.messages) console.error(kleur.red(`[flows] ${line}`));
      console.error(kleur.red("✗ fast start refused to start: live runs are in a removed state"));
      process.exit(1);
    }
    if (devMailFile !== null && studioCfg.enabled) {
      const caught = devMailFile;
      studioContext.mail = {
        available: () => flowsRuntime !== null || caught.hasMail(),
        list: () => caught.list(),
        clear: () => caught.clear(),
      };
    }
    // Studio's panel, the event endpoint and the shutdown task of a started flows runtime.
    async function installFlows(runtime: NonNullable<typeof flowsRuntime>): Promise<void> {
      if (studioCfg.enabled) {
        const { createStudioFlows } = await import("./studio/flows");
        const { listFlows } = await import("../../core/src/flow/registry");
        studioContext.flows = createStudioFlows({
          engine: () => runtime.runner.engine,
          flows: listFlows,
        });
      }
      const { handleFlowEvent } = await import("../../core/src/flow/endpoint");
      const { handleFlowLive } = await import("../../core/src/flow/live");
      const { parseFlowLivePath } = await import("../../core/src/flow/payload-key");
      const flowEventOptions = {
        withContext: withRequestContext,
        // A flow's file selects its chain as an rpc() module's does: the root chain for flows/.
        middleware: {
          get entries() {
            return middlewareEntries;
          },
          routesDir,
        },
        csrf,
        hideErrors,
        onError: (describe: string, error: unknown, requestId?: string) =>
          logFailure(`[flows] ${describe} threw`, error, requestId),
      };
      const { handleFlowLink } = await import("../../core/src/flow/link-endpoint");
      const { _setFlowLinkOrigin } = await import("../../core/src/flow/link");
      // link() builds absolute URLs on server.origin; fast start will not use the Host header.
      _setFlowLinkOrigin(fillOrigin, { required: !isDev });
      const flowLinkOptions = { ...flowEventOptions, renderPage: flowLinkPage() };
      flowEvents = (req) => {
        const pathname = new URL(req.url).pathname;
        if (pathname.startsWith(`${FLOW_LINK_PATH}/`)) return handleFlowLink(req, flowLinkOptions);
        return parseFlowLivePath(pathname) === null
          ? handleFlowEvent(req, flowEventOptions)
          : handleFlowLive(req, flowEventOptions);
      };
      const names = runtime.flows;
      const pinning = runtime.pinned ? ", runs pinned to their version" : "";
      console.log(
        kleur.dim(
          `   Flows: ${names.length} flow${names.length === 1 ? "" : "s"} (${names.join(", ")}), runner started${pinning}`,
        ),
      );
      // Leases are released on the way out, so another process takes the rows at once.
      shutdownTasks.push(() =>
        runtime.stop().catch((error: unknown) => {
          console.error(kleur.red("[flows] stopping the runner failed:"), error);
        }),
      );
    }
    if (flowsRuntime !== null) await installFlows(flowsRuntime);

    // fast dev: an app with no flow file when it started gets its runtime with its first
    // one. Without it, a page using the new flow finds no open store until a restart.
    let flowsBooting: Promise<void> | null = null;
    function bootFlowsLate(changed: string): void {
      if (!isDev || flowsRuntime !== null || flowsBooting !== null) return;
      if (!/^flows\/(?:.+\/)?[^/]+\.flow\.(?:ts|tsx|js|jsx)$/.test(changed)) return;
      flowsBooting = startFlows(startFlowsOptions)
        .then(async (runtime) => {
          if (runtime === null) return;
          flowsRuntime = runtime;
          await installFlows(runtime);
          installShutdownHandlers();
        })
        .catch((error: unknown) => {
          console.error(kleur.red("[flows] starting the runner failed:"), error);
        })
        .finally(() => {
          flowsBooting = null;
        });
    }

    const appRoutes = isDev ? null : prodRoutes();
    const prodRouteTable = isDev
      ? null
      : await compressedRoutes(
          secureRoutes<AppRoute | Response>({
            ...publicServer?.routes(isFrameworkPath),
            ...appRoutes,
          }),
        );
    // Registered before the server listens, so a signal during startup is handled too. The health
    // route's 503 and the drain are fast start's: fast dev stops at once, as before.
    let listening: import("bun").Server<WsData> | null = null;
    const reportsShutdown = health !== null && !isDev;
    let shutdownHandled = false;
    function installShutdownHandlers(): void {
      if (shutdownHandled) return;
      shutdownHandled = true;
      const exitCodes = { SIGINT: 130, SIGTERM: 143 } as const;
      let shuttingDown = false;
      for (const signal of ["SIGINT", "SIGTERM"] as const) {
        process.on(signal, () => {
          // A second signal quits at once. Said explicitly: as PID 1 in a container, a signal
          // with no handler is ignored rather than fatal.
          if (shuttingDown) process.exit(exitCodes[signal]);
          shuttingDown = true;
          void healthModule
            .shutdownSequence({
              health: reportsShutdown ? health : null,
              tasks: shutdownTasks,
              pending: () =>
                listening === null
                  ? 0
                  : servers.reduce((sum, each) => sum + each.pendingRequests, 0),
              limitMs: SHUTDOWN_LIMIT_MS,
            })
            .finally(() => process.exit(exitCodes[signal]));
        });
      }
    }
    if (reportsShutdown || shutdownTasks.length > 0) installShutdownHandlers();
    // PRD-130: outside the tracing wrapper too, so Studio never sees a health poll.
    function healthFirst(options: typeof serveOptions): typeof serveOptions {
      if (health === null) return options;
      const route = health;
      const fetch = options.fetch as (req: Request, server: AppServer) => AppAnswer;
      const routes = (options as { routes?: Record<string, unknown> }).routes;
      return {
        ...options,
        fetch: healthModule.withHealth(route, fetch),
        // Bun's routes run before the fetch, so a pattern route would otherwise claim the path.
        ...(routes === undefined || routes === null
          ? {}
          : { routes: { ...routes, [route.path]: (req: Request) => route.answer(req) } }),
      } as typeof serveOptions;
    }
    // PRD-159: under the autopatch supervisor, a worker serves on a private loopback port until
    // the supervisor has checked it, then joins the shared port. Only then is /__fast/health a
    // route: plain `fast start` is unchanged.
    const underSupervisor = workerRole;
    let advisoryFeedStatus: () =>
      import("../../core/src/advisories/loader").AdvisoryStatus | null = () => null;
    const workerModule = underSupervisor ? await import("./autopatch/worker") : null;
    const overlayModule = underSupervisor ? await import("./autopatch/overlay") : null;
    const fastHealthInstalled: Record<string, string> = {};
    for (const [name, dir] of [
      ["@fast/core", pkgCoreDir],
      ["@fast/cli", pkgCliDir],
      ["@fast/compiler", pkgCompilerDir],
    ] as const) {
      try {
        fastHealthInstalled[name] = (
          JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version: string }
        ).version;
      } catch {
        // Not installed beside the CLI: not reported.
      }
    }
    // PRD-159 FR4: shields from the verified feed, outermost. Empty until a feed brings some,
    // and then the servers are reloaded with the stage in front (applyShields below).
    const { createShieldStage } = await import("./shield-stage");
    const shieldStage = createShieldStage((line) => console.warn(kleur.yellow(line)));
    const { readAutoPatch } = await import("./security-config");
    const shieldSettings = readAutoPatch(fastConfig?.security);
    const shieldSeverities = new Set(
      (["critical", "high", "medium", "low"] as const).filter(
        (severity) => shieldSettings[severity],
      ),
    );
    // `{ ok: true }` for anyone (a load balancer may poll it); versions and the feed only for
    // this machine with no proxy in front. A route, so no other request pays for it.
    function withFastHealth(options: typeof serveOptions): typeof serveOptions {
      if (workerModule === null || overlayModule === null) return options;
      const worker = workerModule;
      const overlay = overlayModule;
      const routes = (options as { routes?: Record<string, unknown> }).routes ?? {};
      const answer = (req: Request, server: AppServer): Response =>
        worker.healthAnswer(server.requestIP(req)?.address, req.headers, () =>
          worker.fastHealth(
            fastHealthInstalled,
            overlay.servedPatches(),
            advisoryFeedStatus(),
            shieldStage.status(),
          ),
        );
      return { ...options, routes: { ...routes, "/__fast/health": answer } } as typeof serveOptions;
    }
    const finalServeOptions = withFastHealth(
      healthFirst(
        isDev
          ? withTracing(
              studioFrame === null
                ? securedOptions
                : studioFrame.withStudioFrame(securedOptions, {
                    key: /^[A-Za-z0-9_-]{43}$/.test(studioSignInKey) ? studioSignInKey : null,
                    origins: studioFrameOrigins,
                  }),
              untracedPrefixes,
              {
                beforeApp: (req) => dryRunGate.wait(req),
                afterResponse:
                  requestDetails === null
                    ? undefined
                    : (id, req, res) => {
                        void captureRequestDetails(req, res)
                          .then((details) => requestDetails.set(id, details))
                          .catch(() => undefined);
                      },
              },
            )
          : // Studio, its traces and dry runs are dev-only, so production has no wrapper.
            ({
              ...securedOptions,
              // PRD-106: public files first, so an app route at the same key wins
              // (fast build refuses one).
              routes: prodRouteTable,
              // fast start already sets NODE_ENV=production; said here too so Bun's
              // own dev error pages can never be what a production request sees.
              development: false,
            } as typeof serveOptions),
      ),
    );
    // Every server this process answers on: one, or a worker's private and shared ones.
    const servers: import("bun").Server<WsData>[] = [];
    // A new feed may bring, change or retire shields: each server is reloaded with the stage in
    // front, or with its own options again once none is active.
    function applyShields(
      feed: import("../../core/src/advisories/feed").AdvisoryFeed | null,
    ): void {
      const running: Record<string, string> = {};
      for (const patch of overlayModule?.servedPatches() ?? []) running[patch.name] = patch.version;
      const changed = shieldStage.update(feed, {
        installed: fastHealthInstalled,
        running,
        severities: shieldSeverities,
      });
      if (!changed) return;
      const options = shieldStage.wrap(finalServeOptions);
      for (const each of servers) each.reload(options as Parameters<typeof each.reload>[0]);
    }
    // PRD-159: the signed advisory feed, read before the server listens and checked in the
    // background, in `fast dev` and an unsupervised `fast start`: its shields are applied here.
    // A worker's supervisor holds the feed and sends it (onStatus above). Code swaps run only
    // under the supervisor.
    // PRD-159 FR5: in fast dev, one line each when the installed @fast/* has an advisory, or
    // when autopatch left a patch release newer than the lockfile (production ran it).
    let devFeed: import("../../core/src/advisories/feed").AdvisoryFeed | null = null;
    let noteDrift: (() => void) | null = null;
    if (!underSupervisor && shieldSeverities.size > 0) {
      const { ADVISORY_FEED_ENV, createAdvisoryLoader, feedSourceFrom } =
        await import("../../core/src/advisories/loader");
      const source = feedSourceFrom(process.env[ADVISORY_FEED_ENV], projectPath);
      if (source.kind !== "off") {
        const { advisoryKeySet } = await import("../../core/src/advisories/keys");
        const interval = Number(process.env.FAST_ADVISORY_INTERVAL_MS ?? "");
        const mirror = (process.env[ADVISORY_FEED_ENV] ?? "") !== "";
        const loader = createAdvisoryLoader({
          source,
          keySet: advisoryKeySet(),
          cacheFile: join(projectPath, ".fast", "cache", "advisories.json"),
          log: (line) => console.warn(kleur.yellow(line)),
          intervalMs:
            mirror && Number.isFinite(interval) && interval >= 1000 ? interval : undefined,
          onUpdate: (feed) => {
            applyShields(feed);
            devFeed = feed;
            noteDrift?.();
          },
        });
        loader.start();
        // The cached feed is read before the server listens, so its shields are in force from
        // the first request; the network check runs in the background.
        await loader.cached();
        applyShields(loader.current());
        devFeed = loader.current();
        advisoryFeedStatus = () => loader.status();
        if (isDev) studioContext.getShields = () => shieldStage.status();
      }
    }
    if (isDev) {
      const drift = await import("./patch-advisories");
      const printed = new Set<string>();
      noteDrift = (): void => {
        const lines = drift.driftWarnings(
          devFeed,
          drift.readInstalledFast(projectPath),
          drift.patchesFolder(projectPath, process.env),
        );
        for (const line of lines) {
          if (printed.has(line)) continue;
          printed.add(line);
          console.warn(kleur.yellow(`[advisories] ${line}`));
        }
      };
      noteDrift();
    }

    const server = Bun.serve<WsData>(
      underSupervisor
        ? ({
            ...shieldStage.wrap(finalServeOptions),
            port: 0,
            hostname: "127.0.0.1",
          } as typeof serveOptions)
        : shieldStage.wrap(finalServeOptions),
    );
    listening = server;
    servers.push(server);

    // Startup allocated the plans, modules and file lists once; collect the rest now.
    if (!isDev) Bun.gc(false);

    function reportSocketError(error: unknown, phase: string): void {
      console.error(kleur.red(`[ws] handler threw during ${phase}:`), error);
    }

    function serverSocketFor(
      ws: import("bun").ServerWebSocket<UserSocketData>,
      definition: ReturnType<typeof readSocketDefinition>,
    ): ReturnType<typeof createServerSocket> {
      return createServerSocket(
        ws,
        (topic, frame) => {
          for (const each of servers) each.publish(topic, frame);
        },
        definition,
      );
    }

    // publish() from any handler, loader or rpc reaches this server's sockets.
    _setPublisher(
      (topic, frame) => {
        for (const each of servers) each.publish(topic, frame);
      },
      (topic) => servers.reduce((sum, each) => sum + each.subscriberCount(topic), 0),
    );

    // Import every .server module and register its rpc() exports. The server
    // learns what is callable by looking at what the built module exported,
    // rather than from a compiler pass, so the registry cannot disagree with
    // what the build produced.
    const reportRpcFailure = (moduleName: string, error: unknown): void => {
      console.error(
        kleur.red(`[rpc] could not load ${moduleName}:`),
        error instanceof Error ? error.message : error,
      );
    };
    // Before the announcement, so "Server active" means every function answers.
    const registering = registerServerModules(projectPath, reportRpcFailure);
    rpcModulesReady = registering;
    const rpcCount = await registering;

    let publicPort = server.port;
    if (underSupervisor && workerModule !== null) {
      const sharedPort = Number(workerSharedPort ?? port);
      const smokeRoutes = (prodTable ?? [])
        .filter((entry) => entry.hasPage && !/[[:*]/.test(entry.path))
        .map((entry) => entry.path)
        .slice(0, 3);
      publicPort = await workerModule.workerHandshake({
        privatePort: server.port ?? 0,
        routes: smokeRoutes,
        listen: () => {
          const shared = Bun.serve<WsData>({
            ...shieldStage.wrap(finalServeOptions),
            port: sharedPort,
            reusePort: true,
          } as typeof serveOptions);
          servers.push(shared);
          // The private port was for the supervisor's checks only.
          server.stop(false);
          servers.splice(servers.indexOf(server), 1);
          return shared.port ?? sharedPort;
        },
        // Told by the supervisor once a newer worker serves the shared port.
        drain: async () => {
          for (const each of servers) each.stop(false);
          const deadline = Date.now() + 30_000;
          while (
            servers.some((each) => each.pendingRequests > 0 || each.pendingWebSockets > 0) &&
            Date.now() < deadline
          ) {
            await Bun.sleep(20);
          }
          await Promise.race([
            Promise.all(shutdownTasks.map((task) => task().catch(() => undefined))),
            Bun.sleep(SHUTDOWN_LIMIT_MS),
          ]);
          process.exit(0);
        },
        onStatus: (status, feed) => {
          advisoryFeedStatus = () => status;
          applyShields(feed);
        },
      });
    }
    // Called once dev's file watchers are armed: Studio's dev child and the tests read
    // "Server active" as ready, and a file written right after it must be seen.
    function announceReady(): void {
      console.log(kleur.cyan(`\n🌍 Server active at http://localhost:${publicPort}`));
      if (isDev) {
        if (studioCfg.enabled) {
          console.log(
            kleur.cyan(`🎨 Studio active at http://localhost:${server.port}${studioCfg.mountPath}`),
          );
        }
        console.log(kleur.dim(`   Live reload: ws://localhost:${server.port}${HMR_PATH}`));
      }
      console.log(kleur.dim(`   --port / -p to change (current: ${publicPort})\n`));
      if (rpcCount > 0) {
        console.log(kleur.dim(`   Server functions: ${rpcCount} module(s) registered\n`));
      }
    }
    if (!isDev) announceReady();

    // Watch project pages — re-scan routes, bust static/ISR caches, trigger reload
    if (isDev) {
      // Which stylesheets a component edit can have rebuilt. Scanned once here
      // rather than per change, because it only moves when a stylesheet is added
      // or starts importing Tailwind, which is itself a stylesheet change.
      let generatedStyles = await findGeneratedStylesheets(routesDir);

      // PRD-160: each undeclared page is served in the mode `fast build` would give it,
      // resolved in the resolver's subprocess off the request path, ssr until it lands.
      const { createDevRenderModes } = await import("./dev-render-modes");
      const { readRenderDefault } = await import("./build-render-modes");
      const devModes = createDevRenderModes({
        root: projectPath,
        routesDir,
        compile: { ssr: ssrTemplates, icons: iconOptions },
        preferences: [...documentConfig.preferences],
        routes: () => devRoutesMap ?? undefined,
        renderDefault: readRenderDefault(fastConfig),
        recordDir: join(projectPath, ".fast"),
        warn: (line) => console.warn(kleur.yellow(`[render] ${line}`)),
        pages: () => {
          const declared = new Set(
            (routeIndex?.files() ?? [])
              .filter((file) => file.exports.names.includes("renderMode"))
              .map((file) => file.filePath),
          );
          return routes.map((route) => ({
            file: pathResolve(projectPath, route.filePath),
            pattern: route.path,
            layoutFiles: layoutFilesFor(route),
            declared: declared.has(route.filePath),
          }));
        },
      });
      devModes.start();

      // Closed together on exit, so no watcher outlives the server.
      const devWatchers: { close(): void }[] = [{ close: () => devModes.stop() }];
      // What every source change does on the server, whichever watcher saw it.
      // `routesFile` is set for a file under the routes directory, whose route
      // table entry may have changed with it.
      function applySourceChange(
        message: HmrMessage,
        path: string,
        log: string,
        routesFile: string | null,
      ): void {
        const note =
          message.kind === "css"
            ? " (style swap, no reload)"
            : message.kind === "update"
              ? ` (hot update: ${message.modules.length} module(s))`
              : "";
        console.log(kleur.yellow(log) + kleur.dim(note));
        // A .server module changed, so its rpc() exports have to be read
        // again. Without this an edited server function keeps answering with
        // the body it had when the server started.
        if (/\.server\.[jt]sx?$/.test(path)) {
          void registerServerModules(projectPath, reportRpcFailure);
        }
        // Tailwind output is memoised per stylesheet and is derived from the
        // class names in every scanned file, so any source edit can change it.
        // Without this the server keeps serving the CSS it built at boot: the
        // edit you just made never arrives, and neither does a style for a
        // class you just wrote.
        cssCache.clear();
        // A stylesheet may have just been added, deleted, or had its Tailwind
        // import added or removed, any of which changes what a later component
        // edit has to refresh.
        if (message.kind === "css") {
          void findGeneratedStylesheets(routesDir).then((styles) => {
            generatedStyles = styles;
          });
        }
        // A stylesheet cannot change a route or a rendered page, so leave the
        // route table and the render caches alone for one. A module change
        // can do both, whether or not the browser answers it with a swap:
        // the next full load has to serve the new code.
        if (message.kind !== "css") {
          devGeneration += 1;
          if (routesFile !== null) routeIndex?.update(routesFile);
          if (routeIndex !== null) {
            writeRouteMap(projectPath, routeIndex.files(), { typedObject });
            // Ahead of the update the change queues, so a swapped module reads the new map.
            if (refreshRoutesMap()) broadcastRaw(`routes:${devRoutesJson}`);
            noteLegacyAliases(
              [...routeIndex.files(), ...routeIndex.legacyFiles()],
              routesDir,
              aliasHintsSeen,
              (line) => console.log(kleur.yellow(line)),
              routesName,
            );
            noteRouteExports(routeIndex);
            noteStrayMarkdown(
              routeIndex.files(),
              routesDir,
              strayMarkdownSeen,
              (line) => console.log(kleur.yellow(line)),
              routesName,
            );
          }
          try {
            routes = pageRoutesFrom(routeIndex?.entries() ?? []);
          } catch (e) {
            // Reported here and again by the request that meets the broken table.
            console.error(kleur.red(`[routes] ${e instanceof Error ? e.message : String(e)}`));
          }
          pageCaches.pages.clear();
          pageCaches.shells.clear();
          _clearISRCache();
          warnedRequestReads.clear();
          // A middleware may have been added, edited, broken or fixed.
          void reloadMiddleware();
          refreshEndpointIssues(true);
        }
        scheduleHmr(message);
      }

      const { createWatchProbe, isWatchProbe } = await import("./watch-probe");
      const routesProbe = createWatchProbe(routesDir, "routes");
      const projectProbe = createWatchProbe(join(projectPath, ".fast"), "project");
      const appWatcher = watch(routesDir, { recursive: true }, (event, filename) => {
        if (filename && isWatchProbe(filename)) {
          routesProbe.claim(filename);
          return;
        }
        // An editor's temp or backup file is not a source edit, and letting one
        // through means its non-stylesheet name queues a reload that supersedes
        // the real .css change arriving right behind it.
        if (filename && !shouldIgnoreChange(filename)) {
          // The version is what makes the re-import miss the browser's module
          // cache, and it has to be the same for every module in one update.
          const message = planChange(
            filename,
            importGraph,
            String(Date.now()),
            generatedStyles,
            routesName,
          );
          const file = join(routesDir, filename);
          // Pages are imported with a fresh ?v= per change, but what they import
          // is not, so the server would keep rendering an edited component.
          if (message.kind !== "css") evictServerModules(file, projectPath);
          applySourceChange(message, filename, `[hmr] ${event}: ${filename}`, file);
          // After the route list is updated, so a new page is resolved too.
          if (message.kind !== "css") devModes.changed(file);
        }
      });
      devWatchers.push(appWatcher);

      // Components, stores and helpers beside routes/: components/, lib/, stores/.
      const { resolvePublicDir } = await import("./public-dir");
      const publicRoot = resolvePublicDir(projectPath, fastConfig?.publicDir, routesDir);
      const publicName = publicRoot === null ? "" : relative(projectPath, publicRoot);
      // PRD-129: with an env.ts, an edit to .env or env.ts re-runs the check. Without one,
      // process.env stays as Bun loaded it.
      const { createDotenvReloader } = await import("./dotenv");
      // Made only once the app has an env.ts: without one, the .env files are Bun's alone.
      let reloadDotenv: (() => void) | null =
        envFilePath(projectPath) === null ? null : createDotenvReloader(projectPath, process.env);
      let envRecheck: Promise<void> = Promise.resolve();
      async function recheckEnv(dotenvChanged: boolean): Promise<void> {
        const envPath = envFilePath(projectPath);
        if (envPath === null) return;
        reloadDotenv ??= createDotenvReloader(projectPath, process.env);
        if (dotenvChanged) reloadDotenv();
        // The routes' copy of env.ts holds the old values; they import it again.
        evictServerModules(envPath, projectPath);
        appEnv = await loadAppEnv(projectPath, { fresh: true });
        const problem = appEnv?.problem ?? null;
        const changed = !Object.is(problem, envProblem);
        envProblem = problem;
        devGeneration += 1;
        devModes.changedAll();
        pageCaches.pages.clear();
        pageCaches.shells.clear();
        _clearISRCache();
        if (problem !== null && changed) console.error(kleur.red(`[env] ${problem}`));
        if (problem === null && changed) console.log(kleur.green("[env] environment is valid"));
        scheduleHmr({ kind: "reload" });
      }
      const projectWatcher = watch(projectPath, { recursive: true }, (event, filename) => {
        if (!filename) return;
        if (isWatchProbe(filename)) {
          projectProbe.claim(filename);
          return;
        }
        const path = filename.split("\\").join("/");
        bootFlowsLate(path);
        if (path === ENV_FILE || isDotenvFile(path)) {
          const dotenvChanged = isDotenvFile(path);
          envRecheck = envRecheck
            .then(() => recheckEnv(dotenvChanged))
            .catch((e: unknown) => {
              console.error(kleur.red(`[env] ${e instanceof Error ? e.message : String(e)}`));
            });
        }
        if (!watchesOutsideRoutes(path, routesName, publicName)) return;
        const isCss = /\.css$/i.test(path);
        // The resolver's child imports what the server may not have loaded yet.
        if (!isCss) devModes.changed(join(projectPath, path));
        const evicted = isCss ? [] : evictServerModules(join(projectPath, path), projectPath);
        const message = planProjectChange(path, importGraph, String(Date.now()), generatedStyles, {
          browser: importGraph.has(path),
          server: evicted.length > 0,
        });
        if (message === null) return;
        applySourceChange(message, path, `[hmr] ${event}: ${path}`, null);
      });
      devWatchers.push(projectWatcher);

      // Watch framework core source — trigger reload on core changes
      const coreWatcher = watch(coreSrcDir, { recursive: true }, (event, filename) => {
        if (filename && !shouldIgnoreChange(filename)) {
          console.log(kleur.yellow(`[hmr] core: ${event}: ${filename}`));
          scheduleHmr({ kind: "reload" });
        }
      });
      devWatchers.push(coreWatcher);

      // PRD-131: `bun add -d @iconify-json/<set>` while dev runs types the new set.
      const { watchIconSets } = await import("./icon-types");
      const stopIconSets = watchIconSets(projectPath, { sets: iconSets }, () => {
        console.log(kleur.dim("[icons] installed sets changed: .fast/icons.d.ts rewritten"));
      });
      devWatchers.push({ close: stopIconSets });

      if (fastUpdateNoticeEnabled(fastConfig)) {
        const stopFastUpdates = watchFastUpdates(
          fastPackageRoots(pkgCliDir, projectPath),
          (label) => {
            const notice = fastUpdateNotice(label);
            console.log(kleur.yellow(`[fast] ${notice}`));
            fastUpdateNoticeText = notice;
            // A cached page carries the document it was rendered with.
            pageCaches.pages.clear();
            pageCaches.shells.clear();
            broadcastRaw(`notice:${notice}`);
          },
        );
        devWatchers.push({ close: stopFastUpdates });
      }
      process.once("exit", () => {
        for (const watcher of devWatchers) watcher.close();
        routesProbe.remove();
        projectProbe.remove();
      });
      // Unconfirmed after the limit, dev starts anyway: a slow watcher beats no server.
      await Promise.all([routesProbe.armed(), projectProbe.armed()]);
      // Studio can create pages while this server imports app modules, before the
      // recursive watcher is listening. Reconcile the on-disk tree at handoff.
      if (routeIndex !== null) {
        routeIndex.update(routesDir);
        await reloadMiddleware();
        routes = pageRoutesFrom(routeIndex.entries());
        writeRouteMap(projectPath, routeIndex.files(), { typedObject });
        refreshRoutesMap();
        devModes.changedAll();
        refreshEndpointIssues(true);
        // A watcher can supersede the handoff reload while its imports are pending.
        await waitForMiddlewareReload();
      }
      announceReady();
    }
    break;
  }
  case "build": {
    console.log(kleur.yellow("🏗 Building for production..."));

    const { resolve: pathResolve, join } = await import("node:path");
    const { rm } = await import("node:fs/promises");
    const { scanRoutes } = await import("../../core/src/router/scanner");
    const { bootScriptFor, HYDRATE_ROOT_ATTRIBUTE, preloadPlaceholder } = await import("./build");

    const projectPath = positionals[1] ? pathResolve(process.cwd(), positionals[1]) : process.cwd();
    const { loadFastConfig, resolveRoutesDir } = await import("./routes-dir");
    const { isInvalidConfig } = await import("./config");
    // As in dev: a fast.config.ts that fails to load is a warning and the
    // defaults apply. One that loads but does not validate stops the build.
    let fastConfig: Record<string, unknown> | undefined;
    try {
      fastConfig = await loadFastConfig(projectPath);
    } catch (e) {
      if (isInvalidConfig(e)) {
        console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
        process.exit(1);
      }
      console.warn(kleur.yellow(`[config] Failed to load fast.config.ts: ${e}`));
    }
    // PRD-128: each app icon must be in public/, which the build copies for `fast start`.
    const appManifest = await import("./app-manifest");
    const { checkAppIconFiles } = appManifest;
    const siteApp = appManifest.readAppConfig(fastConfig);
    try {
      checkAppIconFiles(fastConfig, projectPath);
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    // PRD-129: the build inlines the client keys, so they must be valid here. Server keys are
    // checked by fast start: a secret need not exist on the build machine.
    const { envClientModule, envFilePath, envModuleMatcher, loadAppEnv } =
      await import("./env-check");
    const buildEnv = await loadAppEnv(projectPath, { mode: "client" });
    if (buildEnv !== null && buildEnv.problem !== null) {
      console.error(kleur.red(buildEnv.problem));
      process.exit(1);
    }
    // Pre-rendering imports routes, and with them env.ts: the same rule applies there.
    if (buildEnv !== null) {
      const { _envState } = await import("../../core/src/env");
      _envState().mode = "client";
    }
    const buildEnvPath = envFilePath(projectPath);
    /** A browser-bound module with its env.ts reads inlined, or the error naming a server key. */
    async function clientEnvReads(path: string, source: string): Promise<string> {
      if (buildEnv === null || buildEnvPath === null) return source;
      const { inlineEnvReads } = await import("../../compiler/src/index");
      return inlineEnvReads(relative(projectPath, path), source, {
        isEnvModule: envModuleMatcher(buildEnvPath, path),
        client: buildEnv.client,
        serverKeys: buildEnv.serverKeys,
      }).code;
    }
    // Pre-rendered pages render as `fast start` would (PRD-117).
    {
      const { constantStateEnabled } = await import("./dev-config");
      const { _setConstantState } = await import("../../core/src/reactivity/server-writes");
      try {
        _setConstantState(constantStateEnabled(fastConfig));
      } catch (e) {
        console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
        process.exit(1);
      }
    }
    const { readTitleConfig, titleConfigStatements } = await import("./title-config");
    const { readDocumentConfig } = await import("./document-config");
    // PRD-133: static pages are marked as the client entry marks them.
    const { ariaCurrentEnabled, ariaCurrentStatements } = await import("./active-link-config");
    const { setAriaCurrent } = await import("../../core/src/dom/active-link");
    setAriaCurrent(ariaCurrentEnabled(fastConfig));
    let titleConfig: TitleConfig = {};
    try {
      titleConfig = readTitleConfig(fastConfig);
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    // PRD-127: null without a seo block, which leaves the build's output as it was.
    const { readSeoConfig, seoConfigStatements, seoPlaceholderWarnings } =
      await import("./seo-config");
    const siteSeo = readSeoConfig(fastConfig);
    for (const warning of seoPlaceholderWarnings(fastConfig)) {
      console.warn(kleur.yellow(`⚠ ${warning}`));
    }
    let routesDir: string;
    let routesName: string;
    const ssrConfig = await import("./ssr-templates-config");
    const { readIconConfig } = await import("./icon-config");
    let iconSets: string[] | undefined;
    try {
      ({ dir: routesDir, name: routesName } = resolveRoutesDir(projectPath, fastConfig?.routesDir));
      ssrTemplates = ssrConfig.resolveSsrTemplates(fastConfig, process.env, warnSsrConfig);
      ({ compile: iconOptions, sets: iconSets } = readIconConfig(fastConfig));
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    const outDir = pathResolve(projectPath, ".fast", "dist");
    // Static paths whose loader threw or answered, reported once more at the end.
    const skippedStaticPaths: string[] = [];

    // The static pre-render imports route modules into this process, and must
    // render them the way `fast start` and `fast dev` do (PRD-104).
    await ensureSsrPlugin(pkgCoreDir, pkgCompilerDir, false, projectPath);

    // Clear old build
    await rm(outDir, { recursive: true, force: true }).catch(() => {});
    // fast start serves with the choice this build made.
    await ssrConfig.writeBuiltSsrTemplates(outDir, ssrTemplates);

    // Discover routes
    const scannedRoutes = await scanRoutes(routesDir, routesName);
    const { createRouteIndex, flowStepCollisions } = await import("../../core/src/router/scanner");
    const { writeRouteMap } = await import("./route-map");
    const routeIndex = createRouteIndex(routesDir, routesName);
    const routesDelivery = await import("./routes-object-delivery");
    writeRouteMap(projectPath, routeIndex.files(), {
      typedObject: routesDelivery.typedObjectEnabled(fastConfig),
    });
    // PRD-161: one map for the pre-render here, the client bundle and the built server.
    const routesMap = routesDelivery.routesRuntimeData(routeIndex.files(), fastConfig);
    const { _installRoutes } = await import("../../core/src/router/routes-object");
    _installRoutes(routesMap);
    const { writeIconTypes } = await import("./icon-types");
    writeIconTypes(projectPath, { sets: iconSets });
    const { createUnknownExportNotifier, noteStrayMarkdown } =
      await import("./route-export-warnings");
    createUnknownExportNotifier(fastConfig, routesDir, routesName, (line) =>
      console.warn(kleur.yellow(line)),
    )(routeIndex);
    noteStrayMarkdown(
      routeIndex.files(),
      routesDir,
      new Set(),
      (line) => console.warn(kleur.yellow(line)),
      routesName,
    );
    // PRD-145 FR3: under "required", an endpoint that takes input without a schema stops the build.
    {
      const { endpointProblems, problemSummary, readValidationConfig } =
        await import("./validation-check");
      const { configureValidation } = await import("../../core/src/validation/mode");
      const validation = readValidationConfig(fastConfig?.validation);
      // Pre-rendered pages call server functions as fast start would.
      configureValidation(validation);
      if (validation.mode === "required") {
        const problems = endpointProblems(
          projectPath,
          routeIndex.files().map((file) => file.filePath),
          findServerModules(projectPath),
        );
        if (problems.length > 0) {
          console.error("");
          for (const problem of problems) console.error(kleur.red(problem.text));
          console.error(kleur.red(`\n✖ ${problemSummary(problems)}\n`));
          process.exit(1);
        }
      }
    }
    const routes = scannedRoutes
      .filter((entry) => entry.hasPage)
      .map((entry) => ({
        path: entry.path,
        filePath: entry.filePath,
        loader: entry.hasLoader,
        serverNav: entry.navigation === "server",
        flowSteps: entry.flowSteps,
      }));
    // PRD-150: a route at a urls flow's step path would shadow that step.
    for (const entry of scannedRoutes) {
      for (const line of entry.flowStepProblems ?? [])
        console.warn(kleur.yellow(`[flows] ${line}`));
    }
    const stepCollisions = flowStepCollisions(scannedRoutes);
    if (stepCollisions.length > 0) {
      for (const line of stepCollisions) console.error(kleur.red(`✖ ${line}`));
      process.exit(1);
    }

    const entrypoints = routes.map((r) => r.filePath);

    // Every layout is an entrypoint, so its CSS is a chunk of its own (build.ts layoutIdentities).
    const layoutFiles = routeIndex.layoutFiles().sort();
    entrypoints.push(...layoutFiles);

    const knownLayouts = new Set(layoutFiles);
    const layoutChains = routes.map((r) =>
      layoutChain(routesDir, r.filePath, (file) => knownLayouts.has(file)),
    );

    // Generate client-entry.ts so Bun.build incorporates the routing and @fast/core
    const clientEntryPath = pathResolve(outDir, "client-entry.ts");
    // PRD-69: every route loads its page and layouts when visited, the page a visitor lands
    // on included. Each is an entrypoint, so its import is the chunk Bun writes for it; the
    // URL `<a prefetch>` preloads is written in once the build has named that chunk.
    const pageExports = new Map(routeIndex.files().map((f) => [f.filePath, f.exports.names]));
    const { entries: routeEntries } = routeRegistrations(
      routes.map((r, i) => ({
        path: r.path,
        file: r.filePath,
        layouts: layoutChains[i] ?? [],
        serverNav: r.serverNav,
        loader: r.loader,
        flowSteps: r.flowSteps,
      })),
      {
        specifier: (file) => file,
        preloadUrl: (file) => preloadPlaceholder(projectPath, file),
        exportsOf: (file) => pageExports.get(file) ?? routeIndex.layoutExports(file),
        seo: siteSeo !== null,
      },
    );

    // PRD-140: persist's code ships only with an app whose source uses it; first, so a
    // module-level persisted state finds it installed.
    const { appUsesPersist } = await import("./persist-usage");
    const persistImport = appUsesPersist(projectPath)
      ? `import ${JSON.stringify(pathResolve(pkgCoreDir, "src", "reactivity", "persist.ts"))};\n`
      : "";
    const clientEntrySource = `
// Auto-generated SPA Boot Script
${persistImport}import { registerRoutes, Outlet } from "@fast/core";
import { _loadRouteFor, hydrateApp, initRouter } from "@fast/core/client";
${[...titleConfigStatements(titleConfig), ...seoConfigStatements(siteSeo), ...ariaCurrentStatements(fastConfig)].join("\n")}

// Every route loads its modules when visited, this page's first (PRD-69).
registerRoutes([
  ${routeEntries.join(",\n  ")}
]);

const root = document.getElementById("root");
if (await _loadRouteFor(location.pathname)) {
  // Same-origin links are client navigations on every page mode, as in dev.
  initRouter();
  // An SSR, static, ISR or PPR page keeps its server HTML: it is hydrated, not re-rendered.
  if (root && root.hasAttribute(${JSON.stringify(HYDRATE_ROOT_ATTRIBUTE)})) {
    hydrateApp(Outlet);
    console.log("⚡ Fast: Production page hydrated!");
  } else if (root) {
    root.innerHTML = "";
    root.appendChild(Outlet());
    console.log("⚡ Fast: Production SPA mounted!");
  }
}
`;
    await Bun.write(clientEntryPath, clientEntrySource);
    entrypoints.push(clientEntryPath);

    // Generate manifest.ts: the route table a built server reads instead of
    // walking the routes directory. Emitted as a module with static imports so the bundler
    // includes every page and handler, which is also what makes the standalone
    // binary work; a data-only manifest would need a source tree at runtime.
    //
    // Built from the route table rather than scanPages, because scanPages
    // matches .tsx and every handler-only module under routes/api is .ts. That
    // is why API routes have never appeared in a manifest, and why they 404 in
    // production.
    const { fromScan, manifestFor, missingFromManifest } = await import("./route-table");
    const routeTable = await fromScan(routesDir, routesName);
    const routeManifest = manifestFor(routeTable, projectPath);

    // A manifest that quietly drops routes produces a server which 404s them
    // forever, which is how every API route in every app came to be missing.
    // Failing here names the route; failing at run time names nothing.
    const droppedRoutes = missingFromManifest(routeTable, routeManifest);
    if (droppedRoutes.length > 0) {
      console.error(
        kleur.red(
          `\n✖ The route manifest is missing ${droppedRoutes.length} route(s) the scan found:\n` +
            droppedRoutes.map((route) => `    ${route}`).join("\n") +
            `\n\n  A built server would answer 404 for these.\n`,
        ),
      );
      process.exit(1);
    }

    // PRD-106: copy public/ so a built app carries its files (see public-dir.ts).
    try {
      const { buildPublicDir } = await import("./public-dir");
      buildPublicDir(
        {
          projectPath,
          configured: fastConfig?.publicDir,
          routesDir,
          routes: () => routeTable.routes.map((route) => ({ path: route.path, file: route.file })),
        },
        outDir,
        fastConfig?.publicMaxMemoryBytes,
      );
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }

    const manifestPath = pathResolve(outDir, "manifest.ts");
    const moduleImports: string[] = [];
    const moduleIds = new Map<string, string>();
    const idFor = (relFile: string): string => {
      const existing = moduleIds.get(relFile);
      if (existing !== undefined) return existing;
      const id = `Mod${moduleIds.size}`;
      moduleIds.set(relFile, id);
      moduleImports.push(
        `import * as ${id} from ${JSON.stringify(pathResolve(projectPath, relFile))};`,
      );
      return id;
    };

    const manifestRouteEntries = routeManifest.routes.map((route) => {
      const modules = route.files
        .map((file) => `{ file: ${JSON.stringify(file)}, load: () => ${idFor(file)} }`)
        .join(", ");
      const pageBits = route.hasPage
        ? `, filePath: ${JSON.stringify(route.file)}, load: () => ${idFor(route.file)}`
        : "";
      // Optional fields are left out rather than written as null, so the module
      // reads back as a RouteManifestEntry without normalising.
      const optional =
        (route.socketFile === undefined
          ? ""
          : `, socketFile: ${JSON.stringify(route.socketFile)}`) +
        (route.navigation === undefined
          ? ""
          : `, navigation: ${JSON.stringify(route.navigation)}`) +
        (route.flowSteps === undefined ? "" : `, flowSteps: ${JSON.stringify(route.flowSteps)}`) +
        (route.ignoresBody === undefined
          ? ""
          : `, ignoresBody: ${JSON.stringify(route.ignoresBody)}`);
      return (
        `{ path: ${JSON.stringify(route.path)}, file: ${JSON.stringify(route.file)}, ` +
        `hasPage: ${route.hasPage}, hasLoader: ${route.hasLoader}${optional}, ` +
        `methods: ${JSON.stringify(route.methods)}, files: ${JSON.stringify(route.files)}, ` +
        `modules: [${modules}]${pageBits} }`
      );
    });

    // Middleware rides in the manifest for the same reason routes do: a built
    // server without a source tree would otherwise find none and serve every
    // protected path unguarded.
    const { findMiddlewareFiles } = await import("../../core/src/middleware/scan");
    const manifestMiddlewareEntries = findMiddlewareFiles(routesDir, () => routeIndex.files()).map(
      (location) => {
        const file = relative(projectPath, location.filePath);
        // A group middleware covers its routes rather than a prefix (PRD-115).
        const routes =
          location.routes === undefined ? "" : `routes: ${JSON.stringify(location.routes)}, `;
        return (
          `{ prefix: ${JSON.stringify(location.prefix)}, file: ${JSON.stringify(file)}, ` +
          `${routes}load: () => ${idFor(file)} }`
        );
      },
    );

    // Keyed by project-relative file, which fast start resolves each page's chain against.
    const manifestLayoutEntries = layoutFiles.map((file) => {
      const rel = relative(projectPath, file);
      return `${JSON.stringify(rel)}: { filePath: ${JSON.stringify(rel)}, load: () => ${idFor(rel)} }`;
    });

    // The app's own email link page (PRD-150): fast start renders it on the server only.
    const flowLinkFile = FLOW_LINK_PAGE_EXTENSIONS.map((ext) =>
      join(routesDir, `_flow-link.${ext}`),
    ).find((candidate) => existsSync(candidate));
    const flowLinkEntry =
      flowLinkFile === undefined
        ? "null"
        : `{ filePath: ${JSON.stringify(relative(projectPath, flowLinkFile))}, load: () => ${idFor(relative(projectPath, flowLinkFile))} }`;

    // PRD-161: first, so a route module reading `routes` as it loads finds the map.
    const routesInstallPath = pathResolve(outDir, "routes-install.ts");
    await Bun.write(routesInstallPath, routesDelivery.routesInstallSource(routesMap, "@fast/core"));
    const manifestSource = `
// Auto-generated route manifest. Do not edit.
//
// Paths are project-relative so a build made on one machine runs on another;
// the imports below are the build machine's, and exist only to make the
// bundler include these modules.
import ${JSON.stringify(routesInstallPath)};
${moduleImports.join("\n")}

export const version = ${routeManifest.version};

export const routes = [
  ${manifestRouteEntries.join(",\n  ")}
];

export const middleware = [
  ${manifestMiddlewareEntries.join(",\n  ")}
];

export const layouts = {
  ${manifestLayoutEntries.join(",\n  ")}
};

export const flowLinkPage = ${flowLinkEntry};
`;
    await Bun.write(manifestPath, manifestSource);

    // Node stubs for browser build (so server-only code like context.ts doesn't crash)
    const nodeStubPlugin: import("bun").BunPlugin = {
      name: "node-stubs",
      setup(build) {
        // Matches the dev server's filter. The build's used to cover only
        // async_hooks, path, fs and bun:sqlite, so a driver reaching for `tls`
        // or `perf_hooks` failed the whole browser build. The two pipelines
        // stubbing different sets is how an app builds in dev and not in prod.
        build.onResolve(
          {
            filter:
              /^node:.*$|^bun:.*$|^(async_hooks|path|fs|fs\/promises|crypto|net|tls|os|http|https|stream|buffer|zlib|url|util|punycode|querystring|string_decoder|timers|events|vm|process|perf_hooks|child_process|worker_threads)$/,
          },
          (args) => {
            if (args.path.includes("async_hooks")) {
              return { path: join(pkgCoreDir, "src/stubs/async-hooks.ts") };
            }
            if (args.path === "bun:sqlite") {
              return { path: join(pkgCoreDir, "src/stubs/bun-sqlite.ts") };
            }
            return { path: join(pkgCoreDir, "src/stubs/node.ts") };
          },
        );
      },
    };

    /**
     * Keeps `*.server.*` modules out of the client bundle.
     *
     * The module is replaced with stand-ins carrying its own export names, read
     * from the real file, so the importing module still links and every export
     * throws on first use. Declaring exactly the right names matters: a missing
     * one fails the build with "export not found", which tells a reader far
     * less than the runtime message the stub produces.
     *
     * This is the security half of PRD-38. Stripping handler exports from a
     * page removes the code; this removes what the code reached for, so a
     * missed strip costs a stub rather than a leaked database driver.
     */
    const serverModulePlugin: import("bun").BunPlugin = {
      name: "server-module-stubs",
      setup(build) {
        build.onLoad({ filter: /\.server\.(tsx|ts|jsx|js)$/ }, async (args) => {
          const source = await Bun.file(args.path).text();
          const shown = args.path.startsWith(projectPath)
            ? args.path.slice(projectPath.length).replace(/^[/\\]/, "")
            : args.path;
          return {
            contents: buildServerModuleStub(shown, source),
            loader: "ts" as const,
          };
        });

        // A flow file is server code too (PRD-150): the browser gets a handle per flow.
        build.onLoad({ filter: /\.flow\.(tsx|ts|jsx|js)$/ }, async (args) => {
          const source = await Bun.file(args.path).text();
          const shown = args.path.startsWith(projectPath)
            ? args.path.slice(projectPath.length).replace(/^[/\\]/, "")
            : args.path;
          return { contents: buildFlowModuleStub(shown, source), loader: "ts" as const };
        });

        // The HMR registry is imported unconditionally by h.ts and state.ts and
        // gated on a runtime flag, which no bundler can fold away, so the whole
        // module reached every production chunk. These no-ops minify to nothing.
        build.onLoad({ filter: /[/\\]hmr[/\\]registry\.ts$/ }, (args) => {
          if (!isHmrRegistryModule(args.path)) return undefined;
          return { contents: HMR_REGISTRY_STUB, loader: "js" as const };
        });
      },
    };

    console.log(kleur.dim(`Compiling ${entrypoints.length} entrypoints to ${outDir}...`));

    const routeTimings = new Map<string, number>();

    // Fast compiler plugin for Bun (temporary version for build that captures timings)
    const buildCompilerPlugin: import("bun").BunPlugin = {
      name: "fast-compiler-build",
      setup(build) {
        build.onLoad({ filter: /\.(tsx|md)$/ }, async (args: { path: string }) => {
          const tStart = performance.now();
          const raw = await Bun.file(args.path).text();
          try {
            const { isMarkdownFile, stripServerExports, transform } =
              await import("../../compiler/src/index");
            // A .md file has no handlers and no env reads: it compiles straight to JSX.
            const markdown = isMarkdownFile(args.path);
            // Route modules lose their GET/POST/... exports on the way to the
            // browser. Scoped to the routes directory: elsewhere an uppercase GET export is
            // just a name.
            const stripped =
              args.path.startsWith(routesDir) && !markdown
                ? stripServerExports(args.path, raw).code
                : raw;
            const source = markdown ? raw : await clientEnvReads(args.path, stripped);
            const { code } = transform(args.path, source, { icons: iconOptions, sanitizeHtml });
            routeTimings.set(args.path, performance.now() - tStart);
            return { contents: code, loader: "tsx" };
          } catch (error) {
            throw compileError(error);
          }
        });
        // PRD-129: with an env.ts, the app's other modules are checked too, and env.ts
        // itself ships as its client values only.
        if (buildEnv === null) return;
        build.onLoad({ filter: /\.(ts|js|jsx|mjs)$/ }, async (args: { path: string }) => {
          const inApp =
            args.path.startsWith(`${projectPath}/`) &&
            !args.path.includes("/node_modules/") &&
            !args.path.startsWith(`${projectPath}/.fast/`);
          if (!inApp) return undefined;
          if (Object.is(args.path, buildEnvPath)) {
            return { contents: envClientModule(buildEnv.client), loader: "js" as const };
          }
          const loader = args.path.endsWith(".ts")
            ? "ts"
            : args.path.endsWith(".jsx")
              ? "jsx"
              : "js";
          try {
            const raw = await Bun.file(args.path).text();
            const { stripServerExports } = await import("../../compiler/src/index");
            const stripped =
              args.path.startsWith(routesDir) && loader === "ts"
                ? stripServerExports(args.path, raw).code
                : raw;
            return { contents: await clientEnvReads(args.path, stripped), loader };
          } catch (error) {
            throw compileError(error);
          }
        });
      },
    };

    // CSS plugin for processing Tailwind with PostCSS during build
    const cssPlugin: import("bun").BunPlugin = {
      name: "fast-css-plugin",
      setup(build) {
        build.onLoad({ filter: /\.css$/ }, async (args) => {
          const contents = await processCSS(args.path, projectPath);
          return { contents, loader: "css" };
        });
      },
    };

    const buildStartTime = performance.now();

    const buildResult = await Bun.build({
      entrypoints,
      outdir: pathResolve(outDir, "client"),
      // Without a root, Bun lays outputs out relative to the working directory, so
      // `fast build <path>` from above the app nested everything under that path
      // and the page's /.fast/dist/client-entry.js was a 404 in production.
      root: projectPath,
      target: "browser",
      format: "esm",
      splitting: true,
      minify: true,
      // Read by the routes map report: did routes-object.ts survive tree-shaking.
      metafile: true,
      // Dev-only code reads process.env.NODE_ENV: a constant here, so it is dropped.
      define: clientDefine("production"),
      // Every output is content-hashed, so each can be served immutable: a stable name
      // would let a returning visitor mix one build's chunks with another's (PRD-69). The
      // client manifest records the names for the boot script and preloads.
      naming: {
        entry: "[dir]/[name]-[hash].[ext]",
        chunk: "[name]-[hash].[ext]",
        asset: "[name]-[hash].[ext]",
      },
      plugins: [
        routesDelivery.routesObjectPlugin(routesMap),
        serverModulePlugin,
        nodeStubPlugin,
        monorepoStubPlugin,
        buildCompilerPlugin,
        cssPlugin,
      ],
    });

    // PRD-149 FR6: each flow file bundled with its imports; fast start saves the versions.
    {
      const { flowsEnabled, flowsPinning, writeFlowBundles } = await import("./flows");
      if (flowsEnabled(fastConfig) && flowsPinning(fastConfig)) {
        try {
          const bundles = await writeFlowBundles(projectPath, outDir);
          if (bundles.length > 0) {
            console.log(kleur.dim(`   Flows: ${bundles.length} flow file(s) bundled for pinning`));
          }
        } catch (e) {
          console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
          process.exit(1);
        }
      }
    }

    const duration = Math.round(performance.now() - buildStartTime);

    if (!buildResult.success) {
      console.error(kleur.red(`Build failed after ${duration}ms:`));
      for (const log of buildResult.logs) console.error(log.message);
      process.exit(1);
    } else {
      console.log(kleur.green(`✅ Build complete in ${duration}ms! Assets saved to ${outDir}\n`));
      const shipped = routesDelivery.routesShipped(buildResult.metafile);
      console.log(kleur.dim(routesDelivery.routesMapReport(routesMap, shipped)));

      console.log(kleur.bold("Pages compiled:"));
      for (const r of routes) {
        const tCompile = routeTimings.get(r.filePath) || 0;
        console.log(
          kleur.dim(`  [200] GET ${r.path.padEnd(25, " ")} — `) +
            kleur.cyan(`Compile: ${Math.round(tCompile)}ms`),
        );
      }
      console.log("");

      // -------------------------------------------------------------------
      // PRD-35.4 — Asset manifest: map each route source → its built assets
      // so the server can inject the correct <script>/<link> tags.
      // -------------------------------------------------------------------
      const {
        generateAssetManifest,
        writeAssetManifest,
        prerenderStaticRoutes,
        buildServerBundle,
      } = await import("./build");

      const clientOutDir = pathResolve(outDir, "client");
      const assetManifest = generateAssetManifest(
        routes.map((r) => ({ path: r.path, filePath: r.filePath })),
        buildResult.outputs.map((o) => ({ path: o.path, kind: o.kind })),
        clientOutDir,
        projectPath,
      );
      const manifestJsonPath = writeAssetManifest(assetManifest, outDir);
      console.log(kleur.dim(`📦 Asset manifest → ${manifestJsonPath}`));

      const { builtModuleUrl, finishClientBuild } = await import("./build");
      let clientManifest: import("./build").ClientManifest;
      try {
        clientManifest = finishClientBuild({
          outputs: buildResult.outputs.map((o) => ({ path: o.path, kind: o.kind, hash: o.hash })),
          clientDir: clientOutDir,
          outDir,
          projectRoot: projectPath,
          entryFile: clientEntryPath,
          modules: [...routes.map((r) => r.filePath), ...layoutFiles],
        });
      } catch (e) {
        console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
        process.exit(1);
      }

      // -------------------------------------------------------------------
      // PRD-35.2 — Static pre-render: render render:'static' routes to HTML
      // files under dist/static so they can be served without SSR.
      // -------------------------------------------------------------------
      const staticRoutes: Array<{
        path: string;
        filePath: string;
        render: "static";
        // oxlint-disable-next-line typescript/no-explicit-any -- page component shape varies
        page: (params: Record<string, string | string[]>) => any;
        // oxlint-disable-next-line typescript/no-explicit-any -- optional params() enumerator
        params?: () => any;
        loader?: unknown;
        hydrate: boolean;
        // oxlint-disable-next-line typescript/no-explicit-any -- layouts take children
        layouts: Array<(props: any) => Node>;
        title: unknown;
        description: unknown;
        image: unknown;
        layoutTitles: (import("../../core/src/router/title").TitleModule &
          import("../../core/src/router/seo").SeoModule)[];
        prerendered?: { params: Record<string, string>; content: string }[];
      }> = [];
      const { appScriptSources, readSecurityConfig } = await import("./security-config");
      const documentConfig = readDocumentConfig(fastConfig);
      const scriptSrc = appScriptSources(readSecurityConfig(fastConfig?.security));
      const pageModules: { index: number; module: Record<string, unknown> }[] = [];
      for (const [i, r] of routes.entries()) {
        try {
          pageModules.push({ index: i, module: await import(r.filePath) });
        } catch (err) {
          // PRD-129: a server key unset at build time stops the build, naming the page.
          const { isEnvBuildError } = await import("../../core/src/env");
          if (isEnvBuildError(err)) {
            console.error(kleur.red(`✗ ${r.path}: ${err.message}`));
            process.exit(1);
          }
          console.warn(kleur.yellow(`  ⚠ Skipped static pre-render for ${r.path}: ${err}`));
        }
      }

      // PRD-160: every page that declares no renderMode is resolved in one batch, in a
      // subprocess. A path it finds static comes back with the markup of the render that
      // proved it, and is pre-rendered from that markup below.
      const renderModes = await import("./build-render-modes");
      const { declaredRenderMode } = await import("./resolved-render-mode");
      const renderDefault = renderModes.readRenderDefault(fastConfig);
      const undeclared = pageModules.filter(
        ({ module }) => declaredRenderMode(module.renderMode) === null,
      );
      const resolvedPaths = new Map<number, import("./resolve-render-mode").PageResult[]>();
      if (renderDefault === "auto" && undeclared.length > 0) {
        const { resolveRenderModeBatch } = await import("./resolve-render-mode");
        const resolveStart = performance.now();
        const results = await resolveRenderModeBatch(
          {
            root: projectPath,
            routesDir,
            compile: { ssr: ssrTemplates, icons: iconOptions },
            preferences: [...documentConfig.preferences],
            routes: routesMap,
            prerender: {
              scriptSrc: [...scriptSrc],
              inlineSlot: (await import("../../core/src/ssr/inline-sources"))._INLINE_SLOT,
            },
          },
          undeclared.map(({ index }) => ({
            file: routes[index]?.filePath ?? "",
            pattern: routes[index]?.path ?? "",
            layoutFiles: layoutChains[index] ?? [],
            expandParams: true,
          })),
        );
        for (const [n, { index }] of undeclared.entries()) {
          resolvedPaths.set(index, results[n] ?? []);
        }
        const took = Math.round(performance.now() - resolveStart);
        console.log(kleur.dim(`Resolved ${undeclared.length} page render modes in ${took}ms`));
      }

      const tablePages: import("./build-render-modes").TablePage[] = [];
      const autoPages: { file: string; pattern: string; tableIndex: number }[] = [];
      for (const { index, module: mod } of pageModules) {
        const r = routes[index];
        if (r === undefined) continue;
        const route = renderModes.routeDisplay(r.path);
        const declared = declaredRenderMode(mod.renderMode);
        const paths = resolvedPaths.get(index);
        if (declared !== null) {
          tablePages.push({ route, paths: [{ path: r.path, ...declared }] });
        } else if (paths === undefined) {
          tablePages.push({ route, paths: [], off: true });
        } else {
          autoPages.push({ file: r.filePath, pattern: r.path, tableIndex: tablePages.length });
          tablePages.push({ route, paths });
        }
        const prerendered = (paths ?? []).flatMap((path) =>
          path.mode === "static" && path.content !== undefined
            ? [{ params: path.params as Record<string, string>, content: path.content }]
            : [],
        );
        const isStatic = declared?.mode === "static" || prerendered.length > 0;
        if (!isStatic || typeof mod.default !== "function") continue;
        try {
          const layoutModules: Record<string, unknown>[] = await Promise.all(
            (layoutChains[index] ?? []).map(async (file) => await import(file)),
          );
          staticRoutes.push({
            path: r.path,
            filePath: r.filePath,
            render: "static",
            page: mod.default as (typeof staticRoutes)[number]["page"],
            params: mod.params as (typeof staticRoutes)[number]["params"],
            loader: mod.loader,
            hydrate: mod.hydrate !== false,
            layouts: layoutModules.map(
              (layoutModule) => layoutModule.default as (typeof staticRoutes)[number]["layouts"][0],
            ),
            title: mod.title,
            description: mod.description,
            image: mod.image,
            layoutTitles: layoutModules.map((layoutModule) => ({
              title: layoutModule.title,
              titleTemplate: layoutModule.titleTemplate,
              description: layoutModule.description,
              image: layoutModule.image,
            })),
            ...(declared === null ? { prerendered } : {}),
          });
        } catch (err) {
          const { isEnvBuildError } = await import("../../core/src/env");
          if (isEnvBuildError(err)) {
            console.error(kleur.red(`✗ ${r.path}: ${err.message}`));
            process.exit(1);
          }
          console.warn(kleur.yellow(`  ⚠ Skipped static pre-render for ${r.path}: ${err}`));
        }
      }
      // A path the pre-render skipped is answered live: recorded and shown as ssr.
      const skippedReasons = new Map<string, string>();
      if (staticRoutes.length > 0) {
        // A pre-rendered page that reads preference(name) renders its default (PRD-144).
        const { _setPreferenceSpecs } = await import("../../core/src/preferences/server");
        _setPreferenceSpecs(documentConfig.preferences);
        let staticResults: Awaited<ReturnType<typeof prerenderStaticRoutes>>;
        try {
          staticResults = await prerenderStaticRoutes(staticRoutes, {
            outputDir: pathResolve(outDir, "static"),
            manifest: assetManifest,
            onSkip: (path, reason) => {
              skippedStaticPaths.push(path);
              skippedReasons.set(path, reason);
            },
            bootScript: bootScriptFor(clientManifest.entry),
            titleConfig,
            seo: siteSeo?.config,
            appTags: appManifest.appHeadTags(siteApp),
            document: documentConfig,
            scriptSrc,
            preloads: (filePath) => {
              const i = routes.findIndex((r) => Object.is(r.filePath, filePath));
              return [filePath, ...(layoutChains[i] ?? [])].flatMap(
                (file) => builtModuleUrl(clientManifest, projectPath, file) ?? [],
              );
            },
          });
        } catch (err) {
          const { isEnvBuildError } = await import("../../core/src/env");
          const { isParamValueError } = await import("./build");
          if (!isEnvBuildError(err) && !isParamValueError(err)) throw err;
          console.error(kleur.red(`✗ ${err.message}`));
          process.exit(1);
        }
        for (const res of staticResults) {
          console.log(kleur.dim(`  [static] ${res.path.padEnd(25, " ")} → ${res.file}`));
        }
      }
      // PRD-165: each .md route as written, for fast start to serve as markdown. Copied for
      // every .md route, static or not, since the built server may not have the sources.
      const markdownServe = await import("./markdown-serve");
      if (markdownServe.readMarkdownSwitch(fastConfig?.markdown)) {
        for (const route of routes) {
          if (!markdownServe.isMarkdownRouteFile(route.filePath)) continue;
          const source = pathResolve(projectPath, route.filePath);
          const target = pathResolve(
            outDir,
            markdownServe.MARKDOWN_DIST_DIR,
            markdownServe.markdownDistName(projectPath, source),
          );
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, readFileSync(source));
        }
      }
      const autoRecord = new Map<string, import("./build-render-modes").RecordedPage>();
      for (const { file, pattern, tableIndex } of autoPages) {
        const tablePage = tablePages[tableIndex];
        if (tablePage === undefined) continue;
        const recorded = renderModes.recordedPage(pattern, tablePage.paths, skippedReasons);
        if (recorded === null) continue;
        autoRecord.set(file, recorded);
        if (recorded.paths !== undefined) {
          tablePages[tableIndex] = {
            route: tablePage.route,
            paths: Object.entries(recorded.paths).map(([path, resolution]) => ({
              path,
              ...resolution,
            })),
          };
        } else {
          tablePages[tableIndex] = {
            route: tablePage.route,
            paths: [{ path: pattern, ...recorded }],
          };
        }
      }
      if (renderDefault === "auto") renderModes.writeRenderModes(outDir, projectPath, autoRecord);
      if (tablePages.length > 0) {
        console.log(`\n${renderModes.formatRouteTable(renderModes.routeTableRows(tablePages))}\n`);
      }
      // PRD-160 FR4: once per page, the clock and random reads its pre-render froze.
      const { frozenWarning } = await import("./frozen-values");
      for (const [index, paths] of resolvedPaths) {
        const frozen = new Map<string, import("./frozen-values").FrozenRead>();
        for (const path of paths) {
          if (path.mode !== "static" || skippedReasons.has(path.path)) continue;
          for (const read of path.frozen ?? []) frozen.set(`${read.what}@${read.at}`, read);
        }
        const route = routes[index];
        if (frozen.size === 0 || route === undefined) continue;
        const line = frozenWarning(renderModes.routeDisplay(route.path), [...frozen.values()]);
        console.warn(kleur.yellow(`  ⚠ ${line}`));
      }

      // PRD-127: sitemap.xml and robots.txt beside the copied public files, which
      // `fast start` serves as it serves those. A hand-written file or a route wins.
      if (siteSeo !== null) {
        const seoFiles = await import("./seo-files");
        const builtPublic = pathResolve(outDir, "public");
        const plan = seoFiles.planSeoFiles({
          sitemap: siteSeo.sitemap,
          robots: siteSeo.robots,
          origin: siteSeo.config.origin,
          publicDir: builtPublic,
          publicName: "public",
          routeAt: (path) => routeTable.routes.some((route) => route.path === path),
        });
        if (siteSeo.sitemap && siteSeo.config.origin === undefined) {
          console.warn(
            kleur.yellow(
              "⚠ No sitemap.xml written: set server.origin in fast.config.ts so its URLs can be absolute.",
            ),
          );
        }
        mkdirSync(builtPublic, { recursive: true });
        if (plan.sitemap && siteSeo.config.origin !== undefined) {
          const paths = await seoFiles.sitemapPaths(
            routes.map((r) => ({
              path: r.path,
              load: async () => {
                const mod = (await import(r.filePath)) as Record<string, unknown>;
                return { params: mod.params, sitemap: mod.sitemap };
              },
            })),
            (message) => console.warn(kleur.yellow(`⚠ ${message}`)),
          );
          const file = pathResolve(builtPublic, "sitemap.xml");
          writeFileSync(file, seoFiles.sitemapXml(paths, siteSeo.config.origin));
          console.log(kleur.dim(`🗺  sitemap.xml (${paths.length} URLs) → ${file}`));
        }
        if (plan.robots) {
          writeFileSync(
            pathResolve(builtPublic, "robots.txt"),
            seoFiles.robotsTxt(plan.sitemapUrl),
          );
        }
      }

      // PRD-128: manifest.webmanifest beside the copied public files, as the seo files are.
      if (siteApp !== null) {
        const builtPublic = pathResolve(outDir, "public");
        const plan = appManifest.planManifest({
          publicDir: builtPublic,
          publicName: "public",
          routeAt: (path) => routeTable.routes.some((route) => route.path === path),
        });
        if (plan.generate) {
          mkdirSync(builtPublic, { recursive: true });
          const file = pathResolve(builtPublic, "manifest.webmanifest");
          writeFileSync(file, appManifest.manifestJson(siteApp));
          console.log(kleur.dim(`📱 manifest.webmanifest → ${file}`));
        }
      }

      // -------------------------------------------------------------------
      // PRD-35.3 — Server bundle: a single runnable dist/server/index.js that
      // boots the production server (Bun target), embedding the route manifest.
      // -------------------------------------------------------------------
      const serverBootPath = pathResolve(outDir, "server-boot.ts");
      const serverArgvPath = pathResolve(outDir, "server-argv.ts");
      const serverSetupPath = pathResolve(outDir, "server-setup.ts");
      const serverEnvDeferPath = pathResolve(outDir, "server-env-defer.ts");
      const { serverBundleMarkSource } = await import("./embedded-app");
      // PRD-159: the bundle holds the app; Fast is imported from node_modules at start.
      const envFile = pathResolve(projectPath, "env.ts");
      await Bun.write(
        serverEnvDeferPath,
        `import { _envState } from "@fast/core/env";\n_envState().mode = "defer";\n`,
      );
      const envImports = existsSync(envFile)
        ? `import ${JSON.stringify(serverEnvDeferPath)};\nimport ${JSON.stringify(envFile)};\n`
        : "";
      // Imports run before a module's body, so argv and the manifest are set in modules of
      // their own, imported ahead of the CLI, which reads both as it loads.
      await Bun.write(
        serverArgvPath,
        `process.argv = [process.argv[0], "fast", "start", ${JSON.stringify(projectPath)}];\n`,
      );
      await Bun.write(
        serverSetupPath,
        `${envImports}import * as manifest from ${JSON.stringify(manifestPath)};
(globalThis as any).__FAST_MANIFEST__ = manifest;
${serverBundleMarkSource()}`,
      );
      // A dynamic import: a static one of an external package is hoisted above the bundled
      // argv and setup modules, and the CLI would run before either.
      const serverBootSource = `// Auto-generated by Fast build: production server entry.
import ${JSON.stringify(serverArgvPath)};
import ${JSON.stringify(serverSetupPath)};
try {
  await import("@fast/cli");
} catch (error) {
  const missing = error as { code?: unknown; specifier?: unknown };
  if (missing?.code !== "ERR_MODULE_NOT_FOUND" || missing.specifier !== "@fast/cli") throw error;
  console.error("Fast is not installed beside this build: the server bundle loads @fast/cli and @fast/core from node_modules; list both in the app's dependencies and install them.");
  process.exit(1);
}
`;
      await Bun.write(serverBootPath, serverBootSource);
      const { transform: compileTsx } = await import("../../compiler/src/index");
      const serverResult = await buildServerBundle({
        entry: serverBootPath,
        outFile: pathResolve(outDir, "server", "index.js"),
        plugins: [
          // First: a .server module's rpc() exports carry their ids in the bundle (PRD-49).
          rpcIdsPlugin(projectPath, (path, source) => {
            const { code, ssrFallback } = compileTsx(path, source, {
              ssr: ssrTemplates,
              icons: iconOptions,
            });
            warnSsrFallback(path, ssrFallback);
            return code;
          }),
          monorepoStubPlugin,
          fastCompilerPlugin,
        ],
      });
      if (serverResult.success) {
        console.log(kleur.dim(`🚀 Server bundle → ${pathResolve(outDir, "server", "index.js")}`));
      } else {
        console.warn(kleur.yellow("  ⚠ Server bundle failed:"));
        for (const log of serverResult.logs) console.warn(`    ${log.message}`);
      }
      const { unlink } = await import("node:fs/promises");
      for (const file of [serverBootPath, serverArgvPath, serverSetupPath, serverEnvDeferPath]) {
        await unlink(file).catch(() => {});
      }
    }

    // Server code in the client bundle is a security failure, not a warning, so
    // it fails the build. The first time this ran it found an entire SQL layer
    // that had reached production output through an isomorphic module.
    //
    // --no-audit exists for the case where a finding is a false positive and
    // the deploy cannot wait; it prints what it skipped.
    if (globalValues["no-audit"] !== true) {
      const findings = auditClientBundle(
        collectAuditInput(
          projectPath,
          pathResolve(outDir, "client"),
          readAuditAllowList(projectPath),
        ),
      );
      if (findings.length > 0) {
        console.error(kleur.red(`\n✖ ${formatFindings(findings)}`));
        console.error(kleur.dim("\n  Re-run with --no-audit to build anyway.\n"));
        process.exit(1);
      }
      console.log(kleur.dim("🔒 Client bundle audit passed"));
    } else {
      console.warn(kleur.yellow("⚠ Client bundle audit skipped (--no-audit)"));
    }

    // Check for --compile flag to generate standalone binary
    const isCompile = positionals.includes("--compile") || process.argv.includes("--compile");
    if (isCompile) {
      console.log(kleur.yellow("📦 Compiling standalone binary..."));

      const binaryEntry = pathResolve(projectPath, "server-entry.ts");
      const setupEntry = pathResolve(projectPath, "setup.ts");
      // The app is found when the binary runs, never at the path it was built in (PRD-152):
      // FAST_APP_DIR, else the app folder the binary sits in (<app>/.fast/dist/bin/), else the
      // working directory. It changes there first, in a module of its own: imports run before
      // a module's body, and the app's modules may open files relative to the app.
      const locateEntry = pathResolve(projectPath, "locate.ts");
      await Bun.write(
        locateEntry,
        `import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
const besideBinary = resolve(dirname(process.execPath), "..", "..", "..");
const appDir = process.env.FAST_APP_DIR
  ? resolve(process.env.FAST_APP_DIR)
  : existsSync(resolve(besideBinary, ".fast", "dist")) ? besideBinary : process.cwd();
process.chdir(appDir);
(globalThis as any).__FAST_APP_DIR__ = appDir;
process.env.FAST_RERUN_IN_APP = "1";
process.argv = [process.argv[0], "fast", "start", appDir];
`,
      );
      // The app's own files the start path would import from disk travel inside the binary.
      const { embeddedAppSource } = await import("./embedded-app");
      const { findFlowFiles } = await import("./flows");
      const configFile = pathResolve(projectPath, "fast.config.ts");
      const dbFile = ["db/index.ts", "db/index.js"]
        .map((file) => pathResolve(projectPath, file))
        .find((file) => existsSync(file));
      const setupSource = `${envBootImports(pkgCoreDir, projectPath)}import * as manifest from ${JSON.stringify(manifestPath)};
(globalThis as any).__FAST_MANIFEST__ = manifest;
${embeddedAppSource({
  configFile: existsSync(configFile) ? configFile : null,
  flowFiles: findFlowFiles(projectPath).map((file) => ({
    path: relative(projectPath, file),
    file,
  })),
  dbFile: dbFile ?? null,
  serverModules: findServerModules(projectPath).map((file) => ({
    name: moduleNameFor(projectPath, file),
    file,
  })),
})}
`;
      await Bun.write(setupEntry, setupSource);

      const cliPath = pathResolve(pkgCoreDir, "..", "cli", "src", "index.ts");
      const entrySource = [
        "// Fast Standalone Binary Entrypoint",
        `import ${JSON.stringify(locateEntry)};`,
        `import ${JSON.stringify(setupEntry)};`,
        `import { _isFastCLI } from ${JSON.stringify(cliPath)};`,
        'console.log("⚡ Fast Standalone Server Starting...");',
        "if (_isFastCLI) {",
        "  // CLI side effects run on import",
        "}",
      ].join("\n");

      await Bun.write(binaryEntry, entrySource);

      const { execSync } = await import("node:child_process");
      console.log(kleur.dim("Bundling executable... This may take a few seconds."));

      try {
        const binOutPath = pathResolve(outDir, "bin", "server-entry");

        // 1. First, create a single self-contained bundle for the server entry
        const bundledResult = await Bun.build({
          entrypoints: [binaryEntry],
          target: "bun",
          packages: "bundle",
          minify: true,
          define: serverDefine(),
          plugins: [devOnlyStubPlugin, monorepoStubPlugin, binaryAppPlugin(projectPath)],
        });

        if (bundledResult.success) {
          const bundledFile = pathResolve(outDir, "server-entry-bundled.js");
          await Bun.write(bundledFile, bundledResult.outputs[0]);

          // 2. Compile that single file into the binary
          // This step inlines process.env.NODE_ENV too unless told to keep the read.
          const keepNodeEnv = serverDefineFlags().join(" ");
          execSync(`bun build ${bundledFile} --compile ${keepNodeEnv} --outfile ${binOutPath}`, {
            stdio: "inherit",
          });
          console.log(kleur.green(`✅ Standalone binary generated at ${binOutPath}`));

          // Cleanup temp entries
          const { unlinkSync } = await import("node:fs");
          unlinkSync(binaryEntry);
          unlinkSync(setupEntry);
          unlinkSync(locateEntry);
          // Keep bundled file for inspection
          // unlinkSync(bundledFile);
        } else {
          console.error(kleur.red("Bundling before compilation failed:"));
          for (const log of bundledResult.logs) console.error(log.message);
          process.exit(1);
        }
      } catch (err) {
        console.error(kleur.red("Binary compilation failed."), err);
        process.exit(1);
      }
    }

    if (skippedStaticPaths.length > 0) {
      console.warn(
        kleur.yellow(
          `⚠ ${skippedStaticPaths.length} static path(s) not pre-rendered, answered live by the server: ` +
            skippedStaticPaths.join(", "),
        ),
      );
    }
    break;
  }
  // -----------------------------------------------------------------------
  // fast db:new / db:push / db:migrate / db:rollback / db:seed
  // -----------------------------------------------------------------------
  case "upgrade": {
    await runUpgrade(positionals[1] ?? process.cwd());
    break;
  }

  // PRD-159 FR5: `fast patch [--dry-run | --status [--port n] | --force]`.
  case "patch": {
    const { runPatchCommand } = await import("./patch-command");
    const code = await runPatchCommand({
      projectPath: process.cwd(),
      args: process.argv.slice(process.argv.indexOf("patch") + 1),
      env: process.env,
      log: (line) => console.log(line),
      error: (line) => console.error(kleur.red(line)),
    });
    process.exit(code);
  }

  // PRD-149: `fast flows upgrade <flow>`; PRD-151: list, show, retry, cancel, send, advance.
  case "flows": {
    const { loadFastConfig } = await import("./routes-dir");
    const { runFlowsCommand } = await import("./flows");
    const projectPath = process.cwd();
    let fastConfig: Record<string, unknown> | undefined;
    try {
      fastConfig = await loadFastConfig(projectPath);
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    const code = await runFlowsCommand({
      projectPath,
      config: fastConfig,
      args: process.argv.slice(process.argv.indexOf("flows") + 1),
      error: (line) => console.error(kleur.red(line)),
    });
    process.exit(code);
  }

  // PRD-126: the resolved fast.config.ts, each value marked as from the file or a default.
  // PRD-129: .env.example from env.ts. It documents and does not check, so it runs whether
  // or not the environment is valid; `--check` exits 1 when the file is out of date.
  case "env": {
    if (positionals[1] !== "example") {
      console.error(kleur.red("Usage: fast env example [path] [--check]"));
      process.exit(1);
    }
    const { resolve: pathResolve } = await import("node:path");
    const {
      existsSync: exists,
      readFileSync: read,
      writeFileSync: write,
    } = await import("node:fs");
    const projectPath = positionals[2] ? pathResolve(process.cwd(), positionals[2]) : process.cwd();
    const { ENV_FILE, loadAppEnv } = await import("./env-check");
    const { describeEnv } = await import("../../core/src/env");
    const { envExampleText } = await import("./env-example");
    const loaded = await loadAppEnv(projectPath, { mode: "defer" });
    if (loaded === null) {
      console.error(kleur.red(`No ${ENV_FILE} in ${projectPath}: nothing to write.`));
      process.exit(1);
    }
    // env.ts threw, or never called defineEnv(): there is nothing to document. A missing or
    // invalid value is no problem here.
    const { _envState } = await import("../../core/src/env");
    if (_envState().last === undefined) {
      console.error(kleur.red(loaded.problem ?? `${ENV_FILE} did not call defineEnv().`));
      process.exit(1);
    }
    const rows = describeEnv(loaded.definition);
    const text = envExampleText(rows);
    const examplePath = pathResolve(projectPath, ".env.example");
    if (globalValues.check === true) {
      const current = exists(examplePath) ? read(examplePath, "utf8") : null;
      if (current !== text) {
        console.error(
          kleur.red(
            `.env.example is out of date with ${ENV_FILE}. Run \`fast env example\` and commit the result.`,
          ),
        );
        process.exit(1);
      }
      console.log(kleur.green(`.env.example is up to date with ${ENV_FILE}.`));
      break;
    }
    write(examplePath, text);
    console.log(
      kleur.green(`Wrote .env.example (${rows.length} variable${rows.length === 1 ? "" : "s"}).`),
    );
    break;
  }

  case "types": {
    const projectPath = positionals[1] ? resolve(process.cwd(), positionals[1]) : process.cwd();
    const { loadFastConfig } = await import("./routes-dir");
    const { writeAppTypes } = await import("./types-command");
    try {
      const count = writeAppTypes(projectPath, await loadFastConfig(projectPath));
      console.log(kleur.green(`✓ Types written for ${count} route${count === 1 ? "" : "s"}`));
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    break;
  }

  case "config": {
    const projectPath = positionals[1] ? resolve(process.cwd(), positionals[1]) : process.cwd();
    const { loadFastConfig } = await import("./routes-dir");
    const { formatConfigRows, resolvedConfig, resolvedConfigRows } = await import("./config");
    let fastConfig: Record<string, unknown> | undefined;
    try {
      fastConfig = await loadFastConfig(projectPath);
    } catch (e) {
      console.error(kleur.red(`✗ ${e instanceof Error ? e.message : String(e)}`));
      process.exit(1);
    }
    if (globalValues.json === true) {
      console.log(JSON.stringify(resolvedConfig(fastConfig), null, 2));
      break;
    }
    const { formatSecurityHeaders, readSecurityConfig } = await import("./security-config");
    console.log(formatConfigRows(resolvedConfigRows(fastConfig)));
    console.log(
      `\nSecurity headers (fast start; fast dev sends no Strict-Transport-Security):\n` +
        formatSecurityHeaders(readSecurityConfig(fastConfig?.security)),
    );
    break;
  }

  case "db:new": {
    const { dbNew, CLIError } = await import("./db");
    try {
      dbNew({ projectRoot: process.cwd(), name: positionals[1] });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db:push": {
    const { dbPush, CLIError } = await import("./db");
    try {
      await dbPush({ projectRoot: process.cwd() });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db:migrate": {
    const { join } = await import("node:path");
    const { dbMigrate, CLIError } = await import("./db");
    try {
      const projectRoot = process.cwd();
      const { dbPath, schema } = await resolveDbConfig(projectRoot);
      await dbMigrate({ dbPath, schema, migrationsDir: join(projectRoot, "db", "migrations") });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db:rollback": {
    const { join } = await import("node:path");
    const { dbRollback, CLIError } = await import("./db");
    try {
      const projectRoot = process.cwd();
      await dbRollback({
        dbPath: await resolveDbPath(projectRoot),
        migrationsDir: join(projectRoot, "db", "migrations"),
      });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db:seed": {
    const { parseArgs: parseDbArgs } = await import("node:util");
    const { dbSeed, CLIError } = await import("./db");
    const { values: dbValues } = parseDbArgs({
      args: Bun.argv.slice(3),
      options: { reset: { type: "boolean", default: false } },
      strict: false,
    });
    try {
      await dbSeed({
        projectRoot: process.cwd(),
        reset: (dbValues.reset as boolean) ?? false,
      });
    } catch (err) {
      if (err instanceof CLIError) {
        console.log(kleur.red(`Error: ${err.message}`));
        process.exit(err.exitCode);
      }
      throw err;
    }
    break;
  }

  case "db":
    console.log(kleur.magenta("\n🗄 Fast Database CLI\n"));
    console.log("Commands:");
    console.log("  db:new       Create the next db/migrations/NNNN_<name>.sql and .down.sql pair");
    console.log("  db:push      Create missing tables and columns from db/index.ts (dev only)");
    console.log("  db:migrate   Apply pending db/migrations/*.sql files");
    console.log("  db:rollback  Revert the most recent migration");
    console.log("  db:seed      Run db/seed.ts (--reset to clear first)\n");
    break;
  // PRD-154 FR1: Studio as its own process, supervising `fast dev`. `fast studio mcp [dir]`
  // is the Fast MCP server over stdio, for Claude Code's --mcp-config.
  case "studio": {
    const { parseArgs: parseStudioArgs } = await import("node:util");
    const { values: studioValues, positionals: studioPositionals } = parseStudioArgs({
      args: process.argv.slice(process.argv.indexOf("studio") + 1),
      allowPositionals: true,
      strict: true,
      options: {
        port: { type: "string", short: "p" },
        host: { type: "string" },
        "unsafe-host": { type: "boolean" },
        open: { type: "boolean" },
        "no-open": { type: "boolean" },
      },
    });
    const cliEntry = join(pkgCliDir, "src", "index.ts");
    if (studioPositionals[0] === "mcp") {
      const { serveMcpStdio } = await import("./studio/supervisor");
      await serveMcpStdio({
        root: resolve(process.cwd(), studioPositionals[1] ?? "."),
        cliEntry,
        version: cliVersion,
      });
      break;
    }
    const root = resolve(process.cwd(), studioPositionals[0] ?? ".");
    const { DEFAULT_STUDIO_PORT, resolveBindHost, shouldOpenBrowser } =
      await import("./studio/bind");
    const bind = resolveBindHost({
      host: studioValues.host,
      unsafeHost: studioValues["unsafe-host"] === true,
    });
    if (!bind.ok) {
      console.error(kleur.red(bind.error));
      process.exit(1);
    }
    if (bind.warning !== null) console.error(kleur.yellow(`⚠ ${bind.warning}`));
    const port = Number(studioValues.port ?? DEFAULT_STUDIO_PORT);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      console.error(kleur.red(`--port must be a port number, not ${studioValues.port}`));
      process.exit(1);
    }
    const { startSupervisor } = await import("./studio/supervisor");
    const studio = await startSupervisor({
      root,
      host: bind.host,
      port,
      cliEntry,
      version: cliVersion,
      onDevLine: (line, stream) =>
        (stream === "stderr" ? process.stderr : process.stdout).write(
          `${kleur.dim("[app]")} ${line}\n`,
        ),
      onNote: (line, level) =>
        level === "warn"
          ? console.error(kleur.yellow(`⚠ ${line}`))
          : console.log(kleur.dim(`[studio] ${line}`)),
    });
    console.log(kleur.cyan(`\n🎨 Fast Studio: ${studio.url}`));
    console.log(kleur.dim(`   ${root}`));
    const { mcpConfigFile } = await import("./studio/supervisor");
    console.log(kleur.dim(`   Claude Code: claude --mcp-config ${mcpConfigFile(root)}`));
    const wantsOpen = studioValues.open === true && studioValues["no-open"] !== true;
    if (
      shouldOpenBrowser({ open: wantsOpen, isTTY: process.stdout.isTTY === true, env: process.env })
    ) {
      const opener =
        process.platform === "darwin"
          ? "open"
          : process.platform === "win32"
            ? "start"
            : "xdg-open";
      try {
        Bun.spawn([opener, studio.url], { stdout: "ignore", stderr: "ignore" });
      } catch {
        // Best effort: the URL is printed above.
      }
    }
    const { attachProcessCleanup } = await import("./studio/supervisor");
    attachProcessCleanup(studio);
    await new Promise<never>(() => {});
    break;
  }
  default:
    console.log(kleur.red(`Unknown command: ${command}`));
    process.exit(1);
}
