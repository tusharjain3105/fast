// ---------------------------------------------------------------------------
// cli/src/build.ts — production build helpers for `fast build` / `fast start`.
//
// These are the pieces layered on top of the existing client `Bun.build`
// (see index.ts `case "build"`): a source→hashed-output asset manifest, static
// pre-rendering of `render: 'static'` routes, manifest-driven tag injection,
// and the static-file/cache helpers consumed by `fast start`.
//
// Output convention is `.fast/dist/` (client/, static/, server/, manifest.json),
// matching the dev/prod server's existing expectations — NOT a top-level dist/.
// ---------------------------------------------------------------------------

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { _renderOutletSSR } from "../../core/src/dom/layout-outlet";
import { isEnvBuildError } from "../../core/src/env";
import { LOADER_STATE_KEY } from "../../core/src/router/loader";
import type { RouteComponent, RouteConfig } from "../../core/src/router/routes";
import type { ScannedRoute } from "../../core/src/router/scanner";
import {
  canonicalUrl,
  resolveSeo,
  type SeoConfig,
  seoHeadHtml,
  type SeoModule,
} from "../../core/src/router/seo";
import {
  DEFAULT_TITLE,
  resolveTitle,
  type TitleConfig,
  type TitleModule,
} from "../../core/src/router/title";
import { _setSSRUrl } from "../../core/src/router/url";
import {
  _INLINE_MARK,
  _sealInline,
  _trustAppScripts,
  type InlineSources,
} from "../../core/src/ssr/inline-sources";
import { _runPrebuild } from "../../core/src/ssr/prebuild";
import { renderToString } from "../../core/src/ssr/render";
import { runWithServerUrl } from "../../core/src/ssr/server-url";
import { serverDefine } from "./build-define";
import {
  DEFAULT_DOCUMENT_CONFIG,
  type DocumentConfig,
  htmlOpenTag,
  viewportTag,
} from "./document-config";
import { runLoader } from "./route-loader";
import { badParam, fillPath } from "./seo-files";
import { titleTag } from "./title-config";

// Long-lived cache directive for content-hashed client assets. Safe to cache
// forever because the filename changes whenever the content changes.
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

// AssetManifestEntry maps one source module to its built output and the extra
// assets the page needs: `file` is the entry chunk, `css` the stylesheet
// chunks, `imports` the shared chunks the entry depends on.
export interface AssetManifestEntry {
  file: string;
  css: string[];
  imports: string[];
}

// AssetManifest is keyed by source module path (a route's `filePath`) so the
// server can resolve a matched route → its hashed assets without re-scanning.
export type AssetManifest = Record<string, AssetManifestEntry>;

/** The script a page built before the client manifest boots from (PRD-69 hashes the entry). */
export const PROD_BOOT_SCRIPT = `<script type="module" src="/.fast/dist/client-entry.js"${_INLINE_MARK}></script>`;

/**
 * Set on the root of a page the client entry hydrates rather than mounts: a
 * static, ISR or PPR page, whose server HTML must stay in place (PRD-103).
 */
export const HYDRATE_ROOT_ATTRIBUTE = "data-fast-hydrate";

// Minimal shape of a Bun.build output artifact that we actually read.
type BuildOutput = { path: string; kind: string };

// Normalise a built output path to its source-relative identity: relative to
// clientDir, with the file extension and Bun's `-[hash]` suffix stripped, in
// forward-slash form. e.g. "<clientDir>/routes/blog/page-A1B2.js" → "routes/blog/page".
function normaliseOutput(outputPath: string, clientDir: string): string {
  const rel = path.relative(clientDir, outputPath).split(path.sep).join("/");
  const ext = path.extname(rel);
  const noExt = ext ? rel.slice(0, -ext.length) : rel;
  // Strip a trailing content hash on the final segment ("page-A1B2" → "page").
  return noExt.replace(/-[A-Za-z0-9]+$/, "");
}

