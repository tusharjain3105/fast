# PRD-48 Middleware Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Fast one request-interception mechanism — `_middleware.ts` beside routes, composed by directory depth — covering pages, `route.ts` verb handlers and `rpc()` calls.

**Architecture:** A scan of `pages/` collects `_middleware.ts` modules into a flat list of prefix-keyed entries. A resolver turns a pathname into the chain of entries covering it, parent first. A runner applies the chain as an onion around a handler thunk. The CLI's single `Bun.serve` fetch calls all three; the RPC endpoint calls them too, keyed off the registry's record of where each function was defined rather than off anything the caller sends.

**Tech Stack:** Bun, TypeScript, `bun:test`, oxlint + oxfmt. No new dependencies.

**Spec:** `prds/prd-48-middleware/prd.md` — read it first. The task list here mirrors `prds/prd-48-middleware/prd.json`.

## Global Constraints

Copied from `CLAUDE.md`. Every task's requirements implicitly include these.

- **No classes**, except an `Error` subclass. Factory functions closing over private state.
- **Explicit return types** on every non-trivial function.
- **No `any`.** Generics or `unknown` with narrowing. Suppress with `// oxlint-disable-next-line typescript/no-explicit-any -- <reason>` only.
- `const` by default; `let` only when reassigned; never `var`.
- `interface` for public API shapes, `type` for internal options and unions.
- `??` not `||` for defaults; `?.` for optional chaining.
- `Object.is(a, b)` for equality, not `===`.
- Named function declarations at module level, not `const fn = () =>`.
- Comment the **why**, never the **what**.
- 2-space indent, double quotes, 100-char lines. Imports sorted by oxfmt — do not hand-order.
- Test files mirror source: `src/middleware/run.ts` → `tests/middleware/run.test.ts`.
- `describe("unit() — topic")`, `it("verb phrase")`, `it()` not `test()`.
- `_` prefix marks test-only or internal-only exports.
- Run `bun run check` (oxfmt + oxlint + tsc) before every commit.
- Max 5 tasks per PRD. Set `"passes": true` in `prd.json` only when that task's tests pass.

## File Structure

New package area, `packages/core/src/middleware/`:

| File | Responsibility |
|---|---|
| `types.ts` | `Middleware`, `Next`, `MiddlewareContext`. Types only, no logic |
| `errors.ts` | `MiddlewareError`. Separate so `scan.ts` and `run.ts` both import it without a cycle |
| `scan.ts` | Walk `pages/`, import each `_middleware.ts`, produce `MiddlewareEntry[]` |
| `resolve.ts` | `resolveChain(entries, pathname)` and `coveredPrefixes(entries)`. Pure, no I/O |
| `run.ts` | `runChain(chain, ctx, handler, options)` — the onion and its contract |
| `redirect.ts` | `redirectResponse`, `isRedirectResponse`, `toNavRedirect` |

Tests mirror exactly under `packages/core/tests/middleware/`.

Split this way because `resolve.ts` and `run.ts` are pure and heavily tested, while `scan.ts` touches the filesystem and dynamic `import()`. Keeping them apart means the bulk of the logic tests without fixtures on disk.

Modified elsewhere:

- `packages/core/src/server.ts` — export the public surface
- `packages/core/src/rpc/registry.ts` — add `modulePath` to `RpcEntry`
- `packages/core/src/rpc/endpoint.ts` — run the chain inside the endpoint
- `packages/cli/src/index.ts` — wire into the shared `Bun.serve` fetch
- `packages/auth/src/guards.ts` — re-express over middleware
- `packages/core/src/router/url.ts`, `packages/core/src/client.ts` — client prefix handling
- `docs/README.md`, `docs/compare/nextjs.mdx` — delete the gap lines

---

### Task 1: Discovery and composition

**Files:**
- Create: `packages/core/src/middleware/types.ts`
- Create: `packages/core/src/middleware/errors.ts`
- Create: `packages/core/src/middleware/resolve.ts`
- Create: `packages/core/src/middleware/scan.ts`
- Test: `packages/core/tests/middleware/resolve.test.ts`
- Test: `packages/core/tests/middleware/scan.test.ts`

**Interfaces:**
- Consumes: `convertSegment` from `packages/core/src/router/scanner.ts`; `FastServerContext` from `packages/core/src/server/context.ts`.
- Produces:
  - `type Next = () => Promise<Response>`
  - `type MaybeResponse = Response | undefined`
  - `type Middleware = (ctx: MiddlewareContext, next: Next) => MaybeResponse | Promise<MaybeResponse>`
  - `interface MiddlewareContext extends FastServerContext { url: URL }`
  - `class MiddlewareError extends Error` (`name === "MiddlewareError"`)
  - `interface MiddlewareEntry { readonly prefix: string; readonly filePath: string; readonly middleware: Middleware }`
  - `function resolveChain(entries: readonly MiddlewareEntry[], pathname: string): MiddlewareEntry[]`
  - `function coveredPrefixes(entries: readonly MiddlewareEntry[]): string[]`
  - `function scanMiddleware(dir: string, options?: ScanMiddlewareOptions): Promise<MiddlewareEntry[]>`
  - `interface ScanMiddlewareOptions { bustCache?: boolean }`

- [ ] **Step 1: Write the failing resolver tests**

Create `packages/core/tests/middleware/resolve.test.ts`:

```ts
// PRD-48 criterion 1 — a pathname resolves to the chain above it, parent first.
//
// The chain is selected from the path and not from a matched route, so a
// pathname no route claims still resolves. That is what lets a middleware
// cover a 404 under a protected prefix.

import { describe, expect, it } from "bun:test";

import { coveredPrefixes, resolveChain } from "../../src/middleware/resolve";
import type { Middleware, MiddlewareEntry } from "../../src/middleware/types";

const noop: Middleware = (_ctx, next) => next();

function entry(prefix: string): MiddlewareEntry {
  return { prefix, filePath: `pages${prefix}/_middleware.ts`, middleware: noop };
}

describe("resolveChain() — depth composition", () => {
  const entries = [entry(""), entry("/admin")];

  it("returns root then admin for a path beneath both", () => {
    expect(resolveChain(entries, "/admin/users").map((e) => e.prefix)).toEqual(["", "/admin"]);
  });

  it("returns the root alone for a path outside admin", () => {
    expect(resolveChain(entries, "/about").map((e) => e.prefix)).toEqual([""]);
  });

  it("includes a prefix that equals the pathname exactly", () => {
    expect(resolveChain(entries, "/admin").map((e) => e.prefix)).toEqual(["", "/admin"]);
  });

  it("orders parent before child regardless of input order", () => {
    const reversed = [entry("/admin/users"), entry("/admin"), entry("")];
    expect(resolveChain(reversed, "/admin/users/7").map((e) => e.prefix)).toEqual([
      "",
      "/admin",
      "/admin/users",
    ]);
  });

  it("returns an empty chain when nothing covers the path", () => {
    expect(resolveChain([entry("/admin")], "/about")).toEqual([]);
  });
});

describe("resolveChain() — dynamic segments", () => {
  // ":id" comes from convertSegment("[id]"), so the matching rule here is the
  // router's own. A second rule would drift from it.
  const entries = [entry("/users/:id")];

  it("covers a concrete segment in the param position", () => {
    expect(resolveChain(entries, "/users/7").map((e) => e.prefix)).toEqual(["/users/:id"]);
  });

  it("covers everything beneath the param segment", () => {
    expect(resolveChain(entries, "/users/7/edit").map((e) => e.prefix)).toEqual(["/users/:id"]);
  });

  it("does not cover the parent of the param segment", () => {
    expect(resolveChain(entries, "/users")).toEqual([]);
  });

  it("matches a catch-all against the remainder of the path", () => {
    expect(resolveChain([entry("/docs/*")], "/docs/a/b/c").map((e) => e.prefix)).toEqual([
      "/docs/*",
    ]);
  });
});

describe("coveredPrefixes() — what the client is told", () => {
  it("lists every prefix once, shortest first", () => {
    expect(coveredPrefixes([entry("/admin/users"), entry(""), entry("/admin")])).toEqual([
      "",
      "/admin",
      "/admin/users",
    ]);
  });
});
```

- [ ] **Step 2: Run the resolver tests to verify they fail**

Run: `bun test packages/core/tests/middleware/resolve.test.ts`
Expected: FAIL — cannot resolve module `../../src/middleware/resolve`.

- [ ] **Step 3: Write the types and the error**

Create `packages/core/src/middleware/types.ts`:

