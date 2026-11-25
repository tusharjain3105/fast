// Renders every page of an app the way `fast start` loads it, and writes the
// markup per route as JSON. Run once per compile target, in its own process so
// each target gets a module graph of its own:
//
//   bun render-app.ts <app dir> <dom|ssr> <output json file> [fixture json]
//
// The fixture can swap the app's database for an in-memory one (migrated and
// seeded), sign a viewer in through the app's session.ts, and choose param
// values, so data pages render their lists and signed-in branches.

import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { plugin } from "bun";

import { routesData } from "../../../cli/src/route-map";
import { withRpcIds } from "../../../cli/src/rpc-modules";
import { _renderOutletSSR } from "../../../core/src/dom/layout-outlet";
import { sanitizeHtml } from "../../../core/src/dom/sanitize-html";
import { _setPreferenceSpecs } from "../../../core/src/preferences/server";
import { readPreferenceSpecs } from "../../../core/src/preferences/spec";
import { _installRoutes } from "../../../core/src/router/routes-object";
import { createRouteIndex } from "../../../core/src/router/scanner";
import { renderToString } from "../../../core/src/ssr/render";
import { runWithServerUrl } from "../../../core/src/ssr/server-url";
import { transform } from "../../src/index";

export interface GoldenFixture {
  /** Param values by name; any other param renders as "x". */
  params?: Record<string, string>;
  /** Replace db/index.ts's file with :memory:, run db/migrations and db/seed.ts. */
  memoryDb?: boolean;
  /** Also render every page signed in as this email, through the app's session.ts. */
  sessionEmail?: string;
}

export interface GoldenOutput {
  renders: Record<string, string>;
  skipped: Record<string, string>;
  /** Files whose SSR templates pass failed and fell back to the plain output. */
  fallbacks: Record<string, string>;
}

type Component = (props: Record<string, unknown>) => Node;

const appDir = resolve(process.argv[2] as string);
const target = process.argv[3] as "dom" | "ssr";
const outFile = process.argv[4] as string;
const fixture = JSON.parse(process.argv[5] ?? "{}") as GoldenFixture;
const routesDir = join(appDir, "routes");
const dbIndex = join(appDir, "db", "index.ts");
const fallbacks: Record<string, string> = {};

plugin({
  name: "ssr-golden",
  setup(build) {
    // A .md file compiles to TSX (PRD-164).
    build.onLoad({ filter: /\.(tsx|md)$/ }, async (args) => {
      const source = await Bun.file(args.path).text();
      const { code, ssrFallback } = transform(args.path, source, {
        ssr: target === "ssr",
        sanitizeHtml,
      });
      if (ssrFallback !== undefined) fallbacks[relative(appDir, args.path)] = ssrFallback;
      return { contents: code, loader: "tsx" };
    });
    build.onLoad({ filter: /\.css$/ }, () => ({ contents: "export default {};", loader: "js" }));
    // As the server loads a .server module: its rpc() exports carry their ids (PRD-49).
    build.onLoad({ filter: /\.server\.ts$/ }, async (args) => ({
      contents: withRpcIds(appDir, args.path, await Bun.file(args.path).text()),
      loader: "ts",
    }));
    if (fixture.memoryDb === true) {
      build.onLoad({ filter: /[\\/]db[\\/]index\.ts$/ }, async (args) => {
        const source = await Bun.file(args.path).text();
        if (args.path !== dbIndex) return { contents: source, loader: "ts" };
        // The whole `url: ...,` line, which may itself hold commas (join(a, b)).
        const memory = source.replace(/\burl:[^\n]*,[ \t]*\n/, 'url: ":memory:",\n');
        if (memory === source) throw new Error(`golden: no url: to replace in ${args.path}`);
        return { contents: memory, loader: "ts" };
      });
    }
  },
});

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

// Pages that show the time (the website's clock example) would differ between
// the two processes by the second they ran in, so both see the same instant.
function freezeClock(): void {
  const RealDate = Date;
  const instant = RealDate.UTC(2026, 0, 2, 12, 0, 0);
  globalThis.Date = new Proxy(RealDate, {
    construct(target, args: unknown[]): object {
      return args.length === 0
        ? new target(instant)
        : new target(...(args as ConstructorParameters<DateConstructor>));
    },
    apply(): string {
      return new RealDate(instant).toString();
    },
    get(target, key, receiver): unknown {
      if (key === "now") return (): number => instant;
      return Reflect.get(target, key, receiver);
    },
  });
}
freezeClock();

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function prepareDatabase(): Promise<void> {
  const db = (await import(dbIndex)).default as { _db: import("bun:sqlite").Database };
  const migrations = join(appDir, "db", "migrations");
  if (existsSync(migrations)) {
    const files = readdirSync(migrations)
      .filter((name) => name.endsWith(".sql") && !name.endsWith(".down.sql"))
      .sort();
    for (const name of files) db._db.exec(await Bun.file(join(migrations, name)).text());
  }
  const seedFile = join(appDir, "db", "seed.ts");
  if (existsSync(seedFile)) {
    const seed = (await import(seedFile)).default as (database: unknown) => Promise<void> | void;
    await seed(db._db);
  }
}

async function signIn(email: string): Promise<string> {
  const { session } = (await import(join(appDir, "session.ts"))) as {
    session: { set: (response: Response, data: { email: string }) => Promise<void> };
  };
  const response = new Response(null);
  await session.set(response, { email });
  const cookie = response.headers.get("set-cookie");
  if (cookie === null) throw new Error("golden: session.set wrote no cookie");
  return cookie.split(";")[0] as string;
}

function routeFiles(dir: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) found.push(...routeFiles(path));
    else if (name.endsWith(".tsx")) found.push(path);
  }
  return found;
}

