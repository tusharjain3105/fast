import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { rpcId } from "../../core/src/rpc/marker";
import { isInvalidConfig, validateFastConfig } from "../src/config";

// PRD-145 task 3: the body guard on the real request path of fast dev and fast start.
// Prototype keys and the security.json limits answer 400 before any schema or handler.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const CORE_MODULES = join(REPO, "packages", "core", "node_modules");
const MIB = 1_048_576;

// A Standard Schema that says when it ran, so a test can tell the guard answered first.
const SPY_SCHEMA =
  `const spy = { "~standard": { version: 1, vendor: "spy", validate(value) {\n` +
  `  console.log("SCHEMA RAN"); return { value };\n` +
  `} } };\n`;

const APP: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/api/plain.ts": `export function POST({ body }) { console.log("HANDLER RAN"); return { got: body ?? null }; }\n`,
  // A dynamic path: fast start reaches it through the matcher, not the direct table.
  "routes/api/items/[id].ts": `export function POST({ body }) { console.log("HANDLER RAN"); return { got: body ?? null }; }\n`,
  "routes/api/checked.ts":
    `import { route } from "@fast/core/server";\n${SPY_SCHEMA}` +
    `export const POST = route({ body: spy }, ({ body }) => { console.log("HANDLER RAN"); return { got: body }; });\n`,
  "routes/echo-ws.ts":
    `import { defineSocket } from "@fast/core";\n` +
    `export const socket = defineSocket({ message(ws, message) { console.log("SOCKET RAN"); ws.send({ echo: message }); } });\n`,
  "server/save.server.ts":
    `import { rpc } from "@fast/core/server";\nimport { z } from "zod";\n` +
    `export const save = rpc(async (value: unknown) => { console.log("HANDLER RAN"); return "saved"; });\n` +
    `export const saveChecked = rpc(z.tuple([z.unknown()]), async (value) => { console.log("HANDLER RAN"); return "saved"; });\n`,
};

const PATHS = ["/api/plain", "/api/items/7", "/api/checked"];
const RPCS = ["save", "saveChecked"];

let root = "";
const apps: Record<string, string> = {};
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-body-guard-")));
  apps.defaults = writeApp("defaults", APP);
  apps.configured = writeApp("configured", {
    ...APP,
    "fast.config.ts": `export default { security: { json: { maxDepth: 3, maxKeys: 2, maxStringLength: 8 } } };\n`,
  });
  apps.off = writeApp("off", {
    ...APP,
    "fast.config.ts":
      `export default { security: { bodyLimit: false, ` +
      `json: { maxDepth: false, maxKeys: false, maxStringLength: false } } };\n`,
  });
  for (const appDir of Object.values(apps)) build(appDir);
});

// The guard is tested on plain ctx.body and rpc(fn) too, which take input without a schema, so each runs under validation: "optional".
function withOptionalValidation(config = "export default {};\n"): string {
  return config.replace("export default {", 'export default { validation: "optional",');
}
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
  write("fast.config.ts", withOptionalValidation(files["fast.config.ts"]));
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

function post(origin: string, path: string, body: string): Promise<Response> {
  return fetch(origin + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

function callRpc(origin: string, name: string, argJson: string): Promise<Response> {
  const id = JSON.stringify(rpcId("server/save.server.ts", name));
  return post(origin, "/__fast/rpc", `{"id":${id},"args":[${argJson}]}`);
}

interface Problem {
  type: string;
  title: string;
  status: number;
  issues: Array<{ path: Array<string | number>; message: string }>;
}

async function expectRefused(response: Response): Promise<Problem> {
  expect(response.status).toBe(400);
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  // Refused with Fast's headers, like every other answer.
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  const problem = (await response.json()) as Problem;
  expect(problem).toMatchObject({
    type: "https://fast.dev/errors/validation",
    title: "Unreadable input",
    status: 400,
  });
  return problem;
}

async function expectRpcRefused(response: Response): Promise<void> {
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ ok: false, error: "Bad request" });
}

function runs(server: Server, marker: string): number {
  return server.output().split(marker).length - 1;
}

function nested(levels: number): string {
  return "[".repeat(levels) + "]".repeat(levels);
}

function objectWithKeys(count: number): string {
  return `{${Array.from({ length: count }, (_, index) => `"k${index}":1`).join(",")}}`;
}

// ---------------------------------------------------------------------------
// Task 3: the guard on every JSON body path, before any schema or handler
// ---------------------------------------------------------------------------

