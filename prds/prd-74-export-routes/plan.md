# PRD-74 Export Routes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every file under `pages/` a route whose exports (`default`, HTTP methods, `loader`, `socket`) decide what it serves, read by parsing rather than importing, with a `path` override, a typed route map, a `socket` export that replaces `ws.ts`, a per-request `loader`, and no `page`/`route` filename aliases.

**Architecture:** The compiler gains `readRouteExports()` (oxc parse, no evaluation). The core scanner becomes a static, incremental `RouteIndex` that records which file answers which capability; the CLI imports a module only when a request needs it. A generated `.fast/routes.d.ts` augments `RouteMap` in `@fast/core`, which types `Ctx<P>`, `LoaderArgs<P>` and the browser `socket(P)`. Loader data is serialized as JSON into `#fast-state` under `fast:loader`, fetched on client navigation with `X-Fast-Loader: 1`, and the server `url` reads a per-request AsyncLocalStorage scope instead of a frozen process singleton.

**Tech Stack:** Bun, TypeScript 7 (`tsc`), oxc-parser 0.147.0 (already in `@fast/compiler`), happy-dom for DOM tests, Playwright for e2e, oxlint/oxfmt.

**Spec:** `prds/prd-74-export-routes/prd.md` and `prds/prd-74-export-routes/prd.json` (5 tasks, mapped 1:1 below). Context: `prds/prd-70-server-parity/prd.md` ("Code style principles" 3 and 8, "Type safety", blocks 1 and 8).

## Global Constraints

- No classes. Use factory functions that close over private state. (Existing `RouteTableError`, `ManifestError` stay; add no new classes. Test-only mocks may keep the repo's existing mock-class pattern.)
- Explicit return types on every non-trivial function.
- No `any`. Use generics or `unknown` with narrowing. The single exception carried over unchanged is `body?: any` on handler contexts, with its existing `oxlint-disable-next-line typescript/no-explicit-any` comment; making it `unknown` is PRD-70 work, not this plan.
- `const` by default, `let` only when reassigned, never `var`.
- `interface` for public API shapes, `type` for internal options and unions.
- `??` and `?.`, never `||` for defaults.
- `Object.is(a, b)` for same-value checks; `Reflect.get`/`Reflect.set` inside Proxy traps.
- Named function declarations at module level; arrows only for callbacks and inline expressions.
- Comments say why, not what. Minimal. No narration.
- 2-space indent, double quotes, 100-column lines, imports sorted by oxfmt (do not hand-order).
- Suppress a lint rule only with `// oxlint-disable-next-line <rule> -- <reason>`.
- Tests: `it()` not `test()` in `bun:test` files; describe names `"subject() - topic"` (hyphen, not a dash character); browser-behaviour describes set `_setSSR(false)` in `beforeEach` and `_setSSR(true)` in `afterEach`.
- No em dashes and no section sign anywhere: code, comments, tests, docs, commits.
- Principle 8 (PRD-70): nothing is forced. A plain `export async function GET()` with no types, no config and no route map must keep working.
- Standard Schema (https://standardschema.dev): implement the small `~standard.validate` interface locally. Add no npm dependency.
- Out of scope: production hydration rewrite (prod keeps CSR-mounting), `apps/blog` drafts and lazy client route modules (PRD-69), unvalidated `body`/`query` typing (PRD-70).
- PRD workflow: set `"passes": true` in `prds/prd-74-export-routes/prd.json` for a task only after its tests pass; write `prds/prd-74-export-routes/solution-note.md` at the end; run `bun run prds:index`; never edit `prds/INDEX.md` by hand.
- Run `bun run check` (lint, format check, `tsc`, prds check) before every commit; run `bun run format` first if the format check fails.
- The pre-commit hook runs the full unit suite. The machine is sometimes heavily loaded: if a test times out, rerun that test file alone (`bun test <file>`), then retry the commit. Never use `--no-verify`.
- `packages/example` named in CLAUDE.md does not exist in this checkout; the e2e fixture pages added here (`tests/e2e/fixture-app/pages/...`) are the runnable examples.

## Review Focus

1. Percent-encoded and malformed params (`/u/caf%C3%A9`, `/u/%E0%A4%A`): server and client must decode the same value, and a malformed escape must 404, not 500. Test added to Task 2 (`match-path.test.ts`).
2. Static versus dynamic precedence regardless of directory read order (`users/new.tsx` beside `users/[id].tsx`, `docs/intro.tsx` beside `docs/[...slug].tsx`): the most specific route must win on server and client. Test added to Task 1 (`scan-static.test.ts`).
3. Loader values that are not plain JSON or carry markup (a `Date`, `undefined`, a `BigInt`, a string containing `</script>`): server render and hydration must see the same JSON value, the state script must not be escapable, and a `BigInt` must fail naming the route. Tests added to Task 4 (`loader.test.ts`, `state-escape.test.ts`, `loader.spec.ts`).
4. Rapid navigation between loader URLs (`/items/1` then `/items/2` before the first fetch resolves, responses arriving out of order): the newest navigation must win and the stale response must be dropped. Test added to Task 4 (`layout-outlet.test.ts`).
5. A `_middleware.ts` that covers a socket URL: the upgrade request must run the middleware chain, so a middleware refusal refuses the socket. Test added to Task 3 (`socket.spec.ts` with a guarded fixture).

---

### Task 1: Static export analysis

Build the route table by parsing exports with oxc, never importing route modules to classify them; dev rescans only changed files. Maps to `prd.json` task 1.

**Files:**
- Create: `packages/compiler/src/route-exports.ts`
- Modify: `packages/compiler/src/index.ts` (append one re-export after line 1374, the end of the file)
- Test (create): `packages/compiler/tests/route-exports.test.ts`
- Modify: `packages/core/src/router/scanner.ts:1-446` (remove `scanPages` 47-150, reimplement `scanRouteHandlers` 192-248, replace `scanRoutes` 250-446 with the static index; keep `convertSegment` 27-45, `scanWebSockets` 152-190, `ScannedRoute`, `WebSocketRoute`, `RouteTableError`)
- Create: `packages/core/src/router/segments.ts` (`convertSegment` moves here, so middleware and rpc code that only needs it never loads oxc)
- Modify: `packages/core/src/middleware/rpc-chain.ts:13`, `packages/core/src/middleware/scan.ts:12` (import `convertSegment` from `../router/segments`)
- Modify: `packages/core/src/index.ts:97` (delete the scanner re-export so the browser barrel never reaches oxc)
- Modify: `packages/core/tests/exports/public-api.test.ts:110-113` (assert no `oxc-parser` in the barrel)
- Test (create): `packages/core/tests/router/scan-static.test.ts`
- Modify tests: `packages/core/tests/router/scan-routes.test.ts:73-123,165-176`, `packages/core/tests/router/scan-routes-errors.test.ts:84-130`, `packages/core/tests/router/scanner.test.ts` (keep only the `convertSegment` case)
- Modify: `packages/cli/src/route-table.ts:1-224` (static table, manifest v2, module loaders)
- Modify: `packages/cli/tests/route-table.test.ts` (full replacement given below)
- Modify: `packages/cli/src/index.ts:652` (scanner import), `:693-697` (route index and page list), `:1026-1031` (Studio API list), `:1176` (insert module loader before `Bun.serve`), `:1324-1377` (dispatch through the static table), `:1451-1483` (`routeTableFor`), `:2134-2136` (boot entries read static `serverNav`), `:2553` (watcher), `:2578` and `:2588` (build route discovery), `:2673-2690` (manifest emission)
- Modify: `prds/prd-74-export-routes/prd.json` (task 1 `passes`)

**Interfaces:**
- Consumes: nothing from other tasks.
- Produces (later tasks rely on these exact names):
  - `packages/compiler/src/route-exports.ts`: `export interface RouteExports { names: string[]; literals: Record<string, string>; hasStarExport: boolean }` and `export function readRouteExports(filename: string, source: string): RouteExports`
  - `packages/core/src/router/scanner.ts`:
    - `export interface RouteFileInfo { filePath: string; routePath: string; exports: RouteExports }`
    - `export interface ScannedRouteEntry { path: string; filePath: string; filePaths: string[]; hasPage: boolean; hasLoader: boolean; socketFile: string | undefined; methods: Partial<Record<HttpMethod, string>>; navigation: string | undefined }`
    - `export interface RouteIndex { files(): RouteFileInfo[]; entries(): ScannedRouteEntry[]; update(changedPath: string): void }`
    - `export function createRouteIndex(dir: string): RouteIndex`
    - `export async function scanRoutes(dir: string): Promise<ScannedRouteEntry[]>`
    - `export function compareRouteSpecificity(a: string, b: string): number`
  - `packages/cli/src/route-table.ts`:
    - `export interface RouteEntry { path: string; file: string; files: string[]; hasPage: boolean; hasLoader: boolean; socketFile: string | undefined; navigation: string | undefined; methods: Partial<Record<HttpMethod, string>> }`
    - `export interface SocketEntry { path: string; file: string }` and `export interface RouteTable { routes: RouteEntry[]; sockets: SocketEntry[] }` (Task 3 removes `sockets`)
    - `export const MANIFEST_VERSION = 2`
    - `export function tableFromEntries(entries: ScannedRouteEntry[], sockets: SocketEntry[]): RouteTable`
    - `export async function fromScan(pagesDir: string): Promise<RouteTable>`
    - `export function fromManifest(manifest: RouteManifest): RouteTable`
    - `export type ModuleLoader = (file: string) => Promise<Record<string, unknown>>`
    - `export function dynamicLoader(projectRoot: string): ModuleLoader`
    - `export function devLoader(generation: () => number): ModuleLoader`
    - `export function manifestLoader(routes: { modules?: { file: string; load: () => unknown }[] }[]): ModuleLoader`
    - `export async function loadExport(load: ModuleLoader, file: string, name: string): Promise<unknown>`
  - `packages/cli/src/index.ts` (inside the `dev`/`start` case): `routeIndex: RouteIndex | null`, `devGeneration: number`, `loadRouteModule: ModuleLoader`, `pageRoutesFrom(entries: ScannedRouteEntry[]): LoadableRoute[]`.

- [ ] **Step 1: Write the failing compiler test**

Create `packages/compiler/tests/route-exports.test.ts`:

```ts
import { describe, expect, it } from "bun:test";

import { readRouteExports } from "../src/route-exports";

// PRD-74: the route table reads what a module exports without running it.
// Importing every page per request is half of PRD-69's root cause.

describe("readRouteExports() - export forms", () => {
  it("reads function, const and default exports", () => {
    const result = readRouteExports(
      "page.tsx",
      `export default function Page() { return null; }
export async function GET() { return 1; }
export const POST = () => 2;
export const title = "Home";`,
    );
    expect(result.names).toEqual(["default", "GET", "POST", "title"]);
  });

  it("reads specifier, renamed and re-exported names", () => {
    const result = readRouteExports(
      "route.ts",
      `const handler = () => 1;
export { handler as POST, handler };
export { GET } from "./other";`,
    );
    expect(result.names).toEqual(["POST", "handler", "GET"]);
  });

  it("skips type-only exports", () => {
    const result = readRouteExports(
      "types.ts",
      `export type GET = string;
export interface POST { a: number }
export type { Thing } from "./thing";`,
    );
    expect(result.names).toEqual([]);
  });

  it("records string literals on const exports only", () => {
    const result = readRouteExports(
      "nav.tsx",
      `export const navigation = "server";
export let mode = "ssr";
export const revalidate = 60;`,
    );
    expect(result.literals).toEqual({ navigation: "server" });
    expect(result.names).toEqual(["navigation", "mode", "revalidate"]);
  });

  it("flags a bare export * and names an export * as namespace", () => {
    expect(readRouteExports("a.ts", `export * from "./x";`).hasStarExport).toBe(true);
    const named = readRouteExports("b.ts", `export * as api from "./x";`);
    expect(named.hasStarExport).toBe(false);
    expect(named.names).toEqual(["api"]);
  });

  it("ignores export text inside strings and comments", () => {
    const result = readRouteExports(
      "docs.tsx",
      "// export default function Fake() {}\nexport const sample = `export function GET() {}`;\n",
    );
    expect(result.names).toEqual(["sample"]);
  });

  it("parses .ts generics that .tsx would read as JSX", () => {
    const result = readRouteExports("x.ts", "export const id = <T>(value: T): T => value;");
    expect(result.names).toEqual(["id"]);
  });

  it("throws naming the file on a syntax error", () => {
    expect(() => readRouteExports("broken.tsx", "export default function (")).toThrow(
      /broken\.tsx/,
    );
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `bun test packages/compiler/tests/route-exports.test.ts`
Expected: FAIL with `Cannot find module '../src/route-exports'`.

- [ ] **Step 3: Implement `readRouteExports`**

Create `packages/compiler/src/route-exports.ts`:

```ts
import { parseSync } from "oxc-parser";

/** What a route module exports, read from its source without running it. */
export interface RouteExports {
  /** Every value name the module exports, `default` included, in source order. */
  names: string[];
  /** `export const NAME = "literal"`, so config such as `navigation` is readable statically. */
  literals: Record<string, string>;
  /** A bare `export * from`, whose names cannot be known without resolving another file. */
  hasStarExport: boolean;
}

type ParseLang = "ts" | "tsx" | "js" | "jsx";

interface Named {
  type: string;
  name?: string;
  value?: unknown;
}

interface Declarator {
  id?: Named;
  init?: { type: string; value?: unknown } | null;
}

interface Declaration {
  type: string;
  kind?: string;
  id?: Named | null;
  declarations?: Declarator[];
}

interface ExportNode {
  type: string;
  exportKind?: string;
  declaration?: Declaration | null;
  specifiers?: { exported?: Named; exportKind?: string }[];
  exported?: Named | null;
}

const TYPE_ONLY_DECLARATIONS = new Set([
  "TSInterfaceDeclaration",
  "TSTypeAliasDeclaration",
  "TSDeclareFunction",
]);

function langFor(filename: string): ParseLang {
  if (filename.endsWith(".tsx")) return "tsx";
  if (filename.endsWith(".jsx")) return "jsx";
  if (filename.endsWith(".js")) return "js";
  return "ts";
}

function nameOf(node: Named | null | undefined): string | undefined {
  if (node == null) return undefined;
  if (typeof node.name === "string") return node.name;
  return typeof node.value === "string" ? node.value : undefined;
}

export function readRouteExports(filename: string, source: string): RouteExports {
  const { program, errors } = parseSync(filename, source, {
    sourceType: "module",
    lang: langFor(filename),
  });
  if (errors.length > 0) {
    throw new Error(`Parse errors in ${filename}: ${errors.map((e) => e.message).join("; ")}`);
  }

  const names: string[] = [];
  const literals: Record<string, string> = {};
  let hasStarExport = false;

  for (const node of program.body as unknown as ExportNode[]) {
    if (node.type === "ExportDefaultDeclaration") {
      names.push("default");
      continue;
    }
    if (node.type === "ExportAllDeclaration") {
      const alias = nameOf(node.exported);
      if (alias === undefined) hasStarExport = true;
      else names.push(alias);
      continue;
    }
    if (node.type !== "ExportNamedDeclaration" || node.exportKind === "type") continue;

    const declaration = node.declaration;
    if (declaration != null) {
      if (TYPE_ONLY_DECLARATIONS.has(declaration.type)) continue;
      if (declaration.type !== "VariableDeclaration") {
        const name = nameOf(declaration.id);
        if (name !== undefined) names.push(name);
        continue;
      }
      for (const declarator of declaration.declarations ?? []) {
        const name = nameOf(declarator.id);
        // A destructuring export has no single name to classify by.
        if (name === undefined) continue;
        names.push(name);
        const init = declarator.init;
        if (declaration.kind === "const" && init?.type === "Literal" && typeof init.value === "string") {
          literals[name] = init.value;
        }
      }
      continue;
    }

    for (const specifier of node.specifiers ?? []) {
      if (specifier.exportKind === "type") continue;
      const name = nameOf(specifier.exported);
      if (name !== undefined) names.push(name);
    }
  }

  return { names, literals, hasStarExport };
}
```

Append to the end of `packages/compiler/src/index.ts`:

```ts
export { readRouteExports, type RouteExports } from "./route-exports";
```

- [ ] **Step 4: Run it to verify it passes**

Run: `bun test packages/compiler/tests/route-exports.test.ts`
Expected: PASS, 8 tests. If `init.type` for a string literal is reported as `StringLiteral` by this oxc version, accept both by changing the check to `(init?.type === "Literal" || init?.type === "StringLiteral")` and rerun.

- [ ] **Step 5: Write the failing scanner tests**

Create `packages/core/tests/router/scan-static.test.ts`:

```ts
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import fs, { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { compareRouteSpecificity, createRouteIndex, scanRoutes } from "../../src/router/scanner";

// PRD-74 FR1: classification by parsed exports. Nothing under pages/ runs at scan time.

const DIR = join(process.cwd(), "temp-pages-scan-static");
const INC = join(process.cwd(), "temp-pages-route-index");
const PAGE = `export default function Page() { return null; }`;

function write(root: string, relPath: string, content: string): void {
  const full = join(root, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

beforeAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  rmSync(INC, { recursive: true, force: true });
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  rmSync(INC, { recursive: true, force: true });
});

describe("scanRoutes() - static export analysis", () => {
  it("classifies a module without running it", async () => {
    write(DIR, "side-effect.tsx", `globalThis.__fastScanRan = true;\nthrow new Error("ran");\n${PAGE}`);
    const routes = await scanRoutes(DIR);
    expect(routes.find((r) => r.path === "/side-effect")?.hasPage).toBe(true);
    expect((globalThis as Record<string, unknown>).__fastScanRan).toBeUndefined();
  });

  it("treats loader and socket exports as route-making", async () => {
    write(DIR, "data-page.tsx", `${PAGE}\nexport async function loader() { return {}; }`);
    write(DIR, "live.ts", `export const socket = {};`);
    const routes = await scanRoutes(DIR);
    expect(routes.find((r) => r.path === "/data-page")?.hasLoader).toBe(true);
    expect(routes.find((r) => r.path === "/live")?.socketFile).toContain("live.ts");
  });

  it("ignores export-looking text inside strings and comments", async () => {
    write(DIR, "helper-docs.ts", "// export default function Fake() {}\nexport const sample = `export function GET() {}`;\n");
    const routes = await scanRoutes(DIR);
    expect(routes.some((r) => r.path === "/helper-docs")).toBe(false);
  });

  it("reads navigation from a string literal export", async () => {
    write(DIR, "nav-server.tsx", `${PAGE}\nexport const navigation = "server";`);
    const routes = await scanRoutes(DIR);
    expect(routes.find((r) => r.path === "/nav-server")?.navigation).toBe("server");
  });

  it("records the file that answers each method", async () => {
    write(DIR, "split/index.tsx", PAGE);
    write(DIR, "split/index.ts", `export const DELETE = () => 1;`);
    const route = (await scanRoutes(DIR)).find((r) => r.path === "/split");
    expect(route?.methods.DELETE).toContain(join("split", "index.ts"));
    expect(route?.filePath).toContain(join("split", "index.tsx"));
  });

  it("rejects export * because its names cannot be read statically", async () => {
    const STAR = join(DIR, "star-case");
    write(STAR, "reexport.ts", `export * from "./elsewhere";`);
    await expect(scanRoutes(STAR)).rejects.toThrow(/reexport\.ts/);
  });

  // Review Focus 2: readdir lists "[id].tsx" before "new.tsx", so order must come from the sort.
  it("orders static segments before params before catch-alls", async () => {
    const ORDER = join(DIR, "order-case");
    write(ORDER, "users/[id].tsx", PAGE);
    write(ORDER, "users/new.tsx", PAGE);
    write(ORDER, "docs/[...slug].tsx", PAGE);
    write(ORDER, "docs/intro.tsx", PAGE);
    const paths = (await scanRoutes(ORDER)).map((r) => r.path);
    expect(paths.indexOf("/users/new")).toBeLessThan(paths.indexOf("/users/:id"));
    expect(paths.indexOf("/docs/intro")).toBeLessThan(paths.indexOf("/docs/*"));
  });
});

describe("compareRouteSpecificity() - ranking", () => {
  it("ranks the first differing segment: static, then param, then catch-all", () => {
    expect(compareRouteSpecificity("/users/new", "/users/:id")).toBeLessThan(0);
    expect(compareRouteSpecificity("/users/:id", "/users/*")).toBeLessThan(0);
    expect(compareRouteSpecificity("/b/:c", "/:a/x")).toBeLessThan(0);
  });
});

describe("createRouteIndex() - incremental updates", () => {
  it("picks up an added file after update()", () => {
    write(INC, "a.tsx", PAGE);
    const index = createRouteIndex(INC);
    write(INC, "b.tsx", PAGE);
    index.update(join(INC, "b.tsx"));
    expect(index.entries().map((e) => e.path)).toEqual(["/a", "/b"]);
  });

  it("drops a deleted file and everything under a deleted directory", () => {
    write(INC, "gone.tsx", PAGE);
    write(INC, "dir/one.tsx", PAGE);
    write(INC, "dir/two.tsx", PAGE);
    const index = createRouteIndex(INC);
    rmSync(join(INC, "gone.tsx"));
    rmSync(join(INC, "dir"), { recursive: true });
    index.update(join(INC, "gone.tsx"));
    index.update(join(INC, "dir"));
    const paths = index.entries().map((e) => e.path);
    expect(paths).not.toContain("/gone");
    expect(paths).not.toContain("/dir/one");
  });

  it("re-reads only the changed file", () => {
    write(INC, "c.tsx", PAGE);
    const index = createRouteIndex(INC);
    const reads = spyOn(fs, "readFileSync");
    reads.mockClear();
    index.update(join(INC, "c.tsx"));
    expect(reads).toHaveBeenCalledTimes(1);
    reads.mockRestore();
  });

  it("clears a parse error once the file is fixed", () => {
    write(INC, "flaky.tsx", "export default function (");
    const index = createRouteIndex(INC);
    expect(() => index.entries()).toThrow(/flaky\.tsx/);
    write(INC, "flaky.tsx", PAGE);
    index.update(join(INC, "flaky.tsx"));
    expect(index.entries().some((e) => e.path === "/flaky")).toBe(true);
  });
});
```

Edit `packages/core/tests/router/scan-routes.test.ts`. Replace each assertion on the removed fields by this rule, then keep the rest of the file as is:
- `expect(typeof route?.page).toBe("function")` becomes `expect(route?.hasPage).toBe(true)`.
- `expect(route?.page).toBeUndefined()` becomes `expect(route?.hasPage).toBe(false)`.
- `expect((await routeFor("/explore"))?.page).toBeDefined()` becomes `expect((await routeFor("/explore"))?.hasPage).toBe(true)`.
- `methods.GET).toBeDefined()` stays (methods now map to file paths, still defined).
- In `"skips ws.ts, which the websocket scanner owns"` (line 165-176) keep the body; `routes[0]?.methods ?? {}` still equals `{}`.

Edit `packages/core/tests/router/scan-routes-errors.test.ts`: replace the `describe("modules that fail to import", ...)` block (lines 84-130) with:

```ts
describe("modules that fail to parse", () => {
  it("reports the failure rather than returning an empty table", async () => {
    fixture();
    write("broken.tsx", "export default function (");
    await expect(scanRoutes(DIR)).rejects.toThrow();
  });

  it("names the file that failed", async () => {
    fixture();
    write("broken.tsx", "export default function (");
    const error = await scanRoutes(DIR).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error).not.toBeNull();
    expect(error!.message).toContain("broken.tsx");
  });

  it("fails even when other routes are healthy", async () => {
    fixture();
    write("healthy.tsx", PAGE);
    write("broken.tsx", "export default function (");
    await expect(scanRoutes(DIR)).rejects.toThrow(/broken\.tsx/);
  });

  it("does not fail for a module that would throw when imported", async () => {
    fixture();
    // Import-time failures now surface when a request imports the module.
    write("throws.tsx", `throw new Error("boom");\n${PAGE}`);
    expect((await scanRoutes(DIR)).map((r) => r.path)).toEqual(["/throws"]);
  });
});
```

In the same file change `expect(routes[0]?.page).toBeDefined()` (line 81) to `expect(routes[0]?.hasPage).toBe(true)`.

Replace `packages/core/tests/router/scanner.test.ts` with:

```ts
import { describe, expect, it } from "bun:test";

import { convertSegment } from "../../src/router/scanner";

describe("convertSegment() - path segments", () => {
  it("converts path segments into dynamic and catch-all forms", () => {
    expect(convertSegment("about")).toBe("about");
    expect(convertSegment("index")).toBe("");
    expect(convertSegment("[id]")).toBe(":id");
    expect(convertSegment("[...slug]")).toBe("*");
  });
});
```

In `packages/core/tests/exports/public-api.test.ts`, after line 113 (`expect(code).not.toContain("node:async_hooks");` in the barrel test) add:

```ts
    // The route scanner parses with oxc and must never reach a browser bundle.
    expect(code).not.toContain("oxc-parser");
```

- [ ] **Step 6: Run them to verify they fail**

Run: `bun test packages/core/tests/router/scan-static.test.ts packages/core/tests/router/scan-routes.test.ts packages/core/tests/router/scan-routes-errors.test.ts`
Expected: FAIL. `createRouteIndex` and `compareRouteSpecificity` are not exported (`SyntaxError: Export named 'createRouteIndex' not found`), and `hasPage` is `undefined`.

- [ ] **Step 7: Implement the static scanner**

In `packages/core/src/router/scanner.ts`:

1. Replace the imports (lines 1-5) with:

```ts
import fs from "node:fs";
import { join, relative, sep } from "node:path";

import { readRouteExports, type RouteExports } from "../../../compiler/src/route-exports";
import type { HttpMethod, RouteConfig, RouteHandler } from "./routes";
```

The relative import into the compiler resolves `oxc-parser` from the compiler's own `node_modules`, in the workspace and under `node_modules/@fast/` alike, so `@fast/core` takes no new dependency.

   Move `convertSegment` (lines 27-45, with its doc comment) into a new `packages/core/src/router/segments.ts` unchanged, and in the scanner replace it with `export { convertSegment } from "./segments";` plus `import { convertSegment } from "./segments";` for its own use. Change the `convertSegment` import in `packages/core/src/middleware/rpc-chain.ts:13` and `packages/core/src/middleware/scan.ts:12` to `from "../router/segments"`. Later tasks edit `convertSegment` in `segments.ts`.

2. Delete `scanPages` with its doc comment (lines 47-150), the PRD-38 banner comment (lines 250-261) and the `AnyPage` type (lines 266-267). Keep `ROUTE_EXTENSIONS` (lines 263-264).

3. Replace `scanRouteHandlers` (lines 192-248) with:

```ts
/**
 * Every method handler under `dir`, imported. Kept for the Elysia adapter, which
 * registers handlers up front; the Fast server imports a handler only when a
 * request reaches it.
 */
export async function scanRouteHandlers(dir: string): Promise<RouteHandler[]> {
  const handlers: RouteHandler[] = [];
  for (const entry of await scanRoutes(dir)) {
    for (const [method, filePath] of Object.entries(entry.methods) as [HttpMethod, string][]) {
      const module = (await import(filePath)) as Record<string, unknown>;
      const handler = module[method];
      if (typeof handler !== "function") continue;
      handlers.push({ path: entry.path, method, handler: handler as RouteHandler["handler"], filePath });
    }
  }
  return handlers;
}
```

4. Replace everything from `export interface ScannedRouteEntry` (line 269) through the end of `scanRoutes` (line 446) with the following. Keep `ROUTE_EXTENSIONS`, `isRouteFile`, `isServerModuleName` and `RouteTableError` (lines 263-320) above it unchanged.

```ts
/** Exports that make a file under pages/ a route. A file with none of them is a helper. */
const ROUTE_EXPORT_NAMES = new Set<string>(["default", "loader", "socket", ...HTTP_METHODS]);

export interface RouteFileInfo {
  filePath: string;
  /** URL pattern: `/users/:id`, `/docs/*`. */
  routePath: string;
  exports: RouteExports;
}

export interface ScannedRouteEntry {
  path: string;
  /** The page file when there is one, else the first contributor. */
  filePath: string;
  /** Every file contributing to this path, for error messages and the manifest. */
  filePaths: string[];
  hasPage: boolean;
  hasLoader: boolean;
  socketFile: string | undefined;
  /** Method name to the file that exports it. */
  methods: Partial<Record<HttpMethod, string>>;
  /** The page file's `navigation` string literal, read without importing it. */
  navigation: string | undefined;
}

export interface RouteIndex {
  files(): RouteFileInfo[];
  /** The merged table; throws the first parse or conflict error. */
  entries(): ScannedRouteEntry[];
  /** Re-reads one changed path: an edit, an addition, a deletion or a directory. */
  update(changedPath: string): void;
}

function segmentRank(segment: string | undefined): number {
  if (segment === undefined) return -1;
  if (segment.startsWith("*")) return 2;
  if (segment.startsWith(":")) return 1;
  return 0;
}

/** Static segments outrank params, which outrank catch-alls; the first difference decides. */
export function compareRouteSpecificity(a: string, b: string): number {
  const left = a.split("/").filter(Boolean);
  const right = b.split("/").filter(Boolean);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i++) {
    const diff = segmentRank(left[i]) - segmentRank(right[i]);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

function routePrefixFor(dir: string, currentDir: string): string {
  const rel = relative(dir, currentDir);
  if (rel === "") return "";
  return rel
    .split(sep)
    .map((part) => `/${convertSegment(part)}`)
    .join("");
}

function mergeRouteFiles(files: RouteFileInfo[]): ScannedRouteEntry[] {
  const byPath = new Map<string, ScannedRouteEntry>();
  const ordered = [...files].sort((a, b) => a.filePath.localeCompare(b.filePath));

  for (const info of ordered) {
    const names = new Set(info.exports.names);
    const hasPage = names.has("default");
    const hasLoader = names.has("loader");
    const hasSocket = names.has("socket");
    const methods: Partial<Record<HttpMethod, string>> = {};
    for (const method of HTTP_METHODS) if (names.has(method)) methods[method] = info.filePath;

    const existing = byPath.get(info.routePath);
    if (existing === undefined) {
      byPath.set(info.routePath, {
        path: info.routePath,
        filePath: info.filePath,
        filePaths: [info.filePath],
        hasPage,
        hasLoader,
        socketFile: hasSocket ? info.filePath : undefined,
        methods,
        navigation: hasPage ? info.exports.literals.navigation : undefined,
      });
      continue;
    }

    // Several files may serve one path only while their capabilities are disjoint.
    if (hasPage && existing.hasPage) {
      throw new RouteTableError(
        `Two files both provide a page for ${info.routePath}: ${existing.filePath} and ${info.filePath}.`,
      );
    }
    for (const method of Object.keys(methods) as HttpMethod[]) {
      const owner = existing.methods[method];
      if (owner !== undefined) {
        throw new RouteTableError(
          `Two files both handle ${method} ${info.routePath}: ${owner} and ${info.filePath}.`,
        );
      }
    }
    if (hasSocket && existing.socketFile !== undefined) {
      throw new RouteTableError(
        `Two files both provide a socket for ${info.routePath}: ${existing.socketFile} and ${info.filePath}.`,
      );
    }

    existing.filePaths.push(info.filePath);
    Object.assign(existing.methods, methods);
    if (hasSocket) existing.socketFile = info.filePath;
    if (hasLoader) existing.hasLoader = true;
    if (hasPage) {
      existing.hasPage = true;
      // The page module is the one the client bundle needs.
      existing.filePath = info.filePath;
      existing.navigation = info.exports.literals.navigation;
    }
  }

  return [...byPath.values()].sort((a, b) => compareRouteSpecificity(a.path, b.path));
}

/**
 * Parses every route file under `dir` once, then keeps the result current one
 * changed path at a time. Nothing here imports a route module.
 */
export function createRouteIndex(dir: string): RouteIndex {
  const byFile = new Map<string, RouteFileInfo>();
  // Kept per file so fixing the file clears its error, and one broken file
  // fails the whole table rather than silently dropping its route.
  const broken = new Map<string, RouteTableError>();

  function readOne(filePath: string): void {
    const name = filePath.slice(filePath.lastIndexOf(sep) + 1);
    if (name.startsWith("_") || name === "ws.ts" || name === "ws.js" || !isRouteFile(name)) return;
    if (isServerModuleName(name)) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} is under pages/, so it is a route, but its .server. suffix marks it as ` +
            `a server-only module that the client build stubs. Move it out of pages/, or drop the suffix.`,
        ),
      );
      return;
    }

    let exports: RouteExports;
    try {
      exports = readRouteExports(filePath, fs.readFileSync(filePath, "utf8"));
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      broken.set(filePath, new RouteTableError(`Failed to parse route module ${filePath}: ${detail}`));
      return;
    }
    if (exports.hasStarExport) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} uses export *, so its route exports cannot be read without running it. ` +
            `Export the names explicitly.`,
        ),
      );
      return;
    }
    if (!exports.names.some((exported) => ROUTE_EXPORT_NAMES.has(exported))) return;

    const converted = convertSegment(name.replace(/\.(tsx|ts|jsx|js)$/, ""));
    const prefix = routePrefixFor(dir, filePath.slice(0, filePath.length - name.length - 1));
    byFile.set(filePath, {
      filePath,
      routePath: `${prefix}${converted ? `/${converted}` : ""}` || "/",
      exports,
    });
  }

  function walk(currentDir: string): void {
    let names: string[];
    try {
      names = fs.readdirSync(currentDir) as string[];
    } catch {
      return;
    }
    for (const name of names) {
      // Underscore marks a module that is not a route; checked first so `_ui/` is skipped whole.
      if (name.startsWith("_")) continue;
      const fullPath = join(currentDir, name);
      if (fs.statSync(fullPath).isDirectory()) walk(fullPath);
      else readOne(fullPath);
    }
  }

  function forget(path: string): void {
    for (const key of [...byFile.keys(), ...broken.keys()]) {
      if (key === path || key.startsWith(`${path}${sep}`)) {
        byFile.delete(key);
        broken.delete(key);
      }
    }
  }

  function update(changedPath: string): void {
    forget(changedPath);
    const rel = relative(dir, changedPath);
    if (rel.startsWith("..") || rel.split(sep).some((part) => part.startsWith("_"))) return;
    let isDirectory: boolean;
    try {
      isDirectory = fs.statSync(changedPath).isDirectory();
    } catch {
      return;
    }
    if (isDirectory) walk(changedPath);
    else readOne(changedPath);
  }

  function entries(): ScannedRouteEntry[] {
    for (const error of broken.values()) throw error;
    return mergeRouteFiles([...byFile.values()]);
  }

  walk(dir);
  return { files: () => [...byFile.values()], entries, update };
}

