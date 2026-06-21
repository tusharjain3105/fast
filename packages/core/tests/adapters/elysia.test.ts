import { describe, expect, it } from "bun:test";

import { Elysia } from "elysia";

import { fastElysiaPlugin } from "../../src/adapters/elysia";
import { redirect } from "../../src/router/guards";

describe("Elysia Server Adapter", () => {
  it("registers routes and serves SSR stubs", async () => {
    const app = new Elysia().use(
      // oxlint-disable-next-line typescript/no-explicit-any -- test stub
      fastElysiaPlugin([{ path: "/users/:id", page: () => null as any }]),
    );

    const request = new Request("http://localhost/users/42");
    const response = await app.handle(request);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toInclude("text/html");
    expect(html).toInclude("SSR Output for /users/:id");
  });

  it("executes route guards and handles server-side redirects", async () => {
    const app = new Elysia().use(
      fastElysiaPlugin([
        {
          path: "/protected",
          // oxlint-disable-next-line typescript/no-explicit-any -- test stub
          page: () => null as any,
          guard: async () => redirect("/login"),
        },
      ]),
    );

    const request = new Request("http://localhost/protected");
    const response = await app.handle(request);

    // Elysia sets status to 302 and Location header for redirect bindings
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("/login");
  });

  it("falls back to SPA shell for unhandled wildcard paths", async () => {
    const app = new Elysia().use(
      fastElysiaPlugin([]), // no specific routes
    );

    const request = new Request("http://localhost/random-path");
    const response = await app.handle(request);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toInclude("SPA Fallback for /random-path");
  });
});