// Expected source-relative identity of a route, mirroring how Bun lays out the
// output: the source path relative to the project root, ext stripped. Bun roots
// `[dir]` at the common ancestor of all entrypoints (the project root), so e.g.
// "<root>/routes/blog/index.tsx" emits as "routes/blog/index.js".
function routeIdentity(filePath: string, projectRoot: string): string {
  const rel = path.relative(projectRoot, filePath).split(path.sep).join("/");
  const ext = path.extname(rel);
  return ext ? rel.slice(0, -ext.length) : rel;
}

/**
 * What a client build serves, read by `fast start` (PRD-69): the client entry's URL, each
 * page and layout module's chunk URL keyed by its project-relative source path, and the
 * URLs whose names carry a content hash, which alone may be cached forever.
 */
export interface ClientManifest {
  entry: string;
  modules: Record<string, string>;
  hashed: string[];
}

export const CLIENT_MANIFEST_FILE = "client.json";

/** Stands in for a module's chunk URL in the generated client entry until the build names it. */
export function preloadPlaceholder(projectRoot: string, filePath: string): string {
  return `__FAST_PRELOAD__${projectRelative(projectRoot, filePath)}__`;
}

function projectRelative(projectRoot: string, filePath: string): string {
  return path.relative(projectRoot, filePath).split(path.sep).join("/");
}

type HashedOutput = BuildOutput & { hash?: string | null };

/**
 * Names each module's chunk from the build's outputs, writes those URLs over the client
 * entry's placeholders, and saves the client manifest. Bun's hash of the entry already
 * covers the chunk names it imports, so the URLs written in do not make its name stale.
 */
export function finishClientBuild(input: {
  outputs: HashedOutput[];
  clientDir: string;
  outDir: string;
  projectRoot: string;
  entryFile: string;
  modules: readonly string[];
}): ClientManifest {
  const { outputs, clientDir, projectRoot } = input;
  const urlOf = (output: BuildOutput): string =>
    `/${path.relative(clientDir, output.path).split(path.sep).join("/")}`;
  function chunkFor(file: string): BuildOutput | undefined {
    const identity = routeIdentity(file, projectRoot);
    return outputs.find(
      (o) =>
        o.kind === "entry-point" &&
        o.path.endsWith(".js") &&
        sameSource(normaliseOutput(o.path, clientDir), identity),
    );
  }
  const entryOutput = chunkFor(input.entryFile);
  if (entryOutput === undefined) throw new Error("The client build wrote no client entry.");
  const modules: Record<string, string> = {};
  for (const file of input.modules) {
    const output = chunkFor(file);
    if (output === undefined) throw new Error(`The client build wrote no chunk for ${file}.`);
    modules[projectRelative(projectRoot, file)] = urlOf(output);
  }
  const code = readFileSync(entryOutput.path, "utf8").replace(
    /__FAST_PRELOAD__(.+?)__/g,
    (placeholder, source: string) => modules[source] ?? placeholder,
  );
  if (code.includes("__FAST_PRELOAD__")) {
    throw new Error("The client entry names a module the client build wrote no chunk for.");
  }
  writeFileSync(entryOutput.path, code);
  const hashed = outputs
    .filter((o) => typeof o.hash === "string" && path.basename(o.path).includes(`-${o.hash}.`))
    .map(urlOf);
  const manifest: ClientManifest = { entry: urlOf(entryOutput), modules, hashed };
  writeFileSync(path.join(input.outDir, CLIENT_MANIFEST_FILE), JSON.stringify(manifest, null, 2));
  return manifest;
}

/** The client manifest `fast build` wrote; null for a build from before it. */
export function readClientManifest(outDir: string): ClientManifest | null {
  const file = path.join(outDir, CLIENT_MANIFEST_FILE);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8")) as ClientManifest;
}

