import { describe, expect, it } from "bun:test";

import { isConstantHandler, type ModuleSource } from "../src/constant-handler";

// PRD-68 round 3: `fast start` serves a handler as a pre-built Response only
// when this check proves it constant. A false "yes" serves a stale answer, so
// most cases here are the ones that must say no.

function check(source: string, files: Record<string, string> = {}, name = "GET"): boolean {
  const module: ModuleSource = { filename: "/app/routes/route.ts", source };
  return isConstantHandler(module, name, (specifier) => {
    const filename = `/app/${specifier.replace(/^\.\.?\//, "")}`;
    const found = files[specifier];
    return found === undefined ? null : { filename, source: found };
  });
}

// ---------------------------------------------------------------------------
// Task 1: shapes that are constant
// ---------------------------------------------------------------------------

describe("isConstantHandler() - constant shapes", () => {
  it("new Response of a string literal with a literal init", () => {
    expect(
      check(`export function GET() {
  return new Response("Hello", { status: 200, headers: { "content-type": "text/plain" } });
}`),
    ).toBe(true);
  });

  it("an arrow with an expression body", () => {
    expect(check(`export const GET = () => new Response("ok");`)).toBe(true);
  });

  it("Response.json of an object literal", () => {
    expect(check(`export const GET = () => Response.json({ a: [1, -2, "x", true, null] });`)).toBe(
      true,
    );
  });

  it("a plain JSON value", () => {
    expect(check(`export function GET() { return { ok: true, list: [1, 2] }; }`)).toBe(true);
  });

  it("a template literal without expressions and a number body", () => {
    expect(check("export const GET = () => new Response(`hi`);")).toBe(true);
    expect(check("export const GET = () => new Response(42);")).toBe(true);
  });

  it("an unreferenced parameter", () => {
    expect(check(`export function GET(ctx: unknown) { return new Response("x"); }`)).toBe(true);
  });

  it("a module-level const, through as const", () => {
    expect(
      check(`const MESSAGE = "Hello" as const;
const ALIAS = MESSAGE;
export function GET() { return { message: ALIAS, n: -1 }; }`),
    ).toBe(true);
  });

  it("a primitive const imported from another module, as the bench plaintext route does", () => {
    const shared = {
      "../shared/page.ts": `export const PLAINTEXT = "Hello, World!";
export const JSON_BODY = { message: "Hello, World!" };
export function userBody(id: string) { return { id }; }`,
    };
    expect(
      check(
        `import { PLAINTEXT } from "../shared/page.ts";
export function GET(): Response {
  return new Response(PLAINTEXT, { headers: { "content-type": "text/plain" } });
}`,
        shared,
      ),
    ).toBe(true);
  });

  it("an import renamed, and an export re-exported or renamed", () => {
    const files = {
      "./a": `export { B as A } from "./b";`,
      "./b": `const inner = "x"; export { inner as B };`,
    };
    expect(
      check(`import { A as Z } from "./a"; export const GET = () => new Response(Z);`, files),
    ).toBe(true);
  });

  it("a handler exported by a specifier", () => {
    expect(check(`function handler() { return "x"; } export { handler as GET };`)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 1: shapes that are not
// ---------------------------------------------------------------------------

describe("isConstantHandler() - everything else", () => {
  const cases: Record<string, string> = {
    "a referenced parameter": `export function GET(ctx) { return new Response(ctx.url); }`,
    "a parameter shadowing a const": `const A = "x"; export function GET(A) { return new Response(A); }`,
    "a default parameter value": `export function GET(x = Date.now()) { return "x"; }`,
    "a destructured parameter": `export function GET({ a }) { return "x"; }`,
    "an async handler": `export async function GET() { return "x"; }`,
    "a generator": `export function* GET() { yield "x"; }`,
    "two statements": `export function GET() { const a = 1; return a; }`,
    "no return value": `export function GET() { return; }`,
    "a call in the body": `export const GET = () => new Response(String(1));`,
    // oxlint-disable-next-line no-template-curly-in-string -- the source under test is a template
    "a template with an expression": "const n = 1; export const GET = () => new Response(`${n}`);",
    "Date.now()": `export const GET = () => ({ at: Date.now() });`,
    "a let binding": `let A = "x"; export const GET = () => new Response(A);`,
    "a const that is a call": `const A = make(); export const GET = () => new Response(A);`,
    "a spread": `const A = {}; export const GET = () => ({ ...A });`,
    "a computed key": `export const GET = () => ({ ["a"]: 1 });`,
    "a method": `export const GET = () => ({ toJSON() { return 1; } });`,
    "a getter": `export const GET = () => ({ get a() { return 1; } });`,
    __proto__: `export const GET = () => ({ __proto__: null });`,
    "a regex": `export const GET = () => new Response(/x/);`,
    "a bigint": `export const GET = () => ({ a: 1n });`,
    "a shadowed Response": `import { Response } from "./x"; export const GET = () => new Response("x");`,
    "a local Response class": `class Response {} export const GET = () => new Response("x");`,
    "a dynamic init": `const h = { a: "b" }; export const GET = () => new Response("x", { headers: h });`,
    "an unknown init key": `export const GET = () => new Response("x", { duplex: "half" });`,
    "a non-string header": `export const GET = () => new Response("x", { headers: { a: 1 } });`,
    "a non-number status": `export const GET = () => new Response("x", { status: "200" });`,
    "Response.redirect": `export const GET = () => Response.redirect("/x");`,
    "Response.json with no body": `export const GET = () => Response.json();`,
    "new Response with three arguments": `export const GET = () => new Response("x", {}, 1);`,
    "an identifier that is undefined": `export const GET = () => undefined;`,
    "a namespace import": `import * as ns from "./x"; export const GET = () => new Response(ns.A);`,
    "an unresolvable import": `import { A } from "pkg"; export const GET = () => new Response(A);`,
    "a re-exported handler": `export { GET } from "./other";`,
    "a reassigned function declaration": `export function GET() { return "a"; }\nGET = () => ({ at: Date.now() });`,
    "a self-referencing function expression": `export const GET = function A() { return A; };`,
  };
  for (const [name, source] of Object.entries(cases)) {
    it(`${name} - not constant`, () => {
      expect(check(source)).toBe(false);
    });
  }

  // An object bound to a name is one shared value: any code can change it after
  // startup, so serving the first answer forever would be wrong.
  it("a module const object that another handler mutates - not constant", () => {
    const source = `const stats = { hits: 0 };
export const GET = () => stats;
export function POST() { stats.hits++; return stats; }`;
    expect(check(source)).toBe(false);
    expect(check(`const LIST = [1, 2]; export const GET = () => LIST;`)).toBe(false);
    expect(check(`const O = { a: 1 }; export const GET = () => ({ o: O });`)).toBe(false);
    expect(check(`const O = { a: 1 }; export const GET = () => Response.json(O);`)).toBe(false);
  });

  it("an imported object, as the bench json route returns - not constant", () => {
    const shared = {
      "../shared/page.ts": `export const JSON_BODY = { message: "Hello, World!" };`,
    };
    expect(
      check(
        `import { JSON_BODY } from "../shared/page.ts";
export function GET(): typeof JSON_BODY { return JSON_BODY; }`,
        shared,
      ),
    ).toBe(false);
  });

  it("Response shadowed by an enum, a namespace or import = require - not constant", () => {
    for (const binding of [
      "enum Response { A }",
      "namespace Response { export const a = 1; }",
      'import Response = require("./r");',
    ]) {
      expect(check(`${binding}\nexport const GET = () => new Response("x");`)).toBe(false);
    }
  });

  it("an import whose export is not a literal const - not constant", () => {
    const files = { "./x": `export let A = "x"; export const B = Math.random();` };
    expect(check(`import { A } from "./x"; export const GET = () => new Response(A);`, files)).toBe(
      false,
    );
    expect(check(`import { B } from "./x"; export const GET = () => new Response(B);`, files)).toBe(
      false,
    );
  });

  it("an import cycle - not constant, and does not loop", () => {
    const files = { "./a": `export { A } from "./a";` };
    expect(check(`import { A } from "./a"; export const GET = () => new Response(A);`, files)).toBe(
      false,
    );
  });

  it("a missing export or a parse error - not constant", () => {
    expect(check(`export const POST = () => "x";`)).toBe(false);
    expect(check(`export const GET = () => (`)).toBe(false);
  });
});
