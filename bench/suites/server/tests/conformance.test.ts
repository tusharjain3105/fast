import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { join } from "node:path";

import {
  isEchoBody,
  ME_BODY,
  SESSION_COOKIE,
  signSession,
  verifySession,
} from "../apps/shared/batteries";
import {
  BATTERIES_SHELL_TAIL,
  ECHO_BODY,
  expectedSsrBody,
  expectedSsrMarkup,
  SHELL_HEAD,
  SHELL_TAIL,
} from "../apps/shared/page";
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
  FULL_STACK_PROFILE,
  normalizeMarkup,
  profileFor,
  responseBytes,
  ROUTES,
  SOCKET_ROUTES,
  withoutAssetHashes,
  withoutNonces,
} from "../src/conformance";
import type { RouteSpec } from "../src/conformance";
import { checkSecurityConformance } from "../src/security-conformance";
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

  it("measures Fast, Elysia, Hono, Express on Node and on Bun, Next.js and SolidStart, bare and with batteries", () => {
    const defaults = SERVER_TARGETS.filter((target) => target.optIn !== true);
    expect(defaults.map((target) => target.id)).toEqual([
      "fast",
      "elysia",
      "elysia-secure",
      "hono",
      "express-node",
      "express-bun",
      "nextjs",
      "solid-start",
      "fast-batteries",
      "elysia-batteries",
      "elysia-secure-batteries",
      "hono-batteries",
      "express-batteries",
    ]);
    expect(
      defaults.filter((target) => target.batteries === true).map((target) => target.id),
    ).toEqual([
      "fast-batteries",
      "elysia-batteries",
      "elysia-secure-batteries",
      "hono-batteries",
      "express-batteries",
    ]);
    // PRD-153's equal-security comparison: Fast with its defaults, Elysia with the same added.
    expect(
      SERVER_TARGETS.filter((target) => target.equalSecurity === true).map((target) => target.id),
    ).toEqual(["fast", "elysia-secure", "fast-batteries", "elysia-secure-batteries"]);
  });
});

// ---------------------------------------------------------------------------
// Full-stack frameworks: /ssr holds the list inside the framework's own document
// ---------------------------------------------------------------------------

describe("server conformance: the full-stack profile", () => {
  it("Next.js and SolidStart run on Node, checked as full-stack; every other target stays exact", () => {
    const fullStack = SERVER_TARGETS.filter((target) => target.conformance === "full-stack");
    expect(fullStack.map((target) => `${target.id} ${target.runtime.name}`)).toEqual([
      "nextjs node",
      "solid-start node",
    ]);
    expect(fullStack.some((target) => target.batteries === true || target.sockets === true)).toBe(
      false,
    );
    for (const target of SERVER_TARGETS.filter((candidate) => !fullStack.includes(candidate))) {
      expect({ id: target.id, profile: profileFor(target) }).toEqual({
        id: target.id,
        profile: target.batteries === true ? BATTERIES_PROFILE : BARE_PROFILE,
      });
    }
    expect(profileFor({ conformance: "full-stack" })).toBe(FULL_STACK_PROFILE);
  });

  it("relaxes /ssr only, to contain the list markup; every other route is the bare one", () => {
    const ssr = FULL_STACK_PROFILE.routes.find((route) => route.name === "ssr");
    expect(ssr).toMatchObject({ match: "contains", body: expectedSsrMarkup(), type: "text/html" });
    expect(expectedSsrBody()).toBe(`${SHELL_HEAD}${expectedSsrMarkup()}${SHELL_TAIL}`);
    expect(FULL_STACK_PROFILE.routes.filter((route) => route.name !== "ssr")).toEqual(
      ROUTES.filter((route) => route.name !== "ssr"),
    );
  });

  it("normalizeMarkup(): drops Solid's hydration keys and writes a text > bare, nothing else", () => {
    expect(
      normalizeMarkup('<li data-hk="0000000100000000010" data-id="0">a &amp; &lt;b&gt;</li>'),
    ).toBe('<li data-id="0">a &amp; &lt;b></li>');
    expect(normalizeMarkup('<li data-id="0">a</li>')).toBe('<li data-id="0">a</li>');
  });

  describe("a full-stack server", () => {
    const fixture = (...args: string[]): ServerTarget => ({
      id: "full-stack",
      framework: { name: "fixture", version: "0.0.0" },
      runtime: { name: "bun", version: Bun.version },
      cwd: join(import.meta.dir, "fixtures"),
      conformance: "full-stack",
      command: () => [process.execPath, "full-stack-server.ts", ...args],
    });

    it("its own document around the list, with Solid's keys and a bare >: conforms", async () => {
      const server = await startServer(fixture());
      try {
        expect(await checkConformance(server.url, FULL_STACK_PROFILE)).toEqual([]);
        // The exact check would refuse it: the relaxation is the full-stack mode's alone.
        const exact = await checkConformance(server.url, BARE_PROFILE);
        expect(exact.map((problem) => problem.split(":")[0])).toEqual(["ssr"]);
        const ssr = ROUTES.find((route) => route.name === "ssr");
        if (ssr === undefined) throw new Error("no ssr route");
        expect(await responseBytes(server.url, ssr)).toBeGreaterThan(expectedSsrMarkup().length);
      } finally {
        await server.stop();
      }
    }, 30_000);

    it("a list that differs: fails, naming /ssr and its size", async () => {
      const server = await startServer(fixture("--wrong-list"));
      try {
        const found = await checkConformance(server.url, FULL_STACK_PROFILE);
        expect(found).toHaveLength(1);
        expect(found[0]).toMatch(/^ssr: body \(\d+ bytes\) does not contain the expected markup/);
      } finally {
        await server.stop();
      }
    }, 30_000);
  });
});

