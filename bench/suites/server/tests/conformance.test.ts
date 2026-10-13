import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";

import { expectedSsrBody } from "../apps/shared/page";
import { checkConformance, fetchRoutes, ROUTES } from "../src/conformance";
import { prepareTarget, SERVER_TARGETS, startServer } from "../src/servers";
import type { RunningServer, ServerTarget } from "../src/servers";

// ---------------------------------------------------------------------------
// Task 3: every server returns identical bodies for the five routes
// ---------------------------------------------------------------------------

describe("server conformance — the seven routes", () => {
  it("covers plaintext, JSON, route params, a POST JSON body, an SSR page and two static files", () => {
    expect(ROUTES.map((route) => route.name)).toEqual([
      "plaintext",
      "json",
      "params",
      "post-json",
      "ssr",
      "static-text",
      "static-image",
    ]);
    const ssr = ROUTES.find((route) => route.name === "ssr");
    expect(ssr?.body).toBe(expectedSsrBody());
    expect(ssr?.body).toContain("Item 99 &amp; &lt;more&gt;");
  });

  it("measures Fast, Elysia, Hono, and Express on Node and on Bun", () => {
    expect(SERVER_TARGETS.map((target) => target.id)).toEqual([
      "fast",
      "elysia",
      "hono",
      "express-node",
      "express-bun",
    ]);
  });
});

describe("server conformance — every implementation", () => {
  const bodies = new Map<string, Record<string, string>>();
  const problems = new Map<string, string[]>();

  beforeAll(async () => {
    for (const target of SERVER_TARGETS) {
      prepareTarget(target);
      const server = await startServer(target);
      try {
        bodies.set(target.id, await fetchRoutes(server.url));
        problems.set(target.id, await checkConformance(server.url));
      } finally {
        await server.stop();
      }
    }
  }, 180_000);

  for (const id of ["fast", "elysia", "hono", "express-node", "express-bun"]) {
    it(`${id} — passes conformance`, () => {
      expect(problems.get(id)).toEqual([]);
    });
  }

  it("all five return byte-identical bodies on every route", () => {
    const reference = bodies.get("fast");
    expect(reference).toBeDefined();
    for (const [id, routeBodies] of bodies) {
      for (const route of ROUTES) {
        const body = routeBodies[route.name] ?? "";
        expect({ id, route: route.name, body }).toEqual({
          id,
          route: route.name,
          body: reference?.[route.name] ?? "missing",
        });
      }
    }
  });
});

describe("server conformance — a broken implementation", () => {
  const broken: ServerTarget = {
    id: "broken",
    framework: { name: "broken", version: "0.0.0" },
    runtime: { name: "bun", version: Bun.version },
    cwd: join(import.meta.dir, "fixtures"),
    command: () => [process.execPath, "broken-server.ts"],
  };
  let server: RunningServer | null = null;

  beforeAll(async () => {
    server = await startServer(broken);
  });

  afterAll(async () => {
    await server?.stop();
  });

  it("fails, naming each route it gets wrong and why", async () => {
    const found = await checkConformance(server?.url ?? "");
    expect(found.some((problem) => problem.startsWith("json: body differs"))).toBe(true);
    expect(found.some((problem) => problem.startsWith("ssr: status 404"))).toBe(true);
    expect(found.some((problem) => problem.startsWith("plaintext"))).toBe(false);
  });
});