```ts
// The shape of a middleware, and the context it is handed (PRD-48).

import type { FastServerContext } from "../server/context";

/**
 * Invokes the rest of the chain and resolves with what it produced.
 *
 * Calling it is how a middleware says "carry on"; not calling it is how a
 * middleware short-circuits. Calling it twice is a bug the runner refuses.
 */
export type Next = () => Promise<Response>;

/** A middleware may return the response, or nothing if it modified none. */
export type MaybeResponse = Response | undefined;

/**
 * The context a middleware reads and may write.
 *
 * This is the same object the page render and any rpc() call will later read
 * through `Fast.server`, which is why a root middleware assigning `ctx.session`
 * populates it for every audience at once.
 */
export interface MiddlewareContext extends FastServerContext {
  url: URL;
}

export type Middleware = (
  ctx: MiddlewareContext,
  next: Next,
) => MaybeResponse | Promise<MaybeResponse>;

/** One `_middleware.ts`, and the path prefix it covers. */
export interface MiddlewareEntry {
  /** Router-form prefix: `""` for the root, `/admin`, `/users/:id`, `/docs/*`. */
  readonly prefix: string;
  /** Absolute path of the file, so every refusal can name it. */
  readonly filePath: string;
  readonly middleware: Middleware;
}
```

Create `packages/core/src/middleware/errors.ts`:

```ts
// Its own module so scan.ts and run.ts can both throw it without importing
// each other.

/** Thrown for anything that makes a middleware chain unusable or unsafe. */
export class MiddlewareError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MiddlewareError";
  }
}
```

- [ ] **Step 4: Write the resolver**

Create `packages/core/src/middleware/resolve.ts`:

```ts
// Turning a pathname into the chain that covers it (PRD-48).
//
// Pure, and deliberately unaware of routes. A chain is a property of the path,
// so a pathname that matches no route still resolves — which is what lets a
// middleware cover a 404 under a protected prefix.

import type { MiddlewareEntry } from "./types";

/** `/admin/users` -> `["admin", "users"]`; `""` and `/` -> `[]`. */
function segmentsOf(path: string): string[] {
  return path.split("/").filter((segment) => segment.length > 0);
}

/**
 * True when `prefix` covers `pathname`.
 *
 * A `:param` segment matches exactly one segment and a `*` matches the whole
 * remainder, which is what convertSegment() already produced for `[id]` and
 * `[...slug]`. Reusing its output rather than re-deriving it keeps one matching
 * rule in the codebase instead of two that drift.
 */
function covers(prefix: string, pathname: string): boolean {
  const wanted = segmentsOf(prefix);
  const actual = segmentsOf(pathname);

  for (let index = 0; index < wanted.length; index += 1) {
    const segment = wanted[index];
    if (segment === "*") return true;
    if (index >= actual.length) return false;
    if (segment?.startsWith(":") === true) continue;
    if (!Object.is(segment, actual[index])) return false;
  }

  // Every prefix segment matched. A longer pathname is still covered: a
  // middleware at /admin owns everything beneath it.
  return true;
}

/** Depth of a prefix, used to order parents before children. */
function depthOf(entry: MiddlewareEntry): number {
  return segmentsOf(entry.prefix).length;
}

/**
 * Every entry covering `pathname`, outermost first.
 *
 * Sorted here rather than trusting the scan order, because the runner's
 * correctness depends on the root wrapping its children and a caller assembling
 * entries by hand should not be able to get that wrong.
 */
export function resolveChain(
  entries: readonly MiddlewareEntry[],
  pathname: string,
): MiddlewareEntry[] {
  return entries
    .filter((entry) => covers(entry.prefix, pathname))
    .sort((left, right) => depthOf(left) - depthOf(right));
}

/**
 * Every prefix that has a middleware, shortest first.
 *
 * This is what the client is told, so it knows which navigations must reach the
 * server. It carries prefixes and never the middleware themselves.
 */
export function coveredPrefixes(entries: readonly MiddlewareEntry[]): string[] {
  const seen = new Set(entries.map((entry) => entry.prefix));
  return [...seen].sort((left, right) => segmentsOf(left).length - segmentsOf(right).length);
}
```

- [ ] **Step 5: Run the resolver tests to verify they pass**

Run: `bun test packages/core/tests/middleware/resolve.test.ts`
Expected: PASS, 11 tests.

- [ ] **Step 6: Write the failing scan tests**

Create `packages/core/tests/middleware/scan.test.ts`. The fixtures are written to a temp directory in `beforeAll` so the suite carries its own tree rather than depending on an app.

```ts
// PRD-48 criterion 1 — the scan, and what it refuses to load.
//
// The important test here is the fail-closed one. A _middleware.ts that throws
// while importing must make its paths refuse to serve. The tempting
// implementation catches the error and returns a shorter chain, which serves
// /admin unguarded and logs a warning nobody reads.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MiddlewareError } from "../../src/middleware/errors";
import { scanMiddleware } from "../../src/middleware/scan";

const PASS_THROUGH = `export default async (ctx, next) => next();\n`;

let root = "";

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "fast-mw-"));
  await mkdir(join(root, "ok", "admin"), { recursive: true });
  await writeFile(join(root, "ok", "_middleware.ts"), PASS_THROUGH);
  await writeFile(join(root, "ok", "admin", "_middleware.ts"), PASS_THROUGH);
  await writeFile(join(root, "ok", "page.tsx"), `export default () => null;\n`);

  await mkdir(join(root, "throws"), { recursive: true });
  await writeFile(join(root, "throws", "_middleware.ts"), `throw new Error("boom");\n`);

  await mkdir(join(root, "no-default"), { recursive: true });
  await writeFile(join(root, "no-default", "_middleware.ts"), `export const x = 1;\n`);

  await mkdir(join(root, "not-a-function"), { recursive: true });
  await writeFile(join(root, "not-a-function", "_middleware.ts"), `export default 42;\n`);

  await mkdir(join(root, "dynamic", "users", "[id]"), { recursive: true });
  await writeFile(join(root, "dynamic", "users", "[id]", "_middleware.ts"), PASS_THROUGH);

  await mkdir(join(root, "empty"), { recursive: true });
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("scanMiddleware() — discovery", () => {
  it("finds one entry per _middleware file, with its prefix", async () => {
    const entries = await scanMiddleware(join(root, "ok"));
    expect(entries.map((e) => e.prefix).sort()).toEqual(["", "/admin"]);
  });

  it("converts a dynamic directory to its router form", async () => {
    const entries = await scanMiddleware(join(root, "dynamic"));
    expect(entries.map((e) => e.prefix)).toEqual(["/users/:id"]);
  });

  it("returns an empty list for a tree with no middleware", async () => {
    expect(await scanMiddleware(join(root, "empty"))).toEqual([]);
  });

  it("records the absolute file path so a later refusal can name it", async () => {
    const entries = await scanMiddleware(join(root, "ok"));
    expect(entries.every((e) => e.filePath.endsWith("_middleware.ts"))).toBe(true);
  });
});

describe("scanMiddleware() — failing closed", () => {
  it("raises rather than skipping a module that throws at import", async () => {
    const attempt = scanMiddleware(join(root, "throws"));
    await expect(attempt).rejects.toBeInstanceOf(MiddlewareError);
  });

  it("names the file in the error, since that is the only way to find it", async () => {
    const attempt = scanMiddleware(join(root, "throws"));
    await expect(attempt).rejects.toThrow(/_middleware\.ts/);
  });

  it("raises when the module has no default export", async () => {
    await expect(scanMiddleware(join(root, "no-default"))).rejects.toBeInstanceOf(MiddlewareError);
  });

  it("raises when the default export is not a function", async () => {
    await expect(scanMiddleware(join(root, "not-a-function"))).rejects.toBeInstanceOf(
      MiddlewareError,
    );
  });
});
```

- [ ] **Step 7: Run the scan tests to verify they fail**

Run: `bun test packages/core/tests/middleware/scan.test.ts`
Expected: FAIL — cannot resolve module `../../src/middleware/scan`.

- [ ] **Step 8: Write the scan**

Create `packages/core/src/middleware/scan.ts`:

```ts
// Finding every _middleware.ts under pages/ (PRD-48).
//
// The whole module is written around one rule: a middleware that cannot be
// loaded makes its paths refuse to serve. The natural shape here is a
// try/catch that skips the bad entry and carries on, and that shape serves
// /admin with no middleware because /admin/_middleware.ts had a typo. Every
// failure below therefore throws.

import fs from "node:fs";
import { join } from "node:path";

import { convertSegment } from "../router/scanner";
import { MiddlewareError } from "./errors";
import type { Middleware, MiddlewareEntry } from "./types";

/** The filenames that carry a middleware. */
const MIDDLEWARE_FILES = ["_middleware.ts", "_middleware.js"] as const;