/** The route table for `dir`, built by parsing. Async for its existing callers. */
export async function scanRoutes(dir: string): Promise<ScannedRouteEntry[]> {
  return createRouteIndex(dir).entries();
}
```

5. In `packages/core/src/index.ts` delete line 97 (`export { scanPages, scanRouteHandlers } from "./router/scanner";`). `scanRouteHandlers` stays public through `@fast/core/server` (`packages/core/src/server.ts:24`).

- [ ] **Step 8: Run the core tests to verify they pass**

Run: `bun test packages/core/tests/router/ packages/core/tests/exports/public-api.test.ts packages/core/tests/adapters/`
Expected: PASS. If `config-gen.test.ts` or `manifest-gen.test.ts` fails, they import only the `ScannedRoute` type, which still exists; fix the import, not the type.

- [ ] **Step 9: Write the failing CLI route-table test**

Replace `packages/cli/tests/route-table.test.ts` with:

```ts
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  dynamicLoader,
  fromManifest,
  fromScan,
  loadExport,
  manifestFor,
  missingFromManifest,
} from "../src/route-table";

// PRD-39 and PRD-74: dev and production build the same static table, and
// neither imports a route module until a request needs one.

const DIR = join(process.cwd(), "temp-route-table");
const PAGE = `export default function Page() { return null; }`;

function write(rel: string, body: string): void {
  const full = join(DIR, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

beforeAll(() => {
  rmSync(DIR, { recursive: true, force: true });
  write("pages/explore.tsx", PAGE);
  write("pages/api/riffs.ts", `export const GET = () => 1;\nexport const POST = () => 2;`);
  write("pages/hashtags.tsx", `${PAGE}\nexport const GET = () => 1;`);
  write("pages/classic/page.tsx", PAGE);
  write("pages/classic/route.ts", `export const DELETE = () => 1;`);
  write("pages/live/ws.ts", `export const open = () => {};`);
  write("pages/side.tsx", `globalThis.__routeTableImported = true;\n${PAGE}`);
});

afterAll(() => {
  rmSync(DIR, { recursive: true, force: true });
});

function shape(table: Awaited<ReturnType<typeof fromScan>>) {
  return [...table.routes]
    .map((r) => ({ path: r.path, hasPage: r.hasPage, methods: Object.keys(r.methods).sort() }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

describe("fromScan - static table", () => {
  it("finds pages, handler-only modules, unified files and the classic pair", async () => {
    expect(shape(await fromScan(join(DIR, "pages")))).toEqual([
      { path: "/api/riffs", hasPage: false, methods: ["GET", "POST"] },
      { path: "/classic", hasPage: true, methods: ["DELETE"] },
      { path: "/explore", hasPage: true, methods: [] },
      { path: "/hashtags", hasPage: true, methods: ["GET"] },
      { path: "/side", hasPage: true, methods: [] },
    ]);
  });

  it("imports no route module while building the table", async () => {
    await fromScan(join(DIR, "pages"));
    expect((globalThis as Record<string, unknown>).__routeTableImported).toBeUndefined();
  });

  it("records which file answers each method", async () => {
    const classic = (await fromScan(join(DIR, "pages"))).routes.find((r) => r.path === "/classic");
    expect(classic?.methods.DELETE).toContain(join("classic", "route.ts"));
    expect(classic?.file).toContain(join("classic", "page.tsx"));
  });

  it("finds websocket routes", async () => {
    const table = await fromScan(join(DIR, "pages"));
    expect(table.sockets.map((s) => s.path)).toEqual(["/live"]);
  });
});

describe("fromManifest - same table, no imports", () => {
  it("produces the same table a scan produces", async () => {
    const scanned = await fromScan(join(DIR, "pages"));
    expect(shape(fromManifest(manifestFor(scanned, DIR)))).toEqual(shape(scanned));
  });

  it("carries the same websocket routes", async () => {
    const scanned = await fromScan(join(DIR, "pages"));
    const loaded = fromManifest(manifestFor(scanned, DIR));
    expect(loaded.sockets.map((s) => s.path)).toEqual(scanned.sockets.map((s) => s.path));
  });

  it("keeps project-relative identities", async () => {
    const loaded = fromManifest(manifestFor(await fromScan(join(DIR, "pages")), DIR));
    for (const route of loaded.routes) {
      for (const file of [...route.files, ...Object.values(route.methods)]) {
        expect(file.startsWith("/")).toBe(false);
        expect(file).not.toContain(DIR);
      }
    }
  });
});

describe("loadExport - import on demand", () => {
  it("imports a handler only when asked, through the given loader", async () => {
    const table = fromManifest(manifestFor(await fromScan(join(DIR, "pages")), DIR));
    const riffs = table.routes.find((r) => r.path === "/api/riffs");
    const seen: string[] = [];
    const load = dynamicLoader(DIR);
    const handler = await loadExport(
      async (file) => {
        seen.push(file);
        return load(file);
      },
      riffs?.methods.GET ?? "",
      "GET",
    );
    expect(seen).toEqual([join("pages", "api", "riffs.ts")]);
    expect((handler as () => number)()).toBe(1);
  });

  it("names the file and the export when the export has gone", async () => {
    await expect(loadExport(async () => ({}), "pages/x.ts", "GET")).rejects.toThrow(
      /pages\/x\.ts.*GET/,
    );
  });
});

describe("manifestFor - portable manifest", () => {
  it("writes every path relative to the project root", async () => {
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    const files = [
      ...manifest.routes.flatMap((r) => [...r.files, ...Object.values(r.methods)]),
      ...manifest.sockets.map((s) => s.file),
    ];
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(file.startsWith("/")).toBe(false);
      expect(file).not.toContain(DIR);
    }
  });

  it("stamps version 2", async () => {
    expect(manifestFor(await fromScan(join(DIR, "pages")), DIR).version).toBe(2);
  });

  it("records every file contributing to a path", async () => {
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    expect(manifest.routes.find((r) => r.path === "/classic")?.files).toHaveLength(2);
  });

  it("records which file answers each method", async () => {
    const manifest = manifestFor(await fromScan(join(DIR, "pages")), DIR);
    const riffs = manifest.routes.find((r) => r.path === "/api/riffs");
    expect(Object.keys(riffs?.methods ?? {}).sort()).toEqual(["GET", "POST"]);
    expect(riffs?.hasPage).toBe(false);
  });
});

describe("manifest validation - refusals", () => {
  const base = { version: 2, routes: [], sockets: [] };

  it("refuses a manifest version it does not know, naming the version", () => {
    expect(() => fromManifest({ ...base, version: 99 } as never)).toThrow(/99[\s\S]*[Rr]ebuild/);
  });

  it("accepts the current version", () => {
    expect(fromManifest(base as never).routes).toEqual([]);
  });

  it("refuses an absolute route file, naming the route", () => {
    const manifest = {
      ...base,
      routes: [
        {
          path: "/x",
          file: "/Users/someone/build/pages/x.tsx",
          files: ["/Users/someone/build/pages/x.tsx"],
          hasPage: true,
          hasLoader: false,
          methods: {},
        },
      ],
    };
    expect(() => fromManifest(manifest as never)).toThrow(/\/x[\s\S]*relative/);
  });

  it("refuses an absolute socket path", () => {
    const manifest = { ...base, sockets: [{ path: "/live", file: "/Users/someone/ws.ts" }] };
    expect(() => fromManifest(manifest as never)).toThrow(/\/live/);
  });
});

describe("manifest completeness - build-time check", () => {
  it("reports a scanned route the manifest does not carry", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    manifest.routes = manifest.routes.filter((r) => r.path !== "/api/riffs");
    expect(missingFromManifest(table, manifest)).toEqual(["/api/riffs"]);
  });

  it("reports a dropped websocket route", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    manifest.sockets = [];
    expect(missingFromManifest(table, manifest)).toEqual(["/live (websocket)"]);
  });

  it("reports a route whose methods were dropped", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    const riffs = manifest.routes.find((r) => r.path === "/api/riffs");
    if (riffs !== undefined) delete riffs.methods.POST;
    expect(missingFromManifest(table, manifest)).toEqual(["POST /api/riffs"]);
  });

  it("reports a page that was dropped from its route", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    const explore = manifest.routes.find((r) => r.path === "/explore");
    if (explore !== undefined) explore.hasPage = false;
    expect(missingFromManifest(table, manifest)).toEqual(["/explore (page)"]);
  });

  it("finds nothing missing when the manifest matches the scan", async () => {
    const table = await fromScan(join(DIR, "pages"));
    expect(missingFromManifest(table, manifestFor(table, DIR))).toEqual([]);
  });
});
```

- [ ] **Step 10: Run it to verify it fails**

Run: `bun test packages/cli/tests/route-table.test.ts`
Expected: FAIL with `Export named 'loadExport' not found in module`.

- [ ] **Step 11: Implement the CLI route table**

Replace `packages/cli/src/route-table.ts` from line 1 through line 224 with:

```ts
import { isAbsolute, join, relative } from "node:path";

import type { HttpMethod } from "../../core/src/router/routes";
import { type ScannedRouteEntry, scanRoutes, scanWebSockets } from "../../core/src/router/scanner";

/**
 * One route table, built two ways: from a parse of `pages/` in dev, and from the
 * manifest a build emitted in production. Both produce this shape so the
 * dispatch cannot behave differently in one environment than the other.
 *
 * The table names files, never functions: a module is imported only when a
 * request needs one of its exports (PRD-74).
 */

export interface RouteEntry {
  path: string;
  /** The page module when there is one, else the sole contributor. */
  file: string;
  files: string[];
  hasPage: boolean;
  hasLoader: boolean;
  socketFile: string | undefined;
  navigation: string | undefined;
  /** Method name to the file that exports it. */
  methods: Partial<Record<HttpMethod, string>>;
}

export interface SocketEntry {
  path: string;
  file: string;
}

export interface RouteTable {
  routes: RouteEntry[];
  sockets: SocketEntry[];
}

/** Bumped whenever the emitted shape changes, so an old build is refused by name. */
export const MANIFEST_VERSION = 2;

export interface RouteManifestEntry {
  path: string;
  /** Project-relative. An absolute path here is a build-machine path. */
  file: string;
  files: string[];
  hasPage: boolean;
  hasLoader: boolean;
  socketFile?: string;
  navigation?: string;
  methods: Partial<Record<HttpMethod, string>>;
}

export interface RouteManifest {
  version: number;
  routes: RouteManifestEntry[];
  sockets: SocketEntry[];
}

export type ModuleLoader = (file: string) => Promise<Record<string, unknown>>;

export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ManifestError";
  }
}

export function tableFromEntries(entries: ScannedRouteEntry[], sockets: SocketEntry[]): RouteTable {
  return {
    routes: entries.map((entry) => ({
      path: entry.path,
      file: entry.filePath,
      files: entry.filePaths,
      hasPage: entry.hasPage,
      hasLoader: entry.hasLoader,
      socketFile: entry.socketFile,
      navigation: entry.navigation,
      methods: entry.methods,
    })),
    sockets,
  };
}

/** Parses a `pages/` directory. Used by `fast build` and tests. */
export async function fromScan(pagesDir: string): Promise<RouteTable> {
  const sockets = scanWebSockets(pagesDir).map((s) => ({ path: s.path, file: s.filePath }));
  return tableFromEntries(await scanRoutes(pagesDir), sockets);
}

export function manifestFor(table: RouteTable, projectRoot: string): RouteManifest {
  const rel = (file: string): string => relative(projectRoot, file);
  return {
    version: MANIFEST_VERSION,
    routes: table.routes.map((route) => {
      const methods: Partial<Record<HttpMethod, string>> = {};
      for (const [method, file] of Object.entries(route.methods) as [HttpMethod, string][]) {
        methods[method] = rel(file);
      }
      return {
        path: route.path,
        file: rel(route.file),
        files: route.files.map(rel),
        hasPage: route.hasPage,
        hasLoader: route.hasLoader,
        ...(route.socketFile === undefined ? {} : { socketFile: rel(route.socketFile) }),
        ...(route.navigation === undefined ? {} : { navigation: route.navigation }),
        methods,
      };
    }),
    sockets: table.sockets.map((socket) => ({ path: socket.path, file: rel(socket.file) })),
  };
}

function assertRelative(file: string, owner: string): void {
  if (!isAbsolute(file)) return;
  throw new ManifestError(
    `${owner} has an absolute path in the manifest (${file}). Manifest paths are ` +
      `project-relative so a build made on one machine runs on another.`,
  );
}

/** Rebuilds the table from a manifest. Used by `fast start`. Imports nothing. */
export function fromManifest(manifest: RouteManifest): RouteTable {
  if (manifest.version !== MANIFEST_VERSION) {
    throw new ManifestError(
      `This build's route manifest is version ${manifest.version}, and this ` +
        `version of Fast reads version ${MANIFEST_VERSION}. Rebuild the app.`,
    );
  }
  const routes: RouteEntry[] = manifest.routes.map((entry) => {
    const owner = `Route ${entry.path}`;
    for (const file of [entry.file, ...entry.files, ...Object.values(entry.methods)]) {
      if (file !== undefined) assertRelative(file, owner);
    }
    if (entry.socketFile !== undefined) assertRelative(entry.socketFile, owner);
    return {
      path: entry.path,
      file: entry.file,
      files: entry.files,
      hasPage: entry.hasPage,
      hasLoader: entry.hasLoader,
      socketFile: entry.socketFile,
      navigation: entry.navigation,
      methods: entry.methods,
    };
  });
  const sockets = manifest.sockets.map((socket) => {
    assertRelative(socket.file, `Socket ${socket.path}`);
    return { path: socket.path, file: socket.file };
  });
  return { routes, sockets };
}

/** Imports from disk relative to a project, for tests and a non-bundled start. */
export function dynamicLoader(projectRoot: string): ModuleLoader {
  return async (file) => (await import(join(projectRoot, file))) as Record<string, unknown>;
}

/**
 * Dev imports: one cache-busting generation shared by every module, bumped by
 * the watcher, so an edit is picked up and an unchanged module is not re-run
 * per request.
 */
export function devLoader(generation: () => number): ModuleLoader {
  return async (file) => (await import(`${file}?v=${generation()}`)) as Record<string, unknown>;
}

/** A built server reaches modules only through the manifest's static-import closures. */
export function manifestLoader(
  routes: { modules?: { file: string; load: () => unknown }[] }[],
): ModuleLoader {
  const byFile = new Map<string, () => unknown>();
  for (const route of routes) for (const mod of route.modules ?? []) byFile.set(mod.file, mod.load);
  return async (file) => {
    const load = byFile.get(file);
    if (load === undefined) throw new Error(`Route manifest has no module for ${file}`);
    return (await load()) as Record<string, unknown>;
  };
}

export async function loadExport(load: ModuleLoader, file: string, name: string): Promise<unknown> {
  const module = await load(file);
  if (!(name in module)) {
    throw new Error(
      `${file} does not export ${name}. The route table says it does, so the file ` +
        `changed since it was scanned.`,
    );
  }
  return module[name];
}

/**
 * What the scan found that the manifest does not carry, checked per capability:
 * a route present but missing its POST is as broken as one missing entirely.
 */
export function missingFromManifest(table: RouteTable, manifest: RouteManifest): string[] {
  const missing: string[] = [];
  const byPath = new Map(manifest.routes.map((route) => [route.path, route]));
  for (const route of table.routes) {
    const entry = byPath.get(route.path);
    if (entry === undefined) {
      missing.push(route.path);
      continue;
    }
    if (route.hasPage && !entry.hasPage) missing.push(`${route.path} (page)`);
    if (route.hasLoader && !entry.hasLoader) missing.push(`${route.path} (loader)`);
    if (route.socketFile !== undefined && entry.socketFile === undefined) {
      missing.push(`${route.path} (socket)`);
    }
    for (const method of Object.keys(route.methods)) {
      if (entry.methods[method as HttpMethod] === undefined) missing.push(`${method} ${route.path}`);
    }
  }
  const sockets = new Set(manifest.sockets.map((socket) => socket.path));
  for (const socket of table.sockets) {
    if (!sockets.has(socket.path)) missing.push(`${socket.path} (websocket)`);
  }
  return missing;
}
```

- [ ] **Step 12: Wire the static table into the server and the build**

In `packages/cli/src/index.ts`:

1. Line 652: replace `const { scanPages, scanWebSockets } = await import("../../core/src/router/scanner");` with
```ts
    const { createRouteIndex, scanWebSockets } = await import("../../core/src/router/scanner");
```

2. Lines 693-697 (the two comment lines and `let routes = manifest ? ... : scanPages(pagesDir);`): replace with
```ts
    // Dev parses pages/ once and then re-reads one changed file at a time. A
    // conflict or a parse error at boot stops the server naming the files.
    const routeIndex = isDev ? createRouteIndex(pagesDir) : null;
    if (routeIndex !== null) {
      try {
        routeIndex.entries();
      } catch (e) {
        console.error(kleur.red(`[routes] ${e instanceof Error ? e.message : String(e)}`));
        process.exit(1);
      }
    }
    let devGeneration = 0;

    function placeholderPage(): null {
      return null;
    }

    function pageRoutesFrom(
      entries: import("../../core/src/router/scanner").ScannedRouteEntry[],
    ): LoadableRoute[] {
      return entries
        .filter((entry) => entry.hasPage)
        .map((entry) => ({
          path: entry.path,
          filePath: entry.filePath,
          page: placeholderPage as unknown as LoadableRoute["page"],
          serverNav: entry.navigation === "server",
        }));
    }

    // Handler-only routes are in the manifest too, and must not reach the page matcher.
    let routes: LoadableRoute[] = manifest
      ? manifest.routes.filter((r) => (r as { hasPage?: boolean }).hasPage !== false)
      : pageRoutesFrom(routeIndex?.entries() ?? []);
```

3. Lines 1026-1031 (Studio `getRoutes`): replace the two lines that import and call `scanRouteHandlers` with
```ts
            const pages = routes.map((r) => ({ path: r.path, filePath: r.filePath }));
            const apiHandlers = (routeIndex?.entries() ?? []).flatMap((entry) =>
              (
                Object.entries(entry.methods) as [
                  import("../../core/src/router/routes").HttpMethod,
                  string,
                ][]
              ).map(([method, filePath]) => ({ path: entry.path, method, filePath })),
            );