describe("body guard: the defaults on the request path", () => {
  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: prototype keys at any depth are a 400 on route, ctx.body and rpc paths`, async () => {
      const server = await serve(apps.defaults as string, command);
      try {
        for (const key of ["__proto__", "constructor", "prototype"]) {
          for (const path of PATHS) {
            const top = await expectRefused(await post(server.origin, path, `{"${key}":{}}`));
            expect(top.issues).toEqual([
              { path: ["body", key], message: `Key "${key}" is not allowed` },
            ]);
            const deep = await expectRefused(
              await post(server.origin, path, `{"list":[{"a":{"${key}":1}}]}`),
            );
            expect(deep.issues[0]?.path).toEqual(["body", "list", 0, "a", key]);
          }
          for (const name of RPCS) {
            await expectRpcRefused(await callRpc(server.origin, name, `[{"${key}":1}]`));
          }
        }
        expect(runs(server, "SCHEMA RAN")).toBe(0);
        expect(runs(server, "HANDLER RAN")).toBe(0);

        // A body inside the limits reaches the schema and the handler on every path.
        for (const path of PATHS) {
          const ok = await post(server.origin, path, `{"title":"constructor"}`);
          expect(await ok.json()).toEqual({ got: { title: "constructor" } });
        }
        for (const name of RPCS) {
          expect(await (await callRpc(server.origin, name, `{"a":1}`)).json()).toEqual({
            ok: true,
            value: "saved",
          });
        }
        expect(runs(server, "SCHEMA RAN")).toBe(1);
        expect(runs(server, "HANDLER RAN")).toBe(PATHS.length + RPCS.length);
      } finally {
        await server.stop();
      }
    }, 60_000);

    it(`fast ${command}: depth 64 and 1,000 keys pass, 65 and 1,001 are a 400; 100,000 levels do not crash`, async () => {
      const server = await serve(apps.defaults as string, command);
      try {
        for (const path of PATHS) {
          expect((await post(server.origin, path, nested(64))).status).toBe(200);
          const deep = await expectRefused(await post(server.origin, path, nested(65)));
          expect(deep.issues[0]?.message).toBe("Nested deeper than 64 levels");
          expect((await post(server.origin, path, objectWithKeys(1000))).status).toBe(200);
          const wide = await expectRefused(await post(server.origin, path, objectWithKeys(1001)));
          expect(wide.issues[0]).toEqual({
            path: ["body"],
            message: "More than 1000 keys in one object",
          });
          await expectRefused(await post(server.origin, path, nested(100_000)));
        }
        for (const name of RPCS) {
          await expectRpcRefused(await callRpc(server.origin, name, nested(100_000)));
          await expectRpcRefused(await callRpc(server.origin, name, objectWithKeys(1001)));
        }
        // Still serving after the deep bodies.
        expect((await fetch(server.origin + "/")).status).toBe(200);
        expect((await post(server.origin, "/api/plain", `{"a":1}`)).status).toBe(200);
      } finally {
        await server.stop();
      }
    }, 60_000);

    it(`fast ${command}: a body that is not JSON costs nothing and is not guarded`, async () => {
      const server = await serve(apps.defaults as string, command);
      try {
        const text = await fetch(server.origin + "/api/plain", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{ not json",
        });
        // Malformed JSON stays undefined for a plain handler, as before.
        expect(await text.json()).toEqual({ got: null });
      } finally {
        await server.stop();
      }
    }, 60_000);
  }
});

describe("body guard: JSON content types and socket messages", () => {
  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: every JSON content type is guarded on the route paths`, async () => {
      const server = await serve(apps.defaults as string, command);
      try {
        for (const type of [
          "application/vnd.x+json",
          "application/json; charset=utf-8",
          "APPLICATION/JSON",
        ]) {
          for (const path of PATHS) {
            const response = await fetch(server.origin + path, {
              method: "POST",
              headers: { "content-type": type },
              body: `{"__proto__":1}`,
            });
            await expectRefused(response);
          }
        }
        expect(runs(server, "SCHEMA RAN")).toBe(0);
        expect(runs(server, "HANDLER RAN")).toBe(0);
      } finally {
        await server.stop();
      }
    }, 60_000);

    it(`fast ${command}: a socket message with a prototype key or past a limit is refused`, async () => {
      const server = await serve(apps.defaults as string, command);
      const client = new WebSocket(server.origin.replace("http", "ws") + "/echo-ws");
      try {
        await new Promise((resolveOpen, reject) => {
          client.onopen = resolveOpen;
          client.onerror = reject;
        });
        const replies: unknown[] = [];
        client.onmessage = (event) => replies.push(JSON.parse(String(event.data)));
        const nextReply = async (): Promise<unknown> => {
          const count = replies.length;
          const deadline = Date.now() + 5000;
          while (replies.length === count && Date.now() < deadline) await Bun.sleep(5);
          return replies.at(-1);
        };
        for (const key of ["__proto__", "constructor", "prototype"]) {
          client.send(`{"a":[{"${key}":1}]}`);
          expect(await nextReply()).toEqual({
            error: "invalid message",
            issues: [`Key "${key}" is not allowed`],
          });
        }
        client.send(nested(100_000));
        expect(await nextReply()).toEqual({
          error: "invalid message",
          issues: ["Nested deeper than 64 levels"],
        });
        expect(runs(server, "SOCKET RAN")).toBe(0);
        client.send(`{"title":"constructor"}`);
        expect(await nextReply()).toEqual({ echo: { title: "constructor" } });
      } finally {
        client.close();
        await server.stop();
      }
    }, 60_000);
  }
});

