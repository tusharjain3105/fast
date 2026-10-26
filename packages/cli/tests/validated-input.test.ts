import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { rpcId } from "../../core/src/rpc/marker";

// PRD-145 task 1: route() and rpc(schema, fn) check their input on the real request
// path of fast dev and fast start, after CSRF and middleware, before the handler.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
// The validators are devDependencies of @fast/core, linked into each scratch app.
const CORE_MODULES = join(REPO, "packages", "core", "node_modules");

function meRoute(library: string, schema: string): string {
  return (
    `import { route } from "@fast/core/server";\n${library}\n` +
    `const row = { id: "u1", name: "Ada", passwordHash: "argon2$secret" };\n` +
    `const bad = { id: "u1", name: 42, passwordHash: "argon2$secret" };\n` +
    `export const GET = route({ response: ${schema} }, ({ url }) => (url.searchParams.has("bad") ? bad : row));\n`
  );
}

const APP: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/api/_middleware.ts":
    `export default function deny(ctx, next) {\n` +
    `  if (ctx.request.headers.get("x-deny") === "1") return new Response("denied", { status: 401 });\n` +
    `  return next();\n` +
    `}\n`,
  "routes/api/riffs.ts":
    `import { route } from "@fast/core/server";\n` +
    `import { z } from "zod";\n` +
    `export const GET = route(\n` +
    `  { query: z.object({ limit: z.coerce.number().int().max(100).default(20), tag: z.array(z.string()).optional() }) },\n` +
    `  ({ query }) => ({ limit: query.limit, tag: query.tag ?? null }),\n` +
    `);\n` +
    `export const POST = route(\n` +
    `  { body: z.object({ title: z.string().trim().min(1).max(80), bpm: z.number().int().min(40).max(240) }) },\n` +
    `  ({ body }) => { console.log("HANDLER RAN"); return { created: body }; },\n` +
    `);\n`,
  "routes/api/plain.ts": `export function POST({ body }) { return { got: body ?? null }; }\n`,
  "server/riffs.server.ts":
    `import { rpc } from "@fast/core/server";\n` +
    `import { z } from "zod";\n` +
    `export const createRiff = rpc(z.tuple([z.object({ title: z.string().min(1) })]), async (draft) => draft.title);\n`,
  "routes/api/valibot.ts":
    `import { route } from "@fast/core/server";\n` +
    `import * as v from "valibot";\n` +
    `export const POST = route(\n` +
    `  { body: v.object({ title: v.pipe(v.string(), v.minLength(1)) }), query: v.object({ tag: v.array(v.string()) }) },\n` +
    `  ({ body, query }) => ({ title: body.title, tag: query.tag }),\n` +
    `);\n`,
  "routes/api/arktype.ts":
    `import { route } from "@fast/core/server";\n` +
    `import { type } from "arktype";\n` +
    `export const POST = route({ body: type({ title: "string > 0" }) }, ({ body }) => ({ title: body.title }));\n`,
  "server/others.server.ts":
    `import { rpc } from "@fast/core/server";\n` +
    `import { type } from "arktype";\n` +
    `import * as v from "valibot";\n` +
    `export const valibotCall = rpc(v.tuple([v.object({ title: v.pipe(v.string(), v.minLength(1)) })]), async (d) => d.title);\n` +
    `export const arkCall = rpc(type([{ title: "string > 0" }]), async (d) => d.title);\n`,
  "routes/api/throwing.ts":
    `import { route } from "@fast/core/server";\n` +
    `import { z } from "zod";\n` +
    `const broken = { "~standard": { version: 1, vendor: "test", validate() { throw new Error("VALIDATOR SECRET"); } } };\n` +
    `export const POST = route({ body: broken }, () => "never");\n` +
    `export const GET = route({ query: z.object({}) }, () => { throw new Error("HANDLER SECRET"); });\n`,
  // PRD-145 task 2: a database row with a passwordHash, sent through a response schema.
  // ?bad returns a row that fails the schema.
  "routes/api/me.ts": meRoute(
    `import { z } from "zod";`,
    `z.object({ id: z.string(), name: z.string() })`,
  ),
  "routes/api/me-ark.ts": meRoute(
    `import { type } from "arktype";`,
    `type({ id: "string", name: "string" })`,
  ),
  "routes/api/me-valibot.ts": meRoute(
    `import * as v from "valibot";`,
    `v.object({ id: v.string(), name: v.string() })`,
  ),
  // A plain handler answering with another route()'s handler, whose check fails on ?bad.
  "routes/api/me-nested.ts": `import { GET as inner } from "./me";\nexport const GET = (ctx) => inner(ctx);\n`,
  // The same row returned by a server function, rpc(schema, fn, { response }).
  "server/me.server.ts":
    `import { rpc } from "@fast/core/server";\n` +
    `import { type } from "arktype";\n` +
    `import * as v from "valibot";\n` +
    `import { z } from "zod";\n` +
    `const row = { id: "u1", name: "Ada", passwordHash: "argon2$secret" };\n` +
    `const bad = { id: "u1", name: 42, passwordHash: "argon2$secret" };\n` +
    `export const zodMe = rpc(z.tuple([z.boolean()]), async (b) => (b ? bad : row), { response: z.object({ id: z.string(), name: z.string() }) });\n` +
    `export const arkMe = rpc(type(["boolean"]), async (b) => (b ? bad : row), { response: type({ id: "string", name: "string" }) });\n` +
    `export const valibotMe = rpc(v.tuple([v.boolean()]), async (b) => (b ? bad : row), { response: v.object({ id: v.string(), name: v.string() }) });\n`,
  // A small cap, so a body over it is cheap to send. "optional", so plain.ts shows a
  // handler without route() is unchanged; "required" has its own tests.
  "fast.config.ts": `export default { validation: "optional", security: { bodyLimit: 4096 } };\n`,
};