```

4. Immediately before `const server = Bun.serve<WsData>({` (line 1177) insert:
```ts
    const { devLoader, loadExport, manifestLoader, tableFromEntries } = await import("./route-table");
    // Every route module import goes through here: dev needs the compiler
    // plugin registered before the first .tsx import, and a built server can
    // reach modules only through the manifest.
    const devModules = devLoader(() => devGeneration);
    const loadRouteModule: import("./route-table").ModuleLoader = isDev
      ? async (file) => {
          await ensureSsrPlugin(pkgCoreDir, pkgCompilerDir, studioCfg.enabled);
          return devModules(file);
        }
      : manifestLoader(
          (manifest as unknown as { routes?: { modules?: { file: string; load: () => unknown }[] }[] })
            ?.routes ?? [],
        );
```

5. Lines 1324-1361 (dispatch): rename the local `handler` to `handlerFile` and load on demand. The block becomes:
```ts
            const method = req.method.toUpperCase();
            const entry = table.find((e) => matchRoutePattern(e.path, url.pathname) !== null);

            if (entry) {
              const params = matchRoutePattern(entry.path, url.pathname) ?? {};
              const handlerFile = entry.methods[method as keyof typeof entry.methods];
              const hasPage =
                entry.hasPage || routes.some((r) => matchRoutePattern(r.path, url.pathname) !== null);

              const requestType = getRequestType(req);
              const pageWins =
                method === "GET" && hasPage && (requestType === "html" || requestType === "nav");

              if (handlerFile !== undefined && !pageWins) {
                answer = async () => {
                  try {
                    const handler = await loadExport(loadRouteModule, handlerFile, method);
                    if (typeof handler !== "function") {
                      throw new Error(`${handlerFile} exports ${method}, but not as a function.`);
                    }
                    const query = Object.fromEntries(url.searchParams);
                    let body: unknown;
                    if (method !== "GET" && method !== "HEAD") {
                      body = await req.json().catch(() => undefined);
                    }
                    const result = await (
                      handler as import("../../core/src/router/routes").RouteHandler["handler"]
                    )({ request: req, params, query, body });
```
Keep the rest of that `answer` body (response building, Studio log, `routeFailed`) unchanged. In the 405 block below it (line 1377), change `if (handler === undefined && ...` to `if (handlerFile === undefined && ...`.

6. Lines 1451-1483 (`routeTableFor`): replace the function body with
```ts
        async function routeTableFor(): Promise<import("./route-table").RouteEntry[]> {
          if (routeIndex !== null) {
            const sockets = scanWebSockets(pagesDir).map((s) => ({ path: s.path, file: s.filePath }));
            return tableFromEntries(routeIndex.entries(), sockets).routes;
          }
          const loaded = manifest as unknown as import("./route-table").RouteManifest | null;
          if (loaded?.routes === undefined) return [];
          const { fromManifest } = await import("./route-table");
          return fromManifest(loaded).routes;
        }
```

7. Lines 2134-2136 (boot `routeEntries.push`): the client no longer reads `navigation` off the module, because the server already parsed it:
```ts
                routeEntries.push(
                  `{ path: "${r.path}", page: Route${i}.default${hasLayout ? ", layout: Layout" : ""}, serverNav: ${r.serverNav === true} }`,
                );
```

8. Line 2553 (watcher, inside `if (message.kind !== "css")`): replace `routes = scanPages(pagesDir);` with
```ts
            devGeneration += 1;
            routeIndex?.update(join(pagesDir, filename));
            try {
              routes = pageRoutesFrom(routeIndex?.entries() ?? []);
            } catch (e) {
              // Reported here and again by the request that meets the broken table.
              console.error(kleur.red(`[routes] ${e instanceof Error ? e.message : String(e)}`));
            }
```

9. Build, lines 2578 and 2588: replace the `scanPages` import and call with
```ts
    const { scanRoutes } = await import("../../core/src/router/scanner");
```
and
```ts
    const scannedRoutes = await scanRoutes(pagesDir);
    const routes = scannedRoutes
      .filter((entry) => entry.hasPage)
      .map((entry) => ({ path: entry.path, filePath: entry.filePath }));
```

10. Manifest emission, lines 2673-2690 (`manifestRouteEntries`): use the page file the table recorded and the new fields:
```ts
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
        (route.socketFile === undefined ? "" : `, socketFile: ${JSON.stringify(route.socketFile)}`) +
        (route.navigation === undefined ? "" : `, navigation: ${JSON.stringify(route.navigation)}`);
      return (
        `{ path: ${JSON.stringify(route.path)}, file: ${JSON.stringify(route.file)}, ` +
        `hasPage: ${route.hasPage}, hasLoader: ${route.hasLoader}${optional}, ` +
        `methods: ${JSON.stringify(route.methods)}, files: ${JSON.stringify(route.files)}, ` +
        `modules: [${modules}]${pageBits} }`
      );
    });
```

- [ ] **Step 13: Run the unit suites**

Run: `bun test packages/cli/tests/route-table.test.ts packages/cli/tests/studio-routes.test.ts packages/cli/tests/build.test.ts && bun test packages/ --timeout 20000`
Expected: PASS. A failure in a file this task did not touch that mentions `scanPages` means a caller was missed: `grep -rn "scanPages" packages apps tests` must print only comments.

- [ ] **Step 14: Run the e2e suites that exercise routing**

Run: `bunx playwright test && bunx playwright test --config apps/riffline/playwright.config.ts && bunx playwright test --config apps/starters/blog/playwright.config.ts && bunx playwright test --config apps/riffline/playwright.production.config.ts`
Expected: all pass, except the specs already marked `test.fail()` (they stay expected-fail). `apps/starters/blog/e2e/article-ssr.spec.ts` still expected-fail: Task 4 flips it.

- [ ] **Step 15: Mark the task, check, commit**

In `prds/prd-74-export-routes/prd.json` set task 1 `"passes": true`. Then:

```bash
bun run format && bun run check
git add packages/compiler/src/route-exports.ts packages/compiler/src/index.ts \
  packages/compiler/tests/route-exports.test.ts packages/core/src/router/scanner.ts \
  packages/core/src/router/segments.ts packages/core/src/middleware/rpc-chain.ts packages/core/src/middleware/scan.ts \
  packages/core/src/index.ts packages/core/tests/router/ packages/core/tests/exports/public-api.test.ts \
  packages/cli/src/route-table.ts packages/cli/tests/route-table.test.ts packages/cli/src/index.ts \
  prds/prd-74-export-routes/prd.json
git commit -F - <<'EOF'
feat(prd-74): build the route table by parsing exports

readRouteExports() reads a module's exports with oxc. The scanner becomes an
incremental RouteIndex that never imports a route module, and the CLI imports
a handler only when a request reaches it. Manifest version 2.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 2: `path` override, route map and typed params

`export const path` overrides a file's URL with conflict detection; `fast dev` and `fast build` generate a route map that types `Ctx<P>` and `LoaderArgs<P>` (FR2 and FR6). Maps to `prd.json` task 2.

**Files:**
- Create: `packages/core/src/router/match-path.ts`
- Create: `packages/core/src/router/route-types.ts`
- Create: `packages/cli/src/route-map.ts`
- Create: `packages/cli/tests/helpers/typecheck.ts`
- Modify: `packages/core/src/router/segments.ts` (`convertSegment`, moved there in Task 1)
- Modify: `packages/core/src/router/scanner.ts` (`RouteFileInfo`, `ScannedRouteEntry`, `readOne`, `mergeRouteFiles` from Task 1)
- Modify: `packages/core/src/middleware/resolve.ts:33` (a catch-all prefix segment is now `*name`)
- Modify: `packages/core/src/router/routes.ts:11-19` (`ExtractParams`), `:95-127` (`compileRoutePath`), `:154-179` (`matchRoute`)
- Modify: `packages/core/src/index.ts:1-6` (declare `RouteMap` and export the types after the header comment)
- Modify: `packages/core/src/server.ts:1-3` (declare `Locals`, export `Ctx`, `LoaderArgs`)
- Modify: `packages/cli/src/index.ts:346-364` (delete `matchRoutePattern`, use `matchPath` at its three call sites 1325, 1328, 1332), the handler call in the dispatch block (add `locals`), dev boot after the Task 1 route index, the watcher, and the build after route discovery (write the route map)
- Modify: `packages/cli/src/studio/routes.ts:51-59` (`paramNamesFromPath` reads `*name`)
- Modify (add `".fast/routes.d.ts"` to `include`): `apps/playground/tsconfig.json`, `apps/riffline/tsconfig.json`, `apps/website/tsconfig.json`, `apps/starters/blog/tsconfig.json`, `packages/create-fast/templates/base/tsconfig.json`; add `"include": ["**/*.ts", "**/*.tsx", ".fast/routes.d.ts"]` to `apps/blog/tsconfig.json` and `tests/e2e/fixture-app/tsconfig.json`; add `".fast/routes.d.ts"` to the `include` array the `fast new` scaffold writes at `packages/cli/src/index.ts:451`
- Modify: `docs/routing/export-based-routing.mdx:5-31` (API) and `:44-76` (How to use)
- Test (create): `packages/core/tests/router/match-path.test.ts`, `packages/core/tests/router/path-override.test.ts`, `packages/cli/tests/route-map.test.ts`
- Modify tests: `packages/core/tests/router/scanner.test.ts` (`[...slug]` becomes `*slug`), `packages/core/tests/router/scan-routes.test.ts:112` (`/docs/*` becomes `/docs/*slug`), `packages/core/tests/router/scan-static.test.ts` (Task 1 ordering test: `/docs/*` becomes `/docs/*slug`), `packages/core/tests/router/route-handlers.test.ts:43` (`/posts/*` becomes `/posts/*slug`)
- Modify: `prds/prd-74-export-routes/prd.json` (task 2 `passes`)

**Interfaces:**
- Consumes (Task 1): `createRouteIndex`, `RouteIndex.files()`, `RouteFileInfo`, `ScannedRouteEntry`, `RouteTableError`, `readRouteExports().literals`.
- Produces:
  - `packages/core/src/router/match-path.ts`: `export type RouteParams = Record<string, string | string[]>` and `export function matchPath(pattern: string, pathname: string): RouteParams | null`
  - `packages/core/src/router/scanner.ts`: `RouteFileInfo` and `ScannedRouteEntry` gain `id: string` (route map key: `/users/[id]`, or the override literal); `export function validatePathOverride(value: string, filePath: string): string`; `convertSegment("[...rest]")` returns `"*rest"`
  - `packages/core/src/router/route-types.ts`: `export type ParamsOf<P extends string>`, `export type RoutePath`, `export interface RouteContextBase { request: Request; query: Record<string, string>; locals: Locals }`, `export type Ctx<P extends RoutePath | undefined = undefined>`, `export type LoaderArgs<P extends RoutePath | undefined = undefined>`
  - `@fast/core`: `export interface RouteMap {}` plus the types above and `matchPath`; `@fast/core/server`: `export interface Locals {}`, `Ctx`, `LoaderArgs`
  - `packages/cli/src/route-map.ts`: `export function routeMapPath(projectRoot: string): string`, `export function renderRouteMap(files: RouteFileInfo[], outFile: string): string`, `export function writeRouteMap(projectRoot: string, files: RouteFileInfo[]): boolean`
  - `packages/cli/tests/helpers/typecheck.ts`: `export function fixtureDir(name: string): string`, `export function writeFixture(dir: string, files: Record<string, string>): void`, `export function typecheck(dir: string): { exitCode: number; output: string }`

- [ ] **Step 1: Write the failing matcher tests**

Create `packages/core/tests/router/match-path.test.ts`:

```ts
import { beforeEach, describe, expect, it } from "bun:test";

import { matchPath } from "../../src/router/match-path";
import { _routes, matchRoute, registerRoutes } from "../../src/router/routes";

const Page = (): Node => null as unknown as Node;

describe("matchPath() - params", () => {
  it("matches static and :param segments", () => {
    expect(matchPath("/users/:id", "/users/42")).toEqual({ id: "42" });
    expect(matchPath("/users/:id", "/posts/42")).toBeNull();
  });

  it("tolerates one trailing slash and rejects a double slash", () => {
    expect(matchPath("/users/:id", "/users/42/")).toEqual({ id: "42" });
    expect(matchPath("/", "//")).toBeNull();
  });

  it("returns catch-all segments as an array under their name", () => {
    expect(matchPath("/docs/*rest", "/docs/a/b")).toEqual({ rest: ["a", "b"] });
    expect(matchPath("/docs/*", "/docs/a")).toEqual({ slug: ["a"] });
  });

  it("needs at least one segment for a catch-all", () => {
    expect(matchPath("/docs/*rest", "/docs")).toBeNull();
  });

  // Review Focus 1: the server and the browser must agree on the decoded value.
  it("decodes percent-encoded params", () => {
    expect(matchPath("/u/:name", "/u/caf%C3%A9")).toEqual({ name: "café" });
    expect(matchPath("/f/*rest", "/f/a%20b/c")).toEqual({ rest: ["a b", "c"] });
  });

  it("treats a malformed escape as no match rather than throwing", () => {
    expect(matchPath("/u/:name", "/u/%E0%A4%A")).toBeNull();
  });
});

describe("matchRoute() - client matching agrees with matchPath", () => {
  beforeEach(() => {
    _routes.length = 0;
  });

  it("decodes params the way the server does", () => {
    registerRoutes([{ path: "/u/:name", page: Page }]);
    expect(matchRoute("/u/caf%C3%A9")?.params).toEqual({ name: "café" });
  });

  it("returns a named catch-all as an array even for one segment", () => {
    registerRoutes([{ path: "/docs/*rest", page: Page }]);
    expect(matchRoute("/docs/intro")?.params).toEqual({ rest: ["intro"] });
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `bun test packages/core/tests/router/match-path.test.ts`
Expected: FAIL with `Cannot find module '../../src/router/match-path'`.

- [ ] **Step 3: Implement `matchPath` and route it through the client matcher**

Create `packages/core/src/router/match-path.ts`:

```ts
export type RouteParams = Record<string, string | string[]>;

function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * Matches `/users/:id`, `/docs/*rest` and `/docs/*` against a pathname. The one
 * matcher both the server and the browser use, so a param decodes identically
 * on each side of hydration.
 */
export function matchPath(pattern: string, pathname: string): RouteParams | null {
  if (pathname.includes("//")) return null;
  const patternSegments = pattern.split("/").filter(Boolean);
  const pathSegments = pathname.split("/").filter(Boolean);
  const params: RouteParams = {};

  for (let i = 0; i < patternSegments.length; i++) {
    const segment = patternSegments[i];
    if (segment.startsWith("*")) {
      const rest = pathSegments.slice(i);
      // A catch-all needs a segment, as [...slug] does in a file name.
      if (rest.length === 0) return null;
      const decoded: string[] = [];
      for (const part of rest) {
        const value = decodeSegment(part);
        if (value === null) return null;
        decoded.push(value);
      }
      params[segment.slice(1) || "slug"] = decoded;
      return params;
    }
    const actual = pathSegments[i];
    if (actual === undefined) return null;
    if (segment.startsWith(":")) {
      const value = decodeSegment(actual);
      if (value === null) return null;
      params[segment.slice(1)] = value;
      continue;
    }
    if (segment !== actual) return null;
  }

  return pathSegments.length === patternSegments.length ? params : null;
}
```

In `packages/core/src/router/routes.ts`:
- add `import { matchPath } from "./match-path";` to the imports;
- replace `ExtractParams` (lines 11-19) with:
```ts
export type ExtractParams<T extends string> = string extends T
  ? Record<string, string | string[]>
  : T extends `${string}:${infer Param}/${infer Rest}`
    ? { [K in Param]: string } & ExtractParams<Rest>
    : T extends `${string}:${infer Param}`
      ? { [K in Param]: string }
      : T extends `${string}*${infer Name}`
        ? { [K in Name extends "" ? "slug" : Name]: string[] }
        : Record<string, never>;
```
- in `compileRoutePath` (lines 107-111) replace the wildcard replacement with:
```ts
  regexStr = regexStr.replace(/\*([A-Za-z0-9_]*)/g, (_, name: string) => {
    paramNames.push(name || "slug");
    return "(.+)";
  });
```
- replace the body of `matchRoute` (lines 154-179) with:
```ts
export function matchRoute(pathname: string): RouteMatchResult | null {
  for (const route of _routes) {
    const params = matchPath(route.path, pathname);
    if (params === null) continue;
    // oxlint-disable-next-line typescript/no-explicit-any -- cast to generic result
    return { route: route as any, params: params as any };
  }
  return null;
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `bun test packages/core/tests/router/match-path.test.ts packages/core/tests/router/routes.test.ts packages/core/tests/router/trailing-slash.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing override tests**

Create `packages/core/tests/router/path-override.test.ts`:

```ts
import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { scanRoutes } from "../../src/router/scanner";

const ROOT = join(process.cwd(), "temp-pages-path-override");
const PAGE = `export default function Page() { return null; }`;
let DIR = ROOT;
let caseId = 0;

function fixture(): void {
  DIR = join(ROOT, `case-${++caseId}`);
}

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

async function failure(): Promise<Error> {
  const error = await scanRoutes(DIR).then(
    () => null,
    (e: unknown) => e as Error,
  );
  if (error === null) throw new Error("expected scanRoutes to fail");
  return error;
}

afterEach(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe("export const path - override", () => {
  it("serves the file at the override instead of its file path", async () => {
    fixture();
    write("legacy-profile.tsx", `export const path = "/u/:id";\n${PAGE}`);
    const routes = await scanRoutes(DIR);
    expect(routes.map((r) => [r.path, r.id])).toEqual([["/u/:id", "/u/:id"]]);
  });

  it("keys a file-path route by its file-style id", async () => {
    fixture();
    write("users/[id].tsx", PAGE);
    write("docs/[...rest].tsx", PAGE);
    const routes = await scanRoutes(DIR);
    // Sorted by specificity: at the second segment :id outranks *rest.
    expect(routes.map((r) => [r.path, r.id])).toEqual([
      ["/users/:id", "/users/[id]"],
      ["/docs/*rest", "/docs/[...rest]"],
    ]);
  });

  it("rejects a path that is not a string literal, naming the file", async () => {
    fixture();
    write("dynamic.tsx", `const base = "/u";\nexport const path = base;\n${PAGE}`);
    const error = await failure();
    expect(error.message).toContain("dynamic.tsx");
    expect(error.message).toContain("string literal");
  });

  it.each([
    ["u/:id", "must start with /"],
    ["/u/", "must not end with /"],
    ["/u//x", "empty segment"],
    ["/files/*/x", "before the end"],
    ["/u/:", "invalid parameter name"],
    ["/u/:id/:id", "twice"],
    ["/u/[id]", "neither a plain segment"],
  ])("rejects %p", async (value, reason) => {
    fixture();
    write("bad.tsx", `export const path = ${JSON.stringify(value)};\n${PAGE}`);
    const error = await failure();
    expect(error.message).toContain("bad.tsx");
    expect(error.message).toContain(reason);
  });

  it("fails naming both files when an override collides with a file path", async () => {
    fixture();
    write("users/[id].tsx", PAGE);
    write("legacy.tsx", `export const path = "/users/:id";\n${PAGE}`);
    const error = await failure();
    expect(error.message).toContain(join("users", "[id].tsx"));
    expect(error.message).toContain("legacy.tsx");
  });

  it("fails when two files name one URL's params differently", async () => {
    fixture();
    write("users/[id].tsx", PAGE);
    write("api.ts", `export const path = "/users/:userId";\nexport const GET = () => 1;`);
    const error = await failure();
    expect(error.message).toContain("name its parameters differently");
  });

  it("merges disjoint capabilities across an override and a file path", async () => {
    fixture();
    write("users/[id].tsx", PAGE);
    write("api.ts", `export const path = "/users/:id";\nexport const GET = () => 1;`);
    const routes = await scanRoutes(DIR);
    expect(routes).toHaveLength(1);
    expect(routes[0]?.hasPage).toBe(true);
    expect(Object.keys(routes[0]?.methods ?? {})).toEqual(["GET"]);
  });
});
```

Update the existing expectations: in `packages/core/tests/router/scanner.test.ts` change `expect(convertSegment("[...slug]")).toBe("*");` to `expect(convertSegment("[...slug]")).toBe("*slug");`; in `packages/core/tests/router/route-handlers.test.ts:43` change `"/posts/*"` to `"/posts/*slug"`; in `packages/core/tests/router/scan-routes.test.ts:112` change `routeFor("/docs/*")` to `routeFor("/docs/*slug")`; in `packages/core/tests/router/scan-static.test.ts` change `paths.indexOf("/docs/*")` to `paths.indexOf("/docs/*slug")`.

- [ ] **Step 6: Run them to verify they fail**

Run: `bun test packages/core/tests/router/path-override.test.ts packages/core/tests/router/scanner.test.ts`
Expected: FAIL. The override file is served at `/legacy-profile`, `r.id` is `undefined`, and `convertSegment("[...slug]")` returns `"*"`.

- [ ] **Step 7: Implement the override in the scanner**

In `packages/core/src/router/scanner.ts` (and `segments.ts` for item 1):

1. In `packages/core/src/router/segments.ts`, in `convertSegment` replace the catch-all branch with:
```ts
  // The name rides along so a catch-all's params key matches the file: [...rest] gives params.rest.
  if (segment.startsWith("[...") && segment.endsWith("]")) {
    return `*${segment.slice(4, -1)}`;
  }
```

2. Add `id: string;` with the comment `/** Route map key: the file-style path (/users/[id]) or the path override. */` to both `RouteFileInfo` and `ScannedRouteEntry`.

3. Add above `createRouteIndex`:
```ts
const STATIC_SEGMENT = /^[A-Za-z0-9._~-]+$/;
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Checks an `export const path` value and returns it. Throws naming the file. */
export function validatePathOverride(value: string, filePath: string): string {
  function fail(reason: string): never {
    throw new RouteTableError(`${filePath} exports path = ${JSON.stringify(value)}, which ${reason}.`);
  }
  if (!value.startsWith("/")) fail("must start with /");
  if (value === "/") return value;
  if (value.endsWith("/")) fail("must not end with /");
  const segments = value.slice(1).split("/");
  const names = new Set<string>();
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (segment === "") fail("has an empty segment");
    if (!segment.startsWith(":") && !segment.startsWith("*")) {
      if (!STATIC_SEGMENT.test(segment)) {
        fail(`has ${segment}, which is neither a plain segment nor :name or *name`);
      }
      continue;
    }
    if (segment.startsWith("*") && i !== segments.length - 1) fail("has a * segment before the end");
    const name = segment === "*" ? "slug" : segment.slice(1);
    if (!PARAM_NAME.test(name)) fail(`has an invalid parameter name in ${segment}`);
    if (names.has(name)) fail(`names the parameter ${name} twice`);
    names.add(name);
  }
  return value;
}

function routeIdFor(dir: string, filePath: string): string {
  const parts = relative(dir, filePath).split(sep);
  const file = (parts.pop() ?? "").replace(/\.(tsx|ts|jsx|js)$/, "");
  if (convertSegment(file) !== "") parts.push(file);
  return `/${parts.join("/")}`;
}

/** Two patterns that match the same URLs share a shape, whatever their params are called. */
function shapeOf(routePath: string): string {
  return routePath.replace(/:[^/]+/g, ":").replace(/\*[^/]*$/, "*");
}
```

4. In `readOne`, replace the final `byFile.set(...)` call with:
```ts
    let routePath = `${prefix}${converted ? `/${converted}` : ""}` || "/";
    let id = routeIdFor(dir, filePath);
    if (exports.names.includes("path")) {
      const override = exports.literals.path;
      if (override === undefined) {
        broken.set(
          filePath,
          new RouteTableError(
            `${filePath} exports path, but not as a string literal. Fast reads it without ` +
              `running the file, so write it as export const path = "/u/:id".`,
          ),
        );
        return;
      }
      try {
        routePath = validatePathOverride(override, filePath);
      } catch (error) {
        broken.set(filePath, error as RouteTableError);
        return;
      }
      id = override;
    }
    byFile.set(filePath, { filePath, routePath, id, exports });
```

5. In `mergeRouteFiles`, key the map by shape and check names. Replace `const existing = byPath.get(info.routePath);` with:
```ts
    const shape = shapeOf(info.routePath);
    const existing = byPath.get(shape);
```
change `byPath.set(info.routePath, {` to `byPath.set(shape, {` and add `id: info.id,` to the new entry; directly after the `if (existing === undefined) { ... continue; }` block add:
```ts
    if (existing.path !== info.routePath) {
      throw new RouteTableError(
        `${existing.filePath} and ${info.filePath} both serve ${shape}, but name its parameters ` +
          `differently (${existing.path} and ${info.routePath}). Use the same names.`,
      );
    }
```
and inside `if (hasPage) { ... }` add `existing.id = info.id;`.

6. In `packages/core/src/middleware/resolve.ts` line 33 replace `if (segment === "*") return true;` with `if (segment?.startsWith("*") === true) return true;` (a middleware under `[...rest]/` now has the prefix `/docs/*rest`).

- [ ] **Step 8: Run them to verify they pass**

Run: `bun test packages/core/tests/router/ packages/core/tests/middleware/`
Expected: PASS.

- [ ] **Step 9: Write the failing route map tests**

Create `packages/cli/tests/helpers/typecheck.ts`:

```ts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..", "..");
const CORE_SRC = join(REPO, "packages", "core", "src");

/** A scratch project at the repo root, so @types/bun resolves from the root node_modules. */
export function fixtureDir(name: string): string {
  return join(REPO, `temp-${name}`);
}

export function writeFixture(dir: string, files: Record<string, string>): void {
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  const tsconfig = {
    compilerOptions: {
      target: "ESNext",
      module: "ESNext",
      moduleResolution: "bundler",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      jsx: "react-jsx",
      jsxImportSource: "@fast/core",
      types: ["bun"],
      paths: {
        "@fast/core": [join(CORE_SRC, "index.ts")],
        "@fast/core/*": [join(CORE_SRC, "*")],
      },
    },
    include: ["pages/**/*", "client/**/*", ".fast/routes.d.ts"],
  };
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));
}

export function typecheck(dir: string): { exitCode: number; output: string } {
  const result = Bun.spawnSync([join(REPO, "node_modules", ".bin", "tsc"), "-p", join(dir, "tsconfig.json")], {
    cwd: dir,
  });
  return { exitCode: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}` };
}
```

Create `packages/cli/tests/route-map.test.ts`:

```ts
import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { renderRouteMap, writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-74 FR6: Ctx<P> and LoaderArgs<P> accept only mapped paths and type params from them.

const TYPES = fixtureDir("route-map-types");
const OPEN = fixtureDir("route-map-open");

afterAll(() => {
  rmSync(TYPES, { recursive: true, force: true });
  rmSync(OPEN, { recursive: true, force: true });
});

describe("renderRouteMap() - generated declarations", () => {
  it("lists every route id, sorted, and imports socket types relative to the output", () => {
    const out = renderRouteMap(
      [
        { filePath: "/app/pages/users/[id].tsx", routePath: "/users/:id", id: "/users/[id]", exports: { names: ["default"], literals: {}, hasStarExport: false } },
        { filePath: "/app/pages/chat.tsx", routePath: "/chat", id: "/chat", exports: { names: ["socket"], literals: {}, hasStarExport: false } },
      ],
      "/app/.fast/routes.d.ts",
    );
    expect(out).toContain('declare module "@fast/core"');
    expect(out).toContain('"/chat": { socket: typeof import("../pages/chat").socket };');
    expect(out).toContain('"/users/[id]": { socket: never };');
    expect(out.indexOf('"/chat"')).toBeLessThan(out.indexOf('"/users/[id]"'));
  });
});

describe("route map types - Ctx and LoaderArgs", () => {
  it(
    "accepts mapped paths, types params from them, and rejects unknown paths",
    () => {
      writeFixture(TYPES, {
        "pages/users/[id].ts": `import type { Ctx } from "@fast/core";
export function GET({ params }: Ctx<"/users/[id]">): string {
  const id: string = params.id;
  return id;
}
`,
        "pages/files/[...rest].ts": `import type { Ctx } from "@fast/core";
export function GET({ params }: Ctx<"/files/[...rest]">): string[] {
  const rest: string[] = params.rest;
  return rest;
}
`,
        "pages/legacy.ts": `import type { LoaderArgs } from "@fast/core";
export const path = "/u/:handle";
export async function loader({ params }: LoaderArgs<"/u/:handle">): Promise<string> {
  return params.handle;
}
export default function Legacy(): null {
  return null;
}
`,
        "pages/plain.ts": `import type { Ctx } from "@fast/core";
export async function GET(): Promise<{ ok: boolean }> {
  return { ok: true };
}
export function POST(ctx: Ctx): unknown {
  return ctx.params;
}
`,
        "pages/wrong.ts": `import type { Ctx } from "@fast/core";
// @ts-expect-error "/nope" is not a route in the map
export function GET(ctx: Ctx<"/nope">): unknown {
  return ctx;
}
export function POST({ params }: Ctx<"/users/[id]">): number {
  // @ts-expect-error params.id is a string
  return params.id;
}
`,
      });
      writeRouteMap(TYPES, createRouteIndex(join(TYPES, "pages")).files());
      const result = typecheck(TYPES);
      expect(result.output).toBe("");
      expect(result.exitCode).toBe(0);
    },
    60_000,
  );

  it(
    "accepts any path while no route map has been generated",
    () => {
      writeFixture(OPEN, {
        "pages/any.ts": `import type { Ctx } from "@fast/core";
export function GET({ params }: Ctx<"/whatever/[id]">): string {
  return params.id;
}
`,
      });
      const result = typecheck(OPEN);
      expect(result.output).toBe("");
      expect(result.exitCode).toBe(0);
    },
    60_000,
  );
});
```

- [ ] **Step 10: Run them to verify they fail**

Run: `bun test packages/cli/tests/route-map.test.ts`
Expected: FAIL with `Cannot find module '../src/route-map'`.

- [ ] **Step 11: Implement the types and the generator**

Create `packages/core/src/router/route-types.ts`:

```ts
import type { RouteMap } from "../index";
import type { Locals } from "../server";

type SegmentParams<S extends string> = S extends `[...${infer Name}]`
  ? Record<Name, string[]>
  : S extends `[${infer Name}]`
    ? Record<Name, string>
    : S extends `:${infer Name}`
      ? Record<Name, string>
      : S extends `*${infer Name}`
        ? Record<Name extends "" ? "slug" : Name, string[]>
        : unknown;

type CollectParams<P extends string> = P extends `${infer Head}/${infer Tail}`
  ? SegmentParams<Head> & CollectParams<Tail>
  : SegmentParams<P>;

type Flatten<T> = { [K in keyof T]: T[K] };

/** Params typed from a route id: `[id]` and `:id` are strings, `[...rest]` and `*rest` arrays. */
export type ParamsOf<P extends string> = string extends P
  ? Record<string, string | string[]>
  : unknown extends CollectParams<P>
    ? Record<string, never>
    : Flatten<CollectParams<P>>;

/** Mapped route ids once `.fast/routes.d.ts` exists; any string before that. */
export type RoutePath = [keyof RouteMap] extends [never] ? string : Extract<keyof RouteMap, string>;

type ParamsFor<P> = P extends string ? ParamsOf<P> : Record<string, string | string[]>;

export interface RouteContextBase {
  request: Request;
  query: Record<string, string>;
  locals: Locals;
}

/** A method handler's context. `Ctx` alone works without a path (PRD-70 principle 8). */
export type Ctx<P extends RoutePath | undefined = undefined> = RouteContextBase & {
  params: ParamsFor<P>;
  // oxlint-disable-next-line typescript/no-explicit-any -- schema-typed in PRD-70; unchanged here
  body?: any;
};

export type LoaderArgs<P extends RoutePath | undefined = undefined> = RouteContextBase & {
  params: ParamsFor<P>;
};
```

In `packages/core/src/index.ts`, after the header comment (line 6) add:

```ts
/**
 * Every route the app serves, keyed by its file-style path (`/users/[id]`) or
 * its `path` override. `fast dev` and `fast build` augment it from
 * `.fast/routes.d.ts`; while it is empty, any path string is accepted.
 */
export interface RouteMap {}

export type { Ctx, LoaderArgs, ParamsOf, RoutePath } from "./router/route-types";
export { matchPath, type RouteParams } from "./router/match-path";
```

In `packages/core/src/server.ts`, after line 1 add:

```ts
/**
 * Request-scoped values middleware hands to handlers and loaders. Empty until an
 * app (or PRD-70) extends it with interface merging.
 */
export interface Locals {}

export type { Ctx, LoaderArgs } from "./router/route-types";
```

Create `packages/cli/src/route-map.ts`:

```ts
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import type { RouteFileInfo } from "../../core/src/router/scanner";

export function routeMapPath(projectRoot: string): string {
  return join(projectRoot, ".fast", "routes.d.ts");
}

function importSpecifier(fromFile: string, target: string): string {
  const rel = relative(dirname(fromFile), target)
    .split(sep)
    .join("/")
    .replace(/\.(tsx|ts|jsx|js)$/, "");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

/** The declaration file that types Ctx<P>, LoaderArgs<P> and socket(P). */
export function renderRouteMap(files: RouteFileInfo[], outFile: string): string {
  const sockets = new Map<string, string | undefined>();
  for (const file of files) {
    const own = file.exports.names.includes("socket") ? importSpecifier(outFile, file.filePath) : undefined;
    sockets.set(file.id, sockets.get(file.id) ?? own);
  }
  const lines = [...sockets.keys()].sort().map((id) => {
    const from = sockets.get(id);
    const socket = from === undefined ? "never" : `typeof import(${JSON.stringify(from)}).socket`;
    return `    ${JSON.stringify(id)}: { socket: ${socket} };`;
  });
  return [
    "// Generated by fast dev and fast build from pages/. Do not edit.",
    "export {};",
    "",
    'declare module "@fast/core" {',
    "  interface RouteMap {",
    ...lines,
    "  }",
    "}",
    "",
  ].join("\n");
}

/** Writes the map only when it changed, so an unrelated edit does not churn the type checker. */
export function writeRouteMap(projectRoot: string, files: RouteFileInfo[]): boolean {
  const outFile = routeMapPath(projectRoot);
  const next = renderRouteMap(files, outFile);
  let previous: string | null;
  try {
    previous = readFileSync(outFile, "utf8");
  } catch {
    previous = null;
  }
  if (Object.is(previous, next)) return false;
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, next);
  return true;
}
```

Wire it into `packages/cli/src/index.ts`:
- Delete `matchRoutePattern` and its comment (lines 346-364); add `import { matchPath } from "../../core/src/router/match-path";` to the imports; replace the three `matchRoutePattern(` calls with `matchPath(`.
- In the dispatch `answer`, change `({ request: req, params, query, body })` to `({ request: req, params, query, body, locals: {} })`.
- After the Task 1 boot validation (`routeIndex.entries()` inside `try`), add `writeRouteMap(projectPath, routeIndex.files());` inside the same `if (routeIndex !== null)` block, with `const { writeRouteMap } = await import("./route-map");` before it.
- In the watcher, after `routeIndex?.update(join(pagesDir, filename));` add `if (routeIndex !== null) writeRouteMap(projectPath, routeIndex.files());`.
- In `build`, after the Task 1 `scanRoutes(pagesDir)` call add:
```ts
    const { createRouteIndex } = await import("../../core/src/router/scanner");
    const { writeRouteMap } = await import("./route-map");
    writeRouteMap(projectPath, createRouteIndex(pagesDir).files());
```
- In the `fast new` scaffold (line 451) change `include: ["pages/**/*.tsx", "pages/**/*.ts"],` to `include: ["pages/**/*.tsx", "pages/**/*.ts", ".fast/routes.d.ts"],`.

In `packages/cli/src/studio/routes.ts` line 57 replace `else if (segment === "*") names.push("slug");` with `else if (segment.startsWith("*")) names.push(segment.slice(1) || "slug");` and update the doc comment on line 52 to "a trailing `*name` catch-all gives name, a bare `*` gives slug".

Update the tsconfig files listed under **Files** exactly as described there.

- [ ] **Step 12: Run them to verify they pass**

Run: `bun test packages/cli/tests/route-map.test.ts packages/cli/tests/studio-routes.test.ts packages/core/tests/router/`
Expected: PASS. If `tsc` prints `Cannot augment module '@fast/core'`, the `RouteMap` interface is not declared directly in `packages/core/src/index.ts`; it must be, not re-exported.

- [ ] **Step 13: Document the override and typed params**

In `docs/routing/export-based-routing.mdx`, append to the `## API` code block that starts at line 7:

```ts
export const path = "/u/:id";      // optional: serve this file at another URL

import type { Ctx, LoaderArgs } from "@fast/core";
export async function GET({ params }: Ctx<"/users/[id]">) {}   // params.id: string
```

and add after the `405` sentence (line 31):

```md
`export const path` must be a string literal starting with `/`, built from plain segments, `:name` params and one trailing `*name` catch-all. Two files that resolve to the same URL may split capabilities (one the page, one the `GET`), but two pages, two handlers for one method, or two spellings of the same params fail at startup naming both files.

`fast dev` and `fast build` write `.fast/routes.d.ts`, a route map keyed by file path (`/users/[id]`) or by the `path` override. `Ctx<"...">` and `LoaderArgs<"...">` accept only keys in that map, and type `params` from it: `[id]` and `:id` are strings, `[...rest]` and `*rest` are `string[]`. Plain `Ctx`, or no annotation at all, keeps working.
```

Append to `## How to use` (after line 76):

````md
Give an old URL to a file without moving it:

```tsx
// pages/legacy-profile.tsx serves /u/:id
export const path = "/u/:id";

export async function GET({ params }: Ctx<"/u/:id">) {
  return findUser(params.id);
}
```
````

- [ ] **Step 14: Run the suites**

Run: `bun test packages/ --timeout 20000 && bunx playwright test && bunx playwright test --config apps/riffline/playwright.config.ts`
Expected: PASS (expected-fail specs unchanged).

- [ ] **Step 15: Mark the task, check, commit**

Set task 2 `"passes": true` in `prds/prd-74-export-routes/prd.json`, then:

```bash
bun run format && bun run check
git add packages/core/src/router/ packages/core/src/middleware/resolve.ts packages/core/src/index.ts packages/core/src/server.ts \
  packages/core/tests/router/ packages/cli/src/route-map.ts packages/cli/src/index.ts \
  packages/cli/src/studio/routes.ts packages/cli/tests/route-map.test.ts packages/cli/tests/helpers/ \
  apps/blog/tsconfig.json apps/playground/tsconfig.json apps/riffline/tsconfig.json \
  apps/website/tsconfig.json apps/starters/blog/tsconfig.json \
  packages/create-fast/templates/base/tsconfig.json tests/e2e/fixture-app/tsconfig.json \
  docs/routing/export-based-routing.mdx prds/prd-74-export-routes/prd.json
git commit -F - <<'EOF'
feat(prd-74): path override and a generated route map

export const path overrides a file's URL, validated as a literal with
conflicts naming both files. fast dev and fast build write .fast/routes.d.ts,
which types Ctx<P> and LoaderArgs<P> and rejects unknown paths. One matcher,
matchPath, decodes params identically on server and client.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 3: `socket` export replaces `ws.ts`, with an upgrade hook

A route file may export `socket = defineSocket({ receive, send, upgrade, open, message, close })` beside its page and methods; `publish(topic, data)` works from any server code; the browser gets a reactive `socket(path)`. The `ws.ts` scanner is deleted and riffline's and the website's sockets migrate (FR3). Maps to `prd.json` task 3.

Line numbers in `packages/cli/src/index.ts` below are as of commit `65fa28c` (before Task 1). Tasks 1 and 2 shift them; find each block by the quoted anchor text.

**Files:**
- Create: `packages/core/src/socket/standard-schema.ts`, `packages/core/src/socket/define.ts`, `packages/core/src/socket/publish.ts`, `packages/core/src/socket/client.ts`, `packages/core/src/server/http-error.ts`
- Modify: `packages/core/src/index.ts` (exports), `packages/core/src/client.ts:23-24` (export `socket` beside `channel`), `packages/core/src/server.ts` (exports)
- Modify: `packages/compiler/src/index.ts:1225` (`SERVER_EXPORT_NAMES` gains `socket`), test `packages/compiler/tests/strip-server-exports.test.ts`
- Create: `packages/cli/src/socket-runtime.ts`
- Modify: `packages/cli/src/ws-augment.ts:1-67` (delete `WsHelpers`, `AugmentedWs`, `augmentWs`; keep `WsPhase`, `safeInvoke`, `defaultOnError`), `packages/cli/tests/ws-augment.test.ts:3,51-115` (drop the `augmentWs` import and describe)
- Modify: `packages/core/src/router/scanner.ts` (delete `WebSocketRoute` lines 22-25 and `scanWebSockets` lines 152-190; `readOne` stops skipping `ws.ts`/`ws.js`)
- Modify: `packages/core/src/adapters/elysia.ts:6` (declare `WebSocketRoute` locally instead of importing it)
- Delete: `packages/core/tests/router/ws-paths.test.ts`
- Modify: `packages/cli/src/route-table.ts` (remove `SocketEntry`, `RouteTable.sockets`, `RouteManifest.sockets`, the websocket branch of `missingFromManifest`; `tableFromEntries(entries)` takes one argument; `fromScan` stops calling `scanWebSockets`), `packages/cli/tests/route-table.test.ts` (socket cases rewritten below)
- Modify: `packages/cli/src/index.ts`: scanner import (line 652); delete `wsRoutes`, `socketLoaders` (anchor `// Sockets come from the same place routes do.`, lines 698-735); replace the `isUserWS` arm of `WsData`, `SocketModule` and `loadSocketHandler` (lines 740-780); Studio `collectRoutes` input (line 1071); the upgrade block (anchor `// Check if it's a scanned WebSocket route.`, lines 1192-1210); `routeTableFor` (Task 1 version); the `websocket:` handlers (lines 2364-2466); delete `augmentWs` (lines 2468-2478); install the publisher after `Bun.serve` (before line 2480); build manifest `sockets` (lines 2692-2696 and 2724-2726)
- Migrate: `apps/riffline/pages/live/ws.ts` becomes `apps/riffline/pages/live.ts`; `apps/riffline/pages/_layout.tsx:1-3,47-55`; `apps/website/pages/ws/ws.ts` merges into `apps/website/pages/ws/page.tsx` (delete `ws.ts`)
- Create e2e: `tests/e2e/fixture-app/pages/chat.tsx`, `tests/e2e/fixture-app/pages/guarded/_middleware.ts`, `tests/e2e/fixture-app/pages/guarded/live.ts`, `tests/e2e/socket.spec.ts`, `playwright.start.config.ts`
- Modify: `package.json` scripts (`test:e2e:start`, appended to `test:e2e`)
- Test (create): `packages/core/tests/socket/standard-schema.test.ts`, `packages/core/tests/socket/publish.test.ts`, `packages/core/tests/socket/client.test.ts`, `packages/core/tests/server/http-error.test.ts`, `packages/cli/tests/socket-runtime.test.ts`, `packages/cli/tests/socket-types.test.ts`
- Modify: `docs/realtime/realtime.mdx:1-3,56-62,77-124,129`
- Modify: `prds/prd-74-export-routes/prd.json` (task 3 `passes`)

**Interfaces:**
- Consumes: Task 1 `ScannedRouteEntry.socketFile`, `RouteEntry.socketFile`, `loadRouteModule`, `routeTableFor`; Task 2 `matchPath`, `RouteParams`, `ParamsOf`, `RouteMap`, `Locals`, `renderRouteMap` (already emits `typeof import(...).socket`), `fixtureDir`/`writeFixture`/`typecheck`.
- Produces:
  - `standard-schema.ts`: `export interface StandardIssue`, `export type StandardResult<Output>`, `export interface StandardSchemaV1<Input = unknown, Output = Input>`, `export async function validateStandard<Output>(schema: StandardSchemaV1<unknown, Output>, value: unknown): Promise<{ ok: true; value: Output } | { ok: false; issues: string[] }>`
  - `define.ts`: `export interface UpgradeContext { request: Request; params: RouteParams; query: Record<string, string>; locals: Locals }`, `export interface ServerSocket<Out, Data>`, `export interface SocketDefinition<In = unknown, Out = unknown, Data = undefined>`, `export function defineSocket<In = unknown, Out = unknown, Data = undefined>(definition: SocketDefinition<In, Out, Data>): SocketDefinition<In, Out, Data>`
  - `publish.ts`: `export function publish(topic: string, message: unknown): boolean`, `export function _setPublisher(next: ((topic: string, frame: string) => void) | null): void`
  - `client.ts`: `export type SocketStatus = "connecting" | "open" | "closed"`, `export type SocketPath`, `export interface SocketOptions<P extends string = string>`, `export interface SocketClient<Send, Receive>`, `export function socketUrl(path: string, params?: Record<string, string | string[]>, query?: Record<string, string>): string`, `export function socket<P extends SocketPath>(path: P, options?: SocketOptions<P>): SocketClient<ClientSend<P>, ClientReceive<P>>`
  - `http-error.ts`: `export interface HttpError extends Error { readonly status: number }`, `export function error(status: number, message?: string): HttpError`, `export function isHttpError(value: unknown): value is HttpError`
  - `@fast/core` exports `defineSocket`, `error`, `isHttpError`, `publish`, `socket`, `socketUrl` and the types above; `@fast/core/client` exports `socket`; `@fast/core/server` exports `defineSocket`, `error`, `isHttpError`, `publish`
  - `packages/cli/src/socket-runtime.ts`: `export interface UserSocketData`, `export function readSocketDefinition(module: Record<string, unknown>, file: string): AnySocket`, `export async function runUpgrade(definition: AnySocket, ctx: UpgradeContext, onError: (error: unknown) => void): Promise<UpgradeOutcome>`, `export async function decodeIncoming(definition: AnySocket, raw: string | Buffer): Promise<IncomingOutcome>`, `export function encodeOutgoing(definition: AnySocket, message: unknown): string`, `export function createServerSocket(raw: ServerWebSocket<UserSocketData>, publishFrame: (topic: string, frame: string) => void, definition: AnySocket): ServerSocket<unknown, unknown>`

- [ ] **Step 1: Write the failing core tests**

Create `packages/core/tests/socket/standard-schema.test.ts`:

```ts
import { describe, expect, it } from "bun:test";

import { type StandardSchemaV1, validateStandard } from "../../src/socket/standard-schema";

const text: StandardSchemaV1<{ text: string }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate(value) {
      const candidate = (value as { text?: unknown } | null)?.text;
      return typeof candidate === "string"
        ? { value: { text: candidate } }
        : { issues: [{ message: "text must be a string" }] };
    },
  },
};

const slow: StandardSchemaV1<number> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: async (value) =>
      typeof value === "number" ? { value } : { issues: [{ message: "not a number" }] },
  },
};

describe("validateStandard() - Standard Schema", () => {
  it("returns the schema's output for a valid value", async () => {
    expect(await validateStandard(text, { text: "hi" })).toEqual({ ok: true, value: { text: "hi" } });
  });

  it("returns issue messages for an invalid value", async () => {
    expect(await validateStandard(text, { text: 1 })).toEqual({
      ok: false,
      issues: ["text must be a string"],
    });
  });

  it("awaits an async validator", async () => {
    expect(await validateStandard(slow, 3)).toEqual({ ok: true, value: 3 });
    expect(await validateStandard(slow, "3")).toEqual({ ok: false, issues: ["not a number"] });
  });
});
```

Create `packages/core/tests/server/http-error.test.ts`:

```ts
import { describe, expect, it } from "bun:test";

import { error, isHttpError } from "../../src/server/http-error";

describe("error() - throwable HTTP failures", () => {
  it("carries the status and a default message", () => {
    const failure = error(401);
    expect(failure.status).toBe(401);
    expect(failure.message).toBe("Unauthorized");
    expect(failure).toBeInstanceOf(Error);
  });

  it("keeps a given message", () => {
    expect(error(403, "Members only").message).toBe("Members only");
  });

  it("is recognised by isHttpError and a plain Error is not", () => {
    expect(isHttpError(error(404))).toBe(true);
    expect(isHttpError(new Error("x"))).toBe(false);
    expect(isHttpError({ status: 404 })).toBe(false);
  });
});
```

Create `packages/core/tests/socket/publish.test.ts`:

```ts
import { afterEach, describe, expect, it } from "bun:test";

import { _setPublisher, publish } from "../../src/socket/publish";

afterEach(() => _setPublisher(null));

describe("publish() - server-wide topics", () => {
  it("returns false when no server is listening", () => {
    expect(publish("room", { a: 1 })).toBe(false);
  });

  it("sends a JSON frame through the installed publisher", () => {
    const sent: [string, string][] = [];
    _setPublisher((topic, frame) => sent.push([topic, frame]));
    expect(publish("room", { a: 1 })).toBe(true);
    expect(sent).toEqual([["room", '{"a":1}']]);
  });
});
```

Create `packages/core/tests/socket/client.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { socket, socketUrl } from "../../src/socket/client";

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  url: string;
  readyState = 0;
  sent: string[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close"));
  }

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  simulateMessage(data: string): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  simulateDrop(): void {
    this.readyState = 3;
    this.onclose?.(new CloseEvent("close", { code: 1006 }));
  }
}

function latest(): MockWebSocket {
  return MockWebSocket.instances[MockWebSocket.instances.length - 1];
}

describe("socket() - reactive browser client", () => {
  beforeEach(() => {
    _setSSR(false);
    MockWebSocket.instances = [];
    (globalThis as unknown as Record<string, unknown>).WebSocket = MockWebSocket;
  });
  afterEach(() => _setSSR(true));

  it("moves status from connecting to open", () => {
    const live = socket("/chat");
    expect(live.status.value).toBe("connecting");
    latest().simulateOpen();
    expect(live.status.value).toBe("open");
    live.close();
  });

  it("parses each frame into last", () => {
    const live = socket("/chat");
    latest().simulateOpen();
    latest().simulateMessage('{"from":"a","text":"hi"}');
    expect(live.last.value).toEqual({ from: "a", text: "hi" });
    live.close();
  });

  it("queues sends until open, then flushes them as JSON", () => {
    const live = socket("/chat");
    live.send({ text: "early" });
    expect(latest().sent).toEqual([]);
    latest().simulateOpen();
    expect(latest().sent).toEqual(['{"text":"early"}']);
    live.close();
  });

  it("reconnects after a drop", async () => {
    const live = socket("/chat", { reconnect: { initialDelay: 1, jitter: false } });
    latest().simulateOpen();
    latest().simulateDrop();
    expect(live.status.value).toBe("connecting");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(MockWebSocket.instances).toHaveLength(2);
    live.close();
  });

  it("gives up as closed after maxAttempts", () => {
    const live = socket("/chat", { reconnect: { maxAttempts: 0 } });
    latest().simulateDrop();
    expect(live.status.value).toBe("closed");
  });

  it("stops reconnecting after close()", async () => {
    const live = socket("/chat", { reconnect: { initialDelay: 1, jitter: false } });
    live.close();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(live.status.value).toBe("closed");
  });

  it("SSR mode - opens no connection", () => {
    _setSSR(true);
    const live = socket("/chat");
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(live.status.value).toBe("connecting");
    _setSSR(false);
  });
});

describe("socketUrl() - route ids to URLs", () => {
  it("fills [param], :param and catch-all segments, then the query", () => {
    expect(socketUrl("/rooms/[id]", { id: "a b" })).toBe("/rooms/a%20b");
    expect(socketUrl("/u/:handle", { handle: "x" }, { token: "ok" })).toBe("/u/x?token=ok");
    expect(socketUrl("/files/[...rest]", { rest: ["a", "b"] })).toBe("/files/a/b");
  });

  it("throws naming a missing param", () => {
    expect(() => socketUrl("/rooms/[id]")).toThrow(/params\.id/);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test packages/core/tests/socket/ packages/core/tests/server/http-error.test.ts`
Expected: FAIL with `Cannot find module '../../src/socket/standard-schema'` (and the same for the other new modules).

- [ ] **Step 3: Implement the core socket modules**

Create `packages/core/src/socket/standard-schema.ts`:

```ts
// The Standard Schema interface (https://standardschema.dev), declared locally so
// any conforming library (Zod, Valibot, ArkType) works without a dependency.

export interface StandardIssue {
  readonly message: string;
  readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

export type StandardResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<StandardIssue> };

export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => StandardResult<Output> | Promise<StandardResult<Output>>;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
  };
}

export async function validateStandard<Output>(
  schema: StandardSchemaV1<unknown, Output>,
  value: unknown,
): Promise<{ ok: true; value: Output } | { ok: false; issues: string[] }> {
  const result = await schema["~standard"].validate(value);
  if (result.issues !== undefined) {
    return { ok: false, issues: result.issues.map((issue) => issue.message) };
  }
  return { ok: true, value: result.value };
}
```

Create `packages/core/src/server/http-error.ts`:

```ts
export interface HttpError extends Error {
  readonly status: number;
}

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
};

/** `throw error(401)` anywhere in the request path to answer with that status. */
export function error(status: number, message?: string): HttpError {
  const failure = new Error(message ?? STATUS_TEXT[status] ?? `HTTP ${status}`);
  failure.name = "HttpError";
  return Object.assign(failure, { status });
}

export function isHttpError(value: unknown): value is HttpError {
  return (
    value instanceof Error &&
    Object.is(value.name, "HttpError") &&
    typeof (value as { status?: unknown }).status === "number"
  );
}
```

Create `packages/core/src/socket/define.ts`:

```ts
import type { RouteParams } from "../router/match-path";
import type { Locals } from "../server";
import type { StandardSchemaV1 } from "./standard-schema";

export interface UpgradeContext {
  request: Request;
  params: RouteParams;
  query: Record<string, string>;
  locals: Locals;
}

/** The socket a handler receives. Messages are JSON on the wire. */
export interface ServerSocket<Out, Data> {
  /** Whatever `upgrade` returned for this connection. */
  readonly data: Data;
  send(message: Out): void;
  join(topic: string): void;
  leave(topic: string): void;
  /** Everyone in the topic except this socket. */
  broadcast(topic: string, message: Out): void;
  /** Everyone in the topic, this socket included. */
  broadcastAll(topic: string, message: Out): void;
  close(code?: number, reason?: string): void;
}

export interface SocketDefinition<In = unknown, Out = unknown, Data = undefined> {
  /** Validates client to server messages; a failure is answered and never reaches `message`. */
  receive?: StandardSchemaV1<unknown, In>;
  /** Checks server to client messages before they are sent. Must validate synchronously. */
  send?: StandardSchemaV1<Out, unknown>;
  /** Runs before the upgrade. Throw `error(401)` to refuse; the return value becomes `ws.data`. */
  upgrade?: (ctx: UpgradeContext) => Data | Promise<Data>;
  open?: (ws: ServerSocket<Out, Data>) => void | Promise<void>;
  message?: (ws: ServerSocket<Out, Data>, message: In) => void | Promise<void>;
  close?: (ws: ServerSocket<Out, Data>, code: number, reason: string) => void | Promise<void>;
  /** Type-only: lets `socket(path)` in the browser read both message types from `typeof socket`. */
  readonly "~types"?: { readonly receive: In; readonly send: Out };
}

export function defineSocket<In = unknown, Out = unknown, Data = undefined>(
  definition: SocketDefinition<In, Out, Data>,
): SocketDefinition<In, Out, Data> {
  return definition;
}
```

Create `packages/core/src/socket/publish.ts`:

```ts
type Publisher = (topic: string, frame: string) => void;

let publisher: Publisher | null = null;

/** Installed by the server once it listens. */
export function _setPublisher(next: Publisher | null): void {
  publisher = next;
}

/**
 * Sends `message` as JSON to every socket joined to `topic`, from any handler,
 * loader or rpc, with no socket in hand. False when no server is listening
 * (tests, builds, the browser).
 */
export function publish(topic: string, message: unknown): boolean {
  if (publisher === null) return false;
  publisher(topic, JSON.stringify(message));
  return true;
}
```

Create `packages/core/src/socket/client.ts`:

```ts
import type { RouteMap } from "../index";
import { _resolveChannelUrl } from "../reactivity/channel";
import { isSSR } from "../reactivity/env";
import { calcDelay, type ReconnectOptions } from "../reactivity/live";
import { state } from "../reactivity/state";
import type { ParamsOf } from "../router/route-types";

export type SocketStatus = "connecting" | "open" | "closed";

type SocketOf<P> = P extends keyof RouteMap
  ? RouteMap[P] extends { socket: infer S }
    ? S
    : never
  : unknown;

type Untyped = { receive: unknown; send: unknown };

type MessageTypes<S> = [S] extends [never]
  ? Untyped
  : S extends { readonly "~types"?: infer T }
    ? NonNullable<T> extends { receive: infer R; send: infer W }
      ? { receive: R; send: W }
      : Untyped
    : Untyped;

/** What the browser sends is what the server receives, and the reverse. */
type ClientSend<P> = MessageTypes<SocketOf<P>>["receive"];
type ClientReceive<P> = MessageTypes<SocketOf<P>>["send"];

/** Route ids that export a socket, once the route map exists; any string before that. */
export type SocketPath = [keyof RouteMap] extends [never]
  ? string
  : Extract<
      {
        [K in keyof RouteMap]: RouteMap[K] extends { socket: infer S }
          ? [S] extends [never]
            ? never
            : K
          : never;
      }[keyof RouteMap],
      string
    >;

export interface SocketOptions<P extends string = string> {
  params?: ParamsOf<P>;
  query?: Record<string, string>;
  reconnect?: Partial<ReconnectOptions>;
}

export interface SocketClient<Send, Receive> {
  readonly status: ReturnType<typeof state<SocketStatus>>;
  /** The most recent message, parsed from JSON. */
  readonly last: ReturnType<typeof state<Receive | undefined>>;
  send(message: Send): void;
  close(): void;
}

const DEFAULT_RECONNECT: ReconnectOptions = {
  maxAttempts: 10,
  initialDelay: 500,
  maxDelay: 30000,
  jitter: true,
};

const QUEUE_LIMIT = 100;

function paramSegment(segment: string): { name: string; rest: boolean } | null {
  if (segment.startsWith("[...") && segment.endsWith("]")) {
    return { name: segment.slice(4, -1), rest: true };
  }
  if (segment.startsWith("[") && segment.endsWith("]")) return { name: segment.slice(1, -1), rest: false };
  if (segment.startsWith(":")) return { name: segment.slice(1), rest: false };
  if (segment.startsWith("*")) return { name: segment.slice(1) || "slug", rest: true };
  return null;
}

/** Turns a route id (`/rooms/[id]` or `/rooms/:id`) and its params into a URL path. */
export function socketUrl(
  path: string,
  params: Record<string, string | string[]> = {},
  query: Record<string, string> = {},
): string {
  const segments = path
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      const param = paramSegment(segment);
      if (param === null) return segment;
      const value = params[param.name];
      if (value === undefined) throw new Error(`socket("${path}") needs params.${param.name}.`);
      const parts = Array.isArray(value) ? value : [value];
      return param.rest ? parts.map(encodeURIComponent).join("/") : encodeURIComponent(parts.join("/"));
    });
  const search = new URLSearchParams(query).toString();
  return `/${segments.join("/")}${search === "" ? "" : `?${search}`}`;
}

export function socket<P extends SocketPath>(
  path: P,
  options: SocketOptions<P> = {},
): SocketClient<ClientSend<P>, ClientReceive<P>> {
  const reconnect: ReconnectOptions = { ...DEFAULT_RECONNECT, ...options.reconnect };
  const target = socketUrl(path, options.params as Record<string, string | string[]> | undefined, options.query);
  const status = state<SocketStatus>("connecting");
  const last = state<ClientReceive<P> | undefined>(undefined);
  const queue: string[] = [];
  let ws: WebSocket | null = null;
  let attempt = 0;
  let closedByUser = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function retry(): void {
    if (attempt >= reconnect.maxAttempts) {
      status.value = "closed";
      return;
    }
    status.value = "connecting";
    const delay = calcDelay(attempt, reconnect);
    attempt += 1;
    timer = setTimeout(() => {
      timer = null;
      if (!closedByUser) connect();
    }, delay);
  }

  function connect(): void {
    // No socket while rendering on the server; the browser opens it after hydration.
    if (isSSR) return;
    const WS = (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket;
    const next = new WS(_resolveChannelUrl(target, (globalThis as { location?: Location }).location));
    ws = next;
    next.onopen = () => {
      status.value = "open";
      attempt = 0;
      while (queue.length > 0 && next.readyState === 1) next.send(queue.shift() as string);
    };
    next.onmessage = (event: MessageEvent) => {
      try {
        last.value = JSON.parse(String(event.data)) as ClientReceive<P>;
      } catch {
        console.error(`[socket] ${target} sent a frame that is not JSON`);
      }
    };
    next.onclose = () => {
      if (!closedByUser) retry();
    };
  }

  connect();

  return {
    status,
    last,
    send(message: ClientSend<P>): void {
      const frame = JSON.stringify(message);
      if (ws !== null && ws.readyState === 1) {
        ws.send(frame);
        return;
      }
      // Held until the socket opens; when full, the oldest frame is dropped.
      if (queue.length >= QUEUE_LIMIT) queue.shift();
      queue.push(frame);
    },
    close(): void {
      closedByUser = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      ws?.close();
      ws = null;
      status.value = "closed";
    },
  };
}
```

Exports. In `packages/core/src/index.ts` add:

```ts
export { error, type HttpError, isHttpError } from "./server/http-error";
export {
  socket,
  type SocketClient,
  type SocketOptions,
  type SocketPath,
  type SocketStatus,
  socketUrl,
} from "./socket/client";
export {
  defineSocket,
  type ServerSocket,
  type SocketDefinition,
  type UpgradeContext,
} from "./socket/define";
export { publish } from "./socket/publish";
export type { StandardIssue, StandardResult, StandardSchemaV1 } from "./socket/standard-schema";
```

In `packages/core/src/client.ts` after line 24 add `export { socket, type SocketClient, type SocketStatus } from "./socket/client";`.

In `packages/core/src/server.ts` add:

```ts
export { error, type HttpError, isHttpError } from "./server/http-error";
export { defineSocket, type ServerSocket, type SocketDefinition, type UpgradeContext } from "./socket/define";
export { publish } from "./socket/publish";
export type { StandardSchemaV1 } from "./socket/standard-schema";
```

- [ ] **Step 4: Run them to verify they pass**

Run: `bun test packages/core/tests/socket/ packages/core/tests/server/http-error.test.ts packages/core/tests/exports/public-api.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing CLI runtime, strip and type tests**

Create `packages/cli/tests/socket-runtime.test.ts`:

```ts
import { describe, expect, it } from "bun:test";

import { error } from "../../core/src/server/http-error";
import { defineSocket, type SocketDefinition } from "../../core/src/socket/define";
import type { StandardSchemaV1 } from "../../core/src/socket/standard-schema";
import {
  createServerSocket,
  decodeIncoming,
  encodeOutgoing,
  readSocketDefinition,
  runUpgrade,
  type UserSocketData,
} from "../src/socket-runtime";

const text: StandardSchemaV1<{ text: string }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate(value) {
      const candidate = (value as { text?: unknown } | null)?.text;
      return typeof candidate === "string"
        ? { value: { text: candidate } }
        : { issues: [{ message: "text must be a string" }] };
    },
  },
};

const ctx = { request: new Request("http://localhost/chat"), params: {}, query: {}, locals: {} };
// The runtime handles every socket as untyped; the fixtures are typed only where they are written.
const asAny = (definition: object): SocketDefinition<unknown, unknown, unknown> =>
  definition as SocketDefinition<unknown, unknown, unknown>;

describe("runUpgrade() - the upgrade hook", () => {
  it("accepts with undefined data when there is no hook", async () => {
    expect(await runUpgrade(asAny(defineSocket({})), ctx, () => {})).toEqual({ ok: true, data: undefined });
  });

  it("passes the hook's return value on as data", async () => {
    const definition = defineSocket({ upgrade: async () => ({ name: "ada" }) });
    expect(await runUpgrade(asAny(definition), ctx, () => {})).toEqual({ ok: true, data: { name: "ada" } });
  });

  it("refuses with the status and message of a thrown error()", async () => {
    const definition = defineSocket({
      upgrade(): never {
        throw error(401, "Sign in first");
      },
    });
    const outcome = await runUpgrade(asAny(definition), ctx, () => {});
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.response.status).toBe(401);
    expect(await outcome.response.text()).toBe("Sign in first");
  });

  it("answers 500 and reports any other throw", async () => {
    const seen: unknown[] = [];
    const definition = defineSocket({
      upgrade(): never {
        throw new Error("db down");
      },
    });
    const outcome = await runUpgrade(asAny(definition), ctx, (e) => seen.push(e));
    expect(outcome.ok ? 0 : outcome.response.status).toBe(500);
    expect(seen).toHaveLength(1);
  });
});

describe("decodeIncoming() - client to server frames", () => {
  it("parses JSON without a schema and passes non-JSON text through", async () => {
    const plain = asAny(defineSocket({}));
    expect(await decodeIncoming(plain, '{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    expect(await decodeIncoming(plain, "hello")).toEqual({ ok: true, value: "hello" });
  });

  it("validates against receive", async () => {
    const typed = asAny(defineSocket({ receive: text }));
    expect(await decodeIncoming(typed, '{"text":"hi"}')).toEqual({ ok: true, value: { text: "hi" } });
    expect(await decodeIncoming(typed, '{"text":1}')).toEqual({ ok: false, issues: ["text must be a string"] });
    expect(await decodeIncoming(typed, "nope")).toEqual({ ok: false, issues: ["message is not JSON"] });
  });

  it("decodes a binary frame as UTF-8 text", async () => {
    expect(await decodeIncoming(asAny(defineSocket({})), Buffer.from('{"b":2}'))).toEqual({ ok: true, value: { b: 2 } });
  });
});

describe("encodeOutgoing() - server to client frames", () => {
  it("JSON-encodes, checking the send schema", () => {
    const typed = asAny(defineSocket({ send: text }));
    expect(encodeOutgoing(typed, { text: "hi" })).toBe('{"text":"hi"}');
    expect(() => encodeOutgoing(typed, { text: 1 })).toThrow(/text must be a string/);
  });

  it("refuses an async send schema, which ws.send cannot wait for", () => {
    const slow: StandardSchemaV1<string> = {
      "~standard": { version: 1, vendor: "t", validate: async (value) => ({ value: String(value) }) },
    };
    expect(() => encodeOutgoing(asAny(defineSocket({ send: slow })), "x")).toThrow(/synchronously/);
  });
});

describe("createServerSocket() - the handler's socket", () => {
  it("routes send, broadcast and broadcastAll to the right Bun calls", () => {
    const calls: string[] = [];
    const raw = {
      data: { isUserWS: true, path: "/chat", file: "chat.tsx", data: { name: "ada" } },
      send: (frame: string) => calls.push(`send ${frame}`),
      subscribe: (topic: string) => calls.push(`join ${topic}`),
      unsubscribe: (topic: string) => calls.push(`leave ${topic}`),
      publish: (topic: string, frame: string) => calls.push(`others ${topic} ${frame}`),
      close: () => calls.push("close"),
    } as unknown as import("bun").ServerWebSocket<UserSocketData>;
    const ws = createServerSocket(raw, (topic, frame) => calls.push(`all ${topic} ${frame}`), asAny(defineSocket({})));
    ws.join("room");
    ws.send({ a: 1 });
    ws.broadcast("room", { b: 2 });
    ws.broadcastAll("room", { c: 3 });
    expect(ws.data).toEqual({ name: "ada" });
    expect(calls).toEqual([
      "join room",
      'send {"a":1}',
      'others room {"b":2}',
      'all room {"c":3}',
    ]);
  });
});

describe("readSocketDefinition() - the socket export", () => {
  it("names the file when socket is not an object", () => {
    expect(() => readSocketDefinition({ socket: 1 }, "pages/chat.tsx")).toThrow(/pages\/chat\.tsx/);
  });
});
```

In `packages/compiler/tests/strip-server-exports.test.ts`, inside `describe("stripServerExports - declaration forms", ...)` add:

```ts
  it("removes export const socket", () => {
    const out = strip(`export const socket = defineSocket({ open() {} });\n${PAGE}`);
    expect(out).not.toContain("defineSocket({");
    expect(out).toContain("function Page()");
  });
```

Create `packages/cli/tests/socket-types.test.ts`:

```ts
import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

const DIR = fixtureDir("socket-types");

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

describe("socket types - schemas, ws.data and the browser client", () => {
  it(
    "types messages both ways from the route map and rejects paths without a socket",
    () => {
      writeFixture(DIR, {
        "pages/chat.ts": `import { defineSocket, error, type StandardSchemaV1 } from "@fast/core";
const incoming: StandardSchemaV1<{ text: string }> = {
  "~standard": { version: 1, vendor: "fixture", validate: (value) => ({ value: value as { text: string } }) },
};
const outgoing: StandardSchemaV1<{ from: string; text: string }> = {
  "~standard": { version: 1, vendor: "fixture", validate: (value) => ({ value: value as { from: string; text: string } }) },
};
export const socket = defineSocket({
  receive: incoming,
  send: outgoing,
  upgrade({ request }) {
    if (request.headers.get("cookie") === null) throw error(401);
    return { name: "guest" };
  },
  message(ws, msg) {
    const text: string = msg.text;
    const name: string = ws.data.name;
    ws.broadcastAll("lobby", { from: name, text });
    // @ts-expect-error the send schema has no count field
    ws.send({ count: 1 });
  },
});
`,
        "pages/plain.ts": `export function GET(): number {
  return 1;
}
`,
        "client/use.ts": `import { socket } from "@fast/core";
const chat = socket("/chat");
chat.send({ text: "hi" });
// @ts-expect-error text must be a string
chat.send({ text: 1 });
export const from: string | undefined = chat.last.value?.from;
// @ts-expect-error "/nowhere" is not in the route map
socket("/nowhere");
// @ts-expect-error "/plain" has no socket export
socket("/plain");
`,
      });
      writeRouteMap(DIR, createRouteIndex(join(DIR, "pages")).files());
      const result = typecheck(DIR);
      expect(result.output).toBe("");
      expect(result.exitCode).toBe(0);
    },
    60_000,
  );
});
```

- [ ] **Step 6: Run them to verify they fail**

Run: `bun test packages/cli/tests/socket-runtime.test.ts packages/cli/tests/socket-types.test.ts packages/compiler/tests/strip-server-exports.test.ts`
Expected: FAIL. `socket-runtime` cannot be found, and the strip test finds `defineSocket({` still in the output.

- [ ] **Step 7: Implement the CLI runtime and the strip**

In `packages/compiler/src/index.ts` line 1225 change the set to:

```ts
const SERVER_EXPORT_NAMES = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "socket"]);
```

and update the doc comment above it (line 1224) to "The method names and the `socket` export a route module may carry; none of them runs in the browser."

Create `packages/cli/src/socket-runtime.ts`:

```ts
import type { ServerWebSocket } from "bun";

import { isHttpError } from "../../core/src/server/http-error";
import type { ServerSocket, SocketDefinition, UpgradeContext } from "../../core/src/socket/define";
import { validateStandard } from "../../core/src/socket/standard-schema";

/** `ws.data` for a connection to a route's socket export. */
export interface UserSocketData {
  isUserWS: true;
  path: string;
  /** The module exporting `socket`, as the route table names it. */
  file: string;
  /** What `upgrade` returned. */
  data: unknown;
  _pingInterval?: ReturnType<typeof setInterval>;
  _updatePong?: () => void;
}

type AnySocket = SocketDefinition<unknown, unknown, unknown>;

export type UpgradeOutcome = { ok: true; data: unknown } | { ok: false; response: Response };

export type IncomingOutcome = { ok: true; value: unknown } | { ok: false; issues: string[] };

export function readSocketDefinition(module: Record<string, unknown>, file: string): AnySocket {
  const value = module.socket;
  if (value === null || typeof value !== "object") {
    throw new Error(`${file} exports socket, but not as an object. Use export const socket = defineSocket({ ... }).`);
  }
  return value as AnySocket;
}

export async function runUpgrade(
  definition: AnySocket,
  ctx: UpgradeContext,
  onError: (error: unknown) => void,
): Promise<UpgradeOutcome> {
  const upgrade = definition.upgrade;
  if (upgrade === undefined) return { ok: true, data: undefined };
  try {
    return { ok: true, data: await upgrade(ctx) };
  } catch (error) {
    if (isHttpError(error)) {
      return { ok: false, response: new Response(error.message, { status: error.status }) };
    }
    onError(error);
    return { ok: false, response: new Response("WebSocket upgrade failed", { status: 500 }) };
  }
}

export async function decodeIncoming(definition: AnySocket, raw: string | Buffer): Promise<IncomingOutcome> {
  const text = typeof raw === "string" ? raw : raw.toString("utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Without a schema a text frame that is not JSON is still a message.
    if (definition.receive === undefined) return { ok: true, value: text };
    return { ok: false, issues: ["message is not JSON"] };
  }
  if (definition.receive === undefined) return { ok: true, value: parsed };
  const result = await validateStandard(definition.receive, parsed);
  return result.ok ? { ok: true, value: result.value } : { ok: false, issues: result.issues };
}

export function encodeOutgoing(definition: AnySocket, message: unknown): string {
  const schema = definition.send;
  if (schema !== undefined) {
    const result = schema["~standard"].validate(message);
    if (result instanceof Promise) {
      throw new TypeError("A socket send schema must validate synchronously: ws.send cannot wait.");
    }
    if (result.issues !== undefined) {
      const detail = result.issues.map((issue) => issue.message).join("; ");
      throw new TypeError(`Outgoing socket message failed the send schema: ${detail}`);
    }
  }
  return JSON.stringify(message);
}

export function createServerSocket(
  raw: ServerWebSocket<UserSocketData>,
  publishFrame: (topic: string, frame: string) => void,
  definition: AnySocket,
): ServerSocket<unknown, unknown> {
  return {
    get data(): unknown {
      return raw.data.data;
    },
    send(message): void {
      raw.send(encodeOutgoing(definition, message));
    },
    join(topic): void {
      raw.subscribe(topic);
    },
    leave(topic): void {
      raw.unsubscribe(topic);
    },
    // raw.publish skips this socket; the server's publish reaches everyone.
    broadcast(topic, message): void {
      raw.publish(topic, encodeOutgoing(definition, message));
    },
    broadcastAll(topic, message): void {
      publishFrame(topic, encodeOutgoing(definition, message));
    },
    close(code, reason): void {
      raw.close(code, reason);
    },
  };
}
```

In `packages/cli/src/ws-augment.ts` delete lines 1-67 (the `bun` type import, `WsHelpers`, `AugmentedWs`, `augmentWs`); the file keeps `WsPhase`, `safeInvoke` and `defaultOnError`. In `packages/cli/tests/ws-augment.test.ts` change line 3 to `import { safeInvoke } from "../src/ws-augment";` and delete the `describe("augmentWs", ...)` block (lines 51-115) plus any helper above it that only that block uses (oxlint `no-unused-vars` will name them).

- [ ] **Step 8: Run them to verify they pass**

Run: `bun test packages/cli/tests/socket-runtime.test.ts packages/cli/tests/socket-types.test.ts packages/cli/tests/ws-augment.test.ts packages/compiler/tests/strip-server-exports.test.ts`
Expected: PASS.

- [ ] **Step 9: Delete the ws.ts scanner and serve sockets from the route table**

1. `packages/core/src/router/scanner.ts`: delete `WebSocketRoute` (lines 22-25) and `scanWebSockets` with its doc comment (lines 152-190); in `readOne` change the skip line to `if (name.startsWith("_") || !isRouteFile(name)) return;`. Delete `packages/core/tests/router/ws-paths.test.ts`. In `packages/core/tests/router/scan-routes.test.ts` replace the `"skips ws.ts, which the websocket scanner owns"` test (lines 165-176) with:
```ts
  it("treats a socket export as a route, whatever the file is called", async () => {
    rmSync(EQUIV, { recursive: true, force: true });
    w("chat.ts", `export const socket = {};`);
    const routes = await scanRoutes(EQUIV);
    expect(routes.map((r) => [r.path, r.socketFile?.endsWith("chat.ts")])).toEqual([["/chat", true]]);
    rmSync(EQUIV, { recursive: true, force: true });
  });
```
2. `packages/core/src/adapters/elysia.ts` line 6: replace the import with a local declaration:
```ts
/** A legacy socket module path for the Elysia adapter, which keeps the old open/message/close shape. */
export interface WebSocketRoute {
  path: string;
  filePath: string;
}
```
3. `packages/cli/src/route-table.ts`: delete `SocketEntry`; `RouteTable` becomes `{ routes: RouteEntry[] }`; `RouteManifest` becomes `{ version: number; routes: RouteManifestEntry[] }`; `tableFromEntries(entries: ScannedRouteEntry[]): RouteTable`; `fromScan` returns `tableFromEntries(await scanRoutes(pagesDir))` and drops the `scanWebSockets` import; delete the `sockets` handling in `manifestFor`, `fromManifest` and the websocket loop at the end of `missingFromManifest`. In `packages/cli/tests/route-table.test.ts`: change the fixture `write("pages/live/ws.ts", ...)` to `write("pages/live.ts", "export const socket = {};");`, add `{ path: "/live", hasPage: false, methods: [] }` to the first expected shape (between `/hashtags` and `/side`), replace `"finds websocket routes"` with
```ts
  it("finds socket exports as routes", async () => {
    const live = (await fromScan(join(DIR, "pages"))).routes.find((r) => r.path === "/live");
    expect(live?.socketFile).toContain("live.ts");
  });
```
replace `"carries the same websocket routes"` with
```ts
  it("carries socket files", async () => {
    const loaded = fromManifest(manifestFor(await fromScan(join(DIR, "pages")), DIR));
    expect(loaded.routes.find((r) => r.path === "/live")?.socketFile).toBe(join("pages", "live.ts"));
  });
```
delete `"refuses an absolute socket path"`, set `base` to `{ version: 2, routes: [] }`, drop `...manifest.sockets.map((s) => s.file)` from the relative-paths test, and replace `"reports a dropped websocket route"` with
```ts
  it("reports a dropped socket", async () => {
    const table = await fromScan(join(DIR, "pages"));
    const manifest = manifestFor(table, DIR);
    const live = manifest.routes.find((r) => r.path === "/live");
    if (live !== undefined) delete live.socketFile;
    expect(missingFromManifest(table, manifest)).toEqual(["/live (socket)"]);
  });
```
4. `packages/cli/src/index.ts`:
   - Scanner import: `const { createRouteIndex } = await import("../../core/src/router/scanner");`. Add imports at the top of the file: `import { _setPublisher } from "../../core/src/socket/publish";` and `import { createServerSocket, decodeIncoming, readSocketDefinition, runUpgrade, type UserSocketData } from "./socket-runtime";`; change the `ws-augment` import (line 43) to `import { safeInvoke } from "./ws-augment";`.
   - Delete from `// Sockets come from the same place routes do.` through the end of the `socketLoaders` `if/else` (lines 698-735).
   - Replace the `WsData` type, the `SocketModule` interface and `loadSocketHandler` (lines 740-780) with:
```ts
    type WsData = { isHMR: true } | { isReactivity: true } | UserSocketData;

    async function socketDefinitionFor(file: string): Promise<ReturnType<typeof readSocketDefinition>> {
      return readSocketDefinition(await loadRouteModule(file), file);
    }
```
   (Move this after the Task 1 `loadRouteModule` declaration if the compiler reports it used before assignment; both live in the same `case` block.)
   - Studio `getRoutes`: before `return collectRoutes(...)` add
```ts
            const wsRoutes = (routeIndex?.entries() ?? []).flatMap((entry) =>
              entry.socketFile === undefined ? [] : [{ path: entry.path, filePath: entry.socketFile }],
            );
```
   - `routeTableFor` (Task 1 version): `return tableFromEntries(routeIndex.entries()).routes;` and remove the `scanWebSockets` line.
   - Replace the upgrade block (anchor `// Check if it's a scanned WebSocket route.`, lines 1192-1210) with:
```ts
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
            // refuses this URL refuses the socket. Only the hook's own response
            // coming back unchanged lets the upgrade through.
            const response = await withMiddleware(req, async () => {
              const outcome = await runUpgrade(
                definition,
                { request: req, params, query: Object.fromEntries(url.searchParams), locals: {} },
                (error) => console.error(kleur.red(`[ws] upgrade for ${entry.path} threw:`), error),
              );
              if (!outcome.ok) return outcome.response;
              accepted.ok = true;
              accepted.data = outcome.data;
              return proceed;
            });
            if (!Object.is(response, proceed) || !accepted.ok) return response;
            const upgraded = server.upgrade(req, {
              data: { isUserWS: true, path: entry.path, file: socketFile, data: accepted.data },
            });
            return upgraded ? undefined : new Response("WebSocket upgrade failed", { status: 400 });
          }
        }
```
   - Replace the `websocket: { ... }` object (lines 2364-2466) with:
```ts
      websocket: {
        async open(ws) {
          if ("isHMR" in ws.data) {
            wsClients.add(ws);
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

          const definition = await socketDefinitionFor(userWs.data.file);
          const onOpen = definition.open;
          if (onOpen !== undefined) {
            await safeInvoke("open", () => onOpen(serverSocketFor(userWs, definition)));
          }
        },
        async message(ws, raw) {
          if ("isReactivity" in ws.data) {
            if (reactivityHub && typeof raw === "string") {
              try {
                reactivityHub.ingest(JSON.parse(raw));
              } catch {
                /* malformed bridge message, ignore */
              }
            }
            return;
          }
          if (!("isUserWS" in ws.data)) return;
          const userWs = ws as import("bun").ServerWebSocket<UserSocketData>;
          const definition = await socketDefinitionFor(userWs.data.file);
          const onMessage = definition.message;
          if (onMessage === undefined) return;
          const incoming = await decodeIncoming(definition, raw);
          if (!incoming.ok) {
            userWs.send(JSON.stringify({ error: "invalid message", issues: incoming.issues }));
            return;
          }
          await safeInvoke("message", () =>
            onMessage(serverSocketFor(userWs, definition), incoming.value),
          );
        },
        async close(ws, code, reason) {
          if ("isHMR" in ws.data) {
            wsClients.delete(ws);
            return;
          }
          if ("isReactivity" in ws.data) {
            reactivityHub?.clear();
            return;
          }
          wsClients.delete(ws);
          const userWs = ws as import("bun").ServerWebSocket<UserSocketData>;
          if (userWs.data._pingInterval) clearInterval(userWs.data._pingInterval);
          const definition = await socketDefinitionFor(userWs.data.file);
          const onClose = definition.close;
          if (onClose !== undefined) {
            await safeInvoke("close", () => onClose(serverSocketFor(userWs, definition), code, reason));
          }
        },
        async pong(ws) {
          if ("isUserWS" in ws.data) ws.data._updatePong?.();
        },
      },
```
   - Replace `augmentWs` and its doc comment (lines 2468-2478) with:
```ts
    function serverSocketFor(
      ws: import("bun").ServerWebSocket<UserSocketData>,
      definition: ReturnType<typeof readSocketDefinition>,
    ): ReturnType<typeof createServerSocket> {
      return createServerSocket(ws, (topic, frame) => server.publish(topic, frame), definition);
    }

    // publish() from any handler, loader or rpc reaches this server's sockets.
    _setPublisher((topic, frame) => {
      server.publish(topic, frame);
    });
```
   - Build: delete `manifestSocketEntries` (lines 2692-2696) and the `export const sockets = [...]` block in the manifest template (lines 2724-2726).
5. Run `grep -rn "scanWebSockets\|augmentWs\|isUserWS: true;\|ws\.ts" packages/cli/src packages/core/src`. Expected output: only comments and `packages/core/src/adapters/elysia.ts`.

- [ ] **Step 10: Migrate riffline and the website**

`git mv apps/riffline/pages/live/ws.ts apps/riffline/pages/live.ts` (then `rmdir apps/riffline/pages/live` if empty) and replace its contents with:

```ts
// WebSocket at /live - the two-way half of realtime.
//
// SSE (/api/stream) carries server-to-client events. This carries what only a
// socket can: who is here and who is typing, which are per-connection facts the
// server cannot derive from a database write.
import { defineSocket, publish } from "@fast/core";

import { subscribeRiffEvents } from "../lib/events";

const ROOM = "riffline";

interface LiveMessage {
  event?: string;
  data?: { handle?: string };
}

/** Viewers currently connected, published on every join and leave. */
let viewers = 0;

// Subscribed on first connection. publish() reaches the room without holding a
// socket, which is what used to need a Set of live wrappers.
let bridge: Promise<() => Promise<void>> | null = null;
function ensureBridge(): void {
  bridge ??= subscribeRiffEvents((event) => {
    publish(ROOM, { event: event.type, data: event });
  });
}

export const socket = defineSocket({
  open(ws) {
    ensureBridge();
    ws.join(ROOM);
    viewers += 1;
    publish(ROOM, { event: "presence:count", data: { viewers } });
  },
  message(ws, message) {
    if (typeof message !== "object" || message === null) return;
    const parsed = message as LiveMessage;
    if (parsed.event !== "typing:start" && parsed.event !== "typing:stop") return;
    ws.broadcast(ROOM, { event: parsed.event, data: { handle: parsed.data?.handle ?? "someone" } });
  },
  close() {
    // Never below zero: a close can arrive for a socket that failed to open.
    viewers = Math.max(0, viewers - 1);
    publish(ROOM, { event: "presence:count", data: { viewers } });
  },
});
```

In `apps/riffline/pages/_layout.tsx`: change line 2 to `import { compute, Show, socket, state } from "@fast/core";`, delete line 3 (`import { channel } from "@fast/core/client";`), and replace lines 47-55 (the presence comment through the end of the `socket.on(...)` call) with:

```ts
    // Presence, over the socket exported by pages/live.ts. Everything
    // server-to-client that is not per-connection goes over SSE.
    const live = socket("/live");
    live.last.subscribe((frame) => {
      const message = frame as { event?: string; data?: { viewers?: number } } | undefined;
      if (message?.event === "presence:count" && typeof message.data?.viewers === "number") {
        viewers.value = message.data.viewers;
      }
    });
```

In `apps/website/pages/ws/page.tsx` add `import { defineSocket } from "@fast/core";` beside the existing import and, after the imports, add:

```ts
export const socket = defineSocket({
  open(ws) {
    ws.join("chat-room");
  },
  message(ws, message) {
    const event = message as { event?: string; data?: { text?: string } } | null;
    if (typeof event !== "object" || event === null || event.event !== "chat:message") return;
    ws.broadcast("chat-room", {
      event: "chat:message",
      data: { text: event.data?.text ?? "", userId: "server-echo" },
    });
  },
});
```

then `git rm apps/website/pages/ws/ws.ts`.

- [ ] **Step 11: Add the e2e fixtures and spec**

Create `tests/e2e/fixture-app/pages/chat.tsx`:

```tsx
import { compute, defineSocket, error, socket as openSocket, type StandardSchemaV1 } from "@fast/core";

// One URL, three audiences: the page, GET as JSON, and a socket.

interface ChatLine {
  from: string;
  text: string;
}

const incoming: StandardSchemaV1<{ text: string }> = {
  "~standard": {
    version: 1,
    vendor: "fixture",
    validate(value) {
      const text = (value as { text?: unknown } | null)?.text;
      return typeof text === "string" ? { value: { text } } : { issues: [{ message: "text must be a string" }] };
    },
  },
};

export function GET(): { room: string } {
  return { room: "chat" };
}

export const socket = defineSocket({
  receive: incoming,
  upgrade({ request }) {
    if (new URL(request.url).searchParams.get("token") !== "ok") throw error(401, "Sign in to chat");
    return { name: "guest" };
  },
  open(ws) {
    ws.join("chat");
  },
  message(ws, message) {
    ws.broadcastAll("chat", { from: ws.data.name, text: message.text });
  },
});

export default function ChatPage(): Node {
  const chat = openSocket("/chat", { query: { token: "ok" } });
  const line = compute(() => {
    const last = chat.last.value as ChatLine | undefined;
    return last === undefined ? "" : `${last.from}: ${last.text}`;
  });
  return (
    <section>
      <p data-testid="chat-status">{compute(() => chat.status.value)}</p>
      <p data-testid="chat-last">{line}</p>
      <button type="button" data-testid="chat-send" onClick={() => chat.send({ text: "hello" })}>
        Send
      </button>
    </section>
  ) as Node;
}
```

Create `tests/e2e/fixture-app/pages/guarded/_middleware.ts`:

```ts
import type { Middleware } from "@fast/core/server";

// Refuses everything under /guarded unless ?pass=1, sockets included.
const middleware: Middleware = async (ctx, next) => {
  if (ctx.url.searchParams.get("pass") !== "1") return new Response("Forbidden", { status: 403 });
  return next();
};

export default middleware;
```

Create `tests/e2e/fixture-app/pages/guarded/live.ts`:

```ts
import { defineSocket } from "@fast/core";

export const socket = defineSocket({
  open(ws) {
    ws.send({ hello: "guarded" });
  },
});
```

Create `tests/e2e/socket.spec.ts`:

```ts
// PRD-74 FR3: a socket export on a route file, refused or admitted by its upgrade hook.
import { expect, test } from "@playwright/test";

const UPGRADE = {
  Upgrade: "websocket",
  Connection: "Upgrade",
  "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
  "Sec-WebSocket-Version": "13",
};

test.describe("socket export", () => {
  test("one URL serves the page, GET and the socket", async ({ page, request }) => {
    const api = await request.get("/chat", { headers: { Accept: "application/json" } });
    expect(await api.json()).toEqual({ room: "chat" });

    await page.goto("/chat");
    await expect(page.getByTestId("chat-status")).toHaveText("open");
    await page.getByTestId("chat-send").click();
    await expect(page.getByTestId("chat-last")).toHaveText("guest: hello");
  });

  test("an upgrade hook that throws error(401) refuses the socket", async ({ request }) => {
    const res = await request.get("/chat", { headers: UPGRADE });
    expect(res.status()).toBe(401);
    expect(await res.text()).toBe("Sign in to chat");
  });

  test("a message that fails the receive schema is answered, not delivered", async ({ page }) => {
    await page.goto("/chat");
    const reply = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const ws = new WebSocket(`ws://${location.host}/chat?token=ok`);
          ws.onopen = () => ws.send(JSON.stringify({ wrong: true }));
          ws.onmessage = (event) => resolve(String(event.data));
        }),
    );
    expect(JSON.parse(reply)).toMatchObject({ error: "invalid message" });
  });

  // Review Focus 5: middleware covering the URL guards the socket too.
  test("a middleware covering the socket URL refuses the upgrade", async ({ request }) => {
    const refused = await request.get("/guarded/live", { headers: UPGRADE });
    expect(refused.status()).toBe(403);
  });

  test("a socket the middleware lets through opens", async ({ page }) => {
    await page.goto("/");
    const hello = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const ws = new WebSocket(`ws://${location.host}/guarded/live?pass=1`);
          ws.onmessage = (event) => resolve(String(event.data));
        }),
    );
    expect(JSON.parse(hello)).toEqual({ hello: "guarded" });
  });
});
```

Create `playwright.start.config.ts` at the repo root:

```ts
import { defineConfig } from "@playwright/test";

