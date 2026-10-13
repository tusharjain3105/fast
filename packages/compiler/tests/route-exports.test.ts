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

  it("unwraps as const, satisfies and parentheses down to the string literal", () => {
    const result = readRouteExports(
      "wrapped.tsx",
      `export const navigation = "server" as const;
export const a = "x" satisfies string;
export const b = ("y");
export const c = (("z" as const) satisfies string);`,
    );
    expect(result.literals).toEqual({ navigation: "server", a: "x", b: "y", c: "z" });
  });

  it("records no literal for a non-literal value", () => {
    const result = readRouteExports(
      "ident.tsx",
      `const mode = "server";\nexport const navigation = mode;`,
    );
    expect(result.names).toEqual(["navigation"]);
    expect(result.literals).toEqual({});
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

// PRD-109: the unknown-export warning never flags a module-level query(), whatever its name.
describe("readRouteExports() - calls", () => {
  it("records the function a const export calls, through wrappers and type arguments", () => {
    const result = readRouteExports(
      "page.tsx",
      `import { query } from "@fast/core";
export const articles = query(() => load());
export const typed = query<number[]>(async () => [1]) as unknown;
export const viaNamespace = Fast.query(() => 1);
export const socket = defineSocket({});
export const plain = 1;
export let later = query(() => 2);`,
    );
    expect(result.calls).toEqual({
      articles: "query",
      typed: "query",
      viaNamespace: "query",
      socket: "defineSocket",
      later: "query",
    });
  });
});