// Server functions whose module takes a while to import: a call sent the moment the
// port opens must wait for them rather than find nothing registered.
const SLOW_APP: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "server/slow.server.ts":
    `import { rpc } from "@fast/core/server";\n` +
    `import { z } from "zod";\n` +
    `await Bun.sleep(1000);\n` +
    `export const slow = rpc(z.tuple([z.string()]), async (s) => s.toUpperCase());\n`,
};

let root = "";
let dir = "";
let slowDir = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-validated-")));
  dir = writeApp("app", APP);
  build(dir);
  slowDir = writeApp("slow", SLOW_APP);
  build(slowDir);
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

function writeApp(name: string, files: Record<string, string>): string {
  const appDir = join(root, name);
  const write = (rel: string, body: string): void => {
    const full = join(appDir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  mkdirSync(join(appDir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(appDir, "node_modules", "@fast", pkg));
  }
  for (const library of ["zod", "valibot", "arktype"]) {
    symlinkSync(realpathSync(join(CORE_MODULES, library)), join(appDir, "node_modules", library));
  }
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(files)) write(rel, body);
  return appDir;
}

function build(appDir: string): void {
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: appDir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
}

interface Server {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(appDir: string, command: "start" | "dev", port = 0): Promise<Server> {
  // As a deploy runs it: bun test's NODE_ENV=test would keep fast start out of production.
  const env = { ...process.env };
  delete env.NODE_ENV;
  const proc = Bun.spawn(["bun", CLI, command, "--port", String(port)], {
    cwd: appDir,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const read = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    for await (const chunk of stream) out += decoder.decode(chunk);
  };
  const reading = Promise.all([read(proc.stdout), read(proc.stderr)]);
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
  };
  const deadline = Date.now() + 15_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, output: () => out, stop };
}

function post(
  origin: string,
  path: string,
  body: string,
  headers: Record<string, string> = { "content-type": "application/json" },
): Promise<Response> {
  return fetch(origin + path, { method: "POST", headers, body });
}

interface Problem {
  type: string;
  title: string;
  status: number;
  issues: Array<{ path: Array<string | number>; message: string }>;
}

async function problemOf(response: Response): Promise<Problem> {
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  return (await response.json()) as Problem;
}

// ---------------------------------------------------------------------------
// Task 1: input checks on the request path
// ---------------------------------------------------------------------------

describe("route() and rpc(schema, fn) on the request path", () => {
  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: 422 and 400 in problem+json, schema output to the handler`, async () => {
      const server = await serve(dir, command);
      try {
        const ok = await post(
          server.origin,
          "/api/riffs",
          JSON.stringify({ title: "  Riff ", bpm: 120, isAdmin: true }),
        );
        expect(ok.status).toBe(200);
        expect(await ok.json()).toEqual({ created: { title: "Riff", bpm: 120 } });

        const invalid = await post(
          server.origin,
          "/api/riffs",
          JSON.stringify({ title: "", bpm: 120 }),
        );
        expect(invalid.status).toBe(422);
        const problem = await problemOf(invalid);
        expect(problem).toMatchObject({
          type: "https://fast.dev/errors/validation",
          title: "Invalid input",
          status: 422,
        });
        expect(problem.issues.map((issue) => issue.path)).toEqual([["body", "title"]]);

        const malformed = await post(server.origin, "/api/riffs", "{ not json");
        expect(malformed.status).toBe(400);
        expect((await problemOf(malformed)).issues[0]?.path).toEqual(["body"]);

        const xml = await post(server.origin, "/api/riffs", "<riff/>", {
          "content-type": "application/xml",
        });
        expect(xml.status).toBe(400);
        expect((await problemOf(xml)).status).toBe(400);

        const hits = server.output().split("HANDLER RAN").length - 1;
        expect(hits).toBe(1);
      } finally {
        await server.stop();
      }
    });

    it(`fast ${command}: CSRF and middleware answer before the check`, async () => {
      const server = await serve(dir, command);
      try {
        const form = await post(server.origin, "/api/riffs", "title=", {
          "content-type": "text/plain",
        });
        expect(form.status).toBe(403);

        const denied = await post(server.origin, "/api/riffs", JSON.stringify({ title: "" }), {
          "content-type": "application/json",
          "x-deny": "1",
        });
        expect(denied.status).toBe(401);
      } finally {
        await server.stop();
      }
    });

    it(`fast ${command}: query strings are raw, repeated keys an array`, async () => {
      const server = await serve(dir, command);
      try {
        const listed = await fetch(`${server.origin}/api/riffs?limit=7&tag=a&tag=b`);
        expect(listed.status).toBe(200);
        expect(await listed.json()).toEqual({ limit: 7, tag: ["a", "b"] });

        const defaulted = await fetch(`${server.origin}/api/riffs`);
        expect(await defaulted.json()).toEqual({ limit: 20, tag: null });

        const tooMany = await fetch(`${server.origin}/api/riffs?limit=500`);
        expect(tooMany.status).toBe(422);
        expect((await problemOf(tooMany)).issues[0]?.path).toEqual(["query", "limit"]);
      } finally {
        await server.stop();
      }
    });

    it(`fast ${command}: rpc arguments answer 422 with paths relative to the arguments`, async () => {
      const server = await serve(dir, command);
      try {
        const id = rpcId("server/riffs.server.ts", "createRiff");
        const bad = await post(
          server.origin,
          "/__fast/rpc",
          JSON.stringify({ id, args: [{ title: "" }] }),
        );
        expect(bad.status).toBe(422);
        expect((await problemOf(bad)).issues.map((issue) => issue.path)).toEqual([[0, "title"]]);

        const good = await post(
          server.origin,
          "/__fast/rpc",
          JSON.stringify({ id, args: [{ title: "a" }] }),
        );
        expect(good.status).toBe(200);
        expect(await good.json()).toEqual({ ok: true, value: "a" });
      } finally {
        await server.stop();
      }
    });

    it(`fast ${command}: a handler with no schema behaves as before`, async () => {
      const server = await serve(dir, command);
      try {
        const malformed = await post(server.origin, "/api/plain", "{ not json");
        expect(malformed.status).toBe(200);
        expect(await malformed.json()).toEqual({ got: null });
      } finally {
        await server.stop();
      }
    });

    it(`fast ${command}: Valibot and ArkType through a route and an rpc call`, async () => {
      const server = await serve(dir, command);
      try {
        const valibot = await post(
          server.origin,
          "/api/valibot?tag=a&tag=b",
          JSON.stringify({ title: "V" }),
        );
        expect(await valibot.json()).toEqual({ title: "V", tag: ["a", "b"] });
        const valibotBad = await post(server.origin, "/api/valibot?tag=a", "{}");
        expect(valibotBad.status).toBe(422);
        expect((await problemOf(valibotBad)).issues.map((issue) => issue.path)).toEqual([
          ["query", "tag"],
          ["body", "title"],
        ]);

        const ark = await post(server.origin, "/api/arktype", JSON.stringify({ title: "A" }));
        expect(await ark.json()).toEqual({ title: "A" });
        const arkBad = await post(server.origin, "/api/arktype", JSON.stringify({ title: "" }));
        expect(arkBad.status).toBe(422);
        expect((await problemOf(arkBad)).issues[0]?.path).toEqual(["body", "title"]);

        for (const name of ["valibotCall", "arkCall"]) {
          const id = rpcId("server/others.server.ts", name);
          const good = await post(
            server.origin,
            "/__fast/rpc",
            JSON.stringify({ id, args: [{ title: "t" }] }),
          );
          expect(await good.json()).toEqual({ ok: true, value: "t" });
          const bad = await post(
            server.origin,
            "/__fast/rpc",
            JSON.stringify({ id, args: [{ title: "" }] }),
          );
          expect(bad.status).toBe(422);
          expect((await problemOf(bad)).issues[0]?.path).toEqual([0, "title"]);
        }
      } finally {
        await server.stop();
      }
    });

    it(`fast ${command}: a body over security.bodyLimit is 413 before the schema runs`, async () => {
      const server = await serve(dir, command);
      try {
        const big = JSON.stringify({ title: "", bpm: 1, pad: "x".repeat(8192) });
        const response = await post(server.origin, "/api/riffs", big);
        expect(response.status).toBe(413);
        expect(response.headers.get("content-type")).not.toBe("application/problem+json");
      } finally {
        await server.stop();
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Task 1 review: errors thrown by a validator or a handler stay hidden in production
// ---------------------------------------------------------------------------

describe("route(): a throwing validator or handler under fast start", () => {
  it("answers the generic 500 with a request id, the message only in the log", async () => {
    const server = await serve(dir, "start");
    try {
      for (const response of [
        await post(server.origin, "/api/throwing", JSON.stringify({ title: "a" })),
        await fetch(`${server.origin}/api/throwing`),
      ]) {
        expect(response.status).toBe(500);
        const text = await response.text();
        expect(text).not.toContain("SECRET");
        const { requestId } = JSON.parse(text) as { requestId?: string };
        expect(typeof requestId).toBe("string");
        expect(server.output()).toContain(String(requestId));
      }
      expect(server.output()).toContain("VALIDATOR SECRET");
      expect(server.output()).toContain("HANDLER SECRET");
    } finally {
      await server.stop();
    }
  });
});

// ---------------------------------------------------------------------------
// Task 1 review: an rpc call that arrives before the server modules are registered
// ---------------------------------------------------------------------------

function freePort(): number {
  const probe = Bun.serve({ port: 0, fetch: () => new Response(null) });
  const port = probe.port ?? 0;
  void probe.stop(true);
  return port;
}

describe("rpc: a call sent the moment the port opens", () => {
  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: waits for the server modules, never a 400`, async () => {
      const port = freePort();
      const starting = serve(slowDir, command, port);
      const id = rpcId("server/slow.server.ts", "slow");
      let first: Response | undefined;
      // Retried only while nothing listens; the first answer is the one that counts.
      while (first === undefined) {
        try {
          first = await post(
            `http://localhost:${port}`,
            "/__fast/rpc",
            JSON.stringify({ id, args: ["a"] }),
          );
        } catch {
          await Bun.sleep(5);
        }
      }
      const server = await starting;
      try {
        expect(first.status).toBe(200);
        expect(await first.json()).toEqual({ ok: true, value: "A" });
      } finally {
        await server.stop();
      }
    });
  }
});