import { linkFixturePackages } from "./tests/e2e/link-fixture-packages";

linkFixturePackages(__dirname);

const PORT = 3101;

/**
 * The framework fixture under `fast build` + `fast start`: the socket and
 * loader paths must behave the same on a built server as under `fast dev`.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["socket.spec.ts"],
  timeout: 30_000,
  retries: 1,
  workers: 1,
  use: { baseURL: `http://localhost:${PORT}`, headless: true },
  webServer: {
    command:
      "bun run packages/cli/src/index.ts build tests/e2e/fixture-app && " +
      `bun run packages/cli/src/index.ts start tests/e2e/fixture-app --port ${PORT}`,
    port: PORT,
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
```

In root `package.json` add the script `"test:e2e:start": "bunx playwright test --config playwright.start.config.ts"` and append ` && bun run test:e2e:start` to the end of `test:e2e`.

- [ ] **Step 12: Run every affected suite**

Run: `bun test packages/ --timeout 20000 && bunx playwright test && bun run test:e2e:start && bunx playwright test --config apps/riffline/playwright.config.ts && bunx playwright test --config apps/riffline/playwright.production.config.ts`
Expected: PASS, including riffline's `presence-count` spec and the production `/live` spec (it expects a frame containing `presence:count`). If `fast build tests/e2e/fixture-app` fails for a reason unrelated to sockets, stop and report it rather than editing the fixture around it.

- [ ] **Step 13: Document the socket export**

In `docs/realtime/realtime.mdx`: change line 3 to "WebSockets through a route's `socket` export and the browser `socket()` (or the lower-level `channel()`), server-sent events through `sse()` on the server and `live()` in the browser."; replace the sentence at line 56 (`Server side, a WebSocket endpoint is a ws.ts file. Broadcasting comes in two forms:`) with the block below, keeping the broadcast table that follows it:

````md
Server side, a WebSocket is the `socket` export of any route file, beside its page and methods:

```ts
export const socket = defineSocket({
  receive?: StandardSchema,   // client to server; failures are answered, never delivered
  send?: StandardSchema,      // server to client; checked before sending
  upgrade?(ctx) {},           // throw error(401) to refuse; the return value is ws.data
  open?(ws) {}, message?(ws, msg) {}, close?(ws, code, reason) {},
});
publish(topic, data);         // from any handler, loader or rpc
socket(path, { params?, query?, reconnect? }) // browser: status and last are state()
```

`ws.send`, `ws.broadcast` (everyone else in the topic) and `ws.broadcastAll` (everyone) take values and send JSON. The upgrade request runs the `_middleware.ts` chain covering its URL.
````

replace the `pages/live/ws.ts` example in `## How to use` (lines 77-124) with the riffline `pages/live.ts` code from Step 10 and the `_layout.tsx` client snippet from Step 10, and in the comparison table (line 129) change "`ws.ts` route, built in" to "`socket` export on a route file, built in".

- [ ] **Step 14: Mark the task, check, commit**

Set task 3 `"passes": true` in `prds/prd-74-export-routes/prd.json`, then:

```bash
bun run format && bun run check
git add -A packages/core packages/compiler packages/cli apps/riffline/pages apps/website/pages \
  tests/e2e playwright.start.config.ts package.json docs/realtime/realtime.mdx \
  prds/prd-74-export-routes/prd.json
git commit -F - <<'EOF'
feat(prd-74): socket export replaces ws.ts

defineSocket() on any route file, with optional Standard Schema receive and
send, an upgrade hook that can throw error(401), and typed ws.data. publish()
works from any server code; the browser socket() is reactive and reconnects.
The ws.ts scanner is gone; riffline and the website migrate.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 4: `loader` export, per-request route data passed to the page as `data`

A page file may export `loader({ params, query, request, locals })`. The server calls it per request, awaits it, serializes the JSON value for hydration, and passes it to the page as `data`; client navigation fetches it with `X-Fast-Loader: 1`; navigating between two URLs of one route remounts the page. The server `url` reads a per-request scope, which fixes PRD-69's frozen `url.params` (FR5). Maps to `prd.json` task 4.

Line numbers in `packages/cli/src/index.ts` are as of commit `65fa28c`; find each block by its quoted anchor.

**Files:**
- Create: `packages/core/src/router/loader.ts`, `packages/core/src/ssr/server-url.ts`, `packages/cli/src/route-loader.ts`
- Modify: `packages/core/src/server/context.ts:5-13` (`RouteUrl`, optional `routeUrl`)
- Modify: `packages/core/src/router/url.ts:1-5` (imports), `:99-128` (getters), after `:174` (`_setServerUrlSource`)
- Modify: `packages/core/src/ssr/render.ts:12-25` (import `./server-url`), `:134-145` (carry `routeUrl`), `:176` (escape `<`)
- Modify: `packages/core/src/router/routes.ts:33-36` and `:78` (`loader?: boolean` on `RouteConfig` and `CompiledRoute`)
- Modify: `packages/core/src/dom/layout-outlet.ts:18-27` (imports), `:59-61` (read loader boot state at load), `:150-405` (Outlet state, `applyServerNav`, `mount`, `update`, subscription), `:452-473` (`_renderOutletSSR` takes `data`)
- Modify: `packages/core/src/index.ts` (exports)
- Modify: `packages/compiler/src/index.ts:1225` (`loader` joins `SERVER_EXPORT_NAMES`)
- Modify: `packages/core/src/router/scanner.ts` (`readOne`: a `loader` needs a `default` export in the same file)
- Modify: `packages/cli/src/index.ts`: page handler (anchor `return withMiddleware(req, async (): Promise<Response> => {`, line 1934, and its closing `});` at line 2357), after `const routeParams = match?.params || {};` (line 1979), the nav partial render (anchor `const full = await renderToString(() => Page(routeParams), {`, line 2013), before `const renderFactory = async () => {` (line 2047), the `_renderOutletSSR({` call (line 2100), Task 1 `pageRoutesFrom` and boot `routeEntries.push`, build route list and client entry (lines 2588 and 2606-2608)
- Modify tests: `packages/core/tests/dom/layout-outlet.test.ts:291-319` (scenario 1 now remounts) plus a new describe; `packages/compiler/tests/strip-server-exports.test.ts`; `packages/core/tests/router/scan-static.test.ts`
- Test (create): `packages/core/tests/router/loader.test.ts`, `packages/core/tests/ssr/server-url.test.ts`, `packages/core/tests/ssr/state-escape.test.ts`, `packages/cli/tests/route-loader.test.ts`, `packages/cli/tests/loader-types.test.ts`
- Create e2e: `tests/e2e/fixture-app/pages/loader/[id].tsx`, `tests/e2e/loader.spec.ts`; modify `playwright.start.config.ts` (`testMatch` gains `loader.spec.ts`)
- Migrate: `apps/starters/blog/lib/articles.server.ts` (two request-aware readers), `apps/starters/blog/pages/articles/[slug]/page.tsx`, `apps/starters/blog/pages/drafts/page.tsx`; flip `apps/starters/blog/e2e/article-ssr.spec.ts:3-8`
- Create: `docs/routing/loaders.mdx`; modify `docs/README.md:26` (link it)
- Modify: `prds/prd-74-export-routes/prd.json` (task 4 `passes`)

**Interfaces:**
- Consumes: Task 1 `ScannedRouteEntry.hasLoader`, `pageRoutesFrom`; Task 2 `RouteParams`, `ParamsOf`, `LoaderArgs`, `Locals`, typecheck helpers, `writeRouteMap`; Task 3 `playwright.start.config.ts`.
- Produces:
  - `packages/core/src/router/loader.ts`: `export const LOADER_STATE_KEY = "fast:loader"`, `export interface LoaderState { href: string; data: unknown }`, `export function toWireData(value: unknown, routePath: string): unknown`, `export function pageProps(params: RouteParams, data: unknown): Record<string, unknown>`, `export function takeBootLoaderData(href: string): { found: true; data: unknown } | { found: false }`, `export function _resetBootLoaderData(): void`, `export async function fetchLoaderData(href: string, hardNavigate: (href: string) => void): Promise<{ ok: true; data: unknown } | { ok: false }>`, `export type LoaderData<L>`, `export interface PageProps<L = undefined> { data: LoaderData<L>; params: RouteParams }`
  - `packages/core/src/ssr/server-url.ts`: `export async function runWithServerUrl<T>(request: Request, pattern: string, fn: () => Promise<T>): Promise<T>`
  - `packages/core/src/router/url.ts`: `export function _setServerUrlSource(source: (() => RouteUrl | null) | null): void`
  - `packages/core/src/server/context.ts`: `export interface RouteUrl { href: string; pattern: string }`; `FastServerContext.routeUrl?: RouteUrl`
  - `packages/cli/src/route-loader.ts`: `export interface LoaderCall { params: RouteParams; query: Record<string, string>; request: Request; locals: Locals }`, `export type LoaderResult = { kind: "none"; data: undefined } | { kind: "data"; data: unknown } | { kind: "response"; response: Response }`, `export async function runLoader(module: Record<string, unknown>, args: LoaderCall, routePath: string): Promise<LoaderResult>`, `export function loaderReply(result: LoaderResult): Response`
  - `RouteConfig.loader?: boolean` and `_renderOutletSSR({ layouts, page, params, data? })`

- [ ] **Step 1: Write the failing core tests**

Create `packages/core/tests/router/loader.test.ts`:

```ts
import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _resetBootState } from "../../src/reactivity/env";
import {
  _resetBootLoaderData,
  LOADER_STATE_KEY,
  pageProps,
  takeBootLoaderData,
  toWireData,
} from "../../src/router/loader";

// Review Focus 3: the page sees on the server exactly what it will see in the browser.
describe("toWireData() - loader values cross as JSON", () => {
  it("turns a Date into its ISO string", () => {
    expect(toWireData({ when: new Date(Date.UTC(2026, 0, 2)) }, "/x")).toEqual({
      when: "2026-01-02T00:00:00.000Z",
    });
  });

  it("turns undefined into null and drops undefined fields", () => {
    expect(toWireData(undefined, "/x")).toBeNull();
    expect(toWireData({ a: undefined, b: 1 }, "/x")).toEqual({ b: 1 });
  });

  it("fails naming the route for a BigInt", () => {
    expect(() => toWireData({ id: 1n }, "/items/:id")).toThrow(/\/items\/:id/);
  });
});

describe("pageProps() - what a page receives", () => {
  it("spreads params and adds params and data", () => {
    expect(pageProps({ id: "1" }, { n: 1 })).toEqual({ id: "1", params: { id: "1" }, data: { n: 1 } });
  });
});

describe("takeBootLoaderData() - the server's data, once", () => {
  beforeEach(() => {
    const script = document.createElement("script");
    script.id = "fast-state";
    script.type = "application/json";
    script.textContent = JSON.stringify({ [LOADER_STATE_KEY]: { href: "/items/1", data: { n: 1 } } });
    document.body.appendChild(script);
    _resetBootState();
    _resetBootLoaderData();
  });

  afterEach(() => {
    document.getElementById("fast-state")?.remove();
    _resetBootState();
    _resetBootLoaderData();
  });

  it("returns the data for the matching href, then nothing", () => {
    expect(takeBootLoaderData("/items/1")).toEqual({ found: true, data: { n: 1 } });
    expect(takeBootLoaderData("/items/1")).toEqual({ found: false });
  });

  it("ignores data rendered for another href", () => {
    expect(takeBootLoaderData("/items/2")).toEqual({ found: false });
  });
});
```

Create `packages/core/tests/ssr/server-url.test.ts`:

```ts
import { describe, expect, it } from "bun:test";

import { _setSSR } from "../../src/reactivity/env";
import { url } from "../../src/router/url";
import { runWithServerUrl } from "../../src/ssr/server-url";

// PRD-69 root cause: url.params froze on first read and was one per process.

function read(slug: string, delay: number): Promise<string> {
  return runWithServerUrl(
    new Request(`http://localhost/articles/${slug}?tab=${slug}`),
    "/articles/:slug",
    async () => {
      await Bun.sleep(delay);
      return `${url.params.slug}|${url.query.tab}|${url.pathname}`;
    },
  );
}

describe("runWithServerUrl() - per-request url on the server", () => {
  it("SSR mode - gives each concurrent request its own params", async () => {
    _setSSR(true);
    const [first, second] = await Promise.all([read("hello-fast", 20), read("why-no-vdom", 1)]);
    expect(first).toBe("hello-fast|hello-fast|/articles/hello-fast");
    expect(second).toBe("why-no-vdom|why-no-vdom|/articles/why-no-vdom");
  });

  it("SSR mode - does not freeze params after the first read", async () => {
    _setSSR(true);
    expect(await read("one", 0)).toBe("one|one|/articles/one");
    expect(await read("two", 0)).toBe("two|two|/articles/two");
  });
});
```

Create `packages/core/tests/ssr/state-escape.test.ts`:

```ts
import { describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { renderToString } from "../../src/ssr/render";

// Review Focus 3: loader data is user content, and it lands inside a script tag.
describe("renderToString() - state script escaping", () => {
  it("keeps a </script> inside state from closing the script", async () => {
    const evil = "</script><script>alert(1)</script>";
    const html = await renderToString(() => h("p", {}, "ok"), { state: { evil } });
    expect(html).not.toContain("</script><script>alert(1)");
    const json = html.match(/<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
    expect(JSON.parse(json ?? "{}").evil).toBe(evil);
  });
});
```

In `packages/core/tests/dom/layout-outlet.test.ts`:
- add `import { _resetBootLoaderData } from "../../src/router/loader";` to the imports;
- replace the test whose name starts with `"scenario 1: param change` (lines 291-319) with:

```ts
  it("scenario 1: param change - same route remounts the page with the new params", async () => {
    let renderCount = 0;

    function CountedUserPage({ id }: { id?: string }): Node {
      renderCount++;
      const el = document.createElement("div");
      el.className = "page-user";
      el.textContent = `User ${id ?? "?"}`;
      return el;
    }

    registerRoutes([{ path: "/users/:id", page: CountedUserPage }]);

    navigate("http://localhost/users/1");
    await Promise.resolve();

    const container = mount(Outlet({}));
    expect(renderCount).toBe(1);

    navigate("http://localhost/users/2");
    await Promise.resolve();

    expect(renderCount).toBe(2);
    expect(container.querySelectorAll(".page-user")).toHaveLength(1);
    expect(container.querySelector(".page-user")?.textContent).toBe("User 2");
    cleanup(container);
  });
```

- append a new describe at the end of the file:

```ts
// ---------------------------------------------------------------------------
// PRD-74: loader routes
// ---------------------------------------------------------------------------
describe("Outlet - loader routes", () => {
  const originalFetch = globalThis.fetch;
  let fetched: { href: string; loader: string | null }[] = [];
  let pending = new Map<string, (body: unknown) => void>();

  function ItemPage(props: { id?: string; data?: { name?: string } }): Node {
    const el = document.createElement("div");
    el.className = "page-item";
    el.textContent = props.data?.name ?? "none";
    return el;
  }

  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  }

  beforeEach(() => {
    _setSSR(false);
    resetRouter();
    _resetBootState();
    _resetBootLoaderData();
    fetched = [];
    pending = new Map();
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const href = String(input);
      fetched.push({ href, loader: headers["X-Fast-Loader"] ?? null });
      return new Promise<Response>((resolve) => {
        pending.set(href, (body) => resolve(Response.json(body)));
      });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    _resetBootState();
    _resetBootLoaderData();
    _setSSR(true);
  });

  it("fetches loader data on navigation and renders the page with it", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    expect(fetched).toEqual([{ href: "/items/1", loader: "1" }]);

    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();
    expect(container.querySelector(".page-item")?.textContent).toBe("one");
    cleanup(container);
  });

  // Review Focus 4: the newest navigation wins, whatever order responses arrive in.
  it("keeps the newest navigation when responses arrive out of order", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    navigate("http://localhost/items/2");
    await settle();

    pending.get("/items/2")?.({ data: { name: "two" } });
    await settle();
    pending.get("/items/1")?.({ data: { name: "one" } });
    await settle();

    expect(container.querySelectorAll(".page-item")).toHaveLength(1);
    expect(container.querySelector(".page-item")?.textContent).toBe("two");
    cleanup(container);
  });

  it("reruns the loader for a query-only change", async () => {
    registerRoutes([
      { path: "/", page: ContactPage },
      { path: "/items/:id", page: ItemPage, loader: true },
    ]);
    const container = mount(Outlet({}));

    navigate("http://localhost/items/1");
    await settle();
    navigate("http://localhost/items/1?tab=x");
    await settle();

    expect(fetched.map((f) => f.href)).toEqual(["/items/1", "/items/1?tab=x"]);
    cleanup(container);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test packages/core/tests/router/loader.test.ts packages/core/tests/ssr/server-url.test.ts packages/core/tests/ssr/state-escape.test.ts packages/core/tests/dom/layout-outlet.test.ts`
Expected: FAIL. `../../src/router/loader` and `../../src/ssr/server-url` are missing, the state script contains the raw `</script><script>`, and scenario 1 still renders once.

- [ ] **Step 3: Implement the loader helpers, the server url scope and the escape**

Create `packages/core/src/router/loader.ts`:

```ts
import { _readBootState } from "../reactivity/env";
import type { RouteParams } from "./match-path";

/** Where a page's loader data rides in `#fast-state`. */
export const LOADER_STATE_KEY = "fast:loader";

