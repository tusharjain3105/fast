import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";

import { type AppServer, buildApp, CLI, serveApp, writeApp } from "./helpers/app-server";

// PRD-130 FR1: server.health under a real `fast dev` and `fast start`.

const HEALTH_CONFIG = `export default { server: { health: "/healthz" } };\n`;

// A middleware that refuses everything but /api/slow: the health route must answer anyway.
const FILES: Record<string, string> = {
  "routes/_middleware.ts":
    `export default async function (ctx, next) {\n` +
    `  if (ctx.url.pathname === "/api/slow") return next();\n` +
    `  return new Response("blocked", { status: 401 });\n` +
    `}\n`,
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/[slug].tsx": `export default function Slug() { return <p>slug</p>; }\n`,
  "routes/api/slow.ts":
    `export async function GET() {\n` +
    `  await Bun.sleep(1500);\n` +
    `  return new Response("slow done");\n` +
    `}\n`,
};

async function expectHealthy(server: AppServer): Promise<void> {
  const res = await fetch(`${server.origin}/healthz`, {
    headers: { "accept-encoding": "br, gzip" },
  });
  expect(res.status, server.output()).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("content-encoding")).toBeNull();
  expect(await res.json()).toEqual({ status: "ok" });
  const head = await fetch(`${server.origin}/healthz`, { method: "HEAD" });
  expect(head.status).toBe(200);
  expect(head.headers.get("cache-control")).toBe("no-store");
  // The middleware still guards every other path.
  expect((await fetch(`${server.origin}/`)).status).toBe(401);
}

// ---------------------------------------------------------------------------
// Task 1: fast start
// ---------------------------------------------------------------------------

describe("server.health: fast start", () => {
  let dir: string;
  let server: AppServer;

  beforeAll(async () => {
    dir = writeApp("health-start", { ...FILES, "fast.config.ts": HEALTH_CONFIG });
    const built = buildApp(dir);
    if (built.exitCode !== 0) throw new Error(built.output);
    server = await serveApp(dir, "start");
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers 200 ok ahead of middleware, a pattern route and compression", async () => {
    await expectHealthy(server);
  });

  it("once SIGTERM arrives: 503 while a request drains, then exits", async () => {
    const slow = fetch(`${server.origin}/api/slow`);
    await Bun.sleep(200);
    server.signal("SIGTERM");
    await Bun.sleep(100);
    const during = await fetch(`${server.origin}/healthz`);
    expect(during.status).toBe(503);
    expect(during.headers.get("cache-control")).toBe("no-store");
    expect(await during.json()).toEqual({ status: "stopping" });
    const finished = await slow;
    expect(finished.status).toBe(200);
    expect(await finished.text()).toBe("slow done");
    expect(await server.exited).toBe(143);
  }, 30_000);
});

describe("server.health: fast start signals", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("health-signals", { ...FILES, "fast.config.ts": HEALTH_CONFIG });
    const built = buildApp(dir);
    if (built.exitCode !== 0) throw new Error(built.output);
  }, 120_000);

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("SIGINT: 503, drains, then exits 130", async () => {
    const server = await serveApp(dir, "start");
    const slow = fetch(`${server.origin}/api/slow`);
    await Bun.sleep(200);
    server.signal("SIGINT");
    await Bun.sleep(100);
    expect((await fetch(`${server.origin}/healthz`)).status).toBe(503);
    expect((await slow).status).toBe(200);
    expect(await server.exited).toBe(130);
  }, 30_000);

  it("a second SIGTERM force-quits without waiting for the drain", async () => {
    const server = await serveApp(dir, "start");
    const slow = fetch(`${server.origin}/api/slow`).catch(() => null);
    await Bun.sleep(200);
    server.signal("SIGTERM");
    await Bun.sleep(100);
    const second = Date.now();
    server.signal("SIGTERM");
    expect(await server.exited).toBe(143);
    // The slow request had over a second left: the process did not wait for it.
    expect(Date.now() - second).toBeLessThan(700);
    await slow;
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Task 1: fast dev
// ---------------------------------------------------------------------------

describe("server.health: fast dev", () => {
  let dir: string;
  let server: AppServer;

  beforeAll(async () => {
    dir = writeApp("health-dev", { ...FILES, "fast.config.ts": HEALTH_CONFIG });
    server = await serveApp(dir, "dev");
  }, 60_000);

  afterAll(async () => {
    await server?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("answers 200 ok ahead of middleware", async () => {
    await expectHealthy(server);
  });
});

// ---------------------------------------------------------------------------
// Task 1: off, and the conflict
// ---------------------------------------------------------------------------

describe("server.health: unset", () => {
  let dir: string;
  let server: AppServer;

  beforeAll(async () => {
    dir = writeApp("health-off", FILES);
    const built = buildApp(dir);
    if (built.exitCode !== 0) throw new Error(built.output);
    server = await serveApp(dir, "start");
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("registers no route: /healthz is the app's", async () => {
    expect((await fetch(`${server.origin}/healthz`)).status).toBe(401);
  });
});

describe("server.health: a public file at the same path", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("health-public", {
      "fast.config.ts": HEALTH_CONFIG,
      "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
      "public/healthz": "static ok\n",
    });
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: refuses to start, naming both`, () => {
      if (command === "start") {
        const built = buildApp(dir);
        if (built.exitCode !== 0) throw new Error(built.output);
      }
      const run = Bun.spawnSync(["bun", CLI, command, "--port", "0"], {
        cwd: dir,
        timeout: 30_000,
      });
      const output = run.stdout.toString() + run.stderr.toString();
      expect(run.exitCode, output).toBe(1);
      expect(output).toContain('server.health "/healthz"');
      expect(output).toContain("public/healthz");
    }, 60_000);
  }
});

describe("server.health: a route file at the same path", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("health-conflict", {
      "fast.config.ts": HEALTH_CONFIG,
      "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
      "routes/healthz.ts": `export function GET() { return new Response("mine"); }\n`,
    });
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: refuses to start, naming both`, () => {
      if (command === "start") {
        const built = buildApp(dir);
        if (built.exitCode !== 0) throw new Error(built.output);
      }
      const run = Bun.spawnSync(["bun", CLI, command, "--port", "0"], {
        cwd: dir,
        timeout: 30_000,
      });
      const output = run.stdout.toString() + run.stderr.toString();
      expect(run.exitCode, output).toBe(1);
      expect(output).toContain('server.health "/healthz"');
      expect(output).toContain("routes/healthz.ts");
    }, 60_000);
  }
});