export interface ScanMiddlewareOptions {
  /**
   * Append a cache-busting query so an edited module is picked up. The dev
   * server needs this; a production start does not, and paying it there would
   * re-evaluate every middleware on every scan.
   */
  bustCache?: boolean;
}

function isMiddlewareFile(file: string): boolean {
  return (MIDDLEWARE_FILES as readonly string[]).includes(file);
}

/**
 * Walks `dir` and returns one entry per `_middleware.ts`, unordered.
 *
 * Unordered because `resolveChain` sorts, and sorting in one place means a
 * caller cannot depend on an accident of directory traversal.
 */
export async function scanMiddleware(
  dir: string,
  options: ScanMiddlewareOptions = {},
): Promise<MiddlewareEntry[]> {
  const found: { filePath: string; prefix: string }[] = [];

  function walk(currentDir: string, prefix = ""): void {
    let files: string[] = [];
    try {
      files = fs.readdirSync(currentDir) as string[];
    } catch {
      // An unreadable directory is not a middleware failure. A missing pages/
      // tree is the ordinary case for a project that has not made one yet.
      return;
    }

    for (const file of files) {
      const fullPath = join(currentDir, file);
      if (fs.statSync(fullPath).isDirectory()) {
        // `_`-prefixed directories hold shared modules, never routes, so
        // nothing under them has a path a middleware could cover.
        if (file.startsWith("_")) continue;
        walk(fullPath, `${prefix}/${convertSegment(file)}`);
        continue;
      }
      if (isMiddlewareFile(file)) found.push({ filePath: fullPath, prefix });
    }
  }

  walk(dir);

  const entries: MiddlewareEntry[] = [];
  for (const { filePath, prefix } of found) {
    const specifier = options.bustCache === true ? `${filePath}?scan=${Date.now()}` : filePath;

    let module: Record<string, unknown>;
    try {
      module = (await import(specifier)) as Record<string, unknown>;
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      throw new MiddlewareError(
        `${filePath} could not be loaded, so the paths it covers cannot be served: ${detail}`,
      );
    }

    const exported = module.default;
    if (typeof exported !== "function") {
      throw new MiddlewareError(
        `${filePath} must default-export a function. A middleware that is not callable ` +
          `would silently cover nothing, so this refuses at startup instead.`,
      );
    }

    entries.push({ prefix, filePath, middleware: exported as Middleware });
  }

  return entries;
}
```

- [ ] **Step 9: Run the scan tests to verify they pass**

Run: `bun test packages/core/tests/middleware/scan.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 10: Prove the fail-open bug is actually caught**

Temporarily change the `catch (cause)` block in `scan.ts` to `continue` instead of throwing. Run `bun test packages/core/tests/middleware/scan.test.ts`. Expected: the two "failing closed" import tests FAIL. Revert the change and confirm they pass again. Do not commit the temporary change.

- [ ] **Step 11: Check and commit**

```bash
bun run check
git add packages/core/src/middleware packages/core/tests/middleware
git commit -m "feat(core): find every _middleware.ts, and refuse to serve what will not load"
```

---

### Task 2: The runner and the next() contract

**Files:**
- Create: `packages/core/src/middleware/run.ts`
- Create: `packages/core/src/middleware/redirect.ts`
- Test: `packages/core/tests/middleware/run.test.ts`
- Test: `packages/core/tests/middleware/redirect.test.ts`

**Interfaces:**
- Consumes: `MiddlewareEntry`, `MiddlewareContext`, `Next` from Task 1's `types.ts`; `MiddlewareError` from `errors.ts`.
- Produces:
  - `interface RunChainOptions { onError?: (describe: string, error: unknown) => void }`
  - `function runChain(chain: readonly MiddlewareEntry[], ctx: MiddlewareContext, handler: () => Promise<Response>, options?: RunChainOptions): Promise<Response>`
  - `function redirectResponse(url: string, status?: number): Response`
  - `function isRedirectResponse(response: Response): boolean`
  - `function toNavRedirect(response: Response): Response`

- [ ] **Step 1: Write the failing runner tests**

Create `packages/core/tests/middleware/run.test.ts`:

```ts
// PRD-48 criterion 2 — the onion, and the two ways next() can be misused.
//
// Forgiving where forgiving is safe, loud where it is not. Returning nothing
// after calling next() is harmless and accepted. Returning nothing without
// calling next() dropped the request, and a blank response is the hardest kind
// of bug to trace back to its cause, so it is refused loudly instead.

import { describe, expect, it } from "bun:test";

import { runChain } from "../../src/middleware/run";
import type { Middleware, MiddlewareContext, MiddlewareEntry } from "../../src/middleware/types";

function contextFor(href = "http://localhost/admin/users"): MiddlewareContext {
  const request = new Request(href);
  return {
    cookies: {} as MiddlewareContext["cookies"],
    headers: {},
    styles: new Set<string>(),
    session: null,
    user: null,
    locale: "en",
    request,
    url: new URL(href),
  };
}

function entry(prefix: string, middleware: Middleware): MiddlewareEntry {
  return { prefix, filePath: `pages${prefix}/_middleware.ts`, middleware };
}

const handlerOk = async (): Promise<Response> => new Response("handler", { status: 200 });

describe("runChain() — passing through", () => {
  it("invokes the handler when the chain is empty", async () => {
    const response = await runChain([], contextFor(), handlerOk);
    expect(await response.text()).toBe("handler");
  });

  it("runs entries outermost first", async () => {
    const order: string[] = [];
    const chain = [
      entry("", async (_ctx, next) => {
        order.push("root in");
        const response = await next();
        order.push("root out");
        return response;
      }),
      entry("/admin", async (_ctx, next) => {
        order.push("admin in");
        return next();
      }),
    ];
    await runChain(chain, contextFor(), async () => {
      order.push("handler");
      return new Response("ok");
    });
    expect(order).toEqual(["root in", "admin in", "handler", "root out"]);
  });

  it("lets a middleware modify the downstream response", async () => {
    const chain = [
      entry("", async (_ctx, next) => {
        const response = await next();
        response.headers.set("x-seen", "1");
        return response;
      }),
    ];
    const response = await runChain(chain, contextFor(), handlerOk);
    expect(response.headers.get("x-seen")).toBe("1");
  });

  it("uses the downstream response when a middleware calls next and returns nothing", async () => {
    const chain = [
      entry("", async (_ctx, next) => {
        await next();
        return undefined;
      }),
    ];
    const response = await runChain(chain, contextFor(), handlerOk);
    expect(await response.text()).toBe("handler");
  });
});

describe("runChain() — short-circuiting", () => {
  it("returns the middleware's response and never reaches the handler", async () => {
    let reached = false;
    const chain = [entry("", () => new Response("denied", { status: 401 }))];
    const response = await runChain(chain, contextFor(), async () => {
      reached = true;
      return new Response("handler");
    });
    expect(response.status).toBe(401);
    expect(reached).toBe(false);
  });

  it("stops at the outermost refusal, leaving inner middleware unrun", async () => {
    let innerRan = false;
    const chain = [
      entry("", () => new Response("denied", { status: 401 })),
      entry("/admin", (_ctx, next) => {
        innerRan = true;
        return next();
      }),
    ];
    await runChain(chain, contextFor(), handlerOk);
    expect(innerRan).toBe(false);
  });
});

describe("runChain() — misuse is loud", () => {
  it("answers 500 when a middleware returns nothing and never called next", async () => {
    const chain = [entry("", () => undefined)];
    const response = await runChain(chain, contextFor(), handlerOk);
    expect(response.status).toBe(500);
  });

  it("keeps the file path out of the client body, since the spec forbids it there", async () => {
    const chain = [entry("/admin", () => undefined)];
    const response = await runChain(chain, contextFor(), handlerOk);
    const body = await response.text();
    expect(body).not.toContain("_middleware.ts");
    expect(body).not.toContain("pages/");
  });

  it("names the file when a middleware drops the request", async () => {
    let described = "";
    const chain = [entry("/admin", () => undefined)];
    await runChain(chain, contextFor(), handlerOk, {
      onError: (describe) => {
        described = describe;
      },
    });
    expect(described).toContain("pages/admin/_middleware.ts");
  });

  it("refuses a second next() call and runs the handler exactly once", async () => {
    let handlerCalls = 0;
    const chain = [
      entry("", async (_ctx, next) => {
        await next();
        return next();
      }),
    ];
    const response = await runChain(chain, contextFor(), async () => {
      handlerCalls += 1;
      return new Response("handler");
    });
    expect(response.status).toBe(500);
    expect(handlerCalls).toBe(1);
  });
});

describe("runChain() — a throwing middleware", () => {
  it("answers 500 and leaks no stack, path or cause", async () => {
    const chain = [
      entry("", () => {
        throw new Error("the admin check exploded");
      }),
    ];
    const response = await runChain(chain, contextFor(), handlerOk);
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(body).not.toContain("at ");
    expect(body).not.toContain("_middleware.ts");
    expect(body).not.toContain("/packages/");
  });

  it("hands the error to onError so the server log keeps what the client cannot see", async () => {
    let captured: unknown;
    const chain = [
      entry("", () => {
        throw new Error("the admin check exploded");
      }),
    ];
    await runChain(chain, contextFor(), handlerOk, {
      onError: (_describe, error) => {
        captured = error;
      },
    });
    expect(captured).toBeInstanceOf(Error);
    expect((captured as Error).stack).toBeDefined();
  });
});

describe("runChain() — one context for the whole chain", () => {
  it("lets a root middleware populate session for its children", async () => {
    let seen: unknown = "not read";
    const chain = [
      entry("", (ctx, next) => {
        ctx.session = { userId: 7 };
        return next();
      }),
      entry("/admin", (ctx, next) => {
        seen = ctx.session;
        return next();
      }),
    ];
    await runChain(chain, contextFor(), handlerOk);
    expect(seen).toEqual({ userId: 7 });
  });
});
```