export interface LoaderState {
  /** Path and query the data was loaded for. */
  href: string;
  data: unknown;
}

/**
 * Loader data reaches the browser as JSON, so the server renders the JSON form
 * too: a Date is the same ISO string on both sides of hydration.
 */
export function toWireData(value: unknown, routePath: string): unknown {
  if (value === undefined) return null;
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`The loader for ${routePath} returned a value that is not JSON-serializable: ${detail}`);
  }
  return JSON.parse(text) as unknown;
}

/** A page gets its params spread (as before), plus `params` and `data`. */
export function pageProps(params: RouteParams, data: unknown): Record<string, unknown> {
  return { ...params, params, data };
}

let bootConsumed = false;

/** The server-rendered data for `href`, once: a later visit to the same URL loads fresh data. */
export function takeBootLoaderData(href: string): { found: true; data: unknown } | { found: false } {
  if (bootConsumed) return { found: false };
  const boot = _readBootState(LOADER_STATE_KEY) as LoaderState | undefined;
  if (boot === undefined || !Object.is(boot.href, href)) return { found: false };
  bootConsumed = true;
  return { found: true, data: boot.data };
}

/** Test seam. */
export function _resetBootLoaderData(): void {
  bootConsumed = false;
}

/** Fetches a route's loader data for a client navigation. Any failure becomes a full load. */
export async function fetchLoaderData(
  href: string,
  hardNavigate: (href: string) => void,
): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const res = await fetch(href, { headers: { "X-Fast-Nav": "1", "X-Fast-Loader": "1" } });
    if (!res.ok) {
      hardNavigate(href);
      return { ok: false };
    }
    const body = (await res.json()) as { data?: unknown; redirect?: string };
    if (typeof body.redirect === "string") {
      hardNavigate(body.redirect);
      return { ok: false };
    }
    return { ok: true, data: body.data ?? null };
  } catch {
    hardNavigate(href);
    return { ok: false };
  }
}

