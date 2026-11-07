import { describe, expect, it } from "bun:test";

import { contextReads } from "../src/constant-handler";

// PRD-68 round 4: `fast start` hands a handler a plain context, with no lazy
// url or query accessors, only when this proves which keys it can read. A
// wrong answer hides a key from a handler, so most cases here must say null.

function reads(source: string, name = "GET"): string[] | null {
  const found = contextReads({ filename: "/app/routes/route.ts", source }, name);
  return found === null ? null : [...found].sort();
}

// ---------------------------------------------------------------------------
// Task 1: handlers whose reads are known
// ---------------------------------------------------------------------------

describe("contextReads() - known reads", () => {
  it("no parameters - reads nothing", () => {
    expect(reads(`export function GET() { return { a: 1 }; }`)).toEqual([]);
    expect(reads(`export const GET = () => ({ a: 1 });`)).toEqual([]);
  });

  it("a parameter never referenced - reads nothing", () => {
    expect(reads(`export function GET(_ctx: unknown) { return 1; }`)).toEqual([]);
  });

  it("a destructured parameter - reads its keys", () => {
    expect(
      reads(`export function POST({ body }: { body: unknown }) { return body; }`, "POST"),
    ).toEqual(["body"]);
    expect(reads(`export const GET = ({ params: { id }, url = 1 }) => [id, url];`)).toEqual([
      "params",
      "url",
    ]);
  });

  it("a destructured parameter with a default - reads its keys", () => {
    expect(reads(`export function GET({ request } = {}) { return request; }`)).toEqual(["request"]);
  });

  // PRD-88 FR4: a named context read only through ctx.key reads those keys.
  it("a named parameter read only by member access - reads those keys", () => {
    expect(reads(`export function GET(ctx) { return ctx.url; }`)).toEqual(["url"]);
    expect(
      reads(
        `export async function POST(ctx) { return [ctx.body, ctx?.params, ctx["query"]]; }`,
        "POST",
      ),
    ).toEqual(["body", "params", "query"]);
    expect(reads(`export const GET = (c: Ctx) => c.request.headers.get("x");`)).toEqual([
      "request",
    ]);
  });

  it("an exported local function", () => {
    expect(
      reads(`function handler({ locals }) { return locals; }\nexport { handler as GET };`),
    ).toEqual(["locals"]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: handlers that could read anything
// ---------------------------------------------------------------------------

describe("contextReads() - unknown reads", () => {
  it("a parameter passed on, spread, or read by a computed key", () => {
    expect(reads(`export function GET(ctx) { return helper(ctx); }`)).toBeNull();
    expect(reads(`export function GET(ctx) { const { body } = ctx; return body; }`)).toBeNull();
    expect(reads(`export function GET(ctx) { return { ...ctx }; }`)).toBeNull();
    expect(reads(`export function GET(ctx) { return ctx[key]; }`)).toBeNull();
    expect(reads(`export function GET(ctx) { return ctx.body + helper(ctx); }`)).toBeNull();
  });

  it("a rest element, a computed key or an array pattern", () => {
    expect(reads(`export function GET({ body, ...rest }) { return rest; }`)).toBeNull();
    expect(reads(`export function GET({ ["body"]: b }) { return b; }`)).toBeNull();
    expect(reads(`export function GET([a]) { return a; }`)).toBeNull();
    expect(reads(`export function GET(...args) { return args; }`)).toBeNull();
  });

  it("a TypeScript this parameter, which puts the context second", () => {
    expect(reads(`export function GET(this: void, ctx) { return ctx.url.pathname; }`)).toBeNull();
    expect(reads(`export function GET(this: void, { url }) { return url.pathname; }`)).toBeNull();
  });

  it("a parameter referenced as a JSX tag", () => {
    const source = `export function GET(ctx) { return <ctx.Thing />; }`;
    const found = contextReads({ filename: "/app/routes/route.tsx", source }, "GET");
    expect(found).toBeNull();
  });

  it("arguments or eval anywhere in the handler", () => {
    expect(reads(`export function GET() { return arguments[0]; }`)).toBeNull();
    expect(reads(`export function GET(_c) { return eval("_c"); }`)).toBeNull();
  });

  it("a handler that is not a function literal, or is reassigned", () => {
    expect(reads(`export const GET = wrap(() => 1);`)).toBeNull();
    expect(reads(`export { GET } from "./other";`)).toBeNull();
    expect(reads(`export let GET = () => 1;\nGET = (ctx) => ctx;`)).toBeNull();
    expect(reads(`export function GET() { return 1; }\nGET = (ctx) => ctx;`)).toBeNull();
  });

  it("no such export, or a module that does not parse", () => {
    expect(reads(`export function POST() { return 1; }`)).toBeNull();
    expect(reads(`export function GET( {`)).toBeNull();
  });
});