/** The script a built page boots from, the client entry at `entryUrl`. */
export function bootScriptFor(entryUrl: string): string {
  return `<script type="module" src="${entryUrl}"${_INLINE_MARK}></script>`;
}

/** A built page's or layout's chunk URL, from the client manifest. */
export function builtModuleUrl(
  manifest: ClientManifest,
  projectRoot: string,
  filePath: string,
): string | undefined {
  return manifest.modules[projectRelative(projectRoot, filePath)];
}

/**
 * `<link rel="modulepreload">` for a built page's route and layout chunks (PRD-69): the
 * client entry imports them after it loads, and these fetch them alongside it instead.
 */
export function modulePreloadLinks(urls: readonly string[]): string {
  // Marked like Fast's scripts: sealing gives each the nonce, or on a hashed page a
  // hashed script that adds them.
  return urls
    .map(
      (url) =>
        `<link rel="modulepreload" href="${url.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"${_INLINE_MARK}>`,
    )
    .join("");
}

// Bun roots output at the common ancestor of every entrypoint and resolved
// module. Inside a monorepo that can sit above the project, so "routes/index"
// emits as "apps/site/routes/index"; match on whole trailing path segments.
function sameSource(output: string, identity: string): boolean {
  return output === identity || output.endsWith(`/${identity}`);
}

// The `_layout` identities wrapping a route, outermost first:
// "routes/blog/post/page" → ["routes/_layout", "routes/blog/_layout", "routes/blog/post/_layout"].
function layoutIdentities(identity: string): string[] {
  const dirs = identity.split("/").slice(0, -1);
  return dirs.map((_, i) => `${dirs.slice(0, i + 1).join("/")}/_layout`);
}

// generateAssetManifest — derive a source→assets map from Bun.build outputs.
//
// Matching is by full source-relative path (NOT basename) because file-based
// routing can name many page files `index.tsx`; only the directory disambiguates
// them. Shared chunks are recorded as `imports`. Routes with no matching
// entry-point output are omitted.
export function generateAssetManifest(
  routes: Array<Pick<ScannedRoute, "path" | "filePath">>,
  outputs: BuildOutput[],
  clientDir: string,
  projectRoot: string,
): AssetManifest {
  const manifest: AssetManifest = {};
  const toRelative = (p: string): string => path.relative(clientDir, p).split(path.sep).join("/");

  // Shared chunks are common to every entry under `splitting: true`.
  const sharedChunks = outputs.filter((o) => o.kind === "chunk").map((o) => toRelative(o.path));

  for (const route of routes) {
    const identity = routeIdentity(route.filePath, projectRoot);

    const entry = outputs.find(
      (o) => o.kind === "entry-point" && sameSource(normaliseOutput(o.path, clientDir), identity),
    );
    if (!entry) continue;

    // A page is styled by every layout above it as well as by itself.
    const owners = [...layoutIdentities(identity), identity];
    const stylesheets = outputs.filter((o) => o.path.endsWith(".css"));
    const css = owners.flatMap((owner) =>
      stylesheets
        .filter((o) => sameSource(normaliseOutput(o.path, clientDir), owner))
        .map((o) => toRelative(o.path)),
    );

    manifest[route.filePath] = {
      file: toRelative(entry.path),
      css,
      imports: sharedChunks,
    };
  }

  return manifest;
}

// writeAssetManifest — persist the manifest as dist/manifest.json (synchronous
// so callers can read it back immediately). Returns the written file path.
export function writeAssetManifest(manifest: AssetManifest, outDir: string): string {
  const file = path.join(outDir, "manifest.json");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(file, JSON.stringify(manifest, null, 2));
  return file;
}

// injectAssetTags — inject the manifest entry's <link> and <script> tags into a
// pre-rendered HTML document. Stylesheets go in <head>, the module script
// before </body>. A missing entry leaves the HTML untouched.
export function injectAssetTags(html: string, entry: AssetManifestEntry | undefined): string {
  if (!entry) return html;
  const script = `<script type="module" src="/${entry.file}"${_INLINE_MARK}></script>`;
  return injectStylesheets(html, entry).replace("</body>", `${script}</body>`);
}