/** What a loader resolves to, minus a Response it may return instead of data. */
export type LoaderData<L> = L extends (...args: never[]) => infer R
  ? Exclude<Awaited<R>, Response>
  : undefined;

export interface PageProps<L = undefined> {
  data: LoaderData<L>;
  params: RouteParams;
}
```

In `packages/core/src/server/context.ts` add before `FastServerContext`:

```ts
/** The request's path and matched route pattern, so `url` on the server is per request. */
export interface RouteUrl {
  href: string;
  pattern: string;
}
```

and add `routeUrl?: RouteUrl;` as the last field of `FastServerContext`.

In `packages/core/src/router/url.ts`:
- add `import type { RouteUrl } from "../server/context";` to the imports;
- after `_setSSRUrl` (line 175) add:
```ts
let serverUrlSource: (() => RouteUrl | null) | null = null;

/**
 * Installed by the SSR layer. On the server, `url` then reads the current
 * request's scope rather than the process-wide singleton, whose computes never
 * re-run under SSR and so froze on their first read.
 */
export function _setServerUrlSource(source: (() => RouteUrl | null) | null): void {
  serverUrlSource = source;
}

function scopedUrl(): RouteUrl | null {
  if (!isSSR || serverUrlSource === null) return null;
  return serverUrlSource();
}
```
- replace the getters `href`, `pathname`, `hash`, `query`, `params` in `publicStore` (lines 100-127) so each consults the scope first; `pending`, `from`, `to` and the `href` setter stay as they are:
```ts
    get href() {
      return scopedUrl()?.href ?? stateStore.href;
    },
    // (setter and pending/from/to unchanged)
    get pathname() {
      const scoped = scopedUrl();
      return scoped === null ? pathnameNode.value : new URL(scoped.href, "http://localhost").pathname;
    },
    get hash() {
      const scoped = scopedUrl();
      return scoped === null ? hashNode.value : new URL(scoped.href, "http://localhost").hash;
    },
    get query() {
      const scoped = scopedUrl();
      if (scoped === null) return queryNode.value;
      return Object.fromEntries(new URL(scoped.href, "http://localhost").searchParams.entries());
    },
    get params() {
      const scoped = scopedUrl();
      if (scoped === null) return paramsNode.value;
      return matchPattern(scoped.pattern, new URL(scoped.href, "http://localhost").pathname);
    },