- [ ] **Step 2: Run the runner tests to verify they fail**

Run: `bun test packages/core/tests/middleware/run.test.ts`
Expected: FAIL — cannot resolve module `../../src/middleware/run`.

- [ ] **Step 3: Write the runner**

Create `packages/core/src/middleware/run.ts`:

```ts
// Applying a chain as an onion (PRD-48).
//
// The three rules worth stating, because each of them is a decision and not an
// accident:
//
// Returning nothing after calling next() is accepted, because failing to
// return a value you did not modify is harmless and insisting on it would make
// the common middleware noisier for nothing.
//
// Returning nothing WITHOUT calling next() is refused, because the request was
// dropped. A hung or blank response is the hardest kind of bug to trace back
// to its cause, so it is answered loudly and the file is named.
//
// A second next() is refused, because downstream would run — and mutate —
// twice, and the first symptom would be a duplicate row rather than an error.

import { MiddlewareError } from "./errors";
import type { MiddlewareContext, MiddlewareEntry } from "./types";

export interface RunChainOptions {
  /** Called with the file and the error, so a server can log what a client cannot see. */
  onError?: (describe: string, error: unknown) => void;
}

/**
 * The single answer to every failure inside a chain.
 *
 * A MiddlewareError is the framework complaining about how a middleware was
 * written, and its message names the file. That is exactly what the spec says
 * a client must never receive, so it is answered generically and the detail
 * goes to `onError` — which is where a developer reads it anyway.
 *
 * Any other throw is the middleware's own error, and keeps PRD-47's
 * message-only discipline. A thrown string or object was not written as
 * something a user should read and may be carrying whatever it held at the time.
 *
 * PRD-59 revisits whether even that message should reach a production client.
 */
function serverError(error: unknown): Response {
  if (error instanceof MiddlewareError) {
    return Response.json({ ok: false, error: "Internal Server Error" }, { status: 500 });
  }
  const message = error instanceof Error ? error.message : "Server error";
  return Response.json({ ok: false, error: message }, { status: 500 });
}

export async function runChain(
  chain: readonly MiddlewareEntry[],
  ctx: MiddlewareContext,
  handler: () => Promise<Response>,
  options: RunChainOptions = {},
): Promise<Response> {
  async function dispatch(index: number): Promise<Response> {
    const entry = chain[index];
    if (entry === undefined) return handler();

    let nextCalls = 0;
    let downstream: Response | undefined;

    const next = async (): Promise<Response> => {
      nextCalls += 1;
      if (nextCalls > 1) {
        throw new MiddlewareError(
          `${entry.filePath} called next() more than once. Everything below it would ` +
            `run again, so the second call is refused rather than duplicated.`,
        );
      }
      downstream = await dispatch(index + 1);
      return downstream;
    };

    const returned = await entry.middleware(ctx, next);
    if (returned !== undefined) return returned;

    if (downstream !== undefined) return downstream;

    throw new MiddlewareError(
      `${entry.filePath} returned no response and never called next(), so the request ` +
        `was dropped. Return a Response to refuse it, or return next() to continue.`,
    );
  }

  try {
    return await dispatch(0);
  } catch (error: unknown) {
    const describe = error instanceof Error ? error.message : String(error);
    options.onError?.(describe, error);
    return serverError(error);
  }
}
```

- [ ] **Step 4: Run the runner tests to verify they pass**

Run: `bun test packages/core/tests/middleware/run.test.ts`
Expected: PASS, 14 tests.

- [ ] **Step 5: Write the failing redirect tests**

Create `packages/core/tests/middleware/redirect.test.ts`:

```ts
// PRD-48 — a redirect is recognised by shape, never by a marker.
//
// applyServerNav expects { html, head, state } and fetch() follows a 302
// without telling the caller. A middleware redirect answered as an ordinary
// 302 would hand the client the login page's partial, which would be swapped
// into the current outlet while the address bar still showed the protected
// URL. Recognising by shape means Response.redirect() from any source is
// handled, not only the helper this module exports.

import { describe, expect, it } from "bun:test";

import {
  isRedirectResponse,
  redirectResponse,
  toNavRedirect,
} from "../../src/middleware/redirect";

describe("redirectResponse() — the helper", () => {
  it("defaults to 302 and carries the location", () => {
    const response = redirectResponse("/login");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("accepts another redirect status", () => {
    expect(redirectResponse("/login", 303).status).toBe(303);
  });
});

describe("isRedirectResponse() — recognising by shape", () => {
  it("recognises a redirect built without the helper", () => {
    const plain = new Response(null, { status: 302, headers: { location: "/login" } });
    expect(isRedirectResponse(plain)).toBe(true);
  });

  it("recognises every redirect status that carries a location", () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const response = new Response(null, { status, headers: { location: "/x" } });
      expect(isRedirectResponse(response)).toBe(true);
    }
  });

  it("does not treat a redirect status with no location as a redirect", () => {
    expect(isRedirectResponse(new Response(null, { status: 302 }))).toBe(false);
  });

  it("does not treat an ordinary response as a redirect", () => {
    expect(isRedirectResponse(new Response("hello", { status: 200 }))).toBe(false);
  });
});

describe("toNavRedirect() — what a Fast navigation gets instead", () => {
  it("answers 200 with the target in a redirect field", async () => {
    const response = toNavRedirect(redirectResponse("/login?redirect_to=%2Fadmin"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ redirect: "/login?redirect_to=%2Fadmin" });
  });

  it("produces a body the client can parse as a partial response", async () => {
    const response = toNavRedirect(redirectResponse("/login"));
    expect(response.headers.get("content-type")).toContain("application/json");
  });
});
```

- [ ] **Step 6: Run the redirect tests to verify they fail**

Run: `bun test packages/core/tests/middleware/redirect.test.ts`
Expected: FAIL — cannot resolve module `../../src/middleware/redirect`.

- [ ] **Step 7: Write the redirect module**

Create `packages/core/src/middleware/redirect.ts`:

```ts
// Redirects, and why they need special handling on a Fast navigation (PRD-48).

/** The statuses a browser treats as a redirect. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * A redirect, for a middleware that wants one.
 *
 * A convenience over `Response.redirect`, exported for symmetry with the
 * `redirect()` that `GuardFn` uses. Nothing depends on callers reaching for it:
 * `isRedirectResponse` recognises by shape, so a redirect built any other way
 * behaves identically.
 */
export function redirectResponse(url: string, status = 302): Response {
  return new Response(null, { status, headers: { location: url } });
}

/**
 * True for any response that will send a browser somewhere else.
 *
 * By shape rather than by a marker property, because a marker would mean a
 * redirect built the obvious way silently skipped the rewrite below — and the
 * symptom of that is a login form appearing inside the page the user was
 * already on, which reads as a rendering bug.
 */
export function isRedirectResponse(response: Response): boolean {
  if (!REDIRECT_STATUSES.has(response.status)) return false;
  return response.headers.get("location") !== null;
}

/**
 * The same redirect, in the shape a Fast navigation can act on.
 *
 * `fetch` follows a 302 transparently, so a client navigation would receive the
 * destination's partial and swap it into the current outlet without ever
 * learning a redirect happened. Answering 200 with the target makes the
 * redirect visible to code that can perform a real navigation.
 */
export function toNavRedirect(response: Response): Response {
  return Response.json({ redirect: response.headers.get("location") ?? "/" }, { status: 200 });
}
```

