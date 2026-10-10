import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { Elysia } from "elysia";

import { fastElysiaPlugin } from "../../src/adapters/elysia";
import { scanRouteHandlers } from "../../src/router/scanner";

// End-to-end example: discover real route handler files from disk, register them in
// the Elysia adapter alongside a co-located page, and exercise all three
// response types (api / nav / html) plus a pure API endpoint.

const DIR = join(process.cwd(), "temp-pages-e2e");

function write(relPath: string, content: string): void {
  const full = join(DIR, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

// oxlint-disable-next-line typescript/no-explicit-any -- test stub page component
const page = () => null as any;

describe("API routes — end-to-end (scan -> register -> serve)", () => {
  beforeAll(() => {
    mkdirSync(DIR, { recursive: true });
    // Co-located with a /users page: GET returns a list, POST creates.
    write(
      "users/index.ts",
      [
        "export const GET = async () => [{ id: 1, name: 'Ada' }];",
        "export const POST = async ({ body }) => Response.json({ id: 2, ...body }, { status: 201 });",
      ].join("\n"),
    );
    // Pure API endpoint with a path param, no page.
    write("health/index.ts", "export const GET = async () => ({ status: 'ok' });");
  });

  afterAll(() => rmSync(DIR, { recursive: true, force: true }));

  async function buildApp(): Promise<Elysia> {
    const handlers = await scanRouteHandlers(DIR);
    return new Elysia().use(fastElysiaPlugin([{ path: "/users", page }], [], handlers));
  }

  it("serves the handler GET as JSON to an api consumer", async () => {
    const app = await buildApp();
    const res = await app.handle(
      new Request("http://localhost/users", { headers: { Accept: "application/json" } }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: 1, name: "Ada" }]);
  });

  it("serves full HTML to a browser request at the same URL", async () => {
    const app = await buildApp();
    const res = await app.handle(
      new Request("http://localhost/users", { headers: { Accept: "text/html" } }),
    );
    expect(res.headers.get("Content-Type")).toInclude("text/html");
    expect(await res.text()).toInclude("SSR Output for /users");
  });

  it("serves a JSON partial to a Fast navigation at the same URL", async () => {
    const app = await buildApp();
    const res = await app.handle(
      new Request("http://localhost/users", { headers: { "X-Fast-Nav": "1" } }),
    );
    expect(res.headers.get("Content-Type")).toInclude("application/json");
    expect(await res.json()).toHaveProperty("html");
  });

  it("registers a POST handler that reads the body", async () => {
    const app = await buildApp();
    const res = await app.handle(
      new Request("http://localhost/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Lin" }),
      }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 2, name: "Lin" });
  });

  it("serves a pure API endpoint with no co-located page", async () => {
    const app = await buildApp();
    const res = await app.handle(new Request("http://localhost/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });
});
