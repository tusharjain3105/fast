// PRD-161 task 2: how the `routes` object's map reaches the code that reads it.
//
// The map is written into @fast/core's routes-object.ts as it is loaded for the browser (the
// client build's plugin, the dev server's module response), so a page has it before any module
// reads a route, with no request for it. The module reads the map only in the call that builds
// `routes`, which is marked pure: a build of an app that never imports `routes` drops both. On
// the server, Fast installs the same map before app code runs: dev and build from the scan,
// a built server from a module its bundle imports ahead of the routes.

import type { BunPlugin } from "bun";

import type { _RoutesData } from "../../core/src/router/routes-object";
import type { RouteFileInfo } from "../../core/src/router/scanner";
import { routesData } from "./route-map";

/** On unless fast.config.ts sets `routes: { typedObject: false }`. */
export function typedObjectEnabled(config: Record<string, unknown> | undefined): boolean {
  const routes = config?.routes;
  if (typeof routes !== "object" || routes === null) return true;
  return !Object.is((routes as Record<string, unknown>).typedObject, false);
}

/** What `routes` is given: the app's map, or `false` when the switch turns it off. */
export function routesRuntimeData(
  files: RouteFileInfo[],
  config: Record<string, unknown> | undefined,
): _RoutesData | false {
  return typedObjectEnabled(config) ? routesData(files) : false;
}

const DATA_SLOT = /= null; \/\/ fast:routes-data/;

/** True for @fast/core's routes-object.ts, from the repo or an app's node_modules. */
export function isRoutesObjectModule(path: string): boolean {
  return /[/\\]core[/\\]src[/\\]router[/\\]routes-object\.ts$/.test(path);
}

// JSON is valid JS since ES2019, but a raw U+2028 or U+2029 in a string still breaks older
// parsers and tools, so both are escaped.
function jsLiteral(data: unknown): string {
  return JSON.stringify(data)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** routes-object.ts's source with the app's map in place of its empty slot. */
export function injectRoutesData(source: string, data: _RoutesData | false | null): string {
  // A refactor that moved the slot would ship a routes object that throws on every read.
  if (!DATA_SLOT.test(source)) throw new Error("routes-object.ts has no fast:routes-data slot");
  return source.replace(DATA_SLOT, () => `= ${jsLiteral(data)};`);
}

/** Where dev's routes-object.ts leaves its installer for the HMR client's `routes:` message. */
export const DEV_ROUTES_HOOK = "__FAST_INSTALL_ROUTES__";

/** routes-object.ts as the dev server serves it: today's map, and the hook a route change calls. */
export function devRoutesObjectSource(source: string, data: _RoutesData | false | null): string {
  return (
    `${injectRoutesData(source, data)}\n` +
    `(globalThis as Record<string, unknown>).${DEV_ROUTES_HOOK} = _installRoutes;\n`
  );
}

/** The client build's plugin: routes-object.ts carries the map the build scanned. */
export function routesObjectPlugin(data: _RoutesData | false): BunPlugin {
  return {
    name: "fast-routes-object",
    setup(build) {
      build.onLoad({ filter: /[/\\]router[/\\]routes-object\.ts$/ }, async (args) => {
        if (!isRoutesObjectModule(args.path)) return undefined;
        const source = await Bun.file(args.path).text();
        // An app's own file at a matching path is left alone; core's slot is pinned by a test.
        if (!DATA_SLOT.test(source)) return undefined;
        return { contents: injectRoutesData(source, data), loader: "ts" };
      });
    },
  };
}

/**
 * A built server's module that installs the map: imported ahead of the route manifest, so a
 * route module that reads `routes` as it loads finds it.
 */
export function routesInstallSource(data: _RoutesData | false, coreSpecifier: string): string {
  return [
    `import { _installRoutes } from ${JSON.stringify(coreSpecifier)};`,
    `_installRoutes(${jsLiteral(data)});`,
    "",
  ].join("\n");
}

/** The part of Bun.build's metafile the report reads. */
export interface ClientMetafile {
  outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }>;
}

/**
 * True when the client build kept the routes object, and the map with it: core's
 * routes-object.ts put bytes in an output. Asking the bundler, not searching the output's text,
 * so an app that quotes the object's messages is not mistaken for one that ships it.
 */
export function routesShipped(metafile: ClientMetafile | undefined): boolean {
  if (metafile === undefined) return false;
  return Object.values(metafile.outputs).some((output) =>
    Object.entries(output.inputs).some(
      ([path, input]) => isRoutesObjectModule(`/${path}`) && input.bytesInOutput > 0,
    ),
  );
}

/**
 * fast dev prebundles each npm package for the browser. Left alone, it bundles its own copy of
 * @fast/core, whose `routes` has no map and whose state is not the page's. The entries the
 * page's import map names stay imports, so the package shares the page's @fast/core.
 */
export function prebundleCoreExternalPlugin(specifiers: readonly string[]): BunPlugin {
  const external = new Set(specifiers);
  return {
    name: "fast-prebundle-core-external",
    setup(build) {
      build.onResolve({ filter: /^@fast\/core(\/.*)?$/ }, (args) =>
        external.has(args.path) ? { path: args.path, external: true } : undefined,
      );
    },
  };
}

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} kB`;
}

/** The build's line about the map: its size, and whether the browser gets it. */
export function routesMapReport(data: _RoutesData | false, shipped: boolean): string {
  if (data === false) return "Routes map: off (routes.typedObject: false)";
  const size = formatBytes(Buffer.byteLength(JSON.stringify(data)));
  return shipped
    ? `Routes map: ${size}, shipped to the browser (client code imports routes)`
    : `Routes map: ${size}, not shipped (no client code imports routes)`;
}