// routes/blog/[slug]/index.tsx is served at /blog/<slug>, with params { slug }.
function routeOf(file: string): { pathname: string; params: Record<string, string> } {
  const params: Record<string, string> = {};
  const segments = relative(routesDir, file)
    .replace(/\.tsx$/, "")
    .split("/")
    .filter((segment) => segment !== "index")
    .map((segment) => {
      const param = /^\[(?:\.\.\.)?(.+)\]$/.exec(segment);
      if (param === null) return segment;
      const name = param[1] as string;
      const value = fixture.params?.[name] ?? "x";
      params[name] = value;
      return value;
    });
  return { pathname: `/${segments.join("/")}`, params };
}

// The _layout.tsx files from the routes root down to the page's own directory,
// outermost first, as the server nests them.
async function layoutsFor(file: string): Promise<Component[]> {
  const layouts: Component[] = [];
  const chain: string[] = [];
  for (let dir = dirname(file); dir.startsWith(routesDir); dir = dirname(dir)) {
    chain.unshift(join(dir, "_layout.tsx"));
    if (dir === routesDir) break;
  }
  for (const path of chain) {
    if (!existsSync(path)) continue;
    layouts.push((await import(path)).default as Component);
  }
  return layouts;
}

function requestFor(pathname: string, cookie: string | undefined): Request {
  const headers: Record<string, string> = cookie === undefined ? {} : { cookie };
  return new Request(`http://localhost${pathname}?q=1`, { headers });
}

async function loadData(
  module: Record<string, unknown>,
  request: Request,
  params: Record<string, string>,
): Promise<unknown> {
  if (typeof module.loader !== "function") return undefined;
  const value: unknown = await module.loader({
    request,
    url: new URL(request.url),
    params,
    query: { q: "1" },
    locals: {},
  });
  return value instanceof Response ? undefined : value;
}

// Module-level query() results, awaited and handed to the page's state as the
// server does, so pages render their data rather than a loading state.
async function moduleQueryState(module: Record<string, unknown>): Promise<Record<string, unknown>> {
  const state: Record<string, unknown> = {};
  for (const value of Object.values(module)) {
    const query = value as { _ssrPromise?: unknown; _ssrKey?: unknown; data?: { peek(): unknown } };
    if (query === null || typeof query !== "object" || !(query._ssrPromise instanceof Promise)) {
      continue;
    }
    await Promise.allSettled([query._ssrPromise]);
    if (typeof query._ssrKey === "string") state[`q:${query._ssrKey}`] = query.data?.peek();
  }
  return state;
}

async function render(
  request: Request,
  pattern: string,
  layouts: Component[],
  page: Component | undefined,
  params: Record<string, string>,
  data: unknown,
  state: Record<string, unknown>,
): Promise<string> {
  seedRandom();
  try {
    return await runWithServerUrl(request, pattern, () =>
      renderToString(async () => _renderOutletSSR({ layouts, page, params, data }), {
        styles: new Set(),
        state,
      }),
    );
  } catch (error) {
    return `THREW: ${message(error)}`;
  }
}

if (fixture.memoryDb === true) await prepareDatabase();
// As the server does: preference(name) reads the app's declared preferences (PRD-144).
const configFile = join(appDir, "fast.config.ts");
if (existsSync(configFile)) {
  const config = (await import(configFile)).default as { preferences?: unknown } | undefined;
  _setPreferenceSpecs(readPreferenceSpecs(config?.preferences));
}
// As the server does: the routes object holds the app's map before a page reads it (PRD-161).
_installRoutes(routesData(createRouteIndex(routesDir).files()));
const viewers: [string, string | undefined][] = [["anon", undefined]];
if (fixture.sessionEmail !== undefined) {
  viewers.push(["signed in", await signIn(fixture.sessionEmail)]);
}

const output: GoldenOutput = { renders: {}, skipped: {}, fallbacks };

for (const file of routeFiles(routesDir)) {
  const name = relative(appDir, file);
  let module: Record<string, unknown>;
  try {
    module = (await import(file)) as Record<string, unknown>;
  } catch (error) {
    output.renders[name] = `IMPORT THREW: ${message(error)}`;
    continue;
  }
  const component = module.default;
  if (typeof component !== "function") {
    output.skipped[name] = "no default export";
    continue;
  }
  const { pathname, params } = routeOf(file);
  const segments = relative(routesDir, file).split("/");
  const base = segments[segments.length - 1] as string;
  const state = await moduleQueryState(module);

  for (const [viewer, cookie] of viewers) {
    const key = `${name} [${viewer}]`;
    const request = requestFor(pathname, cookie);
    if (base === "_layout.tsx") {
      output.renders[key] = await render(
        request,
        pathname,
        [component as Component],
        undefined,
        params,
        undefined,
        state,
      );
      continue;
    }
    // A helper beside the routes (routes/_ui/card.tsx): rendered as a component.
    if (segments.some((segment) => segment.startsWith("_"))) {
      output.renders[key] = await render(
        request,
        pathname,
        [],
        component as Component,
        params,
        undefined,
        state,
      );
      continue;
    }
    let data: unknown;
    try {
      data = await loadData(module, request, params);
    } catch (error) {
      output.renders[key] = `THREW: loader: ${message(error)}`;
      continue;
    }
    const layouts = await layoutsFor(file);
    output.renders[key] = await render(
      request,
      pathname,
      [],
      component as Component,
      params,
      data,
      state,
    );
    output.renders[`${key} in layouts`] = await render(
      request,
      pathname,
      layouts,
      component as Component,
      params,
      data,
      state,
    );
  }
}

// A file, not stdout: exiting does not wait for a pipe to drain. The exit
// itself stops whatever an app module left running (a database, a timer).
await Bun.write(outFile, JSON.stringify(output));
process.exit(0);
