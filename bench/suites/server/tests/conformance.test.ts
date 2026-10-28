import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";

import {
  isEchoBody,
  ME_BODY,
  SESSION_COOKIE,
  signSession,
  verifySession,
} from "../apps/shared/batteries";
import { BATTERIES_SHELL_TAIL, ECHO_BODY, expectedSsrBody } from "../apps/shared/page";
import {
  BARE_PROFILE,
  BATTERIES_HEADERS,
  BATTERIES_PROFILE,
  BATTERIES_ROUTES,
  checkConformance,
  checkSocketConformance,
  fetchHeaderNames,
  fetchRoutes,
  fetchSocketEcho,
  ROUTES,
  SOCKET_ROUTES,
} from "../src/conformance";
import type { RouteSpec } from "../src/conformance";
import { prepareTarget, SERVER_TARGETS, startServer } from "../src/servers";
import type { RunningServer, ServerTarget } from "../src/servers";

// ---------------------------------------------------------------------------
// Task 3: every server returns identical bodies for the five routes
// ---------------------------------------------------------------------------

describe("server conformance: the seven routes", () => {
  it("covers plaintext, JSON, params, a POST body, an SSR page and two static files", () => {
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

  it("measures Fast, Elysia, Hono, and Express on Node and on Bun, bare and with batteries", () => {
    expect(SERVER_TARGETS.map((target) => target.id)).toEqual([
      "fast",
      "elysia",
      "hono",
      "express-node",
      "express-bun",
      "fast-batteries",
      "elysia-batteries",
      "hono-batteries",
      "express-batteries",
    ]);
    expect(
      SERVER_TARGETS.filter((target) => target.batteries === true).map((target) => target.id),
    ).toEqual(["fast-batteries", "elysia-batteries", "hono-batteries", "express-batteries"]);
  });
});

// ---------------------------------------------------------------------------
// Batteries: the same routes with every common server feature on
// ---------------------------------------------------------------------------

describe("server conformance: the batteries profile", () => {
  it("loads the five routes plus /me, not the static files, and checks the error, auth, CORS and id answers", () => {
    expect(BATTERIES_ROUTES.map((route) => route.name)).toEqual([
      ...ROUTES.filter((route) => !route.name.startsWith("static-")).map((route) => route.name),
      "me",
    ]);
    expect(BATTERIES_PROFILE.routes.map((route) => route.name)).toEqual([
      ...BATTERIES_ROUTES.map((route) => route.name),
      "request-id-reused",
      "preflight",
      "me-anonymous",
      "me-forged",
      "echo-invalid",
      "echo-not-json",
      "boom",
    ]);
    expect(Object.keys(BATTERIES_HEADERS)).toEqual([
      "x-request-id",
      "access-control-allow-origin",
      "server-timing",
    ]);
  });

  it("verifySession(): accepts the signed cookie, refuses a forged, empty or unknown one", () => {
    const value = SESSION_COOKIE.slice(SESSION_COOKIE.indexOf("=") + 1);
    expect(verifySession(value)).toEqual(ME_BODY);
    expect(verifySession(`${value.slice(0, -1)}x`)).toBeNull();
    expect(verifySession("7.forged")).toBeNull();
    expect(verifySession(undefined)).toBeNull();
    expect(verifySession("")).toBeNull();
    expect(verifySession(signSession("8"))).toBeNull();
  });

  it("isEchoBody(): the one shape check every app runs", () => {
    expect(isEchoBody(ECHO_BODY)).toBe(true);
    expect(isEchoBody({ ...ECHO_BODY, tags: [1] })).toBe(false);
    expect(isEchoBody({ ...ECHO_BODY, id: "42" })).toBe(false);
    expect(isEchoBody(null)).toBe(false);
  });
});

describe("server conformance: every implementation", () => {
  const bodies = new Map<string, Record<string, string>>();
  const headerNames = new Map<string, Record<string, string[]>>();
  const problems = new Map<string, string[]>();
  const echoes = new Map<string, string>();
  const socketProblems = new Map<string, string[]>();
  const socketTargets = SERVER_TARGETS.filter((target) => target.sockets === true);

  beforeAll(async () => {
    for (const target of SERVER_TARGETS) {
      const profile = target.batteries === true ? BATTERIES_PROFILE : BARE_PROFILE;
      prepareTarget(target);
      const server = await startServer(target);
      try {
        bodies.set(target.id, await fetchRoutes(server.url, profile));
        headerNames.set(target.id, await fetchHeaderNames(server.url, profile));
        problems.set(target.id, await checkConformance(server.url, profile));
        if (target.sockets === true) {
          echoes.set(target.id, await fetchSocketEcho(server.url));
          socketProblems.set(target.id, await checkSocketConformance(server.url));
        }
      } finally {
        await server.stop();
      }
    }
  }, 300_000);

  for (const target of SERVER_TARGETS) {
    it(`${target.id}: passes conformance`, () => {
      expect(problems.get(target.id)).toEqual([]);
    });
  }

  it("only the bare Fast and Elysia apps serve the WebSocket routes", () => {
    expect(socketTargets.map((target) => target.id)).toEqual(["fast", "elysia"]);
  });

  for (const target of socketTargets) {
    it(`${target.id}: passes WebSocket conformance`, () => {
      expect(socketProblems.get(target.id)).toEqual([]);
    });
  }

  it("the ws-capable apps echo byte-identical text", () => {
    for (const target of socketTargets) {
      expect({ id: target.id, echo: echoes.get(target.id) }).toEqual({
        id: target.id,
        echo: '{"id":1,"text":"hello"}',
      });
    }
  });

  function expectSameBodies(ids: string[], referenceId: string, routes: RouteSpec[]): void {
    const reference = bodies.get(referenceId);
    expect(reference).toBeDefined();
    for (const id of ids) {
      for (const route of routes) {
        const body = bodies.get(id)?.[route.name] ?? "";
        expect({ id, route: route.name, body }).toEqual({
          id,
          route: route.name,
          body: reference?.[route.name] ?? "missing",
        });
      }
    }
  }

  it("the bare apps return byte-identical bodies on every route", () => {
    expectSameBodies(
      SERVER_TARGETS.filter((target) => target.batteries !== true).map((target) => target.id),
      "fast",
      ROUTES,
    );
  });

  it("batteries change no body but the page state a root _middleware.ts adds", () => {
    const routes = BATTERIES_ROUTES.filter((route) => route.name !== "ssr" && route.name !== "me");
    expectSameBodies(["fast-batteries"], "fast", routes);
    expect(bodies.get("fast-batteries")?.ssr).toBe(expectedSsrBody(BATTERIES_SHELL_TAIL));
  });

  it("the batteries apps return byte-identical bodies and the same headers on every route", () => {
    const batteries = SERVER_TARGETS.filter((target) => target.batteries === true).map(
      (target) => target.id,
    );
    expectSameBodies(batteries, "fast-batteries", BATTERIES_PROFILE.routes);
    const reference = headerNames.get("fast-batteries");
    for (const id of batteries) {
      expect({ id, headers: headerNames.get(id) }).toEqual({ id, headers: reference });
    }
    expect(reference?.preflight).toEqual([
      "access-control-allow-headers",
      "access-control-allow-methods",
      "access-control-allow-origin",
      "access-control-max-age",
      "server-timing",
      "x-request-id",
    ]);
  });
});

describe("server conformance: a broken implementation", () => {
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

// ---------------------------------------------------------------------------
// WebSocket conformance: an echo round trip and a broadcast to every client
// ---------------------------------------------------------------------------

describe("server conformance: WebSocket routes", () => {
  function fixture(...args: string[]): ServerTarget {
    return {
      id: args.length === 0 ? "ws-good" : "ws-broken",
      framework: { name: "fixture", version: "0.0.0" },
      runtime: { name: "bun", version: Bun.version },
      cwd: join(import.meta.dir, "fixtures"),
      command: () => [process.execPath, "good-server.ts", ...args],
    };
  }

  it("names ws-echo and ws-broadcast", () => {
    expect(SOCKET_ROUTES.map((route) => `${route.name} ${route.path}`)).toEqual([
      "ws-echo /ws-echo",
      "ws-broadcast /ws-broadcast",
    ]);
  });

  it("a conforming server: no problems", async () => {
    const server = await startServer(fixture());
    try {
      expect(await checkSocketConformance(server.url)).toEqual([]);
    } finally {
      await server.stop();
    }
  }, 30_000);

  it("a server whose clients join the room late: passes, the check resends until all have it", async () => {
    const server = await startServer({ ...fixture("--slow-join"), id: "ws-slow" });
    try {
      expect(await checkSocketConformance(server.url)).toEqual([]);
    } finally {
      await server.stop();
    }
  }, 30_000);

  it("a server that alters the echo and skips the sender: fails, naming both routes", async () => {
    const server = await startServer(fixture("--broken-ws"));
    try {
      const found = await checkSocketConformance(server.url);
      expect(found).toHaveLength(2);
      expect(found[0]).toMatch(/^ws-echo: got "\{\\"ID\\":1,\\"TEXT\\":\\"HELLO\\"\}", expected/);
      expect(found[1]).toMatch(/^ws-broadcast: client 1 of 3 got nothing within \d+ms/);
    } finally {
      await server.stop();
    }
  }, 30_000);

  it("a server without the routes: fails, naming both", async () => {
    const server = await startServer({
      ...fixture(),
      command: () => [process.execPath, "broken-server.ts"],
    });
    try {
      const found = await checkSocketConformance(server.url);
      expect(found.map((problem) => problem.split(":")[0])).toEqual(["ws-echo", "ws-broadcast"]);
    } finally {
      await server.stop();
    }
  }, 30_000);
});