- [ ] **Step 8: Run the redirect tests to verify they pass**

Run: `bun test packages/core/tests/middleware/redirect.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 9: Export the public surface**

Modify `packages/core/src/server.ts`. Add these exports; oxfmt will sort them, so insert anywhere and run `bun run format`:

```ts
export { MiddlewareError } from "./middleware/errors";
export {
  isRedirectResponse,
  redirectResponse,
  toNavRedirect,
} from "./middleware/redirect";
export { coveredPrefixes, resolveChain } from "./middleware/resolve";
export { runChain, type RunChainOptions } from "./middleware/run";
export { scanMiddleware, type ScanMiddlewareOptions } from "./middleware/scan";
export type {
  MaybeResponse,
  Middleware,
  MiddlewareContext,
  MiddlewareEntry,
  Next,
} from "./middleware/types";
```

- [ ] **Step 10: Check and commit**

```bash
bun run check
git add packages/core/src/middleware packages/core/src/server.ts packages/core/tests/middleware
git commit -m "feat(core): the onion, and what it refuses to accept from a middleware"
```

---

### Task 3: Wire into the shared dispatcher

**Files:**
- Modify: `packages/cli/src/index.ts` — the `Bun.serve` fetch beginning near line 1035
- Test: `packages/core/tests/middleware/dispatch.test.ts`

**Interfaces:**
- Consumes: `scanMiddleware`, `resolveChain`, `runChain`, `isRedirectResponse`, `toNavRedirect` from Tasks 1–2; `getRequestType` from `packages/core/src/server/request-type.ts`; `withRequestContext` from `packages/core/src/rpc/context.ts`.
- Produces: a module-level helper in the CLI, `withMiddleware(request, pathname, handler): Promise<Response>`, used by the page and route-handler branches.

**Note on test placement:** the dispatcher lives in a 2,900-line CLI file that is awkward to exercise directly. Test the composed behaviour against a small fetch function built from the same pieces, in `packages/core/tests/middleware/dispatch.test.ts`, then verify the real server manually in Step 7. This mirrors how `packages/core/tests/adapters` already tests handler semantics apart from the server.

- [ ] **Step 1: Write the failing dispatch tests**

Create `packages/core/tests/middleware/dispatch.test.ts`:

```ts
// PRD-48 criterion 3 — the chain around a real dispatch.
//
// Two properties matter here and neither is about the happy path. A pathname
// no route claims must still run its chain, or a middleware adding headers
// misses every 404. And a root middleware that refuses everything must leave
// the dev tools reachable, or the first workaround anyone reaches for is to
// weaken the middleware.

import { describe, expect, it } from "bun:test";

import { isRedirectResponse, redirectResponse, toNavRedirect } from "../../src/middleware/redirect";
import { resolveChain } from "../../src/middleware/resolve";
import { runChain } from "../../src/middleware/run";
import type { Middleware, MiddlewareContext, MiddlewareEntry } from "../../src/middleware/types";

const RESERVED = ["/__studio", "/__fast/hmr", "/.fast/"];

function entry(prefix: string, middleware: Middleware): MiddlewareEntry {
  return { prefix, filePath: `pages${prefix}/_middleware.ts`, middleware };
}

function contextFor(request: Request): MiddlewareContext {
  return {
    cookies: {} as MiddlewareContext["cookies"],
    headers: Object.fromEntries(request.headers),
    styles: new Set<string>(),
    session: null,
    user: null,
    locale: "en",
    request,
    url: new URL(request.url),
  };
}

/** A miniature of the CLI dispatcher, built from the same pieces. */
function makeFetch(entries: MiddlewareEntry[], routes: Record<string, string>) {
  return async function fetchLike(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Reserved paths are answered before the chain is even resolved.
    if (RESERVED.some((prefix) => url.pathname.startsWith(prefix))) {
      return new Response("reserved", { status: 200 });
    }

    const chain = resolveChain(entries, url.pathname);
    const ctx = contextFor(request);

    const handler = async (): Promise<Response> => {
      const body = routes[url.pathname];
      if (body === undefined) return new Response("Not found", { status: 404 });
      return new Response(body, { status: 200 });
    };

    const response = await runChain(chain, ctx, handler);

    if (isRedirectResponse(response) && request.headers.get("x-fast-nav") === "1") {
      return toNavRedirect(response);
    }
    return response;
  };
}

describe("dispatch — the chain around pages and handlers", () => {
  const entries = [
    entry("/admin", async (_ctx, next) => {
      const response = await next();
      response.headers.set("x-admin", "1");
      return response;
    }),
  ];
  const fetchLike = makeFetch(entries, { "/admin/users": "users page", "/about": "about page" });

  it("runs for a page beneath the prefix", async () => {
    const response = await fetchLike(new Request("http://localhost/admin/users"));
    expect(response.headers.get("x-admin")).toBe("1");
  });

  it("does not run for a page outside the prefix", async () => {
    const response = await fetchLike(new Request("http://localhost/about"));
    expect(response.headers.get("x-admin")).toBeNull();
  });

  it("runs for a POST to a handler at the same path", async () => {
    const response = await fetchLike(
      new Request("http://localhost/admin/users", { method: "POST" }),
    );
    expect(response.headers.get("x-admin")).toBe("1");
  });

  it("runs for a pathname no route claims, so a 404 under the prefix is covered", async () => {
    const response = await fetchLike(new Request("http://localhost/admin/nothing-here"));
    expect(response.status).toBe(404);
    expect(response.headers.get("x-admin")).toBe("1");
  });
});

describe("dispatch — reserved paths stay reachable", () => {
  const denyAll = [entry("", () => new Response("denied", { status: 401 }))];
  const fetchLike = makeFetch(denyAll, { "/": "home" });

  it("refuses an app path", async () => {
    expect((await fetchLike(new Request("http://localhost/"))).status).toBe(401);
  });

  it("leaves Studio, HMR and built assets reachable", async () => {
    for (const path of ["/__studio", "/__fast/hmr", "/.fast/dist/client-entry.js"]) {
      const response = await fetchLike(new Request(`http://localhost${path}`));
      expect(response.status).toBe(200);
    }
  });
});

