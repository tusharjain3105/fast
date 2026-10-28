// ---------------------------------------------------------------------------
// ssr/static.ts — Static Site Generation (SSG) for Fast.
//
// buildStaticPages() iterates routes with render: 'static', calls
// renderToString() for each param combination, and writes HTML files to the
// output directory. Dynamic routes must export a params() function that
// enumerates all param sets to pre-render.
// ---------------------------------------------------------------------------

import { join } from "node:path";

import type { RouteConfig } from "../router/routes";
import { _runPrebuild } from "./prebuild";
import { renderToString } from "./render";

export interface StaticBuildOptions {
  outputDir: string;
}

export interface StaticBuildResult {
  path: string;
  file: string;
}

// Derive the output file path from a URL path.
// "/" → "index.html"; "/about" → "about/index.html"; "/blog/hello" → "blog/hello/index.html"
function pathToFile(urlPath: string, outputDir: string): string {
  const clean = urlPath === "/" ? "" : urlPath.replace(/^\//, "");
  const dir = clean ? join(outputDir, clean) : outputDir;
  return join(dir, "index.html");
}

// Build the URL path for a dynamic route with a specific param set.
// e.g. "/blog/:slug" + { slug: "hello" } → "/blog/hello"
function fillParams(pathTemplate: string, params: Record<string, string>): string {
  return pathTemplate.replace(/:([a-zA-Z0-9_]+)/g, (_, name) => params[name] ?? name);
}

// Render a single static page and return the HTML string.
export async function renderStaticPage(
  _urlPath: string,
  factory: () => Node | Promise<Node>,
): Promise<string> {
  const html = await renderToString(factory);
  return html;
}

// Build all static pages for routes with render: 'static'.
// Writes HTML files to outputDir and returns metadata about each generated file.
export async function buildStaticPages(
  routes: RouteConfig[],
  options: StaticBuildOptions,
): Promise<StaticBuildResult[]> {
  const { outputDir } = options;
  const results: StaticBuildResult[] = [];

  for (const route of routes) {
    if (route.render !== "static") continue;

    // Determine param sets to enumerate. Check route.params first, then
    // the page component's own .params() export (SPEC: "page's exported params()").
    // Static routes with no params get one empty param set (renders once).
    // oxlint-disable-next-line typescript/no-explicit-any -- accessing optional .params on component
    const paramsFn = route.params ?? (route.page as any).params;
    const paramSets: Array<Record<string, string>> = paramsFn
      ? await Promise.resolve(paramsFn())
      : [{}];

    for (const params of paramSets) {
      const urlPath = Object.keys(params).length > 0 ? fillParams(route.path, params) : route.path;

      const file = pathToFile(urlPath, outputDir);
      const page = route.page;

      // No server answers these files, so a page that needs the visitor (a flow) fails here.
      const html = await _runPrebuild(() =>
        renderToString(() => (page as (p: Record<string, string>) => Node)(params)),
      );

      await Bun.write(file, html);
      results.push({ path: urlPath, file });
    }
  }

  return results;
}