// The manifest entry's stylesheets, linked in <head>.
function injectStylesheets(html: string, entry: AssetManifestEntry | undefined): string {
  if (!entry || entry.css.length === 0) return html;
  const links = entry.css.map((c) => `<link rel="stylesheet" href="/${c}">`).join("");
  return html.replace("</head>", `${links}</head>`);
}

// ---------------------------------------------------------------------------
// Static pre-rendering
// ---------------------------------------------------------------------------

// Layouts take children, pages take params; either may return a string, nothing or an array.
type PrerenderComponent = RouteComponent;

export interface PrerenderOptions {
  outputDir: string;
  manifest: AssetManifest;
  /** A path left for the server to answer live: its loader threw, redirected or errored. */
  onSkip?: (path: string, reason: string) => void;
  /**
   * The layouts around a page with no `layouts` of its own, outermost first,
   * rendered as the server renders them.
   */
  layouts?: PrerenderComponent[];
  /**
   * The client boot script. A page gets it, and its root is marked for
   * hydration, unless the page exports `hydrate = false`. Without it no page
   * gets a script.
   */
  bootScript?: string;
  /** fast.config.ts `title` and `titleTemplate`, already validated. */
  titleConfig?: TitleConfig;
  /** The seo block's values and `server.origin` (PRD-127); absent, no SEO tags are written. */
  seo?: SeoConfig;
  /** The manifest, theme color and icon tags (PRD-128); empty or absent without an app block. */
  appTags?: string;
  /** fast.config.ts `lang` and `viewport`; their defaults when absent. */
  document?: DocumentConfig;
  /** `security.csp.scriptSrc`: a `<script src>` in app JSX from one of these origins is trusted. */
  scriptSrc?: readonly string[];
  /** The URLs of a page's built route and layout modules, preloaded with the boot script. */
  preloads?: (filePath: string) => readonly string[];
}

/**
 * Beside the pre-rendered pages: each page's CSP hashes, keyed by its file
 * relative to the static directory. The page's bytes are fixed at build, so the
 * hashes are taken from them there (PRD-77).
 */
export const INLINE_SOURCES_FILE = "inline-sources.json";

/** The hashes `fast build` wrote beside the pre-rendered pages; empty when there are none. */
export function readInlineSourcesFile(staticDir: string): Record<string, InlineSources> {
  const file = path.join(staticDir, INLINE_SOURCES_FILE);
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, InlineSources>;
}

export interface StaticBuildResult {
  path: string;
  file: string;
}

// Wrap pre-rendered component HTML in a minimal full document. The fast-state
// script is already embedded inside `content` by renderToString. `title` is the
// raw resolved title; undefined keeps "Fast App". `headTags` is empty without a seo or app block.
function wrapDocument(
  content: string,
  bootScript: string,
  title: string | undefined,
  document: DocumentConfig,
  headTags: string,
): string {
  const root = bootScript === "" ? `<div id="root">` : `<div id="root" ${HYDRATE_ROOT_ATTRIBUTE}>`;
  return `<!DOCTYPE html>
${htmlOpenTag(document)}
<head>
    <meta charset="UTF-8">${document.preferenceHead}
    ${viewportTag(document)}
    ${titleTag(title)}${headTags}
</head>
<body style="margin:0">
    ${root}${content}</div>
    ${bootScript}
</body>
</html>`;
}

// A pre-rendered page's SEO tags (PRD-127), resolved as the server resolves them.
function staticSeoTags(
  route: { description?: unknown; image?: unknown; layoutTitles?: readonly SeoModule[] },
  urlPath: string,
  params: Record<string, string>,
  data: unknown,
  title: string | undefined,
  seo: SeoConfig | undefined,
): string {
  if (seo === undefined) return "";
  const resolved = resolveSeo({
    page: { description: route.description, image: route.image },
    layouts: route.layoutTitles ?? [],
    params,
    data,
    config: seo,
  });
  return seoHeadHtml({
    title: title ?? DEFAULT_TITLE,
    ...resolved,
    url: canonicalUrl(urlPath, seo.origin),
  });
}