describe("dispatch — a redirect reaches the right audience in the right shape", () => {
  const entries = [entry("/admin", () => redirectResponse("/login"))];
  const fetchLike = makeFetch(entries, { "/admin": "admin page" });

  it("answers an ordinary browser GET with a 302", async () => {
    const response = await fetchLike(new Request("http://localhost/admin"));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("answers a Fast navigation with 200 and a redirect field", async () => {
    const response = await fetchLike(
      new Request("http://localhost/admin", { headers: { "x-fast-nav": "1" } }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ redirect: "/login" });
  });
});
```

- [ ] **Step 2: Run the dispatch tests**

Run: `bun test packages/core/tests/middleware/dispatch.test.ts`
Expected: **PASS**, 9 tests — and that is correct, not a mistake in the plan.

Unlike every other test in this plan, this file has no new unit to drive out. It composes units Tasks 1 and 2 already shipped, and its job is to pin down how they fit together *before* that composition is buried inside a 2,972-line dispatcher. If it fails here, Task 1 or Task 2 is wrong and you should fix that rather than continuing.

The real wiring in Steps 3–5 has no automated test, which is why Step 7 verifies it against a running server by hand.

- [ ] **Step 3: Add the middleware scan to the CLI server startup**

In `packages/cli/src/index.ts`, inside the `case "dev": case "start":` block, near the existing `routeTableFor()` definition and before `Bun.serve`:

```ts
const { scanMiddleware } = await import("../../core/src/middleware/scan");
const { resolveChain, coveredPrefixes } = await import("../../core/src/middleware/resolve");
const { runChain } = await import("../../core/src/middleware/run");
const { isRedirectResponse, toNavRedirect } = await import("../../core/src/middleware/redirect");

// Scanned once at start, and again on an HMR event in dev. Not per request:
// importing every _middleware.ts on every request would re-evaluate module
// state that middleware legitimately holds, such as a rate-limit counter.
let middlewareEntries = await scanMiddleware(pagesDir, { bustCache: isDev });
```

The `bustCache: isDev` flag mirrors `scanRoutes`. Wherever the dev server already clears `_staticCache` on an HMR event, re-run the scan there too:

```ts
middlewareEntries = await scanMiddleware(pagesDir, { bustCache: true });
```

- [ ] **Step 4: Add the reserved-path list and the wrapper**

Add near the top of the same `case` block, before `Bun.serve`:

```ts
// Framework-owned paths never run user middleware. A root middleware that
// returns 401 for an unauthenticated caller would otherwise brick the dev
// tools, and the first workaround anyone reaches for is to weaken the
// middleware — which is worse than the problem.
const RESERVED_PREFIXES = ["/__studio", "/.fast/", HMR_PATH, RPC_PATH, reactivityWsPath];

function isReservedPath(pathname: string): boolean {
  return RESERVED_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

async function withMiddleware(
  request: Request,
  handler: () => Promise<Response>,
): Promise<Response> {
  const url = new URL(request.url);
  if (isReservedPath(url.pathname)) return handler();

  const chain = resolveChain(middlewareEntries, url.pathname);
  if (chain.length === 0) return handler();

  const response = await withRequestContext(request, async () => {
    const ctx = Fast.server;
    if (ctx === null) return handler();
    return runChain(chain, Object.assign(ctx, { url }), handler, {
      onError: (describe, error) => {
        console.error(
          kleur.red(`[middleware] ${describe}`),
          error instanceof Error ? (error.stack ?? error.message) : error,
        );
      },
    });
  });

  // A Fast navigation cannot act on a 302: fetch() follows it and hands back
  // the destination's partial, which would be swapped into the current outlet.
  if (isRedirectResponse(response) && getRequestType(request) === "nav") {
    return toNavRedirect(response);
  }
  return response;
}
```

Note the argument order: `runChain(chain, ctx, handler, options)`. And
use `Object.assign(ctx, { url })` rather than a spread, because the spec requires the context a middleware writes to be the same object the page render later reads through `Fast.server`. A spread would make a copy, and `ctx.session = ...` in a root middleware would then be invisible to the page — which is the single most useful thing middleware does.

- [ ] **Step 5: Apply the wrapper to the page and route-handler branches**

Two call sites in the fetch, both of which must be wrapped. The route-handler branch begins at the comment `// --- File-based API routes (route.ts) ---`; the page branch is further down where `renderForMode` is called.

Rather than wrapping each branch separately, wrap the whole app-dispatch tail of the fetch in one call. After the reserved-path handlers (Studio, reactivity bridge, WebSocket upgrade, RPC, HMR) and before the `pages/api.ts` hook, restructure so the remainder is a thunk:

```ts
        return withMiddleware(req, async () => {
          // everything from the pages/api.ts hook down to the SPA fallback,
          // unchanged, moved into this thunk
        });
```

The nav-redirect rewrite already lives inside `withMiddleware`, so nothing further is needed here.

- [ ] **Step 6: Run the whole suite**

Run: `bun test`
Expected: PASS. Any pre-existing failure here is a wiring mistake in Step 5, most likely a branch left outside the thunk.

- [ ] **Step 7: Verify against the real server in both modes**

```bash
mkdir -p apps/blog/pages/admin
cat > apps/blog/pages/_middleware.ts <<'EOF'
export default async (ctx, next) => {
  const response = await next();
  response.headers.set("x-fast-mw", "root");
  return response;
};
EOF
bun run packages/cli/src/index.ts dev apps/blog &
sleep 3
curl -sI http://localhost:3000/ | grep -i x-fast-mw          # expect: x-fast-mw: root
curl -sI http://localhost:3000/__studio | grep -i x-fast-mw  # expect: no output
kill %1
rm apps/blog/pages/_middleware.ts
```

Expected: the header on an app page, absent on Studio. Adjust the port if 3000 is taken.

- [ ] **Step 8: Check and commit**

```bash
bun run check
git add packages/cli/src/index.ts packages/core/tests/middleware/dispatch.test.ts
git commit -m "feat(cli): one dispatcher, one chain, and the paths it must never cover"
```

---

### Task 4: RPC calls run the chain of their own directory

**Files:**
- Modify: `packages/core/src/rpc/registry.ts` — add `modulePath` to `RpcEntry`
- Modify: `packages/core/src/rpc/endpoint.ts` — run the chain after lookup
- Create: `packages/core/src/middleware/rpc-chain.ts`
- Test: `packages/core/tests/middleware/rpc-chain.test.ts`
- Test: `packages/core/tests/rpc/endpoint.test.ts` — add a describe block

**Interfaces:**
- Consumes: `lookupRpc` and `RpcEntry` from the registry; `resolveChain`, `runChain` from Tasks 1–2.
- Produces:
  - `function pathnameForModule(modulePath: string, pagesDir: string): string` — the router-form pathname a module's directory corresponds to, or `"/"` for a module outside `pagesDir`
  - `RpcHandlerOptions` gains `middleware?: { entries: readonly MiddlewareEntry[]; pagesDir: string }`

- [ ] **Step 1: Add modulePath to the registry entry**

Modify `packages/core/src/rpc/registry.ts`. In `RpcEntry` add:

```ts
  /** Where the function was defined. Used to pick its middleware chain (PRD-48). */
  readonly modulePath: string;
```

And in `registerRpcModule`, add `modulePath` to the object passed to `entries.set`:

```ts
    entries.set(id, {
      fn: value as RpcEntry["fn"],
      describe: `${modulePath}#${exportName}`,
      modulePath,
    });
```

- [ ] **Step 2: Write the failing chain-mapping tests**

Create `packages/core/tests/middleware/rpc-chain.test.ts`:

```ts
// PRD-48 criterion 4 — which chain an rpc call runs.
//
// Derived from where the function was defined, which the registry recorded at
// startup, and never from anything in the request. The property worth having
// is that moving a function into a protected directory protects it, and that
// forgetting to think about it leaves you with the root chain rather than
// with nothing.

import { describe, expect, it } from "bun:test";

import { pathnameForModule } from "../../src/middleware/rpc-chain";

const PAGES = "/app/pages";

describe("pathnameForModule() — mapping a module to its directory", () => {
  it("maps a module in a subdirectory to that directory's path", () => {
    expect(pathnameForModule("/app/pages/admin/actions.server.ts", PAGES)).toBe("/admin");
  });

  it("maps a module at the pages root to /", () => {
    expect(pathnameForModule("/app/pages/actions.server.ts", PAGES)).toBe("/");
  });

  it("maps a nested module to its full directory path", () => {
    expect(pathnameForModule("/app/pages/admin/users/actions.server.ts", PAGES)).toBe(
      "/admin/users",
    );
  });

  it("converts a dynamic directory to router form", () => {
    expect(pathnameForModule("/app/pages/users/[id]/actions.server.ts", PAGES)).toBe("/users/:id");
  });

  it("maps a module outside pages/ to /, so it gets the root chain only", () => {
    expect(pathnameForModule("/app/lib/actions.server.ts", PAGES)).toBe("/");
  });

  it("is not fooled by a directory whose name starts with the pages path", () => {
    expect(pathnameForModule("/app/pages-archive/actions.server.ts", PAGES)).toBe("/");
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `bun test packages/core/tests/middleware/rpc-chain.test.ts`
Expected: FAIL — cannot resolve `../../src/middleware/rpc-chain`.

- [ ] **Step 4: Write the mapping**

Create `packages/core/src/middleware/rpc-chain.ts`:

```ts
// Which middleware chain an rpc() call runs (PRD-48).
//
// /__fast/rpc is one path for every function, so there is no pathname to
// select a chain from. The registry recorded where each function was defined,
// so that is what selects it — server-side, at startup, from the filesystem.
// Nothing in the request influences the answer, which is the only property
// that makes this safe.

import { relative, sep } from "node:path";

import { convertSegment } from "../router/scanner";

/**
 * The router-form pathname for the directory `modulePath` sits in.
 *
 * A module outside `pagesDir` maps to `/`, so it runs the root chain and
 * nothing deeper. That is the conservative answer: a helper in `lib/` has no
 * directory a route corresponds to, and inventing one would mean guessing.
 */
export function pathnameForModule(modulePath: string, pagesDir: string): string {
  const relativePath = relative(pagesDir, modulePath);

  // `..` means the module is outside pages/ entirely. An absolute result means
  // the two paths share no root. Either way there is no directory to map.
  if (relativePath.startsWith("..") || relativePath.startsWith(sep)) return "/";

  const segments = relativePath.split(sep);
  // The last segment is the filename, which names no path segment.
  const directories = segments.slice(0, -1);
  if (directories.length === 0) return "/";

  const converted = directories.map(convertSegment).filter((segment) => segment.length > 0);
  if (converted.length === 0) return "/";

  return `/${converted.join("/")}`;
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `bun test packages/core/tests/middleware/rpc-chain.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 6: Write the failing endpoint tests**

Append to `packages/core/tests/rpc/endpoint.test.ts`:

```ts
// ---------------------------------------------------------------------------
// PRD-48: middleware around an rpc call
// ---------------------------------------------------------------------------

describe("handleRpcRequest() — middleware", () => {
  const PAGES = "/app/pages";

  function entriesWith(prefix: string, marker: string) {
    return [
      {
        prefix,
        filePath: `pages${prefix}/_middleware.ts`,
        middleware: async (_ctx: unknown, next: () => Promise<Response>) => {
          const response = await next();
          response.headers.set("x-mw", marker);
          return response;
        },
      },
    ];
  }

  function callWith(body: unknown, middleware: unknown): Promise<Response> {
    return handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      // oxlint-disable-next-line typescript/no-explicit-any -- narrow shim for the option under test
      { middleware } as any,
    );
  }

  beforeEach(() => {
    _clearRpcRegistry();
    registerRpcModule("/app/pages/admin/actions.server.ts", {
      wipe: rpc(async () => "wiped"),
    });
    registerRpcModule("/app/lib/helpers.server.ts", {
      help: rpc(async () => "helped"),
    });
  });

  it("runs the chain of the directory the function was defined in", async () => {
    const response = await callWith(
      { id: rpcId("/app/pages/admin/actions.server.ts", "wipe"), args: [] },
      { entries: entriesWith("/admin", "admin"), pagesDir: PAGES },
    );
    expect(response.headers.get("x-mw")).toBe("admin");
  });

  it("gives a function outside pages/ the root chain only", async () => {
    const response = await callWith(
      { id: rpcId("/app/lib/helpers.server.ts", "help"), args: [] },
      {
        entries: [...entriesWith("", "root"), ...entriesWith("/admin", "admin")],
        pagesDir: PAGES,
      },
    );
    expect(response.headers.get("x-mw")).toBe("root");
  });

  it("refuses an unregistered id without entering any middleware", async () => {
    let entered = false;
    const spy = [
      {
        prefix: "",
        filePath: "pages/_middleware.ts",
        middleware: (_ctx: unknown, next: () => Promise<Response>) => {
          entered = true;
          return next();
        },
      },
    ];
    const response = await callWith({ id: "not-a-real-id", args: [] }, {
      entries: spy,
      pagesDir: PAGES,
    });
    expect(response.status).toBe(400);
    expect(entered).toBe(false);
  });

  it("ignores a path supplied in the payload, since the caller does not choose", async () => {
    const response = await callWith(
      {
        id: rpcId("/app/lib/helpers.server.ts", "help"),
        args: [],
        path: "/admin",
      },
      {
        entries: [...entriesWith("", "root"), ...entriesWith("/admin", "admin")],
        pagesDir: PAGES,
      },
    );
    expect(response.headers.get("x-mw")).toBe("root");
  });

  it("returns a middleware refusal rather than the uniform 400, because the caller must be told", async () => {
    const deny = [
      {
        prefix: "/admin",
        filePath: "pages/admin/_middleware.ts",
        middleware: () => new Response("nope", { status: 401 }),
      },
    ];
    const response = await callWith(
      { id: rpcId("/app/pages/admin/actions.server.ts", "wipe"), args: [] },
      { entries: deny, pagesDir: PAGES },
    );
    expect(response.status).toBe(401);
  });
});
```

- [ ] **Step 7: Run the endpoint tests to verify the new block fails**

Run: `bun test packages/core/tests/rpc/endpoint.test.ts`
Expected: the five new tests FAIL (the `middleware` option is ignored); every pre-existing test still PASSES.

- [ ] **Step 8: Wire the chain into the endpoint**

Modify `packages/core/src/rpc/endpoint.ts`. Extend the options:

```ts
  /**
   * The middleware to apply, and the pages directory chains are keyed against.
   *
   * Resolved from the registry's record of where the function was defined, so
   * a caller cannot choose its own chain (PRD-48).
   */
  middleware?: {
    entries: readonly MiddlewareEntry[];
    pagesDir: string;
  };
```

Then, after the existing `const invoke = async (): Promise<unknown> => entry.fn(...decoded);`, replace the try block's body so the chain wraps the invoke. The chain must run *after* `lookupRpc`, which the code above already did — an unregistered id returned `badRequest()` long before this point, which is exactly the property the third new test asserts:

```ts
  const runInvoke = async (): Promise<Response> => {
    const result =
      options.withContext === undefined ? await invoke() : await options.withContext(request, invoke);
    return Response.json({ ok: true, value: encode(result) }, { status: 200 });
  };

  try {
    if (options.middleware === undefined) return await runInvoke();

    const pathname = pathnameForModule(entry.modulePath, options.middleware.pagesDir);
    const chain = resolveChain(options.middleware.entries, pathname);
    if (chain.length === 0) return await runInvoke();

    return await withRequestContextForChain(request, chain, runInvoke, options);
  } catch (error: unknown) {
    options.onError?.(entry.describe, error);
    const message = error instanceof Error ? error.message : "Server error";
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
```

Add the small helper below `handleRpcRequest` in the same file:

```ts
/**
 * Runs the chain with the same request context the invoke will see.
 *
 * Built here rather than inside `runChain` because the context factory is the
 * caller's (`options.withContext`), which is what keeps SSR and RPC on one
 * mechanism.
 */
async function withRequestContextForChain(
  request: Request,
  chain: readonly MiddlewareEntry[],
  runInvoke: () => Promise<Response>,
  options: RpcHandlerOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const run = async (): Promise<Response> => {
    const ctx = Fast.server;
    if (ctx === null) return runInvoke();
    return runChain(chain, Object.assign(ctx, { url }), runInvoke, { onError: options.onError });
  };
  return options.withContext === undefined ? run() : options.withContext(request, run);
}
```

**Watch for the double-context trap:** `runInvoke` also calls `options.withContext`. Nesting two `serverStorage.run` scopes is harmless (the inner wins) but wasteful, and it means a middleware's `ctx.session` write lands on the outer context while the function reads the inner one — so the session would be invisible to the rpc function, which is the whole point of the feature. Restructure `runInvoke` to *not* call `withContext` when the chain already established it:

```ts
  const runInvoke = async (): Promise<Response> => {
    const result = await invoke();
    return Response.json({ ok: true, value: encode(result) }, { status: 200 });
  };
```

and let `withRequestContextForChain` own the context in the middleware path, while the no-middleware path keeps calling `options.withContext(request, invoke)` as it does today.

- [ ] **Step 9: Run the endpoint tests to verify they pass**

Run: `bun test packages/core/tests/rpc/endpoint.test.ts`
Expected: PASS, all tests including the original PRD-47 block.

- [ ] **Step 10: Add a test that a middleware's session reaches the rpc function**

Append to the same describe block:

```ts
  it("lets a middleware populate the session the rpc function reads", async () => {
    _clearRpcRegistry();
    registerRpcModule("/app/pages/admin/actions.server.ts", {
      whoami: rpc(async () => {
        const { Fast } = await import("../../src/server/context");
        return (Fast.server?.session as { userId?: number } | null)?.userId ?? "none";
      }),
    });
    const populate = [
      {
        prefix: "",
        filePath: "pages/_middleware.ts",
        middleware: (ctx: { session: unknown }, next: () => Promise<Response>) => {
          ctx.session = { userId: 7 };
          return next();
        },
      },
    ];
    const response = await handleRpcRequest(
      new Request(`http://localhost${RPC_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          id: rpcId("/app/pages/admin/actions.server.ts", "whoami"),
          args: [],
        }),
      }),
      {
        withContext: (await import("../../src/rpc/context")).withRequestContext,
        // oxlint-disable-next-line typescript/no-explicit-any -- narrow shim for the option under test
        middleware: { entries: populate, pagesDir: "/app/pages" } as any,
      },
    );
    expect(await response.json()).toEqual({ ok: true, value: 7 });
  });