// ---------------------------------------------------------------------------
// Batteries: the same routes with every common server feature on
// ---------------------------------------------------------------------------

describe("server conformance: per-response nonces", () => {
  it("withoutNonces(): drops each nonce attribute, the only part of a body not compared", () => {
    expect(
      withoutNonces(
        '<style nonce="a1+/=">x</style><script type="module" src="/e.js" nonce="b2"></script>',
      ),
    ).toBe('<style>x</style><script type="module" src="/e.js"></script>');
    expect(withoutNonces(expectedSsrBody())).toBe(expectedSsrBody());
  });
});

describe("server conformance: per-build asset hashes", () => {
  it("withoutAssetHashes(): reads each built chunk's 8-character hash as zeros", () => {
    expect(
      withoutAssetHashes(
        '<link rel="modulepreload" href="/routes/ssr-52408htk.js"><script type="module" src="/.fast/dist/client-entry-a1b2c3d4.js"></script>',
      ),
    ).toBe(
      '<link rel="modulepreload" href="/routes/ssr-00000000.js"><script type="module" src="/.fast/dist/client-entry-00000000.js"></script>',
    );
    expect(withoutAssetHashes(expectedSsrBody())).toBe(expectedSsrBody());
  });

  it("withoutAssetHashes(): keeps the chunk name, and leaves text, JSON and short suffixes alone", () => {
    expect(withoutAssetHashes('<script src="/.fast/dist/other-entry-52408htk.js"></script>')).toBe(
      '<script src="/.fast/dist/other-entry-00000000.js"></script>',
    );
    for (const body of [
      '<link rel="modulepreload" href="/routes/ssr-5240.js">',
      "<p>build-52408htk.js</p>",
      '{"file":"ssr-52408htk.js"}',
    ]) {
      expect(withoutAssetHashes(body)).toBe(body);
    }
  });

  it("a Fast page with hashed chunks conforms; one with a different body still fails", async () => {
    const hashed = expectedSsrBody()
      .replace("ssr-00000000.js", "ssr-52408htk.js")
      .replace("client-entry-00000000.js", "client-entry-9zq81mxa.js");
    const ssr = ROUTES.filter((route) => route.name === "ssr");
    const serve = (page: string): ReturnType<typeof Bun.serve> =>
      Bun.serve({
        port: 0,
        fetch: () => new Response(page, { headers: { "content-type": "text/html" } }),
      });
    const good = serve(hashed);
    const bad = serve(hashed.replace("Item 99", "Item 98"));
    try {
      expect(await checkConformance(good.url.origin, { routes: ssr })).toEqual([]);
      const problems = await checkConformance(bad.url.origin, { routes: ssr });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toMatch(/^ssr: body differs/);
    } finally {
      good.stop(true);
      bad.stop(true);
    }
  });
});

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
  const securityProblems = new Map<string, string[]>();
  const socketTargets = SERVER_TARGETS.filter((target) => target.sockets === true);
  // The equal-security targets, and plain Elysia to show the checks tell the two apart.
  const securityChecked = SERVER_TARGETS.filter(
    (target) => target.equalSecurity === true || target.id === "elysia",
  );

  beforeAll(async () => {
    for (const target of SERVER_TARGETS) {
      const profile = profileFor(target);
      prepareTarget(target);
      const server = await startServer(target);
      try {
        bodies.set(target.id, await fetchRoutes(server.url, profile));
        headerNames.set(target.id, await fetchHeaderNames(server.url, profile));
        problems.set(target.id, await checkConformance(server.url, profile));
        if (securityChecked.includes(target)) {
          const cookie = target.batteries === true ? SESSION_COOKIE : undefined;
          securityProblems.set(target.id, await checkSecurityConformance(server.url, { cookie }));
        }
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

  for (const target of SERVER_TARGETS.filter((each) => each.equalSecurity === true)) {
    it(`${target.id}: passes security conformance`, () => {
      expect(securityProblems.get(target.id)).toEqual([]);
    });
  }

  it("plain Elysia fails every security check: it is the out-of-the-box row", () => {
    const found = securityProblems.get("elysia") ?? [];
    for (const check of [
      "GET /json",
      "GET /ssr",
      "cross-site",
      "Content-Length",
      "chunked",
      "__proto__",
    ]) {
      expect(found.some((problem) => problem.includes(check))).toBe(true);
    }
  });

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
    const bare = SERVER_TARGETS.filter((target) => target.batteries !== true);
    expectSameBodies(
      bare.filter((target) => target.conformance !== "full-stack").map((target) => target.id),
      "fast",
      ROUTES,
    );
  });

  it("the full-stack apps return byte-identical bodies on every route but /ssr, which is larger", () => {
    const fullStack = SERVER_TARGETS.filter((target) => target.conformance === "full-stack");
    expectSameBodies(
      fullStack.map((target) => target.id),
      "fast",
      ROUTES.filter((route) => route.name !== "ssr"),
    );
    for (const target of fullStack) {
      const ssr = bodies.get(target.id)?.ssr ?? "";
      expect(normalizeMarkup(ssr)).toContain(normalizeMarkup(expectedSsrMarkup()));
      expect(ssr.length).toBeGreaterThan(expectedSsrBody().length);
    }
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