// "/" → "index.html"; "/about" → "about/index.html".
function pathToFile(urlPath: string, outputDir: string): string {
  const clean = urlPath === "/" ? "" : urlPath.replace(/^\//, "");
  const dir = clean ? path.join(outputDir, clean) : outputDir;
  return path.join(dir, "index.html");
}

function isPrebuiltRefusal(failure: unknown): failure is Error {
  if (!(failure instanceof Error)) return false;
  const code = (failure as { code?: unknown }).code;
  return Object.is(code, "FLOW_PREBUILT") || Object.is(code, "CSRF_PREBUILT");
}

// prerenderStaticRoutes — render every `render: 'static'` route to a standalone
// HTML file with its stylesheets and the boot script, written to dist/static/{path}.
// The output requires no SSR middleware to serve. A route's loader runs once per
// path, with that path's params, and its data rides in the hydration state.
/** PRD-129: an env build error, prefixed with the page it stopped. */
export function onPage(urlPath: string, failure: Error): Error {
  failure.message = `${urlPath}: ${failure.message}`;
  return failure;
}

const PARAM_VALUE_ERROR = "FAST_PARAM_VALUE";

function paramValueError(page: string, bad: { name: string; value: string }): Error {
  const error = new Error(
    `${page}: params() gave ${bad.name} = ${JSON.stringify(bad.value)}, which cannot be one URL ` +
      `segment. A value must not be empty, "." or "..", or contain "/".`,
  );
  (error as Error & { code: string }).code = PARAM_VALUE_ERROR;
  return error;
}

/** True for the build error a params() value that is not a URL segment raises. */
export function isParamValueError(error: unknown): error is Error {
  return error instanceof Error && Object.is((error as { code?: unknown }).code, PARAM_VALUE_ERROR);
}

export async function prerenderStaticRoutes(
  routes: PrerenderRoute[],
  options: PrerenderOptions,
): Promise<StaticBuildResult[]> {
  // A JSX <script src> on this origin or a listed one renders with Fast's mark.
  _trustAppScripts(options.scriptSrc ?? []);
  try {
    return await prerenderTrusted(routes, options);
  } finally {
    _trustAppScripts(null);
  }
}

type PrerenderRoute = Omit<RouteConfig, "loader"> & {
  filePath?: string;
  loader?: unknown;
  hydrate?: boolean;
  /** The page module's `title` export. */
  title?: unknown;
  /** The page module's `description` and `image` exports (PRD-127). */
  description?: unknown;
  image?: unknown;
  /** The layouts' title and seo exports, outermost first, as `layouts` lists their components. */
  layoutTitles?: readonly (TitleModule & SeoModule)[];
  /**
   * PRD-160: the paths the resolver found static, each with the markup its tracked render
   * made. Only these paths are pre-rendered, from that markup, so no page renders twice.
   */
  prerendered?: readonly { params: Record<string, string>; content: string }[];
};

async function prerenderTrusted(
  routes: PrerenderRoute[],
  options: PrerenderOptions,
): Promise<StaticBuildResult[]> {
  const results: StaticBuildResult[] = [];
  const inlineSources: Record<string, InlineSources> = {};

  function skip(urlPath: string, reason: string): void {
    console.warn(`  ⚠ Not pre-rendered: ${urlPath} (${reason}); the server answers it live`);
    options.onSkip?.(urlPath, reason);
  }

  for (const route of routes) {
    if (route.render !== "static") continue;

    // oxlint-disable-next-line typescript/no-explicit-any -- optional .params on component
    const paramsFn = route.params ?? (route.page as any).params;
    const given = route.prerendered;
    const paramSets: Array<Record<string, string>> =
      given !== undefined
        ? given.map((path) => path.params)
        : paramsFn
          ? await Promise.resolve(paramsFn())
          : [{}];

    const entry = route.filePath ? options.manifest[route.filePath] : undefined;

    for (const [index, params] of paramSets.entries()) {
      // `..` or a `/` would land on another page's file, the home page's for `/p/..`.
      const bad = badParam(route.path, params);
      if (bad !== null) throw paramValueError(route.path, bad);
      // Encoded, so the file, the canonical URL and sitemap.xml name the page alike.
      const urlPath = Object.keys(params).length > 0 ? fillPath(route.path, params) : route.path;
      if (urlPath === null) {
        skip(route.path, `params() gave ${JSON.stringify(params)}, which is missing a param`);
        continue;
      }

      const url = new URL(urlPath, "http://localhost");
      let loaded: Awaited<ReturnType<typeof runLoader>>;
      try {
        const request = new Request(url);
        // A prebuild, as the render below is: a loader reading the visitor refuses.
        loaded = await _runPrebuild(() =>
          runWithServerUrl(request, route.path, () =>
            runLoader(
              { loader: route.loader },
              { url, params, query: {}, request, locals: {} },
              route.path,
            ),
          ),
        );
      } catch (failure) {
        // An unset server key is not a page to answer live: the build says which page and key.
        if (isEnvBuildError(failure)) throw onPage(urlPath, failure);
        skip(urlPath, failure instanceof Error ? failure.message : String(failure));
        continue;
      }
      // A redirect or an error() has no static form: the server answers that path live.
      if (loaded.kind === "response" || loaded.kind === "error") {
        skip(urlPath, "the loader answered with a response");
        continue;
      }
      const state: Record<string, unknown> =
        loaded.kind === "data"
          ? { [LOADER_STATE_KEY]: { href: urlPath, data: loaded.data, pathOnly: true } }
          : {};
      // As the server renders a page: inside its layouts, between the Outlet
      // anchors the client adopts when it hydrates, with `url` set to the path.
      // A page scope, as a request has: outside one, `url` on the server is the
      // neutral default (PRD-117).
      _setSSRUrl(urlPath, route.path);
      const ready = given?.[index]?.content;
      let content: string;
      try {
        content =
          ready ??
          (await _runPrebuild(() =>
            runWithServerUrl(new Request(url), route.path, () =>
              renderToString(
                () =>
                  _renderOutletSSR({
                    layouts:
                      (route.layouts as PrerenderComponent[] | undefined) ?? options.layouts ?? [],
                    page: route.page as PrerenderComponent,
                    params,
                    data: loaded.data,
                  }),
                { state },
              ),
            ),
          ));
      } catch (failure) {
        // A page that renders a flow depends on the visitor: `fast start` renders it per
        // request instead (PRD-150). Any other render error still fails the build.
        if (isEnvBuildError(failure)) throw onPage(urlPath, failure);
        if (!isPrebuiltRefusal(failure)) throw failure;
        skip(urlPath, failure.message);
        continue;
      }
      const preloads =
        route.filePath === undefined ? [] : (options.preloads?.(route.filePath) ?? []);
      const bootScript =
        route.hydrate === false || options.bootScript === undefined
          ? ""
          : modulePreloadLinks(preloads) + options.bootScript;
      const title = resolveTitle({
        page: { title: route.title },
        layouts: route.layoutTitles ?? [],
        params,
        data: loaded.data,
        config: options.titleConfig,
      });
      const seoTags = staticSeoTags(route, urlPath, params, loaded.data, title, options.seo);
      // Served to everyone as written, so hashed: a nonce here would be a constant.
      const { html, sources } = _sealInline(
        injectStylesheets(
          wrapDocument(
            content,
            bootScript,
            title,
            options.document ?? DEFAULT_DOCUMENT_CONFIG,
            seoTags + (options.appTags ?? ""),
          ),
          entry,
        ),
        "hash",
      );

      const file = pathToFile(urlPath, options.outputDir);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, html);
      inlineSources[path.relative(options.outputDir, file).split(path.sep).join("/")] = sources;
      results.push({ path: urlPath, file });
    }
  }
  if (results.length > 0) {
    writeFileSync(
      path.join(options.outputDir, INLINE_SOURCES_FILE),
      JSON.stringify(inlineSources, null, 2),
    );
  }

  return results;
}