```

Run: `bun test packages/core/tests/rpc/endpoint.test.ts`. If it fails, the double-context trap in Step 8 was not resolved.

- [ ] **Step 11: Pass the option from the CLI**

In `packages/cli/src/index.ts`, extend the existing `handleRpcRequest` call near line 1074:

```ts
          return handleRpcRequest(req, {
            withContext: withRequestContext,
            middleware: { entries: middlewareEntries, pagesDir },
            onError: (describe, error) => { /* unchanged */ },
          });
```

- [ ] **Step 12: Check and commit**

```bash
bun run check
git add packages/core/src/rpc packages/core/src/middleware/rpc-chain.ts packages/cli/src/index.ts packages/core/tests
git commit -m "feat(core): an rpc call runs the chain of the directory it was written in"
```

---

### Task 5: The client, the auth guards, and the gap lists

**Files:**
- Modify: `packages/core/src/ssr/render.ts` — add covered prefixes to the state payload
- Modify: `packages/core/src/router/url.ts:194-232` — force nav-fetch for a covered prefix
- Modify: `packages/core/src/client.ts:122-128` — handle a `redirect` field
- Modify: `packages/core/src/dom/layout-outlet.ts:167-180` — handle a `redirect` field
- Modify: `packages/auth/src/guards.ts` — re-express as middleware factories
- Modify: `packages/core/src/router/guards.ts`, `packages/cli/src/index.ts:1095` — deprecation notices
- Create: `packages/example/src/demos/middleware.ts`
- Modify: `docs/README.md:62`, `docs/compare/nextjs.mdx:42`
- Test: `packages/core/tests/middleware/client-prefixes.test.ts`
- Test: `packages/auth/tests/guards.test.ts` (existing — must keep passing)

**Interfaces:**
- Consumes: `coveredPrefixes` from Task 1.
- Produces:
  - `function isCoveredPath(prefixes: readonly string[], pathname: string): boolean` in `packages/core/src/middleware/resolve.ts`
  - `requireAuth`, `requireGuest`, `requireRole`, `requirePlan` in `packages/auth/src/guards.ts`, each returning a `Middleware`
  - The state payload gains `__fastMiddlewarePrefixes: string[]`

- [ ] **Step 1: Write the failing client-prefix tests**

Create `packages/core/tests/middleware/client-prefixes.test.ts`:

```ts
// PRD-48 criterion 5 — the client is told which paths must reach the server.
//
// Server middleware cannot see a default client navigation, because nav-fetch
// is opt-in per route. Rather than a second policy on the client, the server
// ships the prefixes it covers and the client obeys them. One source of truth,
// so there is nothing to drift.

