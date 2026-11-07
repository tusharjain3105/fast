import { describe, expect, it } from "bun:test";

import {
  createHealthRoute,
  healthConflict,
  healthPublicConflict,
  readHealthPath,
  shutdownSequence,
  withHealth,
} from "../src/health";

// ---------------------------------------------------------------------------
// Task 1: server.health, read and checked
// ---------------------------------------------------------------------------

describe("readHealthPath(): server.health", () => {
  it("unset: no route", () => {
    expect(readHealthPath(undefined)).toBeNull();
    expect(readHealthPath({})).toBeNull();
    expect(readHealthPath({ origin: "https://example.com" })).toBeNull();
  });

  it("a path starting with a slash: that path", () => {
    expect(readHealthPath({ health: "/healthz" })).toBe("/healthz");
    expect(readHealthPath({ health: "/ops/live" })).toBe("/ops/live");
  });

  it("not a path: refused, naming the key", () => {
    for (const bad of ["healthz", "", "/", "/a b", "/healthz?x=1", "/healthz#a", "//healthz"]) {
      expect(() => readHealthPath({ health: bad }), bad).toThrow("server.health");
    }
  });

  it("under /__, where Fast's own endpoints live: refused", () => {
    for (const bad of ["/__healthz", "/__studio", "/__fast/health"]) {
      expect(() => readHealthPath({ health: bad }), bad).toThrow("/__");
    }
    expect(readHealthPath({ health: "/_health" })).toBe("/_health");
  });

  it("a route pattern: refused", () => {
    expect(() => readHealthPath({ health: "/health/[id]" })).toThrow("server.health");
    expect(() => readHealthPath({ health: "/health/:id" })).toThrow("server.health");
  });

  it("not a string: refused", () => {
    expect(() => readHealthPath({ health: true })).toThrow("server.health must be a string");
  });
});

describe("healthConflict(): a route at the same path", () => {
  const routes = [
    { path: "/", file: "routes/index.tsx" },
    { path: "/healthz", file: "routes/healthz.ts" },
    { path: "/:slug", file: "routes/[slug].tsx" },
  ];

  it("a route file at the path: an error naming both", () => {
    const message = healthConflict("/healthz", routes) ?? "";
    expect(message).toContain('server.health "/healthz"');
    expect(message).toContain("routes/healthz.ts");
  });

  it("no route at the path: none, a pattern route does not count", () => {
    expect(healthConflict("/livez", routes)).toBeNull();
  });

  it("a trailing slash on the route: still a conflict", () => {
    expect(healthConflict("/healthz", [{ path: "/healthz/", file: "x.ts" }])).not.toBeNull();
  });
});

describe("healthPublicConflict(): a public file at the same path", () => {
  it("a file the public folder serves at the path: an error naming both", () => {
    const message = healthPublicConflict("/healthz", ["/favicon.ico", "/healthz"], "public") ?? "";
    expect(message).toContain('server.health "/healthz"');
    expect(message).toContain("public/healthz");
  });

  it("no such file: none", () => {
    expect(healthPublicConflict("/healthz", ["/favicon.ico", "/healthz.txt"], "public")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 1: the answers
// ---------------------------------------------------------------------------

describe("createHealthRoute(): the answers", () => {
  const get = (path = "/healthz", method = "GET"): Request =>
    new Request(`http://localhost${path}`, { method });

  it("GET while serving: 200 ok, no-store, JSON", async () => {
    const health = createHealthRoute("/healthz");
    const res = health.answer(get());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-type")).toStartWith("application/json");
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("HEAD: the status and headers with no body", async () => {
    const res = createHealthRoute("/healthz").answer(get("/healthz", "HEAD"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("");
  });

  it("once shutdown begins: 503 stopping", async () => {
    const health = createHealthRoute("/healthz");
    health.beginShutdown();
    expect(health.stopping).toBe(true);
    const res = health.answer(get());
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "stopping" });
    expect(health.answer(get("/healthz", "HEAD")).status).toBe(503);
  });

  it("another method: 405 with Allow", () => {
    const res = createHealthRoute("/healthz").answer(get("/healthz", "POST"));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
  });
});

describe("withHealth(): ahead of the app", () => {
  it("the health path never reaches the app; any other path does", async () => {
    const seen: string[] = [];
    const app = (req: Request): Response => {
      seen.push(new URL(req.url).pathname);
      return new Response("app");
    };
    const fetch = withHealth(createHealthRoute("/healthz"), app);
    const health = await fetch(new Request("http://localhost/healthz"), undefined);
    expect(health?.status).toBe(200);
    expect(await (await fetch(new Request("http://localhost/x"), undefined))?.text()).toBe("app");
    expect(seen).toEqual(["/x"]);
  });

  it("no health route: the app's fetch as it is", () => {
    const app = (): Response => new Response("app");
    expect(withHealth(null, app)).toBe(app);
  });
});

// ---------------------------------------------------------------------------
// Task 1: shutting down
// ---------------------------------------------------------------------------

describe("shutdownSequence(): what a signal starts", () => {
  it("flips the route to 503 before anything else runs", async () => {
    const health = createHealthRoute("/healthz");
    let stoppingWhenTaskRan = false;
    await shutdownSequence({
      health,
      tasks: [
        async () => {
          stoppingWhenTaskRan = health.stopping;
        },
      ],
      pending: () => 0,
      limitMs: 1000,
    });
    expect(stoppingWhenTaskRan).toBe(true);
  });

  it("waits for in-flight requests to finish", async () => {
    let pending = 2;
    setTimeout(() => {
      pending = 0;
    }, 150);
    const started = Date.now();
    await shutdownSequence({
      health: createHealthRoute("/healthz"),
      tasks: [],
      pending: () => pending,
      limitMs: 5000,
    });
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
    expect(pending).toBe(0);
  });

  it("gives up at the limit", async () => {
    const started = Date.now();
    await shutdownSequence({
      health: createHealthRoute("/healthz"),
      tasks: [() => new Promise<void>(() => undefined)],
      pending: () => 1,
      limitMs: 200,
    });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("no health route: runs the tasks and does not wait for requests", async () => {
    let ran = false;
    const started = Date.now();
    await shutdownSequence({
      health: null,
      tasks: [
        async () => {
          ran = true;
        },
      ],
      pending: () => 5,
      limitMs: 2000,
    });
    expect(ran).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("a task that throws: the rest still finish", async () => {
    let ran = false;
    await shutdownSequence({
      health: null,
      tasks: [
        () => Promise.reject(new Error("boom")),
        async () => {
          ran = true;
        },
      ],
      pending: () => 0,
      limitMs: 1000,
    });
    expect(ran).toBe(true);
  });
});