// ---------------------------------------------------------------------------
// Server bundle
// ---------------------------------------------------------------------------

export interface ServerBundleOptions {
  // Path to the server entry module (server.ts or a generated boot entry).
  entry: string;
  // Destination file, e.g. .fast/dist/server/index.js.
  outFile: string;
  // Optional Bun plugins (Fast compiler, monorepo/node stubs) supplied by the CLI.
  plugins?: import("bun").BunPlugin[];
}

export interface ServerBundleResult {
  success: boolean;
  logs: import("bun").BuildOutput["logs"];
}

// PRD-159: Fast itself is never baked into the server bundle. Every `@fast/*` import stays an
// import, resolved from the app's node_modules when the server starts, so a patch release of
// Fast reaches a built app with a restart and no rebuild. First, so no later plugin resolves
// one to a source file. `fast build --compile` does not use this: a binary holds everything.
export const fastExternalPlugin: import("bun").BunPlugin = {
  name: "fast-external",
  setup(build) {
    build.onResolve({ filter: /^@fast\/[^/]+(\/.*)?$/ }, (args) => ({
      path: args.path,
      external: true,
    }));
  },
};

// buildServerBundle — bundle the server entry for production with `target: "bun"`
// into a single runnable file, `@fast/*` left external. Returns the build result instead of
// throwing so the CLI can report logs and exit cleanly on failure.
export async function buildServerBundle(options: ServerBundleOptions): Promise<ServerBundleResult> {
  try {
    const result = await Bun.build({
      entrypoints: [options.entry],
      target: "bun",
      minify: true,
      // NODE_ENV read when the server runs, not frozen at the build machine's value.
      define: serverDefine(),
      plugins: [fastExternalPlugin, ...(options.plugins ?? [])],
    });

    if (result.success && result.outputs[0]) {
      mkdirSync(path.dirname(options.outFile), { recursive: true });
      await Bun.write(options.outFile, result.outputs[0]);
    }

    return { success: result.success, logs: result.logs };
  } catch (err) {
    // Bun throws an AggregateError on fatal resolution failures; surface it as
    // a failed result with its logs so the CLI can print them and exit(1).
    const logs = (err as { errors?: import("bun").BuildOutput["logs"] }).errors ?? [];
    return { success: false, logs };
  }
}

// ---------------------------------------------------------------------------
// `fast start` helpers
// ---------------------------------------------------------------------------

// staticFilePath — resolve a request pathname to its pre-rendered HTML file
// under `staticDir`. Returns null if the resolved path escapes staticDir
// (directory-traversal guard).
export function staticFilePath(pathname: string, staticDir: string): string | null {
  // The build writes each param encoded; a browser sends some characters (`&`) raw.
  const segments: string[] = [];
  for (const segment of pathname.replace(/^\/+/, "").split("/")) {
    try {
      segments.push(encodeURIComponent(decodeURIComponent(segment)));
    } catch {
      return null;
    }
  }
  const clean = pathname === "/" ? "index.html" : `${segments.join("/")}/index.html`;
  const resolved = path.resolve(staticDir, clean);
  if (
    resolved !== path.resolve(staticDir) &&
    !resolved.startsWith(`${path.resolve(staticDir)}${path.sep}`)
  ) {
    return null;
  }
  return resolved;
}
