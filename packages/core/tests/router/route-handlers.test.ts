import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { scanRouteHandlers } from "../../src/router/scanner";

const DIR = join(process.cwd(), "temp-pages-route-handlers");

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

// ---------------------------------------------------------------------------
// Task 1: file-based route handler discovery + method-export extraction
// ---------------------------------------------------------------------------
describe("scanRouteHandlers() — file-based route handler discovery", () => {
  beforeAll(() => {
    mkdirSync(DIR, { recursive: true });
    write("index.ts", "export const GET = async () => ({ root: true });");
    write(
      "users/index.ts",
      "export const GET = async () => []; export const POST = async () => ({ created: true });",
    );
    write(
      "users/[id]/index.ts",
      "export const GET = async ({ params }) => ({ id: params.id });\nexport const DELETE = async () => new Response(null, { status: 204 });",
    );
    write("posts/[...slug]/index.ts", "export const GET = async () => ({ slug: true });");
    // A page (no handler) — must be ignored by the handler scanner.
    write("ignored/page.tsx", "export default function P() { return null; }");
  });

  afterAll(() => rmSync(DIR, { recursive: true, force: true }));

  it("discovers all route handler files and maps file paths to URL paths", async () => {
    const handlers = await scanRouteHandlers(DIR);
    const paths = new Set(handlers.map((h) => h.path));
    expect(paths.has("/")).toBe(true);
    expect(paths.has("/users")).toBe(true);
    expect(paths.has("/users/:id")).toBe(true);
    expect(paths.has("/posts/*slug")).toBe(true);
  });

  it("extracts each exported HTTP method as its own handler entry", async () => {
    const handlers = await scanRouteHandlers(DIR);
    const find = (path: string, method: string) =>
      handlers.find((h) => h.path === path && h.method === method);

    expect(find("/users", "GET")).toBeDefined();
    expect(find("/users", "POST")).toBeDefined();
    expect(find("/users/:id", "GET")).toBeDefined();
    expect(find("/users/:id", "DELETE")).toBeDefined();
    // Method not exported -> no entry.
    expect(find("/users", "DELETE")).toBeUndefined();
  });

  it("does not treat page.tsx as a route handler", async () => {
    const handlers = await scanRouteHandlers(DIR);
    expect(handlers.some((h) => h.path.startsWith("/ignored"))).toBe(false);
  });

  it("returns callable handlers that resolve to their return value", async () => {
    const handlers = await scanRouteHandlers(DIR);
    const get = handlers.find((h) => h.path === "/users/:id" && h.method === "GET");
    expect(get).toBeDefined();
    const result = await get?.handler({
      request: new Request("http://localhost/users/42"),
      url: new URL("http://localhost/users/42"),
      params: { id: "42" },
      query: {},
    });
    expect(result).toEqual({ id: "42" });
  });
});