// ---------------------------------------------------------------------------
// Task 2: response schemas on the request path
// ---------------------------------------------------------------------------

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
const ME_ROUTES = ["/api/me", "/api/me-ark", "/api/me-valibot"];

describe("route({ response }) on the request path", () => {
  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: Zod, ArkType and Valibot passing responses drop passwordHash`, async () => {
      const server = await serve(dir, command);
      try {
        for (const path of ME_ROUTES) {
          const response = await fetch(server.origin + path);
          expect(response.status).toBe(200);
          const text = await response.text();
          expect(text).not.toContain("passwordHash");
          expect(JSON.parse(text)).toEqual({ id: "u1", name: "Ada" });
        }
      } finally {
        await server.stop();
      }
    });
  }

  it("fast dev: a response that fails answers 500 naming the field", async () => {
    const server = await serve(dir, "dev");
    try {
      for (const path of ME_ROUTES) {
        const response = await fetch(`${server.origin}${path}?bad`);
        expect(response.status).toBe(500);
        const text = await response.text();
        expect(text).toContain("Response failed its schema: name");
        expect(text).not.toContain("argon2");
      }
      expect(server.output()).toContain("Response failed its schema: name");
    } finally {
      await server.stop();
    }
  });

  it("fast start: logged with the request id, sent reduced to the declared fields", async () => {
    const server = await serve(dir, "start");
    try {
      for (const path of ["/api/me", "/api/me-ark"]) {
        const response = await fetch(`${server.origin}${path}?bad`);
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(text).not.toContain("argon2");
        expect(JSON.parse(text)).toEqual({ id: "u1", name: 42 });
      }
      const lines = server.output().split("\n");
      const logged = lines.filter((line) => line.includes("Response failed its schema: name"));
      expect(logged).toHaveLength(2);
      for (const line of logged) {
        expect(line).toMatch(UUID);
        expect(line).toContain("Sent only the fields the schema declares");
        expect(line).not.toContain("argon2");
      }
    } finally {
      await server.stop();
    }
  });

  it("fast start: a schema that cannot describe its fields fails closed", async () => {
    const server = await serve(dir, "start");
    try {
      const response = await fetch(`${server.origin}/api/me-valibot?bad`);
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(text).not.toContain("argon2");
      const { error, requestId } = JSON.parse(text) as { error: string; requestId: string };
      expect(error).toBe("Internal Server Error");
      expect(requestId).toMatch(UUID);
      const line = server
        .output()
        .split("\n")
        .find((entry) => entry.includes(requestId));
      expect(line).toContain("Response failed its schema: name");
      expect(line).toContain("Answered 500");
    } finally {
      await server.stop();
    }
  });
});

// ---------------------------------------------------------------------------
// Task 2: rpc(schema, fn, { response }) on the request path
// ---------------------------------------------------------------------------

const ME_CALLS = ["zodMe", "arkMe", "valibotMe"];

function callMe(origin: string, name: string, bad: boolean): Promise<Response> {
  const id = rpcId("server/me.server.ts", name);
  return post(origin, "/__fast/rpc", JSON.stringify({ id, args: [bad] }));
}

describe("rpc(schema, fn, { response }) on the request path", () => {
  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: Zod, ArkType and Valibot return values drop passwordHash`, async () => {
      const server = await serve(dir, command);
      try {
        for (const name of ME_CALLS) {
          const response = await callMe(server.origin, name, false);
          expect(response.status).toBe(200);
          const text = await response.text();
          expect(text).not.toContain("passwordHash");
          expect(text).not.toContain("argon2");
          expect(JSON.parse(text)).toEqual({ ok: true, value: { id: "u1", name: "Ada" } });
        }
      } finally {
        await server.stop();
      }
    });
  }

  it("fast dev: a return value that fails answers 500 naming the field", async () => {
    const server = await serve(dir, "dev");
    try {
      for (const name of ME_CALLS) {
        const response = await callMe(server.origin, name, true);
        expect(response.status).toBe(500);
        const text = await response.text();
        expect(JSON.parse(text)).toEqual({
          ok: false,
          error: expect.stringContaining("Response failed its schema: name"),
        });
        expect(text).not.toContain("argon2");
      }
      expect(server.output()).toContain("[rpc] server/me.server.ts#zodMe threw");
      expect(server.output()).not.toContain("argon2");
    } finally {
      await server.stop();
    }
  });

  it("fast start: logged with the request id, sent reduced to the declared fields", async () => {
    const server = await serve(dir, "start");
    try {
      for (const name of ["zodMe", "arkMe"]) {
        const response = await callMe(server.origin, name, true);
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(text).not.toContain("argon2");
        expect(JSON.parse(text)).toEqual({ ok: true, value: { id: "u1", name: 42 } });
      }
      const logged = server
        .output()
        .split("\n")
        .filter((line) => line.includes("Response failed its schema: name"));
      expect(logged).toHaveLength(2);
      for (const line of logged) {
        expect(line).toMatch(UUID);
        expect(line).toContain("[rpc] server/me.server.ts#");
        expect(line).toContain("Sent only the fields the schema declares");
        expect(line).not.toContain("argon2");
      }
    } finally {
      await server.stop();
    }
  });

  it("fast start: Valibot cannot describe its fields, so a failure fails closed", async () => {
    const server = await serve(dir, "start");
    try {
      const response = await callMe(server.origin, "valibotMe", true);
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(text).not.toContain("argon2");
      const body = JSON.parse(text) as { ok: boolean; error: string; requestId: string };
      expect(body.ok).toBe(false);
      expect(body.error).toBe("Internal Server Error");
      expect(body.requestId).toMatch(UUID);
      const line = server
        .output()
        .split("\n")
        .find((entry) => entry.includes(body.requestId));
      expect(line).toContain("Response failed its schema: name");
      expect(line).toContain("Answered 500");
    } finally {
      await server.stop();
    }
  });
});

describe("nested route failures on the request path", () => {
  it("fast start: a nested route()'s failing response is the generic 500, never its fields", async () => {
    const server = await serve(dir, "start");
    try {
      const response = await fetch(`${server.origin}/api/me-nested?bad`);
      expect(response.status).toBe(500);
      const text = await response.text();
      expect(text).not.toContain("u1");
      const { error, requestId } = JSON.parse(text) as { error: string; requestId: string };
      expect(error).toBe("Internal Server Error");
      expect(requestId).toMatch(UUID);
      const own = await fetch(`${server.origin}/api/me?bad`);
      expect(own.status).toBe(200);
      expect(await own.json()).toEqual({ id: "u1", name: 42 });
    } finally {
      await server.stop();
    }
  });
});
