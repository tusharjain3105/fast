// Renders every page of an app the way `fast start` loads it, and prints the
// markup per route as JSON. Run once per compile target, in its own process so
// each target gets a module graph of its own:
//
//   bun render-app.ts <app dir> <dom|ssr> <output json file>

import { readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { plugin } from "bun";

import { _renderOutletSSR } from "../../../core/src/dom/layout-outlet";
import { renderToString } from "../../../core/src/ssr/render";
import { runWithServerUrl } from "../../../core/src/ssr/server-url";
import { transform } from "../../src/index";

const appDir = resolve(process.argv[2] as string);
const target = process.argv[3] as "dom" | "ssr";
const outFile = process.argv[4] as string;

plugin({
  name: "ssr-golden",
  setup(build) {
    build.onLoad({ filter: /\.tsx$/ }, async (args) => {
      const source = await Bun.file(args.path).text();
      const { code } = transform(args.path, source, { ssr: target === "ssr" });
      return { contents: code, loader: "tsx" };
    });
    build.onLoad({ filter: /\.css$/ }, () => ({ contents: "export default {};", loader: "js" }));
  },
});

type Component = (props: Record<string, unknown>) => Node;

// Pages that draw random ids would differ between the two processes for that
// reason alone, so both draw the same sequence.
function seedRandom(): void {
  let seed = 1;
  Math.random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}
seedRandom();

function routeFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...routeFiles(path));
    else if (name.endsWith(".tsx")) found.push(path);
  }
  return found;
}

// routes/blog/[slug]/index.tsx is served at /blog/x, with params { slug: "x" }.
function routeOf(
  file: string,
  routesDir: string,
): { pathname: string; params: Record<string, string> } {
  const params: Record<string, string> = {};
  const segments = relative(routesDir, file)
    .replace(/\.tsx$/, "")
    .split("/")
    .filter((segment) => segment !== "index")
    .map((segment) => {
      const param = /^\[(?:\.\.\.)?(.+)\]$/.exec(segment);
      if (param === null) return segment;
      params[param[1] as string] = "x";
      return "x";
    });
  return { pathname: `/${segments.join("/")}`, params };
}

// A page with a loader renders its data when the loader can run here (no
// database, no session), and renders without it otherwise.
async function loadData(
  module: Record<string, unknown>,
  pathname: string,
  params: Record<string, string>,
): Promise<unknown> {
  if (typeof module.loader !== "function") return undefined;
  const request = new Request(`http://localhost${pathname}?q=1`);
  try {
    const value: unknown = await module.loader({
      request,
      url: new URL(request.url),
      params,
      query: { q: "1" },
      locals: {},
    });
    return value instanceof Response ? undefined : value;
  } catch {
    return undefined;
  }
}

async function renderOne(
  pathname: string,
  layouts: Component[],
  page: Component | undefined,
  params: Record<string, string>,
  data?: unknown,
): Promise<string> {
  seedRandom();
  try {
    return await runWithServerUrl(new Request(`http://localhost${pathname}?q=1`), pathname, () =>
      renderToString(async () => _renderOutletSSR({ layouts, page, params, data }), {
        styles: new Set(),
        state: {},
      }),
    );
  } catch (error) {
    return `THREW: ${error instanceof Error ? error.message : String(error)}`;
  }
}

const routesDir = join(appDir, "routes");
const output: Record<string, string> = {};
const rootLayoutFile = join(routesDir, "_layout.tsx");
let rootLayout: Component | undefined;
try {
  rootLayout = (await import(rootLayoutFile)).default as Component;
} catch {
  rootLayout = undefined;
}

for (const file of routeFiles(routesDir)) {
  const name = relative(appDir, file);
  const base = file.split("/").pop() as string;
  let module: Record<string, unknown>;
  try {
    module = (await import(file)) as Record<string, unknown>;
  } catch (error) {
    output[name] = `IMPORT THREW: ${error instanceof Error ? error.message : String(error)}`;
    continue;
  }
  const component = module.default;
  if (typeof component !== "function") continue;
  const { pathname, params } = routeOf(file, routesDir);
  if (base.startsWith("_")) {
    output[name] = await renderOne(pathname, [component as Component], undefined, params);
    continue;
  }
  const data = await loadData(module, pathname, params);
  output[name] = await renderOne(pathname, [], component as Component, params, data);
  if (rootLayout !== undefined) {
    output[`${name} in layout`] = await renderOne(
      pathname,
      [rootLayout],
      component as Component,
      params,
      data,
    );
  }
}

// A file, not stdout: exiting does not wait for a pipe to drain. The exit
// itself stops whatever an app module left running (a database, a timer).
await Bun.write(outFile, JSON.stringify(output));
process.exit(0);
