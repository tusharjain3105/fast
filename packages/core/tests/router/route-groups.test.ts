// PRD-115: a folder named `(name)` groups files without adding a URL segment.
import { afterEach, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { coveredPrefixes, isCoveredPath, resolveChain } from "../../src/middleware/resolve";
import { resolveModuleChain } from "../../src/middleware/rpc-chain";
import { findMiddlewareFiles } from "../../src/middleware/scan";
import type { Middleware, MiddlewareEntry } from "../../src/middleware/types";
import { layoutChain } from "../../src/router/layout-chain";
import { createRouteIndex, scanRoutes } from "../../src/router/scanner";
import { isGroupSegment } from "../../src/router/segments";

const ROOT = join(process.cwd(), "temp-route-groups");
let DIR = ROOT;
let caseId = 0;

function fixture(files: Record<string, string>): void {
  DIR = join(ROOT, `case-${++caseId}`);
  for (const [file, body] of Object.entries(files)) {
    const full = join(DIR, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
}

const PAGE = `export default function Page() { return null; }`;
const LAYOUT = `export default function Layout({ children }) { return children; }`;
const POST = `export function POST() { return new Response("ok"); }`;
const MIDDLEWARE = `export default async (ctx, next) => next();`;

afterEach(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

async function pathsOf(): Promise<Record<string, string>> {
  const table: Record<string, string> = {};
  for (const entry of await scanRoutes(DIR)) {
    table[entry.path] = entry.filePath.slice(DIR.length + 1);
  }
  return table;
}

async function clashMessage(): Promise<string> {
  const error = await scanRoutes(DIR).then(
    () => null,
    (e: unknown) => e as Error,
  );
  expect(error).not.toBeNull();
  return error?.message ?? "";
}

// ---------------------------------------------------------------------------
// Task 1: the scanner drops group folders
// ---------------------------------------------------------------------------

describe("isGroupSegment() — what counts as a group", () => {
  it("is a whole folder name in parentheses", () => {
    expect(isGroupSegment("(auth)")).toBe(true);
    expect(isGroupSegment("(a-b_c)")).toBe(true);
  });

  it("is not a partial or empty parenthesis", () => {
    for (const name of ["()", "(auth", "auth)", "x(auth)", "(auth)x", "(a)(b)", "auth"]) {
      expect(isGroupSegment(name)).toBe(false);
    }
  });
});

describe("scanRoutes() — route groups", () => {
  it("a group folder adds no segment", async () => {
    fixture({
      "(auth)/login.tsx": PAGE,
      "(auth)/signup.tsx": PAGE,
      "(app)/index.tsx": PAGE,
    });
    expect(await pathsOf()).toEqual({
      "/": join("(app)", "index.tsx"),
      "/login": join("(auth)", "login.tsx"),
      "/signup": join("(auth)", "signup.tsx"),
    });
  });

  it("nested groups and groups under a normal folder", async () => {
    fixture({
      "(shop)/(cart)/index.tsx": PAGE,
      "shop/(auth)/login.tsx": PAGE,
      "(a)/users/[id].tsx": PAGE,
    });
    expect(Object.keys(await pathsOf()).sort()).toEqual(["/", "/shop/login", "/users/:id"]);
  });

  it("the route map key drops the group too", () => {
    fixture({ "(auth)/login.tsx": PAGE, "shop/(x)/[id].tsx": PAGE });
    const ids = createRouteIndex(DIR)
      .files()
      .map((file) => file.id)
      .sort();
    expect(ids).toEqual(["/login", "/shop/[id]"]);
  });

  it("export const path inside a group still wins", async () => {
    fixture({ "(auth)/login.tsx": `export const path = "/sign-in";\n${PAGE}` });
    expect(Object.keys(await pathsOf())).toEqual(["/sign-in"]);
  });

  it("a folder that is not a whole (name) keeps its segment", async () => {
    fixture({ "(auth/login.tsx": PAGE });
    expect(Object.keys(await pathsOf())).toEqual(["/(auth/login"]);
  });

  it("an app without groups is unchanged", async () => {
    fixture({ "index.tsx": PAGE, "users/[id].tsx": PAGE, "docs/[...rest].tsx": PAGE });
    expect(Object.keys(await pathsOf()).sort()).toEqual(["/", "/docs/*rest", "/users/:id"]);
  });
});

describe("scanRoutes() — URL clashes across groups", () => {
  it("two groups serving one page fail naming both files", async () => {
    fixture({ "(a)/x.tsx": PAGE, "(b)/x.tsx": PAGE });
    const message = await clashMessage();
    expect(message).toContain(join("(a)", "x.tsx"));
    expect(message).toContain(join("(b)", "x.tsx"));
  });

  it("a group page and a plain page fail naming both files", async () => {
    fixture({ "(auth)/login.tsx": PAGE, "login.tsx": PAGE });
    const message = await clashMessage();
    expect(message).toContain(join("(auth)", "login.tsx"));
    expect(message).toContain(join(DIR, "login.tsx"));
  });

  it("a group page and a plain handler for one URL fail too", async () => {
    fixture({ "(auth)/login.tsx": PAGE, "login.ts": POST });
    const message = await clashMessage();
    expect(message).toContain(join("(auth)", "login.tsx"));
    expect(message).toContain(join(DIR, "login.ts"));
  });

  it("a page and a handler in the same group still share a URL", async () => {
    fixture({ "(auth)/login.tsx": PAGE, "(auth)/login/index.ts": POST });
    const [entry] = await scanRoutes(DIR);
    expect(entry.path).toBe("/login");
    expect(entry.hasPage).toBe(true);
    expect(Object.keys(entry.methods)).toEqual(["POST"]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: group layouts and middleware
// ---------------------------------------------------------------------------

describe("layoutChain() — group layouts", () => {
  it("wraps a group page in the root layout then the group's", () => {
    fixture({
      "_layout.tsx": LAYOUT,
      "(auth)/_layout.tsx": LAYOUT,
      "(auth)/login.tsx": PAGE,
      "(app)/_layout.tsx": LAYOUT,
      "(app)/index.tsx": PAGE,
    });
    expect(layoutChain(DIR, join(DIR, "(auth)/login.tsx"))).toEqual([
      join(DIR, "_layout.tsx"),
      join(DIR, "(auth)/_layout.tsx"),
    ]);
    expect(layoutChain(DIR, join(DIR, "(app)/index.tsx"))).toEqual([
      join(DIR, "_layout.tsx"),
      join(DIR, "(app)/_layout.tsx"),
    ]);
    expect(createRouteIndex(DIR).layoutFiles().sort()).toEqual(
      [
        join(DIR, "(app)/_layout.tsx"),
        join(DIR, "(auth)/_layout.tsx"),
        join(DIR, "_layout.tsx"),
      ].sort(),
    );
  });
});

const noop: Middleware = (_ctx, next) => next();

function loaded(): MiddlewareEntry[] {
  return findMiddlewareFiles(DIR, () => createRouteIndex(DIR).files()).map((location) => ({
    ...location,
    middleware: noop,
  }));
}

function chainFor(pathname: string): string[] {
  return resolveChain(loaded(), pathname).map((entry) => entry.filePath.slice(DIR.length + 1));
}

describe("findMiddlewareFiles() — group middleware", () => {
  it("refuses a group middleware when no route table is given, rather than cover nothing", () => {
    fixture({ "(auth)/_middleware.ts": MIDDLEWARE, "(auth)/login.tsx": PAGE });
    expect(() => findMiddlewareFiles(DIR)).toThrow(/route group/);
  });

  it("needs no route table when no group has middleware", () => {
    fixture({ "_middleware.ts": MIDDLEWARE, "(auth)/login.tsx": PAGE });
    expect(findMiddlewareFiles(DIR).map((location) => location.prefix)).toEqual([""]);
  });

  it("covers the group's URLs and nothing else", () => {
    fixture({
      "_middleware.ts": MIDDLEWARE,
      "(auth)/_middleware.ts": MIDDLEWARE,
      "(auth)/login.tsx": PAGE,
      "(auth)/reset/[token].tsx": PAGE,
      "(app)/index.tsx": PAGE,
      "about.tsx": PAGE,
    });
    const group = join("(auth)", "_middleware.ts");
    expect(chainFor("/login")).toEqual(["_middleware.ts", group]);
    expect(chainFor("/reset/abc")).toEqual(["_middleware.ts", group]);
    expect(chainFor("/")).toEqual(["_middleware.ts"]);
    expect(chainFor("/about")).toEqual(["_middleware.ts"]);
    expect(chainFor("/login/extra")).toEqual(["_middleware.ts"]);
  });

  it("follows the file, so export const path inside the group is covered", () => {
    fixture({
      "(auth)/_middleware.ts": MIDDLEWARE,
      "(auth)/login.tsx": `export const path = "/sign-in";\n${PAGE}`,
    });
    expect(chainFor("/sign-in")).toEqual([join("(auth)", "_middleware.ts")]);
    expect(chainFor("/login")).toEqual([]);
  });

  it("runs URL middleware before group middleware", () => {
    fixture({
      "shop/_middleware.ts": MIDDLEWARE,
      "shop/(auth)/_middleware.ts": MIDDLEWARE,
      "shop/(auth)/login.tsx": PAGE,
      "(x)/_middleware.ts": MIDDLEWARE,
      "(x)/shop/cart.tsx": PAGE,
    });
    expect(chainFor("/shop/login")).toEqual([
      join("shop", "_middleware.ts"),
      join("shop", "(auth)", "_middleware.ts"),
    ]);
    expect(chainFor("/shop/cart")).toEqual([
      join("shop", "_middleware.ts"),
      join("(x)", "_middleware.ts"),
    ]);
  });

  it("tells the client the exact URLs a group covers", () => {
    fixture({
      "admin/_middleware.ts": MIDDLEWARE,
      "(auth)/_middleware.ts": MIDDLEWARE,
      "(auth)/login.tsx": PAGE,
      "(auth)/u/[id].tsx": PAGE,
    });
    const prefixes = coveredPrefixes(loaded());
    expect(isCoveredPath(prefixes, "/login")).toBe(true);
    expect(isCoveredPath(prefixes, "/u/7")).toBe(true);
    expect(isCoveredPath(prefixes, "/u/7/x")).toBe(false);
    expect(isCoveredPath(prefixes, "/")).toBe(false);
    expect(isCoveredPath(prefixes, "/admin/x")).toBe(true);
  });

  it("an rpc module in a group runs the group's chain", () => {
    fixture({
      "_middleware.ts": MIDDLEWARE,
      "(auth)/_middleware.ts": MIDDLEWARE,
      "(auth)/login.tsx": PAGE,
    });
    const names = (modulePath: string): string[] =>
      resolveModuleChain(loaded(), modulePath, DIR).map((entry) =>
        entry.filePath.slice(DIR.length + 1),
      );
    expect(names(join(DIR, "(auth)/actions.server.ts"))).toEqual([
      "_middleware.ts",
      join("(auth)", "_middleware.ts"),
    ]);
    expect(names(join(DIR, "(app)/actions.server.ts"))).toEqual(["_middleware.ts"]);
    expect(names(join(DIR, "actions.server.ts"))).toEqual(["_middleware.ts"]);
  });

  it("an app without groups keeps its prefixes", () => {
    fixture({ "_middleware.ts": MIDDLEWARE, "admin/_middleware.ts": MIDDLEWARE });
    expect(coveredPrefixes(loaded())).toEqual(["", "/admin"]);
  });
});
