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
};

let root = "";
let dir = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-validated-")));
  dir = writeApp("app", APP);
  build(dir);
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
  symlinkSync(realpathSync(join(CORE_MODULES, "zod")), join(appDir, "node_modules", "zod"));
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

async function serve(appDir: string, command: "start" | "dev"): Promise<Server> {
  // As a deploy runs it: bun test's NODE_ENV=test would keep fast start out of production.
  const env = { ...process.env };
  delete env.NODE_ENV;
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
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
  }
});