```

Create `packages/core/src/ssr/server-url.ts`:

```ts
import { withRequestContext } from "../rpc/context";
import { _setServerUrlSource } from "../router/url";
import { serverStorage } from "../server/context";

_setServerUrlSource(() => serverStorage.getStore()?.routeUrl ?? null);

/**
 * Runs `fn` with `url` on the server answering for `request` and its matched
 * `pattern`. Inherits a scope a middleware already opened, so the session it
 * assigned is still there.
 */
export async function runWithServerUrl<T>(
  request: Request,
  pattern: string,
  fn: () => Promise<T>,
): Promise<T> {
  const target = new URL(request.url);
  const routeUrl = { href: target.pathname + target.search, pattern };
  const ambient = serverStorage.getStore();
  if (ambient !== undefined) return serverStorage.run({ ...ambient, routeUrl }, fn);
  return withRequestContext(request, () => {
    const created = serverStorage.getStore();
    return created === undefined ? fn() : serverStorage.run({ ...created, routeUrl }, fn);
  });
}
```

In `packages/core/src/ssr/render.ts`:
- add `import "./server-url";` to the imports (installs the url source wherever SSR runs);
- in the `context` literal (lines 134-145) add `routeUrl: ambient?.routeUrl,` after `request`;
- replace line 176 with:
```ts
  // Loader and query values are user content; escaping "<" keeps "</script>" inside the JSON.
  const stateJson = JSON.stringify(stateData).replace(/</g, "\\u003c");
  const stateScript = `<script id="fast-state" type="application/json">${stateJson}</script>`;
```

In `packages/core/src/router/routes.ts` add to `RouteConfig` after `serverNav` (line 36):
```ts
  // The page exports a loader (PRD-74): client navigation fetches its data before rendering.
  loader?: boolean;
```
and `loader?: boolean;` to `CompiledRoute` after `serverNav` (line 78).

In `packages/core/src/index.ts` add:
```ts
export {
  LOADER_STATE_KEY,
  type LoaderData,
  type PageProps,
  pageProps,
} from "./router/loader";
```

- [ ] **Step 4: Rewrite the Outlet for loader routes and per-URL remounts**

In `packages/core/src/dom/layout-outlet.ts`:
- add to the imports: `import { fetchLoaderData, LOADER_STATE_KEY, pageProps, takeBootLoaderData } from "../router/loader";` and `import type { RouteParams } from "../router/match-path";`;
- after line 61 add `if (typeof document !== "undefined") _readBootState(LOADER_STATE_KEY);` with the comment `// Read at load for the same reason: a production client mount empties #root first.`;
- replace lines 150-155 (`currentComponent` and `currentHref` declarations with their comments) with:
```ts
  // Track the currently rendered component to detect layout / page changes.
  let currentComponent: AnyComponent | undefined;

  // The path and query on screen. A page remounts when it changes, so two URLs
  // of one route never share a page instance or its loader data.
  let currentKey: string | null = null;

  // Bumped by every render decision. A load that finishes after a newer
  // navigation began sees a stale token and drops its result.
  let renderToken = 0;
```
- replace `applyServerNav` (lines 194-251) with:
```ts
  async function applyServerNav(
    href: string,
    page: AnyComponent,
    params: RouteParams,
    token: number,
  ): Promise<void> {
    if (!start.parentNode) return;
    const covered = isCoveredByMiddleware(url.pathname);
    try {
      const res = await fetch(href, { headers: { "X-Fast-Nav": "1" } });
      if (covered && !res.ok) throw new Error(`Navigation refused with ${res.status}`);
      const partial = (await res.json()) as {
        html?: string;
        head?: { title?: string };
        state?: Record<string, unknown>;
        redirect?: string;
      };
      if (token !== renderToken) return;

      if (typeof partial.redirect === "string") {
        _hardNavigate(partial.redirect);
        return;
      }
      if (partial.head?.title && typeof document !== "undefined") {
        document.title = partial.head.title;
      }

      const loaded = partial.state?.[LOADER_STATE_KEY] as { data?: unknown } | undefined;
      const tpl = document.createElement("template");
      tpl.innerHTML = partial.html ?? "";
      const frag = tpl.content;
      _hydrateInto(
        frag,
        () => {
          page(pageProps(params, loaded?.data));
        },
        partial.state ?? {},
      );

      clearContent();
      start.parentNode?.insertBefore(frag, end);
    } catch {
      if (covered) {
        _hardNavigate(href);
        return;
      }
      if (token !== renderToken) return;
      // Fallback: render the page client-side so navigation never dead-ends.
      clearContent();
      start.parentNode?.insertBefore(page(pageProps(params, undefined)), end);
    }
  }
```
  (Keep the explanatory comments from the old version above the redirect and the template parse.)
- replace `update()` and the subscription (lines 253-396) with:
```ts
  function currentHrefKey(): string {
    try {
      const parsed = new URL(url.href, "http://localhost");
      return parsed.pathname + parsed.search;
    } catch {
      return url.pathname;
    }
  }

  /** Builds `component` with `props` between the anchors, or adopts the server DOM while hydrating. */
  function mount(component: AnyComponent, props: Record<string, unknown>, isPage: boolean): void {
    // A page never reaches h(), so this is the only place it can be recorded for
    // hot replacement. Layouts are left out: rebuilding one rebuilds the whole page.
    const hotId = isPage ? componentId(component) : undefined;
    let hot: ReturnType<typeof buildInstance> | null = null;
    let node: Node;
    if (hotId === undefined) {
      node = component(props);
    } else {
      hot = buildInstance(hotId, componentSignature(component), () => component(props), props);
      node = hot.result;
    }

    // Taken from the document: while hydrating the component returns a throwaway
    // fragment, and the server-rendered nodes are the ones on screen.
    const registerHot = (): void => {
      if (hot === null) return;
      const live: Node[] = [];
      for (let n = start.nextSibling; n !== null && n !== end; n = n.nextSibling) live.push(n);
      adoptInstanceAt(hot.instance, live);
    };

    if (isHydrating) {
      registerHot();
      isFirstRender = false;
      return;
    }
    const parent = start.parentNode;
    if (!parent) return;
    parent.insertBefore(node, end);
    registerHot();
    // Depth-1 skips its first render: the outer Outlet's pass covers it.
    if (node instanceof Element && (depth === 0 || !isFirstRender)) fireMountLifecycles(node);
    isFirstRender = false;
  }

  function update(): void {
    const match = matchRoute(url.pathname);
    const key = currentHrefKey();

    let nextComponent: AnyComponent | undefined;
    let isLayout = false;
    const layouts = match?.route.layouts;
    if (layouts && layouts.length > depth) {
      nextComponent = layouts[depth] as AnyComponent;
      isLayout = true;
    } else if (depth === 0 && !layouts && match?.route.layout) {
      nextComponent = match.route.layout as AnyComponent;
      isLayout = true;
    } else {
      nextComponent = match?.route.page as AnyComponent | undefined;
    }

    // Server-driven navigation (PRD-33.4), forced for middleware-covered paths (PRD-48).
    const serverNav =
      match?.route.serverNav === true || (match !== null && isCoveredByMiddleware(url.pathname));
    if (!isLayout && serverNav && match !== null && !isSSR && !isHydrating) {
      if (nextComponent === currentComponent && key === currentKey) return;
      currentComponent = nextComponent;
      currentKey = key;
      const token = ++renderToken;
      setActivePattern(match.route.path);
      void applyServerNav(key, nextComponent as AnyComponent, match.params as RouteParams, token);
      return;
    }

    // Layouts persist across navigations; a page remounts whenever its URL changes.
    if (nextComponent === currentComponent && (isLayout || key === currentKey)) {
      if (match) setActivePattern(match.route.path);
      return;
    }

    currentComponent = nextComponent;
    currentKey = key;
    const token = ++renderToken;
    if (match) setActivePattern(match.route.path);

    if (!nextComponent) {
      if (!isHydrating) clearContent();
      return;
    }
    if (isLayout) {
      if (!isHydrating) clearContent();
      mount(nextComponent, { children: Outlet({ depth: depth + 1 }) }, false);
      return;
    }

    const params = match ? (match.params as RouteParams) : {};
    if (match?.route.loader === true && !isSSR) {
      // The first render uses what the server rendered with, hydrating or not
      // (production mounts client-side over the same state).
      const boot = takeBootLoaderData(key);
      if (boot.found) {
        if (!isHydrating) clearContent();
        mount(nextComponent, pageProps(params, boot.data), true);
        return;
      }
      const page = nextComponent;
      void fetchLoaderData(key, _hardNavigate).then((outcome) => {
        if (!outcome.ok || token !== renderToken) return;
        clearContent();
        mount(page, pageProps(params, outcome.data), true);
      });
      return;
    }

    if (!isHydrating) clearContent();
    mount(nextComponent, pageProps(params, undefined), true);
  }

  // href rather than pathname, so a query-only change reaches a loader that reads it.
  if (!isSSR) {
    const hrefSignal = compute(() => url.href);
    hrefSignal.subscribe(() => update());
  }
```
- in `_renderOutletSSR` (lines 452-473) add `data?: unknown;` to the options type, destructure `data`, and change `page(params)` to `page(pageProps(params as RouteParams, data))`.

- [ ] **Step 5: Run the core tests to verify they pass**

Run: `bun test packages/core/tests/`
Expected: PASS. `hydrated-page.test.ts`, `hydrate-outlet.test.ts` and `layout-root-style.test.ts` call `_renderOutletSSR` without `data` and must still pass; if a hydration test now sees `params`/`data` keys it did not expect, assert on the rendered output rather than on the props object.

- [ ] **Step 6: Write the failing CLI, compiler, scanner and type tests**

Create `packages/cli/tests/route-loader.test.ts`:

```ts
import { describe, expect, it } from "bun:test";

import { loaderReply, runLoader } from "../src/route-loader";

const args = {
  params: { id: "7" },
  query: { tab: "x" },
  request: new Request("http://localhost/items/7?tab=x"),
  locals: {},
};

describe("runLoader() - per request", () => {
  it("reports none when the module has no loader", async () => {
    expect(await runLoader({}, args, "/items/:id")).toEqual({ kind: "none", data: undefined });
  });

  it("calls the loader with params, query, request and locals", async () => {
    const seen: unknown[] = [];
    const module = {
      loader: async (input: typeof args) => {
        seen.push(input);
        return { id: input.params.id, when: new Date(Date.UTC(2026, 0, 2)) };
      },
    };
    expect(await runLoader(module, args, "/items/:id")).toEqual({
      kind: "data",
      data: { id: "7", when: "2026-01-02T00:00:00.000Z" },
    });
    expect(seen).toEqual([args]);
  });

  it("passes a returned Response through", async () => {
    const result = await runLoader({ loader: () => Response.redirect("http://localhost/login", 302) }, args, "/x");
    expect(result.kind).toBe("response");
  });

  it("throws naming the route for data that is not JSON", async () => {
    await expect(runLoader({ loader: () => ({ id: 1n }) }, args, "/items/:id")).rejects.toThrow(/\/items\/:id/);
  });
});

describe("loaderReply() - the X-Fast-Loader answer", () => {
  it("answers data as JSON", async () => {
    expect(await loaderReply({ kind: "data", data: { a: 1 } }).json()).toEqual({ data: { a: 1 } });
    expect(await loaderReply({ kind: "none", data: undefined }).json()).toEqual({ data: null });
  });

  it("turns a redirect into { redirect } for the client to follow", async () => {
    const reply = loaderReply({ kind: "response", response: Response.redirect("http://localhost/login", 302) });
    expect(await reply.json()).toEqual({ redirect: "http://localhost/login" });
  });

  it("passes any other Response through", () => {
    const notFound = new Response("gone", { status: 404 });
    expect(loaderReply({ kind: "response", response: notFound })).toBe(notFound);
  });
});
```

In `packages/compiler/tests/strip-server-exports.test.ts` add:

```ts
  it("removes export async function loader", () => {
    const out = strip(`export async function loader() { return { secret: 1 }; }\n${PAGE}`);
    expect(out).not.toContain("secret");
    expect(out).toContain("function Page()");
  });
```

In `packages/core/tests/router/scan-static.test.ts`, inside `describe("scanRoutes() - static export analysis", ...)` add:

```ts
  it("rejects a loader with no page in the same file", async () => {
    const LONE = join(DIR, "lone-loader-case");
    write(LONE, "data.ts", `export async function loader() { return {}; }`);
    await expect(scanRoutes(LONE)).rejects.toThrow(/data\.ts[\s\S]*default export/);
  });
```

Create `packages/cli/tests/loader-types.test.ts`:

```ts
import { afterAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { createRouteIndex } from "../../core/src/router/scanner";
import { writeRouteMap } from "../src/route-map";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

const DIR = fixtureDir("loader-types");

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

describe("PageProps<typeof loader> - loader data into the page", () => {
  it(
    "types data from the loader and drops a Response branch",
    () => {
      writeFixture(DIR, {
        "pages/items/[id].ts": `import type { LoaderArgs, PageProps } from "@fast/core";
export async function loader({ params }: LoaderArgs<"/items/[id]">): Promise<{ name: string; count: number } | Response> {
  if (params.id === "old") return Response.redirect("/items/new", 302);
  return { name: params.id, count: 1 };
}
export default function Item({ data }: PageProps<typeof loader>): string {
  const name: string = data.name;
  // @ts-expect-error count is a number
  const wrong: string = data.count;
  return name + wrong;
}
`,
        "pages/static.ts": `import type { PageProps } from "@fast/core";
export default function Static({ data }: PageProps): string {
  const nothing: undefined = data;
  return String(nothing);
}
`,
      });
      writeRouteMap(DIR, createRouteIndex(join(DIR, "pages")).files());
      const result = typecheck(DIR);
      expect(result.output).toBe("");
      expect(result.exitCode).toBe(0);
    },
    60_000,
  );
});
```

- [ ] **Step 7: Run them to verify they fail**

Run: `bun test packages/cli/tests/route-loader.test.ts packages/cli/tests/loader-types.test.ts packages/compiler/tests/strip-server-exports.test.ts packages/core/tests/router/scan-static.test.ts`
Expected: FAIL. `../src/route-loader` is missing, `loader` is not stripped, and the lone loader scans as a route.

- [ ] **Step 8: Implement the CLI loader, the strip and the scanner rule**

Create `packages/cli/src/route-loader.ts`:

```ts
import { toWireData } from "../../core/src/router/loader";
import type { RouteParams } from "../../core/src/router/match-path";
import type { Locals } from "../../core/src/server";

export interface LoaderCall {
  params: RouteParams;
  query: Record<string, string>;
  request: Request;
  locals: Locals;
}

export type LoaderResult =
  | { kind: "none"; data: undefined }
  | { kind: "data"; data: unknown }
  | { kind: "response"; response: Response };

/** Calls a page module's loader for this request. A returned Response answers the request instead. */
export async function runLoader(
  module: Record<string, unknown>,
  args: LoaderCall,
  routePath: string,
): Promise<LoaderResult> {
  const loader = module.loader;
  if (typeof loader !== "function") return { kind: "none", data: undefined };
  const value: unknown = await (loader as (input: LoaderCall) => unknown)(args);
  if (value instanceof Response) return { kind: "response", response: value };
  return { kind: "data", data: toWireData(value, routePath) };
}

/** The answer to a client navigation's `X-Fast-Loader` request. A redirect becomes JSON the client follows. */
export function loaderReply(result: LoaderResult): Response {
  if (result.kind !== "response") return Response.json({ data: result.data ?? null });
  const location = result.response.headers.get("location");
  const isRedirect = result.response.status >= 300 && result.response.status < 400;
  if (isRedirect && location !== null) return Response.json({ redirect: location });
  return result.response;
}
```

In `packages/compiler/src/index.ts` line 1225 add `"loader"` to `SERVER_EXPORT_NAMES` (after `"socket"`).

In `packages/core/src/router/scanner.ts` `readOne`, directly after the `ROUTE_EXPORT_NAMES` check add:
```ts
    if (exports.names.includes("loader") && !exports.names.includes("default")) {
      broken.set(
        filePath,
        new RouteTableError(
          `${filePath} exports loader but no default export. A loader's data goes to the ` +
            `page in the same file, so add the page or move the loader into it.`,
        ),
      );
      return;
    }
```

- [ ] **Step 9: Run them to verify they pass**

Run: `bun test packages/cli/tests/route-loader.test.ts packages/cli/tests/loader-types.test.ts packages/compiler/tests/strip-server-exports.test.ts packages/core/tests/router/`
Expected: PASS.

- [ ] **Step 10: Call the loader in the SSR pipeline**

In `packages/cli/src/index.ts`:
- add imports at the top: `import { LOADER_STATE_KEY, pageProps } from "../../core/src/router/loader";`, `import type { RouteParams } from "../../core/src/router/match-path";`, `import { runWithServerUrl } from "../../core/src/ssr/server-url";`, `import { loaderReply, runLoader } from "./route-loader";`
- wrap the page handler in the request's url scope: change `return withMiddleware(req, async (): Promise<Response> => {` (line 1934) to `return withMiddleware(req, () => runWithServerUrl(req, route.path, async (): Promise<Response> => {`, and the `});` that closes that call (line 2357, right after the catch block that returns the 500 page) to `}));`. The module import below now runs inside the scope, so a legacy module-level `query()` reading `url.params` sees this request.
- replace `const routeParams = match?.params || {};` (line 1979) with:
```ts
              const routeParams = (match?.params ?? {}) as RouteParams;
              const loaderArgs = {
                params: routeParams,
                query: Object.fromEntries(url.searchParams),
                request: req,
                locals: {},
              };

              // A client navigation to a route with a loader asks for its data alone.
              if (req.headers.get("x-fast-loader") === "1") {
                return loaderReply(await runLoader(metaModule, loaderArgs, route.path));
              }