import { describe, expect, it } from "bun:test";

import { isCoveredPath } from "../../src/middleware/resolve";

describe("isCoveredPath() — what the client forces to the server", () => {
  const prefixes = ["", "/admin"];

  it("covers everything when the root has middleware", () => {
    expect(isCoveredPath(prefixes, "/about")).toBe(true);
  });

  it("covers a path beneath a prefix", () => {
    expect(isCoveredPath(["/admin"], "/admin/users")).toBe(true);
  });

  it("does not cover a path outside every prefix", () => {
    expect(isCoveredPath(["/admin"], "/about")).toBe(false);
  });

  it("matches a dynamic segment the same way the server does", () => {
    expect(isCoveredPath(["/users/:id"], "/users/7/edit")).toBe(true);
    expect(isCoveredPath(["/users/:id"], "/users")).toBe(false);
  });

  it("covers nothing when no prefix was shipped", () => {
    expect(isCoveredPath([], "/admin")).toBe(false);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `bun test packages/core/tests/middleware/client-prefixes.test.ts`
Expected: FAIL — `isCoveredPath` is not exported.

- [ ] **Step 3: Add isCoveredPath**

Append to `packages/core/src/middleware/resolve.ts`. It reuses the same `covers` helper, which is the point — the client must not get a second matching rule:

```ts
/**
 * True when `pathname` sits under any covered prefix.
 *
 * The client uses this to decide whether a navigation must reach the server.
 * It shares `covers()` with `resolveChain` deliberately: a client rule that
 * disagreed with the server's would send the wrong navigations, and the
 * symptom would be a protected page flashing before its redirect.
 */
export function isCoveredPath(prefixes: readonly string[], pathname: string): boolean {
  return prefixes.some((prefix) => covers(prefix, pathname));
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `bun test packages/core/tests/middleware/client-prefixes.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Ship the prefixes and consume them**

In `packages/core/src/ssr/render.ts` near line 163, add the prefixes to `stateData` under the key `__fastMiddlewarePrefixes`, sourced from a module-level setter the CLI calls at startup (`_setMiddlewarePrefixes(prefixes: string[]): void`), defaulting to `[]`.

In `packages/core/src/router/url.ts`, in the `Promise.resolve().then(async () => {` block at line 194, before the existing `match?.route.guard` check: if `isCoveredPath(prefixes, targetPathname)` is true, perform the navigation via `navFetch` rather than the client render path, regardless of the route's `navigation` mode.

In `packages/core/src/client.ts:126` and `packages/core/src/dom/layout-outlet.ts:167`, after parsing the JSON, check for a `redirect` field first:

```ts
  const partial = (await res.json()) as NavPartial & { redirect?: string };
  if (typeof partial.redirect === "string") {
    window.location.assign(partial.redirect);
    return;
  }
```

`window.location.assign` rather than a client-side `navigate()`, because the destination may itself be behind different middleware and a full load is the only thing guaranteed to get a correct answer.

- [ ] **Step 6: Re-express the auth guards**

Rewrite `packages/auth/src/guards.ts` so `requireAuth()`, `requireGuest()`, `requireRole(role)` and `requirePlan(plan)` each return a `Middleware`, and `createGuards(pages)` becomes a wrapper returning the old before-handler shape over those factories. The behaviours are unchanged: no session → 302 to login with `redirect_to`; session present on a guest route → 302 to dashboard; wrong role → 401; wrong plan → 402.

Run: `bun test packages/auth`
Expected: PASS with no changes to the existing auth tests. If a test needed changing, the wrapper is not faithful — fix the wrapper, not the test.

- [ ] **Step 7: Add the deprecation notices**

In `packages/core/src/router/guards.ts`, add a `@deprecated` JSDoc tag on `GuardFn` and `redirect` naming `_middleware.ts` and PRD-56 as the removal point. In `packages/cli/src/index.ts` near line 1095, log once on first use:

```ts
          console.warn(
            kleur.yellow(
              `[api] pages/api.ts is deprecated. Move it to pages/_middleware.ts; ` +
                `this hook is removed in PRD-56.`,
            ),
          );
```

- [ ] **Step 8: Add the example and run it**

Create `packages/example/src/demos/middleware.ts` demonstrating a root middleware that sets a header and an `/admin` middleware that refuses without a session, following the shape of the existing files in that directory.

Run: `bun run packages/example/src/index.ts`
Expected: the demo runs and prints its output without error.

- [ ] **Step 9: Delete both gap lines**

Remove line 62 of `docs/README.md` ("- No server-side middleware. Every protected handler authenticates itself.").

In `docs/compare/nextjs.mdx:42`, change the row `| Middleware | None | `middleware.ts` |` to name Fast's support — `| Middleware | `_middleware.ts`, by directory | `middleware.ts` |`.

In `prds/ROADMAP-gap-closure.md`, change the coverage row `| No server-side middleware | PRD-48 |` to `| No server-side middleware | PRD-48, done |`.

- [ ] **Step 10: Mark the PRD complete and regenerate the index**

Set `"passes": true` on all five tasks in `prds/prd-48-middleware/prd.json`, then:

```bash
bun run prds:index
```

- [ ] **Step 11: Full check and commit**

```bash
bun test
bun run check
git add -A
git commit -m "feat: middleware reaches the client, the auth guards, and the gap lists"
```

---

## Self-Review

**Spec coverage.** Every section of `prd.md` maps to a task: "What this replaces" → Task 5 steps 6–7; "The security model" → Task 1 steps 6–10 (fail closed), Task 3 step 4 (reserved paths), Task 4 steps 6–8 (uniform 400); "The unit" → Task 1 step 3; "Composition" → Task 1 steps 1–5; "The next() contract" → Task 2 steps 1–4; "Where it runs" → Task 3; "RPC" → Task 4; "Client navigation" → Task 5 steps 1–5; acceptance criteria → the final step of each task, with the gap lists at Task 5 step 9.

**Known gaps in this plan, stated rather than hidden.**

Task 3 steps 3–5 and Task 5 step 5 describe edits to `packages/cli/src/index.ts` (2,972 lines), `url.ts` and `render.ts` in prose rather than as complete code blocks, because the surrounding code is too large to reproduce faithfully here and a wrong reproduction is worse than a precise instruction. Both name exact line numbers and exact insertions. An executor should read the surrounding function before editing.

Task 3 step 5's "move the remainder into a thunk" is the largest single edit in the plan and the most likely place to go wrong. If it proves awkward, the fallback is to wrap the two branches separately (page render, route handler) and accept that the SPA fallback runs unwrapped — note it and raise it rather than improvising a third structure.

**Type consistency.** `MiddlewareEntry`, `MiddlewareContext`, `Middleware`, `Next`, `MaybeResponse` are defined once in Task 1 and used unchanged in Tasks 2–5. `runChain(chain, ctx, handler, options)` keeps that argument order everywhere, including Task 3 step 4 and Task 4 step 8. `resolveChain(entries, pathname)` and `coveredPrefixes(entries)` are stable across Tasks 1, 3, 4 and 5. `covers()` is private to `resolve.ts` and shared by `resolveChain` and `isCoveredPath`, which is what keeps the client and server matching rules identical.
