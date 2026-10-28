import { describe, expect, it } from "bun:test";

import { stripServerExports } from "../src/index";

/**
 * PRD-38: removing handler exports from a module bound for the browser.
 *
 * Once one file holds both a page and its handlers, the handler's imports (a
 * database, a session secret, an argon2 hash) follow the page into the client
 * bundle. Stripping the exports is the first half of stopping that; stubbing
 * `*.server.ts` is the second, and it is what makes a missed strip harmless
 * rather than a leak.
 *
 * The load-bearing property is that everything else survives untouched. A
 * transform that rewrites the page while removing the handler would be much
 * harder to trust, so these tests assert byte-identical page output rather
 * than merely equivalent output.
 */

const strip = (source: string) => stripServerExports("page.tsx", source).code;

const PAGE = `export default function Page() {
  return <div className="page">hello</div>;
}`;

describe("stripServerExports - declaration forms", () => {
  it("removes export const GET", () => {
    const out = strip(`export const GET = () => ({ ok: true });\n${PAGE}`);
    expect(out).not.toContain("GET");
    expect(out).toContain("function Page()");
  });

  it("removes export const socket", () => {
    const out = strip(`export const socket = defineSocket({ open() {} });\n${PAGE}`);
    expect(out).not.toContain("defineSocket({");
    expect(out).toContain("function Page()");
  });

  it("removes export function GET", () => {
    const out = strip(`export function GET() { return 1; }\n${PAGE}`);
    expect(out).not.toContain("GET");
  });

  it("removes export async function POST", () => {
    const out = strip(`export async function POST({ body }) { return body; }\n${PAGE}`);
    expect(out).not.toContain("POST");
  });

  it("removes export let and export var handlers", () => {
    expect(strip(`export let PUT = () => 1;\n${PAGE}`)).not.toContain("PUT");
    expect(strip(`export var DELETE = () => 1;\n${PAGE}`)).not.toContain("DELETE");
  });

  it("removes every method in a file that exports several", () => {
    const out = strip(
      `export const GET = () => 1;
export async function POST() { return 2; }
export const PATCH = () => 3;
export function DELETE() { return 4; }
${PAGE}`,
    );
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      expect(out).not.toContain(method);
    }
    expect(out).toContain("function Page()");
  });

  it("reports which methods it removed", () => {
    const result = stripServerExports("page.tsx", `export const GET = () => 1;\n${PAGE}`);
    expect(result.stripped).toEqual(["GET"]);
  });

  it("removes export async function loader", () => {
    const out = strip(`export async function loader() { return { secret: 1 }; }\n${PAGE}`);
    expect(out).not.toContain("secret");
    expect(out).toContain("function Page()");
  });
});

describe("stripServerExports - specifier forms", () => {
  it("removes a method from an export list", () => {
    const out = strip(`const GET = () => 1;\nexport { GET };\n${PAGE}`);
    expect(out).not.toContain("export { GET }");
  });

  it("removes only the method from a mixed export list", () => {
    const out = strip(`const GET = () => 1;\nconst title = "x";\nexport { GET, title };\n${PAGE}`);
    expect(out).toContain("title");
    expect(out).not.toMatch(/export\s*\{[^}]*\bGET\b/);
  });

  it("handles a renamed export", () => {
    const out = strip(`const handler = () => 1;\nexport { handler as POST };\n${PAGE}`);
    expect(out).not.toMatch(/as\s+POST/);
  });

  it("handles a re-export from another module", () => {
    const out = strip(`export { GET } from "./handlers.server";\n${PAGE}`);
    expect(out).not.toContain("GET");
  });
});