```
- in the nav partial branch, replace `const full = await renderToString(() => Page(routeParams), {` (line 2013) with:
```ts
                  const navLoad = await runLoader(metaModule, loaderArgs, route.path);
                  if (navLoad.kind === "response") return loaderReply(navLoad);
                  if (navLoad.kind === "data") {
                    navQueryState[LOADER_STATE_KEY] = { href: url.pathname + url.search, data: navLoad.data };
                  }
                  const full = await renderToString(() => Page(pageProps(routeParams, navLoad.data)), {
```
- immediately before `const renderFactory = async () => {` (line 2047) add:
```ts
              const pageLoad = await runLoader(metaModule, loaderArgs, route.path);
              // A loader may answer for the page: a redirect, a 404.
              if (pageLoad.kind === "response") return pageLoad.response;
              const pageData = pageLoad.kind === "data" ? pageLoad.data : undefined;
              if (pageLoad.kind === "data") {
                hydrationState[LOADER_STATE_KEY] = { href: url.pathname + url.search, data: pageData };
              }
```
- in the `_renderOutletSSR({` call (line 2100) add `data: pageData,` after `params: routeParams,`.
- in Task 1's `pageRoutesFrom`, add `loader: entry.hasLoader,` to each mapped route; in the boot `routeEntries.push` (Task 1 version) append `, loader: ${r.loader === true}` before the closing ` }`.
- in `build`, make the route list carry the flag: `.map((entry) => ({ path: entry.path, filePath: entry.filePath, loader: entry.hasLoader }))`, and change the client entry line (2606-2608) to:
```ts
      routeEntries.push(
        `{ path: "${r.path}", page: Route${i}${(await Bun.file(layoutPath).exists()) ? ", layout: Layout" : ""}, loader: ${r.loader} }`,
      );
```

- [ ] **Step 11: Add the e2e fixture and spec**

Create `tests/e2e/fixture-app/pages/loader/[id].tsx`:

```tsx
import { compute, type LoaderArgs, type PageProps, state } from "@fast/core";

// Counts loader calls per process: a per-request loader runs once per request,
// not once per module evaluation.
let calls = 0;

export async function loader({
  params,
  query,
}: LoaderArgs<"/loader/[id]">): Promise<{ id: string; tab: string; when: Date; calls: number }> {
  calls += 1;
  return { id: params.id, tab: query.tab ?? "", when: new Date(Date.UTC(2026, 0, 2)), calls };
}

export default function LoaderPage({ data }: PageProps<typeof loader>): Node {
  const bumps = state(0);
  return (
    <section>
      <h1 data-testid="loader-id">{`loader-${data.id}`}</h1>
      <p data-testid="loader-tab">{`tab-${data.tab}`}</p>
      <p data-testid="loader-when">{String(data.when)}</p>
      <button type="button" data-testid="bump" onClick={() => (bumps.value += 1)}>
        {compute(() => String(bumps.value))}
      </button>
      <a href="/loader/2" data-testid="go-two">
        Two
      </a>
      <a href="/loader/1?tab=x" data-testid="go-tab">
        Tab
      </a>
    </section>
  ) as Node;
}
```

Create `tests/e2e/loader.spec.ts`:

```ts
// PRD-74 FR5: loader runs per request, its data hydrates, and navigation reloads it.
import { expect, type Page, test } from "@playwright/test";

/** Clicks until the page answers, which is when hydration (or the client mount) is done. */
async function interactive(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByTestId("bump").click();
    await expect(page.getByTestId("bump")).not.toHaveText("0", { timeout: 500 });
  }).toPass();
}

function trackLoaderRequests(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.headers()["x-fast-loader"] !== "1") return;
    const target = new URL(request.url());
    calls.push(target.pathname + target.search);
  });
  return calls;
}

test.describe("loader export", () => {
  test("each request runs the loader with its own params", async ({ request }) => {
    const one = await (await request.get("/loader/1")).text();
    const two = await (await request.get("/loader/2")).text();
    expect(one).toContain("loader-1");
    expect(two).toContain("loader-2");
    expect(two).not.toContain("loader-1");
  });

  // Review Focus 3: a Date is the same string on both sides of hydration.
  test("a Date reaches the page as the same JSON string on server and client", async ({ page, request }) => {
    expect(await (await request.get("/loader/1")).text()).toContain("2026-01-02T00:00:00.000Z");
    await page.goto("/loader/2");
    await interactive(page);
    await page.getByTestId("go-tab").click();
    await expect(page.getByTestId("loader-when")).toHaveText("2026-01-02T00:00:00.000Z");
  });

  test("the first load uses the server's data and fetches nothing", async ({ page }) => {
    const calls = trackLoaderRequests(page);
    await page.goto("/loader/1");
    await interactive(page);
    expect(calls).toEqual([]);
  });

  test("client navigation fetches loader data and remounts the page", async ({ page }) => {
    const calls = trackLoaderRequests(page);
    await page.goto("/loader/1");
    await interactive(page);
    await page.getByTestId("go-two").click();
    await expect(page.getByTestId("loader-id")).toHaveText("loader-2");
    await expect(page.getByTestId("bump")).toHaveText("0");
    expect(calls).toEqual(["/loader/2"]);
  });

  test("a query-only navigation reruns the loader", async ({ page }) => {
    await page.goto("/loader/1");
    await interactive(page);
    await page.getByTestId("go-tab").click();
    await expect(page.getByTestId("loader-tab")).toHaveText("tab-x");
  });
});
```

In `playwright.start.config.ts` change `testMatch: ["socket.spec.ts"],` to `testMatch: ["socket.spec.ts", "loader.spec.ts"],`.

- [ ] **Step 12: Move the starter's article and drafts data to loaders**

Append to `apps/starters/blog/lib/articles.server.ts`:

```ts
import { session } from "../session";

/** The article as this request's viewer may see it: an author sees their own draft. */
export async function articleForRequest(
  slug: string,
  request: Request,
): Promise<{ article: Article | null; comments: Comment[] }> {
  const viewer = (await session.get(request))?.email ?? null;
  return findArticleWithComments(slug, viewer);
}

/** The signed-in author's drafts; nobody's when signed out. */
export async function draftsForRequest(request: Request): Promise<Article[]> {
  const user = await session.get(request);
  if (!user) return [];
  return db._db
    .query(`SELECT ${COLUMNS} FROM articles WHERE status = 'draft' AND author = ? ORDER BY createdAt DESC`)
    .all(user.email) as Article[];
}
```
Move the new `import { session } from "../session";` up beside `import db from "../db";` (oxfmt sorts it), and update the file's header comment: the readers are reached from page loaders, which the client build strips, and through the `.server` stub.

Replace `apps/starters/blog/pages/articles/[slug]/page.tsx` lines 1-46 (imports through the old `ArticlePage` signature and its three computes) with:

```tsx
import { compute, For, type LoaderArgs, type PageProps, Show, state } from "@fast/core";

import { articleForRequest } from "../../../lib/articles.server";
import { Button } from "../../_ui/button";
import { Input } from "../../_ui/input";

interface ArticleRow {
  id: number;
  slug: string;
  title: string;
  body: string;
  author: string;
  likes: number;
  createdAt: string;
}
interface CommentRow {
  id: number;
  author: string;
  body: string;
  createdAt: string;
}
interface ArticleData {
  article: ArticleRow | null;
  comments: CommentRow[];
}

// Per request, with the visitor's session, so each URL renders its own article
// on the server and an author sees their own draft.
export async function loader({ params, request }: LoaderArgs<"/articles/[slug]">): Promise<ArticleData> {
  const found = await articleForRequest(params.slug, request);
  return { article: found.article as ArticleRow | null, comments: found.comments as CommentRow[] };
}

export default function ArticlePage({ params, data }: PageProps<typeof loader>) {
  const slug = String(params.slug);
  const current = state<ArticleData>(data);
  const article = compute<ArticleRow | null>(() => current.value.article);
  const comments = compute<CommentRow[]>(() => current.value.comments);
  const likes = compute(() => current.value.article?.likes ?? 0);

  async function refresh(): Promise<void> {
    const res = await fetch(`/api/articles/${slug}`);
    if (res.ok) current.value = (await res.json()) as ArticleData;
  }
```

and in the rest of the component: replace each `q.refetch();` (in `like` and `addComment`) with `await refresh();`, and change the fallback text `Loading…` to `Article not found.` (the testid `not-found` stays).

Replace `apps/starters/blog/pages/drafts/page.tsx` lines 1-17 (imports, the comment, `loadDrafts`, and the component's first three lines) with:

```tsx
import { compute, For, type LoaderArgs, type PageProps, Show, state } from "@fast/core";

import { draftsForRequest } from "../../lib/articles.server";
import type { Article } from "../page";

// Drafts are per user: the loader reads the session from this request, so the
// server renders the right list and the browser fetches nothing on load.
export async function loader({ request }: LoaderArgs<"/drafts">): Promise<{ articles: Article[] }> {
  return { articles: (await draftsForRequest(request)) as Article[] };
}

export default function Drafts({ data }: PageProps<typeof loader>) {
  const drafts = state<Article[]>(data.articles);
```

and change `<Show when={compute(() => drafts.value.length === 0 && !draftsQuery.loading.value)}>` to `<Show when={compute(() => drafts.value.length === 0)}>`.

In `apps/starters/blog/e2e/article-ssr.spec.ts` replace lines 3-8 with:

```ts
// PRD-74: the article page's loader runs per request, so direct loads of two
// different articles each render their own article on the server.
test.describe("article pages render on the server", () => {
```

(deleting the `// PRD-69: ...` comment and `test.fail();`).

- [ ] **Step 13: Document loaders**

Create `docs/routing/loaders.mdx`:

````md
# Loaders

A page's data, loaded on the server per request and handed to the page as `data`.

## API

```ts
import type { LoaderArgs, PageProps } from "@fast/core";

export async function loader(args: LoaderArgs<"/users/[id]">): Promise<T | Response>;
//   args.params   typed from the route map
//   args.query    Record<string, string>
//   args.request  the incoming Request (cookies, headers)
//   args.locals   values middleware provided

export default function Page({ data, params }: PageProps<typeof loader>) {}
```

The loader runs on every request for the page, is awaited before rendering, and its return value travels to the browser as JSON in `#fast-state`. Return a `Response` instead of data to answer for the page (a redirect, a 404). A `loader` needs a default export in the same file. It never reaches the client bundle.

## Why

Data that depends on the request (the URL's params, the visitor's session) cannot live in module scope: a module is evaluated once per process, so a module-level `query()` reading `url.params` rendered the first visitor's article for everyone. A function called per request has no such ambiguity, and because it only runs on the server it can read the database directly.

## How to use

```tsx
// pages/articles/[slug].tsx
export async function loader({ params, request }: LoaderArgs<"/articles/[slug]">) {
  return articleForRequest(params.slug, request);
}

export default function Article({ data }: PageProps<typeof loader>) {
  return <h1>{data.article?.title}</h1>;
}
```

On a client navigation the router fetches the next page's data (`X-Fast-Loader: 1`) before rendering it. Moving between two URLs of the same route, `/articles/a` to `/articles/b` or a query change, remounts the page with fresh data. Values cross as JSON: a `Date` arrives as its ISO string on both server and client, and a value JSON cannot hold (a `BigInt`) fails naming the route.

## Compared with

| | Fast | Next.js App Router | Remix |
|---|---|---|---|
| Where data loads | `loader` export, per request | async server component | `loader` export |
| Typed into the page | `PageProps<typeof loader>` | props of the component | `useLoaderData<typeof loader>()` |
| Client navigation | fetches the loader's JSON | RSC payload | fetches the loader's JSON |

## Examples

`apps/starters/blog/pages/articles/[slug]/page.tsx` and `pages/drafts/page.tsx` (session-aware loaders); `tests/e2e/fixture-app/pages/loader/[id].tsx` (params, query, a `Date`, remount on navigation).
````

In `docs/README.md` line 26 add `, [loaders](routing/loaders.mdx)` after the export-based routing link.

- [ ] **Step 14: Run every affected suite**

Run: `bun test packages/ --timeout 20000 && bunx playwright test && bun run test:e2e:start && bunx playwright test --config apps/starters/blog/playwright.config.ts && bunx playwright test --config apps/blog/playwright.config.ts && bunx playwright test --config apps/riffline/playwright.config.ts`
Expected: PASS. `article-ssr.spec.ts` now passes as a normal test. `apps/blog/e2e/eager-route-queries.spec.ts` stays expected-fail (PRD-69). The fixture's `pages/user/[id]` reactive spec still passes: the page now remounts on `:id` change and its `query()` reads the new `url.params`.

- [ ] **Step 15: Mark the task, check, commit**

Set task 4 `"passes": true` in `prds/prd-74-export-routes/prd.json`, then:

```bash
bun run format && bun run check
git add -A packages/core packages/compiler packages/cli tests/e2e playwright.start.config.ts \
  apps/starters/blog docs/routing/loaders.mdx docs/README.md prds/prd-74-export-routes/prd.json
git commit -F - <<'EOF'
feat(prd-74): loader export, per-request route data

A page's loader runs per request on the server; its JSON value is passed to
the page as data, serialized for hydration, and fetched on client navigation.
Two URLs of one route remount the page. url on the server reads a per-request
scope, fixing PRD-69's frozen url.params, and the state script escapes "<".

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 5: Drop the `page` and `route` aliases and migrate everything

Only `index` adds no URL segment. A file named `page.tsx` or `route.ts` serves `/.../page` or `/.../route`, and `fast dev` prints a one-line hint the first time it sees one. Every app, template, doc and `PRODUCT.md` moves to the new names (FR4). Maps to `prd.json` task 5.

**Files:**
- Modify: `packages/core/src/router/segments.ts` (`convertSegment`: only `index` maps to `""`)
- Modify: `packages/core/src/router/scanner.ts` (add `legacyAliasHint`)
- Modify: `packages/cli/src/route-table.ts` (add `noteLegacyAliases`)
- Modify: `packages/cli/src/index.ts`: dev boot and watcher (Task 1/2 blocks: print hints), `fast new` scaffold lines 458-460 and 630 (`pages/index.tsx`), source comments at lines 283, 347 (deleted in Task 2), 1288-1290, 1954
- Test (create): `packages/core/tests/router/legacy-aliases.test.ts`; add a describe to `packages/cli/tests/route-table.test.ts`
- Modify tests that rely on the aliases (rule in Step 5): `packages/core/tests/router/scan-routes.test.ts`, `packages/core/tests/router/scan-routes-errors.test.ts`, `packages/core/tests/router/route-handlers.test.ts`, `packages/core/tests/adapters/api-routes-e2e.test.ts`, `packages/cli/tests/route-table.test.ts`, `packages/create-fast/tests/scaffold.test.ts` (lines 133-134, 158, 253, 261, 287, 323, 905, 971, 1006, 1056-1057, 1070, 1074), `packages/create-fast/tests/starters.test.ts` (lines 109, 118, 189), `packages/create-fast/tests/starter-fixture.ts:39`
- Rename (rule in Step 6): every `page.tsx` and `route.ts` under `apps/riffline/pages`, `apps/blog/pages`, `apps/playground/pages`, `apps/website/pages`, `apps/starters/blog/pages`, `tests/e2e/fixture-app/pages`, `packages/create-fast/templates/*/pages` (87 files before Task 3 removed two `ws.ts`)
- Modify imports of renamed files: `apps/blog/pages/drafts/index.tsx:3`, `apps/starters/blog/pages/drafts/index.tsx:3`
- Modify comments naming the old files: `packages/cli/src/build.ts:54,62-63,78`, `packages/cli/src/route-table.ts` (the `RouteEntry.files` comment), `packages/cli/src/studio/routes.ts:2`, `packages/core/src/router/routes.ts:44,58-59`, `packages/core/src/adapters/types.ts:9`, `packages/core/src/adapters/elysia.ts:25-29,59`, `apps/blog/session.ts:1`, `apps/starters/blog/session.ts:1`
- Modify docs: `docs/compare/nextjs.mdx`, `docs/concepts/server-client-boundary.mdx`, `docs/getting-started/index.mdx`, `docs/getting-started/installation.mdx`, `docs/getting-started/minimal-app.mdx`, `docs/getting-started/studio.mdx`, `docs/realtime/realtime.mdx`, `docs/routing/export-based-routing.mdx`, `docs/routing/introduction.mdx`, `docs/routing/layouts-outlets.mdx`, `docs/routing/navigation.mdx`, `docs/server/context-and-api-routes.mdx`, `docs/server/server-functions.mdx`, `PRODUCT.md`, `apps/riffline/README.md:40`, `apps/starters/blog/README.md:22-27`
- Create: `prds/prd-74-export-routes/solution-note.md`
- Modify: `prds/prd-74-export-routes/prd.json` (task 5 `passes`), regenerate `prds/INDEX.md`

**Interfaces:**
- Consumes: Task 1 `RouteFileInfo`, `RouteIndex.files()`; Task 2 `RouteFileInfo.id`, `routeIdFor` (which calls `convertSegment`, so ids follow automatically).
- Produces:
  - `packages/core/src/router/scanner.ts`: `export function legacyAliasHint(info: RouteFileInfo, dir: string): string | null`
  - `packages/cli/src/route-table.ts`: `export function noteLegacyAliases(files: RouteFileInfo[], dir: string, seen: Set<string>, log: (line: string) => void): void`

- [ ] **Step 1: Write the failing tests**

Create `packages/core/tests/router/legacy-aliases.test.ts`:

```ts
import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { createRouteIndex, legacyAliasHint, scanRoutes } from "../../src/router/scanner";

// PRD-74 FR4: index is the only filename that adds no segment.

const DIR = join(process.cwd(), "temp-pages-legacy-aliases");
const PAGE = `export default function Page() { return null; }`;

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

afterAll(() => rmSync(DIR, { recursive: true, force: true }));

describe("page and route - ordinary names", () => {
  it("serves page.tsx and route.ts under their own segment", async () => {
    rmSync(DIR, { recursive: true, force: true });
    write("blog/page.tsx", PAGE);
    write("api/route.ts", `export const GET = () => 1;`);
    write("index.tsx", PAGE);
    write("docs/index.tsx", PAGE);
    const routes = await scanRoutes(DIR);
    expect(routes.map((r) => [r.path, r.id]).sort()).toEqual([
      ["/", "/"],
      ["/api/route", "/api/route"],
      ["/blog/page", "/blog/page"],
      ["/docs", "/docs"],
    ]);
  });
});

describe("legacyAliasHint() - the one-line dev hint", () => {
  it("names the URL the file now serves and the rename that restores the old one", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("blog/page.tsx", PAGE);
    const [file] = createRouteIndex(DIR).files();
    const hint = legacyAliasHint(file, DIR);
    expect(hint).toContain("pages/blog/page.tsx");
    expect(hint).toContain("/blog/page");
    expect(hint).toContain("index.tsx");
    expect(hint).toContain("serve /blog");
  });

  it("says nothing for index, any other name, or a file with a path override", () => {
    rmSync(DIR, { recursive: true, force: true });
    write("index.tsx", PAGE);
    write("about.tsx", PAGE);
    write("legacy/page.tsx", `export const path = "/old";\n${PAGE}`);
    for (const file of createRouteIndex(DIR).files()) expect(legacyAliasHint(file, DIR)).toBeNull();
  });
});
```

Append to `packages/cli/tests/route-table.test.ts` (add `noteLegacyAliases` to the import from `../src/route-table` and `import { createRouteIndex } from "../../core/src/router/scanner";`):

```ts
describe("noteLegacyAliases() - hint once per file", () => {
  it("prints each leftover page.tsx or route.ts once, and a new one when it appears", () => {
    const pages = join(DIR, "alias-pages");
    rmSync(pages, { recursive: true, force: true });
    mkdirSync(join(pages, "blog"), { recursive: true });
    writeFileSync(join(pages, "blog", "page.tsx"), PAGE);
    const lines: string[] = [];
    const seen = new Set<string>();
    const index = createRouteIndex(pages);

    noteLegacyAliases(index.files(), pages, seen, (line) => lines.push(line));
    noteLegacyAliases(index.files(), pages, seen, (line) => lines.push(line));
    expect(lines).toHaveLength(1);

    mkdirSync(join(pages, "api"), { recursive: true });
    writeFileSync(join(pages, "api", "route.ts"), `export const GET = () => 1;`);
    index.update(join(pages, "api"));
    noteLegacyAliases(index.files(), pages, seen, (line) => lines.push(line));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("/api/route");
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `bun test packages/core/tests/router/legacy-aliases.test.ts packages/cli/tests/route-table.test.ts`
Expected: FAIL. `legacyAliasHint` and `noteLegacyAliases` are not exported, and `blog/page.tsx` still scans as `/blog`.

- [ ] **Step 3: Implement**

In `packages/core/src/router/segments.ts` replace the alias branch of `convertSegment` with:

```ts
  // Only `index` names a file rather than a segment. `page` and `route` stopped
  // being aliases in PRD-74, so a leftover page.tsx serves /.../page.
  if (segment === "index") {
    return "";
  }
```

In `packages/core/src/router/scanner.ts` add:

```ts
const LEGACY_ALIASES = new Set(["page", "route"]);

/** For a file still named page or route: the URL it now serves and the rename that restores the old one. */
export function legacyAliasHint(info: RouteFileInfo, dir: string): string | null {
  if (info.exports.names.includes("path")) return null;
  const rel = relative(dir, info.filePath).split(sep).join("/");
  const name = rel.slice(rel.lastIndexOf("/") + 1);
  const stem = name.replace(/\.(tsx|ts|jsx|js)$/, "");
  if (!LEGACY_ALIASES.has(stem)) return null;
  const parent = info.routePath.slice(0, info.routePath.length - stem.length - 1) || "/";
  const extension = name.slice(stem.length);
  return (
    `[routes] pages/${rel} now serves ${info.routePath}: page and route are ordinary names ` +
    `since PRD-74. Rename it to index${extension} to serve ${parent}.`
  );
}
```

In `packages/cli/src/route-table.ts` add (and import `legacyAliasHint` and the `RouteFileInfo` type from the scanner):

```ts
/** Prints the leftover-alias hint once per file for the life of the dev server. */
export function noteLegacyAliases(
  files: RouteFileInfo[],
  dir: string,
  seen: Set<string>,
  log: (line: string) => void,
): void {
  for (const file of files) {
    if (seen.has(file.filePath)) continue;
    const hint = legacyAliasHint(file, dir);
    if (hint === null) continue;
    seen.add(file.filePath);
    log(hint);
  }
}
```

In `packages/cli/src/index.ts`, in the dev boot block where Task 2 calls `writeRouteMap(projectPath, routeIndex.files())`, add after it:

```ts
      noteLegacyAliases(routeIndex.files(), pagesDir, aliasHintsSeen, (line) => console.log(kleur.yellow(line)));
```

with `const aliasHintsSeen = new Set<string>();` declared just above the `if (routeIndex !== null)` block and `noteLegacyAliases` added to the `./route-table` import; repeat the same call in the watcher right after its `writeRouteMap` line, guarded by `if (routeIndex !== null)`. Change the `fast new` scaffold: line 458 comment to `// pages/index.tsx: demo page`, line 460 to `join(projectDir, "pages", "index.tsx"),`, line 630 to `console.log(kleur.green("  ✓ Created pages/index.tsx"));`.

- [ ] **Step 4: Run them to verify they pass**

Run: `bun test packages/core/tests/router/legacy-aliases.test.ts packages/cli/tests/route-table.test.ts`
Expected: the two new describes PASS; older tests that still use alias fixtures fail until Step 5.

- [ ] **Step 5: Move the remaining test fixtures to the new names**

Transformation rule for test fixture paths: a fixture file `X/page.tsx` becomes `X/index.tsx`, `X/route.ts` becomes `X/index.ts`, a root `page.tsx` becomes `index.tsx` and a root `route.ts` becomes `index.ts`; expected URLs do not change. Apply it to `packages/core/tests/router/scan-routes.test.ts`, `packages/core/tests/router/scan-routes-errors.test.ts`, `packages/core/tests/router/route-handlers.test.ts`, `packages/core/tests/adapters/api-routes-e2e.test.ts` and `packages/cli/tests/route-table.test.ts` (`classic/page.tsx` and `classic/route.ts` there become `classic/index.tsx` and `classic/index.ts`; the `file`/`methods.DELETE` assertions follow). Exceptions, rewritten as follows:
- `scan-routes.test.ts` `"treats explore.tsx, explore/index.tsx and explore/page.tsx alike"`: drop `"explore/page.tsx"` from the variant list and rename the test `"treats explore.tsx and explore/index.tsx alike"`.
- `scan-routes.test.ts` `"still supports the page.tsx and route.ts pair"`: rename to `"still supports a page and a handler file for one path"` (fixture now `classic/index.tsx` plus `classic/index.ts`).
- `route-handlers.test.ts` `"does not treat page.tsx as a route handler"`: keep the name and fixture `ignored/page.tsx`, and change the assertion to `expect(handlers.some((h) => h.path.startsWith("/ignored"))).toBe(false);`.
- `scan-routes-errors.test.ts` `"names both offending files, so the fix is obvious"`: fixture `explore/index.tsx`, and expect `join("explore", "index.tsx")`.

In the create-fast tests replace each literal `pages/page.tsx` with `pages/index.tsx` and each `pages/<dir>/page.tsx` with `pages/<dir>/index.tsx` at the lines listed under **Files** (`starters.test.ts:189` becomes `package/starters/blog/pages/index.tsx`). Replace the comment on `scaffold.test.ts:480` only if it names the file as the page to edit.

Run: `grep -rnE "(\"|/)(page\.tsx|route\.ts)\"" packages/*/tests | grep -v legacy-aliases | grep -v "ignored/page.tsx"`
Expected: no output except `packages/cli/tests/build.test.ts` and `packages/cli/tests/studio.test.ts`, whose `page.tsx` strings are path labels with no file behind them and stay.

- [ ] **Step 6: Rename the route files across apps and templates**

```bash
for root in apps/riffline/pages apps/blog/pages apps/playground/pages apps/website/pages \
  apps/starters/blog/pages tests/e2e/fixture-app/pages packages/create-fast/templates/*/pages; do
  find "$root" -name node_modules -prune -o \( -name page.tsx -o -name route.ts \) -print |
    while read -r file; do
      dir=$(dirname "$file")
      if [ "$(basename "$file")" = page.tsx ]; then git mv "$file" "$dir/index.tsx"; else git mv "$file" "$dir/index.ts"; fi
    done
done
sed -i '' 's#from "\.\./page"#from "../index"#' apps/blog/pages/drafts/index.tsx apps/starters/blog/pages/drafts/index.tsx
```

Verify:

```bash
find apps tests/e2e/fixture-app packages/create-fast/templates -path '*/node_modules' -prune -o \
  -path '*/pages/*' \( -name page.tsx -o -name route.ts -o -name ws.ts \) -print
grep -rnE 'from "[^"]*/(page|route|ws)"' apps tests/e2e packages/create-fast/templates --include='*.ts' --include='*.tsx' | grep -v node_modules
```

Expected: both print nothing. No directory holds both an `index.tsx` and an `index.ts` that answer the same method (the scan fails at startup if one does, naming both files).

Then update the comments listed under **Files**: replace `page.tsx` with `index.tsx` where it names a page file, and "`route.ts` handler" with "route handler (a `GET`/`POST`/... export)". Verify with `grep -rn "route\.ts\|page\.tsx\|ws\.ts" packages/*/src apps/*/session.ts apps/starters/blog/session.ts | grep -v scanner.ts`; expected: only `packages/cli/src/build.ts` lines that describe a path label (`pages/blog/index.tsx` style after the edit), so in fact no `page.tsx`.

- [ ] **Step 7: Move the docs, READMEs and PRODUCT.md to the new names**

Rules, applied to every file listed under **Files** (docs, `PRODUCT.md`, the two READMEs):
1. A page path `pages/<dir>/page.tsx` becomes `pages/<dir>.tsx`, and `pages/page.tsx` becomes `pages/index.tsx`. A handler path `pages/<dir>/route.ts` becomes `pages/<dir>.ts`. Keep code inside the snippet unchanged unless rule 3 applies.
2. A sentence describing `page`, `route` or `ws` as special filenames or aliases becomes: "Only `index` adds no URL segment. Any other filename, `page` and `route` included, is a segment; `fast dev` prints a hint for a leftover `page.tsx` or `route.ts`."
3. A `pages/<dir>/ws.ts` example becomes a `socket` export in `pages/<dir>.tsx` written with `defineSocket` (as in `docs/realtime/realtime.mdx` after Task 3), and `channel("/ws/...")` URLs follow the file path.
4. `docs/routing/introduction.mdx:35` drops `scanPages` from the API list; `scanRouteHandlers` is listed under `@fast/core/server`.
5. In `docs/routing/export-based-routing.mdx` `## Why`, the paragraph that begins "The starting point was a complaint about ceremony" ends with: "PRD-74 finished the job: `page` and `route` are no longer aliases, the URL comes from the file path or `export const path`, and a WebSocket is a `socket` export rather than a `ws.ts` file."
6. `PRODUCT.md` route config objects stay (out of scope); only file names and the routing description change.
7. `apps/riffline/README.md:40` becomes `pages/      Routes. A default export renders, GET/POST/... serve, a socket export upgrades.`; `apps/starters/blog/README.md:22-27` names `pages/index.tsx`, `pages/articles/[slug]/index.tsx` (and "a loader per request" instead of "`query()` refetched"), `pages/new/index.tsx`, `pages/drafts/index.tsx` ("loader reads the session"), `pages/login/index.tsx`, `pages/api/**/index.ts`.
8. `apps/riffline/EDGE-CASES.md` is a historical log and is not edited.

Verify: `grep -rnE "page\.tsx|route\.ts|ws\.ts|scanPages" docs PRODUCT.md apps/riffline/README.md apps/starters/blog/README.md`
Expected: only lines that state the rule from item 2 (the leftover-file hint).

- [ ] **Step 8: Run every suite**

```bash
bun test packages/ --timeout 20000
bun run test:e2e
bun run verify:scaffold --mode all
```

`bun run test:e2e` runs the fixture suite, `apps/blog`, `apps/starters/blog`, riffline dev and production, and (from Task 3) the fixture under `fast start`. Then smoke the website, which has no Playwright suite:

```bash
bun run packages/cli/src/index.ts dev apps/website --port 3420 & SERVER=$!
for i in $(seq 1 60); do curl -sf -o /dev/null http://localhost:3420/ && break; sleep 1; done
for path in / /docs /blog /compare /examples /examples/counter /examples/todo /sse /ws; do
  echo "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:3420$path") $path"
done
kill $SERVER
```

Expected: every suite passes (`apps/blog/e2e/eager-route-queries.spec.ts` stays expected-fail, PRD-69), `verify:scaffold` reports every combination green in both modes, and every website path prints `200`. The dev server prints no `[routes] ... now serves` hint for any app, since nothing is left to rename.

- [ ] **Step 9: Write the solution note, mark the task, regenerate the index**

Create `prds/prd-74-export-routes/solution-note.md` with these sections, filled from what was built and what running it found:
- `## What shipped`: one bullet per FR (FR1 static export analysis and the incremental `RouteIndex`; FR2 `export const path`; FR3 `defineSocket`, `publish`, browser `socket()`; FR4 alias removal and the dev hint; FR5 `loader`; FR6 `.fast/routes.d.ts`).
- `## Decisions`: page props are `{ ...params, params, data }`; loader data crosses as JSON and the server renders the JSON form; a loader may return a `Response`; client loader fetch is `X-Fast-Nav: 1` plus `X-Fast-Loader: 1`; pages remount on any path or query change, layouts persist; the Outlet subscribes to `url.href`; `locals` is an empty mergeable `Locals` interface filled by PRD-70; route map keys are file-style ids or the override literal; catch-alls are `string[]` named after the file (`*rest`), at least one segment; the socket upgrade runs inside the middleware chain; outgoing socket schemas must validate synchronously; frames are JSON both ways; `convertSegment` moved to `router/segments.ts` so oxc never loads for middleware or rpc.
- `## What running it found`: anything the e2e, `verify:scaffold` or the website smoke surfaced, with the fix or the follow-up PRD.

Set task 5 `"passes": true` in `prds/prd-74-export-routes/prd.json`, then `bun run prds:index`.

- [ ] **Step 10: Check and commit**

```bash
bun run format && bun run check
git add -A packages apps tests docs PRODUCT.md prds
git commit -F - <<'EOF'
feat(prd-74): page and route are ordinary names

Only index adds no URL segment. A leftover page.tsx or route.ts serves
/.../page or /.../route, and fast dev prints a one-line hint once. Every app,
template, doc and PRODUCT.md moves to index files and socket exports.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

## Self-review

Checked against `prd.md` and `prd.json` after writing.

- **FR1** (parse, not import; rescan only changed files; a file with none of `default`, a method, `loader`, `socket` is not a route): Task 1 Steps 5-12, tests in `scan-static.test.ts` (no evaluation, `update()` re-reads one file) and `route-table.test.ts` (no import while building the table).
- **FR2** (literal `path` starting with `/`, `:name` and `*`; conflicts at startup naming both files; typed params follow the override): Task 2 Steps 5-8 and the `LoaderArgs<"/u/:handle">` case in `route-map.test.ts`.
- **FR3** (`socket` export replaces `ws.ts`; page, methods and socket on one URL; `defineSocket` with optional Standard Schemas; `upgrade` refuses with `error(401)` and types `ws.data`; `publish` from any server code; browser `socket(path)` typed from the map, reactive `status`/`last`, reconnect with backoff): Task 3, unit tests per module, `socket-types.test.ts`, `socket.spec.ts` under dev and start; riffline and the website migrate.
- **FR4** (only `index`; `page.tsx` serves `/.../page` with a one-time hint; every app, template, doc, `PRODUCT.md` migrates): Task 5.
- **FR5** (`loader({ params, query, request, locals })` per request, awaited, serialized, passed as `data`; remount on same-route navigation): Task 4; PRD-69's `article-ssr.spec.ts` flips to a normal test; the starter's article and drafts move to loaders (prd.json task 4 step 3).
- **FR6** (route map from file paths and `path` exports; `Ctx`, `LoaderArgs`, `socket` accept only mapped paths; catch-alls `string[]`): Task 2 (types and generator), Task 3 (socket typing), Task 4 (`PageProps<typeof loader>`).
- **Testing section**: scanner unit tests (Tasks 1, 2, 5); CLI tests for upgrade refusal (`socket-runtime.test.ts`, `socket.spec.ts`) and loader per request in dev and start (`route-loader.test.ts`, `loader.spec.ts` in both Playwright configs); e2e for riffline, blog, starters, website smoke (Task 5 Step 8); `verify:scaffold --mode all` (Task 5 Step 8).
- **Principle 8**: plain `export async function GET()` keeps working (Task 2 `pages/plain.ts` typecheck case; no handler signature changed; `locals` is added to the context, not required).
- **Review Focus**: each of the five has its test in the owning task, marked with a `Review Focus N` comment.
- **Type names used across tasks**: `RouteFileInfo`, `ScannedRouteEntry` (`id` added in Task 2), `RouteEntry`, `ModuleLoader`, `loadRouteModule`, `matchPath`/`RouteParams`, `ParamsOf`, `RouteMap`, `Locals`, `SocketDefinition`, `UserSocketData`, `LOADER_STATE_KEY`, `pageProps`, `runLoader`/`loaderReply` are defined once and referenced with the same signatures; `tableFromEntries` loses its `sockets` argument in Task 3, which Task 3 states.