describe("body guard: security.json configured", () => {
  for (const command of ["dev", "start"] as const) {
    it(`fast ${command}: each configured limit, at it and one over`, async () => {
      const server = await serve(apps.configured as string, command);
      try {
        for (const path of PATHS) {
          expect((await post(server.origin, path, nested(3))).status).toBe(200);
          const deep = await expectRefused(await post(server.origin, path, nested(4)));
          expect(deep.issues[0]?.message).toBe("Nested deeper than 3 levels");
          expect((await post(server.origin, path, `{"a":1,"b":2}`)).status).toBe(200);
          await expectRefused(await post(server.origin, path, `{"a":1,"b":2,"c":3}`));
          expect((await post(server.origin, path, `["${"x".repeat(8)}"]`)).status).toBe(200);
          const long = await expectRefused(await post(server.origin, path, `["${"x".repeat(9)}"]`));
          expect(long.issues[0]).toEqual({
            path: ["body", 0],
            message: "String longer than 8 characters",
          });
        }
        for (const name of RPCS) {
          // The limits apply to each argument: the 32-character function id is not a
          // string over 8, and the envelope does not use up any depth.
          expect((await callRpc(server.origin, name, nested(3))).status).toBe(200);
          await expectRpcRefused(await callRpc(server.origin, name, nested(4)));
          expect((await callRpc(server.origin, name, `"12345678"`)).status).toBe(200);
          await expectRpcRefused(await callRpc(server.origin, name, `"123456789"`));
        }
      } finally {
        await server.stop();
      }
    }, 60_000);
  }

  it("fast start: every limit off lets large bodies through, never a prototype key", async () => {
    const server = await serve(apps.off as string, "start");
    try {
      const big = JSON.stringify({ s: "x".repeat(2 * MIB) });
      for (const path of PATHS) {
        expect((await post(server.origin, path, nested(500))).status).toBe(200);
        expect((await post(server.origin, path, objectWithKeys(5000))).status).toBe(200);
        expect((await post(server.origin, path, big)).status).toBe(200);
        await expectRefused(await post(server.origin, path, `[{"prototype":1}]`));
      }
      for (const name of RPCS) {
        expect((await callRpc(server.origin, name, nested(500))).status).toBe(200);
        await expectRpcRefused(await callRpc(server.origin, name, `{"__proto__":1}`));
      }
    } finally {
      await server.stop();
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 3: config validation
// ---------------------------------------------------------------------------

function messageOf(config: unknown): string {
  try {
    validateFastConfig(config, root);
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

describe("validateFastConfig(): security.json", () => {
  it("accepts a positive whole number or false for each limit", () => {
    for (const value of [1, 64, 10_000, false]) {
      const json = { maxDepth: value, maxKeys: value, maxStringLength: value };
      expect(validateFastConfig({ security: { json } }, root)).toBeDefined();
    }
    expect(validateFastConfig({ security: { json: {} } }, root)).toBeDefined();
  });

  it("refuses anything else, naming the key", () => {
    expect(messageOf({ security: { json: { maxDepth: 0 } } })).toContain(
      "security.json.maxDepth must be a positive whole number of levels or false, not 0.",
    );
    expect(messageOf({ security: { json: { maxKeys: 1.5 } } })).toContain(
      "security.json.maxKeys must be a positive whole number of keys or false, not 1.5.",
    );
    expect(messageOf({ security: { json: { maxStringLength: -1 } } })).toContain(
      "security.json.maxStringLength must be a positive whole number of characters or false, not -1.",
    );
    expect(messageOf({ security: { json: { maxDepth: true } } })).toContain(
      "security.json.maxDepth",
    );
    expect(messageOf({ security: { json: { maxDeth: 3 } } })).toContain("maxDeth");
    expect(messageOf({ security: { json: false } })).toContain("security.json");
  });
});