describe("stripServerExports - what must survive", () => {
  it("returns a file with no method exports byte-identical", () => {
    const source = `${PAGE}\nexport const title = "Page";`;
    expect(strip(source)).toBe(source);
    expect(stripServerExports("page.tsx", source).stripped).toEqual([]);
  });

  it("leaves the default export byte-identical", () => {
    const source = `export const GET = () => 1;\n${PAGE}`;
    expect(strip(source)).toContain(PAGE);
  });

  it("keeps config exports that sit beside handlers", () => {
    // Method names are uppercase and config names are camelCase, so the two
    // sets cannot collide. This is why no `config` object wrapper is needed.
    const out = strip(
      `export const GET = () => 1;
export const title = "Configured";
export const renderMode = "ssr";
export const revalidate = 60;
${PAGE}`,
    );
    expect(out).toContain('title = "Configured"');
    expect(out).toContain('renderMode = "ssr"');
    expect(out).toContain("revalidate = 60");
  });

  it("keeps a local named GET that is never exported", () => {
    // Only the export is server-only. A local helper with an unlucky name is
    // page code and removing it would break the render.
    const out = strip(`const GET = "a local string";\nexport default function Page() {
  return <div>{GET}</div>;
}`);
    expect(out).toContain("a local string");
  });

  it("keeps a JSX attribute or property named GET", () => {
    const out = strip(`export default function Page() {
  return <form method="GET" data-x={{ GET: 1 }} />;
}`);
    expect(out).toContain('method="GET"');
  });

  it("keeps lowercase functions with method-like names", () => {
    const out = strip(`export const get = () => 1;\nexport const post = () => 2;\n${PAGE}`);
    expect(out).toContain("get");
    expect(out).toContain("post");
  });

  it("leaves the page's own imports in place", () => {
    const source = `import { state } from "@fast/core";
export const GET = () => 1;
export default function Page() { return <div>{state(0).value}</div>; }`;
    const out = strip(source);
    expect(out).toContain('import { state } from "@fast/core"');
  });

  it("produces output that still parses", () => {
    // A span deletion that leaves a dangling comma or brace would be caught
    // here rather than as a mystery syntax error in the browser.
    const out = strip(
      `import { db } from "../lib/db.server";
export const GET = () => db.query("SELECT 1");
export async function POST() { return 1; }
export const title = "T";
${PAGE}`,
    );
    expect(() => stripServerExports("recheck.tsx", out)).not.toThrow();
    expect(out).toContain('export const title = "T"');
  });
});

describe("stripServerExports - multi-declarator statements", () => {
  it("removes only the handler declarator, keeping its neighbours", () => {
    const out = strip(`export const GET = () => 1, title = "kept";\n${PAGE}`);
    expect(out).toContain("kept");
    expect(out).not.toMatch(/\bGET\b\s*=/);
    // A dangling comma here would be a syntax error in the browser rather than
    // a test failure, so the output is re-parsed.
    expect(() => stripServerExports("recheck.tsx", out)).not.toThrow();
  });

  it("keeps a mixed declarator list valid when the handler is in the middle", () => {
    const out = strip(`export const title = "a", GET = () => 1, renderMode = "ssr";\n${PAGE}`);
    expect(out).toContain('title = "a"');
    expect(out).toContain('renderMode = "ssr"');
    expect(() => stripServerExports("recheck.tsx", out)).not.toThrow();
  });

  it("keeps a mixed export list valid when the handler is first", () => {
    const out = strip(`const GET = () => 1;\nconst title = "x";\nexport { GET, title };\n${PAGE}`);
    expect(out).toContain("title");
    expect(() => stripServerExports("recheck.tsx", out)).not.toThrow();
  });

  it("removes the whole statement when every declarator is a handler", () => {
    const out = strip(`export const GET = () => 1, POST = () => 2;\n${PAGE}`);
    expect(out).not.toContain("GET");
    expect(out).not.toContain("POST");
  });
});

// ---------------------------------------------------------------------------
// PRD-85: removal keeps line numbers and never joins two statements
// ---------------------------------------------------------------------------
describe("stripServerExports - line count and statement boundaries", () => {
  const lines = (code: string): number => code.split("\n").length;

  it("does not join the statements either side of a removed export (ASI)", () => {
    // Without a separator this strips to `const a = 1\n\n(x)`, which parses as
    // the call `1(x)`.
    const source = `const a = 1\nexport function GET() { return a }\n(x)\n${PAGE}`;
    const out = strip(source);
    expect(out).toMatch(/1\s*;\s*\(x\)/);
    expect(lines(out)).toBe(lines(source));
    expect(() => stripServerExports("recheck.tsx", out)).not.toThrow();
  });

  it("separates statements after a removed export const", () => {
    // The export's own semicolon is what kept `2` and `[b]` apart.
    const source = `let b = 2\nexport const POST = function () {\n  return b\n};\n[b].map(String)\n${PAGE}`;
    const out = strip(source);
    expect(out).toMatch(/2\s*;\s*\[b\]/);
    expect(lines(out)).toBe(lines(source));
  });

  it("strips export { GET } and export { h as POST } and keeps the line count", () => {
    const source = [
      `const GET = () => 1`,
      `const h = () => 2`,
      `const title = "x"`,
      `export { GET }`,
      `(h)`,
      `export {`,
      `  h as POST,`,
      `  title,`,
      `}`,
      `export { h as PUT }`,
      PAGE,
    ].join("\n");
    const result = stripServerExports("page.tsx", source);
    expect(result.stripped).toEqual(["GET", "POST", "PUT"]);
    expect(result.code).not.toMatch(/export\s*\{\s*GET/);
    expect(result.code).not.toMatch(/as\s+(POST|PUT)/);
    expect(result.code).toMatch(/export \{\s*title,\s*\}/);
    expect(result.code).toMatch(/"x"\s*;\s*\(h\)/);
    expect(lines(result.code)).toBe(lines(source));
    expect(() => stripServerExports("recheck.tsx", result.code)).not.toThrow();
  });
});
