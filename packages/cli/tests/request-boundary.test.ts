import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { rpcId } from "../../core/src/rpc/marker";
import { isInvalidConfig, validateFastConfig } from "../src/config";
import { CSP_REPORT_PATH } from "../src/csp-violations";
import { withoutDevTags } from "./helpers/dev-tags";
import { fixtureDir, typecheck, writeFixture } from "./helpers/typecheck";

// PRD-78: the request boundary. Oversized bodies, leaking errors and soft cookies,
// checked against fast dev and fast start as a browser or an attacker would see them.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const MIB = 1_048_576;

const APP: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/api/echo.ts": `export function POST({ body }) { console.log("HANDLER RAN"); return { size: JSON.stringify(body ?? null).length }; }\n`,
  "routes/api/raw.ts": `export async function POST({ request }) { return { size: (await request.text()).length }; }\n`,
  "server/size.server.ts":
    `import { rpc } from "@fast/core/server";\n` +
    `export const size = rpc(async (text: string) => text.length);\n`,
};

let root = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-boundary-")));
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

function writeApp(name: string, files: Record<string, string>, config?: string): string {
  const dir = join(root, name);
  const write = (rel: string, body: string): void => {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(files)) write(rel, body);
  write("fast.config.ts", withOptionalValidation(config));
  return dir;
}

// These fixtures read bodies through plain handlers: PRD-145's schema requirement is not
// what they test, so each runs under validation: "optional".
function withOptionalValidation(config = "export default {};\n"): string {
  return config.replace("export default {", 'export default { validation: "optional",');
}

function build(dir: string): void {
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
}

interface Server {
  origin: string;
  port: number;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(dir: string, command: "start" | "dev"): Promise<Server> {
  // As a deploy runs it: bun test's NODE_ENV=test would keep fast start out of production.
  const env = { ...process.env };
  delete env.NODE_ENV;
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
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
  return { origin: found, port: Number(new URL(found).port), output: () => out, stop };
}

function postJson(origin: string, path: string, body: unknown): Promise<Response> {
  return fetch(origin + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function callRpc(origin: string, text: string): Promise<Response> {
  return postJson(origin, "/__fast/rpc", {
    id: rpcId("server/size.server.ts", "size"),
    args: [text],
  });
}

/**
 * Sends `head` on a raw socket, then `feed` keeps writing body bytes until the server
 * answers. Resolves with the status line: a server that waited for the whole body
 * would never answer, because the body never ends.
 */
function rawUntilAnswered(port: number, head: string, chunk: string): Promise<string> {
  return new Promise((resolveStatus, reject) => {
    let out = "";
    let timer: ReturnType<typeof setInterval> | undefined;
    const deadline = setTimeout(() => {
      clearInterval(timer);
      reject(new Error(`no answer while the body was still arriving`));
    }, 10_000);
    void Bun.connect({
      hostname: "localhost",
      port,
      socket: {
        open(socket) {
          socket.write(head);
          timer = setInterval(() => socket.write(chunk), 5);
        },
        data(socket, data) {
          out += data.toString();
          if (!out.includes("\r\n")) return;
          clearInterval(timer);
          clearTimeout(deadline);
          resolveStatus(out.slice(0, out.indexOf("\r\n")));
          socket.end();
        },
        error(_socket, error) {
          clearInterval(timer);
          clearTimeout(deadline);
          reject(error);
        },
      },
    });
  });
}

/** Sends a whole request on a raw socket and resolves with the status line. */
function rawRequest(port: number, request: string): Promise<string> {
  return new Promise((resolveStatus, reject) => {
    let out = "";
    const deadline = setTimeout(() => reject(new Error("no answer")), 10_000);
    void Bun.connect({
      hostname: "localhost",
      port,
      socket: {
        open(socket) {
          socket.write(request);
        },
        data(socket, data) {
          out += data.toString();
          if (!out.includes("\r\n")) return;
          clearTimeout(deadline);
          resolveStatus(out.slice(0, out.indexOf("\r\n")));
          socket.end();
        },
        close() {
          clearTimeout(deadline);
          resolveStatus(out === "" ? "closed" : out.slice(0, out.indexOf("\r\n")));
        },
        error(_socket, error) {
          clearTimeout(deadline);
          reject(error);
        },
      },
    });
  });
}

function messageOf(config: unknown): string {
  try {
    validateFastConfig(config, root);
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

// ---------------------------------------------------------------------------
// Task 1: security.bodyLimit refuses oversized bodies before buffering
// ---------------------------------------------------------------------------

describe("security.bodyLimit: the default 1 MiB cap", () => {
  let dir = "";
  beforeAll(() => {
    dir = writeApp("body-default", APP);
    build(dir);
  });

  for (const command of ["start", "dev"] as const) {
    it(`fast ${command}: a route handler and RPC refuse a body over 1 MiB with 413, take one under it`, async () => {
      const server = await serve(dir, command);
      try {
        const big = "x".repeat(MIB);
        const over = await postJson(server.origin, "/api/echo", { big });
        expect(over.status).toBe(413);
        // Refused with Fast's headers, like every other answer.
        expect(over.headers.get("x-content-type-options")).toBe("nosniff");
        const under = await postJson(server.origin, "/api/echo", { small: "x".repeat(500_000) });
        expect(under.status).toBe(200);
        expect((await callRpc(server.origin, big)).status).toBe(413);
        const ok = await callRpc(server.origin, "x".repeat(1000));
        expect(await ok.json()).toEqual({ ok: true, value: 1000 });
        // A handler that reads the request itself is covered too.
        const raw = await fetch(`${server.origin}/api/raw`, { method: "POST", body: big + big });
        expect(raw.status).toBe(413);
      } finally {
        await server.stop();
      }
    }, 60_000);
  }

  it("fast start: refused before the body is read, by Content-Length or by what arrives", async () => {
    const server = await serve(dir, "start");
    try {
      const declared = await rawUntilAnswered(
        server.port,
        "POST /api/echo HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n" +
          `Content-Length: ${100 * MIB}\r\n\r\n`,
        "x".repeat(1024),
      );
      expect(declared).toBe("HTTP/1.1 413 Payload Too Large");
      const piece = "x".repeat(65_536);
      const chunked = await rawUntilAnswered(
        server.port,
        "POST /__fast/rpc HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n" +
          "Transfer-Encoding: chunked\r\n\r\n",
        `${piece.length.toString(16)}\r\n${piece}\r\n`,
      );
      expect(chunked).toBe("HTTP/1.1 413 Payload Too Large");
      await Bun.sleep(50);
      expect(server.output()).not.toContain("HANDLER RAN");
    } finally {
      await server.stop();
    }
  }, 60_000);

  it("fast dev: the CSP report endpoint keeps its own 16 KB cap", async () => {
    const server = await serve(dir, "dev");
    try {
      const post = (size: number): Promise<Response> =>
        fetch(server.origin + CSP_REPORT_PATH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sample: "x".repeat(size) }),
        });
      expect((await post(20_000)).status).toBe(413);
      expect((await post(100)).status).toBe(204);
    } finally {
      await server.stop();
    }
  }, 60_000);
});

describe("security.bodyLimit: configured", () => {
  it("fast start: a duplicated or malformed Content-Length is counted, never trusted", async () => {
    const dir = writeApp(
      "body-headers",
      APP,
      `export default { security: { bodyLimit: 1024 } };\n`,
    );
    build(dir);
    const server = await serve(dir, "start");
    try {
      const body = JSON.stringify({ s: "x".repeat(5000) });
      const head =
        "POST /api/echo HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n";
      const duplicated = await rawRequest(
        server.port,
        `${head}Content-Length: ${body.length}\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
      );
      expect(duplicated).not.toContain("200");
      expect(duplicated).toMatch(/^HTTP\/1\.1 4\d\d /);
      const listed = await rawRequest(
        server.port,
        `${head}Content-Length: ${body.length}, ${body.length}\r\nConnection: close\r\n\r\n${body}`,
      );
      expect(listed).toMatch(/^HTTP\/1\.1 4\d\d /);
      await Bun.sleep(50);
      expect(server.output()).not.toContain("HANDLER RAN");
      // A small body under a duplicated header is counted and served.
      const small = JSON.stringify({ s: "ok" });
      const fine = await rawRequest(
        server.port,
        `${head}Content-Length: ${small.length}\r\nContent-Length: ${small.length}\r\nConnection: close\r\n\r\n${small}`,
      );
      expect(fine).toBe("HTTP/1.1 200 OK");
    } finally {
      await server.stop();
    }
  }, 60_000);

  it("fast start: a number of bytes is the cap; a chunked body under it still reaches the handler", async () => {
    const dir = writeApp("body-small", APP, `export default { security: { bodyLimit: 1000 } };\n`);
    build(dir);
    const server = await serve(dir, "start");
    try {
      expect((await postJson(server.origin, "/api/echo", { s: "x".repeat(2000) })).status).toBe(
        413,
      );
      expect((await callRpc(server.origin, "x".repeat(2000))).status).toBe(413);
      const ok = await postJson(server.origin, "/api/echo", { s: "x".repeat(500) });
      expect(await ok.json()).toEqual({ size: 508 });
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(JSON.stringify({ s: "y".repeat(600) })));
          controller.close();
        },
      });
      const streamed = await fetch(`${server.origin}/api/echo`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: stream,
      });
      expect(await streamed.json()).toEqual({ size: 608 });
    } finally {
      await server.stop();
    }
  }, 60_000);

  for (const command of ["start", "dev"] as const) {
    it(`fast ${command}: false removes the cap, and the CSP endpoint keeps 16 KB`, async () => {
      const dir = writeApp(
        `body-off-${command}`,
        APP,
        // The body guard's string limit (PRD-145) would refuse the 3 MiB string on its own.
        `export default { security: { bodyLimit: false, json: { maxStringLength: false } } };\n`,
      );
      if (command === "start") build(dir);
      const server = await serve(dir, command);
      try {
        const big = "x".repeat(3 * MIB);
        const handled = await postJson(server.origin, "/api/echo", { big });
        expect(handled.status).toBe(200);
        const rpc = await callRpc(server.origin, big);
        expect(await rpc.json()).toEqual({ ok: true, value: 3 * MIB });
        if (command === "dev") {
          const report = await fetch(server.origin + CSP_REPORT_PATH, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ sample: "x".repeat(20_000) }),
          });
          expect(report.status).toBe(413);
        }
      } finally {
        await server.stop();
      }
    }, 60_000);
  }
});

describe("validateFastConfig(): security.bodyLimit", () => {
  it("accepts a positive whole number of bytes or false", () => {
    for (const bodyLimit of [1, 1000, 10 * MIB, false]) {
      expect(validateFastConfig({ security: { bodyLimit } }, root)).toBeDefined();
    }
  });

  it("refuses anything else, naming the key", () => {
    expect(messageOf({ security: { bodyLimit: true } })).toBe(
      "fast.config.ts: security.bodyLimit must be a number or false, not true.",
    );
    expect(messageOf({ security: { bodyLimit: "1mb" } })).toBe(
      'fast.config.ts: security.bodyLimit must be a number or false, not "1mb".',
    );
    for (const bodyLimit of [0, -1, 1.5]) {
      expect(messageOf({ security: { bodyLimit } })).toBe(
        `fast.config.ts: security.bodyLimit must be a positive whole number of bytes or false, not ${bodyLimit}.`,
      );
    }
  });

  it("fast config shows the default", () => {
    const dir = writeApp("body-config-command", APP);
    const result = Bun.spawnSync(["bun", CLI, "config"], { cwd: dir, timeout: 30_000 });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toMatch(/^security\.bodyLimit +1048576 +default$/m);
  }, 60_000);
});

describe("FastConfig: security.bodyLimit's type", () => {
  it("takes a number or false; a string or true is a type error", () => {
    const dir = fixtureDir("body-limit-types");
    writeFixture(dir, {
      "routes/config.ts":
        `import { defineConfig } from "@fast/core/config";\n` +
        `export const bytes = defineConfig({ security: { bodyLimit: 5_000_000 } });\n` +
        `export const off = defineConfig({ security: { bodyLimit: false } });\n` +
        `export const text = defineConfig({ security: { bodyLimit: "1mb" } });\n` +
        `export const on = defineConfig({ security: { bodyLimit: true } });\n`,
    });
    try {
      const { exitCode, output } = typecheck(dir);
      expect(exitCode).not.toBe(0);
      const lines = [...output.matchAll(/config\.ts\((\d+),\d+\): error/g)].map((m) =>
        Number(m[1]),
      );
      expect([...new Set(lines)]).toEqual([4, 5]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 2: production hides unexpected error messages; development is unchanged
// ---------------------------------------------------------------------------

const SECRET_THROW = `throw new Error("password=hunter2", { cause: new Error("ECONNREFUSED 10.0.0.5:5432") });`;

const ERROR_APP: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/api/boom.ts": `export function GET() { ${SECRET_THROW} }\n`,
  "routes/api/teapot.ts":
    `import { error } from "@fast/core/server";\n` +
    `export function GET() { throw error(418, "I am a teapot"); }\n`,
  "routes/loaded.tsx":
    `export async function loader() { ${SECRET_THROW} }\n` +
    `export default function Loaded() { return <p>loaded</p>; }\n`,
  "routes/thrown.tsx": `export default function Thrown() { ${SECRET_THROW} }\n`,
  "server/boom.server.ts":
    `import { error, rpc } from "@fast/core/server";\n` +
    `export const explode = rpc(async () => { ${SECRET_THROW} });\n` +
    `export const refuse = rpc(async () => { throw error(403, "Not your riff"); });\n`,
};

const MIDDLEWARE_APP: Record<string, string> = {
  ...ERROR_APP,
  "routes/guarded/_middleware.ts": `export default async function guard() { ${SECRET_THROW} }\n`,
  "routes/guarded/index.ts": `export function GET() { return { ok: true }; }\n`,
};

const REQUEST_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

function callBoom(origin: string, name: string): Promise<Response> {
  return postJson(origin, "/__fast/rpc", { id: rpcId("server/boom.server.ts", name), args: [] });
}

/** A hidden failure: 500, no secret in the body, and the body's request id in the log with the stack and cause. */
async function expectHidden(server: Server, response: Response): Promise<string> {
  expect(response.status).toBe(500);
  const body = await response.text();
  expect(body).not.toContain("hunter2");
  expect(body).not.toContain("ECONNREFUSED");
  expect(body).toContain("Internal Server Error");
  const id = REQUEST_ID.exec(body)?.[0];
  expect(id).toBeDefined();
  await Bun.sleep(50);
  const log = server.output();
  const at = log.indexOf(id as string);
  expect(at).toBeGreaterThan(-1);
  const entry = log.slice(at, at + 4000);
  expect(entry).toContain("password=hunter2");
  expect(entry).toContain("at ");
  expect(entry).toContain("ECONNREFUSED 10.0.0.5:5432");
  return id as string;
}

describe("fast start: unexpected errors are hidden", () => {
  let server: Server;
  beforeAll(async () => {
    const dir = writeApp("errors-start", ERROR_APP);
    build(dir);
    server = await serve(dir, "start");
  });
  afterAll(async () => {
    await server.stop();
  });

  it("a route handler: a generic JSON body with a request id", async () => {
    const response = await fetch(`${server.origin}/api/boom`);
    const id = await expectHidden(server, response.clone());
    expect(await response.json()).toEqual({ error: "Internal Server Error", requestId: id });
  });

  it("error(status, message) still sends its message", async () => {
    const response = await fetch(`${server.origin}/api/teapot`);
    expect(response.status).toBe(418);
    expect(await response.json()).toEqual({ error: "I am a teapot" });
    const refused = await callBoom(server.origin, "refuse");
    expect(((await refused.json()) as { error: string }).error).toBe("Not your riff");
  });

  it("a loader, on a page load and on a client navigation's data fetch", async () => {
    await expectHidden(server, await fetch(`${server.origin}/loaded`));
    await expectHidden(
      server,
      await fetch(`${server.origin}/loaded`, { headers: { "x-fast-loader": "1" } }),
    );
  });

  it("a page that throws while it renders", async () => {
    await expectHidden(server, await fetch(`${server.origin}/thrown`));
  });

  it("an rpc call: a generic body with a request id", async () => {
    const response = await callBoom(server.origin, "explode");
    const id = await expectHidden(server, response.clone());
    expect(await response.json()).toEqual({
      ok: false,
      error: "Internal Server Error",
      requestId: id,
    });
  });
});

describe("fast start: a throwing middleware is hidden too", () => {
  it("covers the handler beneath it", async () => {
    const dir = writeApp("errors-middleware", MIDDLEWARE_APP);
    build(dir);
    const server = await serve(dir, "start");
    try {
      await expectHidden(server, await fetch(`${server.origin}/guarded`));
      // With a middleware loaded, every path takes the general dispatch.
      await expectHidden(server, await fetch(`${server.origin}/api/boom`));
      await expectHidden(server, await fetch(`${server.origin}/thrown`));
    } finally {
      await server.stop();
    }
  }, 60_000);
});

describe("fast start: security.hideErrors false", () => {
  it("sends the message, as before", async () => {
    const dir = writeApp(
      "errors-shown",
      ERROR_APP,
      `export default { security: { hideErrors: false } };\n`,
    );
    build(dir);
    const server = await serve(dir, "start");
    try {
      const response = await fetch(`${server.origin}/api/boom`);
      expect(await response.json()).toEqual({ error: "password=hunter2" });
      const rpc = await callBoom(server.origin, "explode");
      expect(await rpc.json()).toEqual({ ok: false, error: "password=hunter2" });
    } finally {
      await server.stop();
    }
  }, 60_000);
});

describe("fast dev: errors are unchanged", () => {
  it("handlers, RPC and middleware send the message; a page gets the overlay", async () => {
    const dir = writeApp("errors-dev", MIDDLEWARE_APP);
    const server = await serve(dir, "dev");
    try {
      const handler = await fetch(`${server.origin}/api/boom`);
      expect(await handler.json()).toEqual({ error: "password=hunter2" });
      const rpc = await callBoom(server.origin, "explode");
      expect(await rpc.json()).toEqual({ ok: false, error: "password=hunter2" });
      const guarded = await fetch(`${server.origin}/guarded`);
      expect(await guarded.json()).toEqual({ ok: false, error: "password=hunter2" });
      const page = await fetch(`${server.origin}/loaded`);
      expect(page.status).toBe(500);
      const overlay = await page.text();
      expect(overlay).toContain("password=hunter2");
      expect(overlay).not.toMatch(REQUEST_ID);
    } finally {
      await server.stop();
    }
  }, 60_000);
});

describe("validateFastConfig(): security.hideErrors", () => {
  it("takes a boolean", () => {
    expect(validateFastConfig({ security: { hideErrors: false } }, root)).toBeDefined();
    expect(messageOf({ security: { hideErrors: "no" } })).toBe(
      'fast.config.ts: security.hideErrors must be true or false, not "no".',
    );
  });

  it("is a type error as anything but a boolean", () => {
    const dir = fixtureDir("hide-errors-types");
    writeFixture(dir, {
      "routes/config.ts":
        `import { defineConfig } from "@fast/core/config";\n` +
        `export const off = defineConfig({ security: { hideErrors: false } });\n` +
        `export const text = defineConfig({ security: { hideErrors: "no" } });\n`,
    });
    try {
      const { exitCode, output } = typecheck(dir);
      expect(exitCode).not.toBe(0);
      const lines = [...output.matchAll(/config\.ts\((\d+),\d+\): error/g)].map((m) =>
        Number(m[1]),
      );
      expect([...new Set(lines)]).toEqual([3]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 3: cookies set while answering reach the response; handlers read their own body
// ---------------------------------------------------------------------------

const COOKIE_APP: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/api/set.ts":
    `import { Fast } from "@fast/core/server";\n` +
    `export function GET() { Fast.server.cookies.set("h", "1"); return { ok: true }; }\n`,
  "routes/api/explicit.ts":
    `import { Fast } from "@fast/core/server";\n` +
    `export function GET() {\n` +
    `  Fast.server.cookies.set("theme", "dark", { httpOnly: false, sameSite: "strict" });\n` +
    `  Fast.server.cookies.set("other", "2");\n` +
    `  return new Response("ok", { headers: { "Set-Cookie": "own=1; Path=/" } });\n` +
    `}\n`,
  "routes/loaded.tsx":
    `import { Fast } from "@fast/core/server";\n` +
    `export async function loader() { Fast.server.cookies.set("p", "1"); return {}; }\n` +
    `export default function Loaded() { return <p>loaded</p>; }\n`,
  "routes/rendered.tsx":
    `import { Fast } from "@fast/core/server";\n` +
    `export default function Rendered() { Fast.server.cookies.set("r", "1"); return <p>rendered</p>; }\n`,
  "routes/cached.tsx":
    `import { Fast } from "@fast/core/server";\n` +
    `export const renderMode = "isr";\n` +
    `export const revalidate = 60;\n` +
    `export async function loader() { Fast.server.cookies.set("c", String(Math.random())); return {}; }\n` +
    `export default function Cached() { return <p>cached</p>; }\n`,
  "routes/api/form.ts": `export async function POST({ request }) { const form = await request.formData(); return { name: form.get("name") }; }\n`,
  "routes/api/text.ts": `export async function POST({ request, body }) { return { text: await request.text(), body: body ?? null }; }\n`,
  "server/cookie.server.ts":
    `import { Fast, rpc } from "@fast/core/server";\n` +
    `export const remember = rpc(async () => { Fast.server.cookies.set("rpc", "1"); return true; });\n`,
};

const COOKIE_MIDDLEWARE: Record<string, string> = {
  "routes/mw/_middleware.ts": `export default async function mw(ctx, next) { ctx.cookies.set("mw", "1"); return next(); }\n`,
  "routes/mw/index.ts": `export function GET() { return { ok: true }; }\n`,
};

function attrs(production: boolean): string {
  return production ? "Path=/; HttpOnly; Secure; SameSite=Lax" : "Path=/; HttpOnly; SameSite=Lax";
}

async function expectCookie(
  response: Response | Promise<Response>,
  expected: string[],
): Promise<Response> {
  const answered = await response;
  expect(answered.status).toBe(200);
  expect(answered.headers.getSetCookie()).toEqual(expected);
  expect(answered.headers.get("cache-control")).toMatch(/\b(?:private|no-store)\b/);
  return answered;
}

async function expectCookieKinds(server: Server, production: boolean): Promise<void> {
  const a = attrs(production);
  await expectCookie(fetch(`${server.origin}/api/set`), [`h=1; ${a}`]);
  // Twice: a handler that writes a cookie is never served as a prebuilt constant.
  await expectCookie(fetch(`${server.origin}/api/set`), [`h=1; ${a}`]);
  await expectCookie(fetch(`${server.origin}/api/explicit`), [
    "own=1; Path=/",
    `theme=dark; Path=/${production ? "; Secure" : ""}; SameSite=Strict`,
    `other=2; ${a}`,
  ]);
  await expectCookie(fetch(`${server.origin}/loaded`), [`p=1; ${a}`]);
  await expectCookie(fetch(`${server.origin}/loaded`, { headers: { "x-fast-loader": "1" } }), [
    `p=1; ${a}`,
  ]);
  await expectCookie(fetch(`${server.origin}/rendered`), [`r=1; ${a}`]);
  const rpc = await expectCookie(
    postJson(server.origin, "/__fast/rpc", {
      id: rpcId("server/cookie.server.ts", "remember"),
      args: [],
    }),
    [`rpc=1; ${a}`],
  );
  expect(await rpc.json()).toEqual({ ok: true, value: true });
  // A page that does not write one sets none.
  expect((await fetch(`${server.origin}/`)).headers.getSetCookie()).toEqual([]);
}

async function expectOwnBody(server: Server): Promise<void> {
  const form = new FormData();
  form.set("name", "ada");
  const formAnswer = await fetch(`${server.origin}/api/form`, { method: "POST", body: form });
  expect(await formAnswer.json()).toEqual({ name: "ada" });
  const encoded = await fetch(`${server.origin}/api/form`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "name=grace",
  });
  expect(await encoded.json()).toEqual({ name: "grace" });
  const text = await fetch(`${server.origin}/api/text`, { method: "POST", body: "plain words" });
  expect(await text.json()).toEqual({ text: "plain words", body: null });
  // A JSON body is still parsed into ctx.body, and the handler can read it again.
  const json = await postJson(server.origin, "/api/text", { n: 1 });
  expect(await json.json()).toEqual({ text: '{"n":1}', body: { n: 1 } });
  // Parsed only under a JSON Content-Type, in any case, with parameters or a +json suffix.
  for (const type of ["Application/JSON; charset=utf-8", "application/vnd.api+json"]) {
    const typed = await fetch(`${server.origin}/api/text`, {
      method: "POST",
      headers: { "content-type": type },
      body: '{"n":2}',
    });
    expect(await typed.json()).toEqual({ text: '{"n":2}', body: { n: 2 } });
  }
  // PRD-88 FR4: text/* arrives in ctx.body as the string it is, never parsed as JSON; with
  // no type at all it is not read.
  const asText = await fetch(`${server.origin}/api/text`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: new Blob(['{"n":3}']),
  });
  expect(await asText.json()).toEqual({ text: '{"n":3}', body: '{"n":3}' });
  const untyped = await fetch(`${server.origin}/api/text`, {
    method: "POST",
    body: new Blob(['{"n":3}']),
  });
  expect(await untyped.json()).toEqual({ text: '{"n":3}', body: null });
}

async function expectNotShared(server: Server): Promise<void> {
  const first = await fetch(`${server.origin}/cached`);
  const second = await fetch(`${server.origin}/cached`);
  for (const response of [first, second]) {
    expect(response.headers.get("x-fast-cache")).toBe("BYPASS");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.getSetCookie()).toHaveLength(1);
  }
  // Each visitor gets their own value: nothing was cached and replayed.
  expect(first.headers.getSetCookie()[0]).not.toBe(second.headers.getSetCookie()[0]);
}

for (const command of ["start", "dev"] as const) {
  for (const middleware of [false, true]) {
    describe(`fast ${command}${middleware ? " with a middleware" : ""}: cookies reach the response`, () => {
      let server: Server;
      beforeAll(async () => {
        const name = `cookies-${command}-${middleware ? "mw" : "plain"}`;
        // The form and text posts here are about reading the body; CSRF has its own tests.
        const dir = writeApp(
          name,
          middleware ? { ...COOKIE_APP, ...COOKIE_MIDDLEWARE } : COOKIE_APP,
          `export default { security: { csrf: false } };\n`,
        );
        if (command === "start") build(dir);
        server = await serve(dir, command);
      });
      afterAll(async () => {
        await server.stop();
      });

      it("from a handler, a loader, a render and rpc(), with the defaults for the mode", async () => {
        await expectCookieKinds(server, command === "start");
      });

      it("a page that writes a cookie is not cached for others", async () => {
        await expectNotShared(server);
      });

      it("a handler reads its own body as form data or text", async () => {
        await expectOwnBody(server);
      });

      if (middleware) {
        it("from a middleware", async () => {
          await expectCookie(fetch(`${server.origin}/mw`), [`mw=1; ${attrs(command === "start")}`]);
        });
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Task 4: CSRF tokens for form posts
// ---------------------------------------------------------------------------

// fast start is production: __Host- and Secure. fast dev over http: a plain name, no Secure.
function csrfCookieName(command: "start" | "dev"): string {
  return command === "start" ? "__Host-fast-csrf" : "fast-csrf";
}

const DB_SESSION = "fast_session=0f8e2a8c-58d4-4b7a-9d55-1b0c7a3c2f11";
const OTHER_DB_SESSION = "fast_session=6d1b9f0e-2c3a-4e5f-8a7b-9c0d1e2f3a4b";

const CSRF_APP: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/form.tsx":
    `import { CSRF_FIELD, csrfToken } from "@fast/core/server";\n` +
    `export function loader() { return { token: csrfToken(), again: csrfToken() }; }\n` +
    `export default function Form({ data }) {\n` +
    `  return (<form method="post" action="/api/submit"><input type="hidden" name={CSRF_FIELD} value={data.token} />` +
    `<input name="name" /><p id="again">{data.again}</p></form>);\n` +
    `}\n`,
  "routes/api/submit.ts":
    `async function answer({ request }) {\n` +
    `  console.log("SUBMIT RAN");\n` +
    `  const type = (request.headers.get("content-type") ?? "").toLowerCase();\n` +
    `  if (!type.includes("form")) return { text: await request.text() };\n` +
    `  const form = await request.formData();\n` +
    `  return { name: form.get("name") };\n` +
    `}\n` +
    `export const POST = answer;\nexport const PUT = answer;\nexport const PATCH = answer;\nexport const DELETE = answer;\n`,
  "routes/api/json.ts": `export function POST({ body }) { return { got: body }; }\n`,
  "routes/api/hook.ts":
    `import type { Route } from "@fast/core";\n` +
    `// A webhook: the sender has no token.\n` +
    `export const csrf: Route["csrf"] = false;\n` +
    `export async function POST({ request }) { return { hook: (await request.formData()).get("event") }; }\n`,
  "routes/tools/save.ts": `export function POST() { return { saved: true }; }\n`,
};

interface Issued {
  cookie: string;
  token: string;
  setCookie: string;
}

/** Renders the form page as a browser with `cookie` would, and reads the token it issued. */
async function issue(origin: string, name: string, cookie = ""): Promise<Issued> {
  const response = await fetch(`${origin}/form`, { headers: cookie === "" ? {} : { cookie } });
  expect(response.status).toBe(200);
  const html = await response.text();
  const token = /name="_csrf" value="([^"]+)"/.exec(html)?.[1] ?? "";
  const setCookie = response.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  const value = setCookie === undefined ? "" : setCookie.slice(name.length + 1).split(";")[0];
  return { cookie: `${name}=${value ?? ""}`, token, setCookie: setCookie ?? "" };
}

function submit(
  origin: string,
  body: BodyInit | undefined,
  cookie: string,
  type: string | null = "application/x-www-form-urlencoded",
  extra: Record<string, string> = {},
  method = "POST",
  path = "/api/submit",
): Promise<Response> {
  return fetch(origin + path, {
    method,
    headers: {
      ...(type === null ? {} : { "content-type": type }),
      ...(cookie === "" ? {} : { cookie }),
      ...extra,
    },
    body,
  });
}

for (const command of ["start", "dev"] as const) {
  describe(`fast ${command}: CSRF tokens for form posts`, () => {
    const name = csrfCookieName(command);
    let server: Server;
    beforeAll(async () => {
      const dir = writeApp(
        `csrf-${command}`,
        CSRF_APP,
        `export default { studio: { path: "/tools" } };\n`,
      );
      if (command === "start") build(dir);
      server = await serve(dir, command);
    });
    afterAll(async () => {
      await server.stop();
    });

    it("issues the mode's cookie and the same token for the form, once per request", async () => {
      const issued = await issue(server.origin, name);
      expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(issued.cookie).toBe(`${name}=${issued.token}`);
      const secure = command === "start" ? "; Secure" : "";
      expect(issued.setCookie).toBe(
        `${name}=${issued.token}; Path=/; HttpOnly${secure}; SameSite=Lax`,
      );
      // Rendered twice in one request: one token.
      const html = await (
        await fetch(`${server.origin}/form`, { headers: { cookie: issued.cookie } })
      ).text();
      expect(withoutDevTags(html)).toContain(`<p id="again">${issued.token}</p>`);
      // A visitor who already has one keeps it.
      const again = await fetch(`${server.origin}/form`, { headers: { cookie: issued.cookie } });
      expect(again.headers.getSetCookie()).toEqual([]);
    });

    it("same origin with the token: accepted as a form, multipart, text/plain or a header", async () => {
      const issued = await issue(server.origin, name);
      const encoded = await submit(server.origin, `_csrf=${issued.token}&name=ada`, issued.cookie);
      expect(await encoded.json()).toEqual({ name: "ada" });
      const form = new FormData();
      form.set("_csrf", issued.token);
      form.set("name", "grace");
      const multipart = await submit(server.origin, form, issued.cookie, null);
      expect(await multipart.json()).toEqual({ name: "grace" });
      const text = await submit(
        server.origin,
        `name=lin\r\n_csrf=${issued.token}\r\n`,
        issued.cookie,
        "TEXT/PLAIN; charset=utf-8",
      );
      expect(await text.json()).toEqual({ text: `name=lin\r\n_csrf=${issued.token}\r\n` });
      const mixed = await submit(
        server.origin,
        `_csrf=${issued.token}&name=mixed`,
        issued.cookie,
        "Application/X-WWW-Form-Urlencoded; charset=UTF-8",
      );
      expect(await mixed.json()).toEqual({ name: "mixed" });
      // Script on the page with no form body sends the token in X-Fast-Csrf.
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        const sent = await submit(
          server.origin,
          undefined,
          issued.cookie,
          null,
          {
            "x-fast-csrf": issued.token,
          },
          method,
        );
        expect(sent.status).toBe(200);
      }
    });

    it("missing, wrong or another jar's token: 403 before the handler runs", async () => {
      const mark = server.output().split("SUBMIT RAN").length;
      const mine = await issue(server.origin, name);
      const theirs = await issue(server.origin, name);
      const refused = [
        await submit(server.origin, "name=x", mine.cookie),
        await submit(server.origin, `_csrf=${mine.token}&name=x`, ""),
        await submit(server.origin, "_csrf=guess&name=x", mine.cookie),
        await submit(server.origin, `_csrf=${theirs.token}&name=x`, mine.cookie),
        await submit(server.origin, "name=x", mine.cookie, "text/plain"),
        await submit(server.origin, "name=x", mine.cookie, "multipart/form-data; boundary=b"),
        await submit(server.origin, "name=x", mine.cookie, "Text/Plain;Charset=UTF-8"),
      ];
      for (const response of refused) expect(response.status).toBe(403);
      // An attacker's page: cross-site, with the victim's cookie but not the token.
      const crossSite = await submit(server.origin, "_csrf=&name=x", mine.cookie, undefined, {
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      });
      expect(crossSite.status).toBe(403);
      await Bun.sleep(50);
      expect(server.output().split("SUBMIT RAN").length).toBe(mark);
    });

    it("no Content-Type: an untyped Blob and a bodyless POST are refused; PUT, PATCH and DELETE only with a body", async () => {
      const mark = server.output().split("SUBMIT RAN").length;
      const mine = await issue(server.origin, name);
      const untyped = await submit(server.origin, new Blob(['{"amount":1}']), mine.cookie, null, {
        "sec-fetch-site": "cross-site",
      });
      expect(untyped.status).toBe(403);
      const empty = await submit(server.origin, undefined, mine.cookie, null);
      expect(empty.status).toBe(403);
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        expect(
          (await submit(server.origin, "name=x", mine.cookie, undefined, {}, method)).status,
        ).toBe(403);
        expect(
          (await submit(server.origin, new Blob(["x"]), mine.cookie, null, {}, method)).status,
        ).toBe(403);
      }
      await Bun.sleep(50);
      expect(server.output().split("SUBMIT RAN").length).toBe(mark);
      // Bodyless, they forge nothing and need no token (decision 1b).
      for (const method of ["PUT", "PATCH", "DELETE"]) {
        const bodyless = await submit(server.origin, undefined, "", null, {}, method);
        expect(bodyless.status).toBe(200);
      }
    });

    it("a token-less unsafe request to a route without that method is a 405, as before", async () => {
      const refused = await submit(server.origin, "x=1", "", undefined, {}, "PUT", "/api/json");
      expect(refused.status).toBe(405);
      expect(refused.headers.get("allow")).toBe("POST");
    });

    it("bound to a database session's id; a cookie-adapter session is not bound", async () => {
      const issued = await issue(server.origin, name, DB_SESSION);
      expect(issued.token).toContain(".");
      const both = `${DB_SESSION}; ${issued.cookie}`;
      expect((await submit(server.origin, `_csrf=${issued.token}`, both)).status).toBe(200);
      // The same token under another session, or with the session gone: refused.
      const other = `${OTHER_DB_SESSION}; ${issued.cookie}`;
      expect((await submit(server.origin, `_csrf=${issued.token}`, other)).status).toBe(403);
      expect((await submit(server.origin, `_csrf=${issued.token}`, issued.cookie)).status).toBe(
        403,
      );
      // A page rendered for the new session issues a token bound to it.
      const fresh = await issue(server.origin, name, other);
      expect(fresh.token).not.toBe(issued.token);
      // A signed-cookie session changes value as it is rewritten, so its token is unbound.
      const jwt = "fast_session=eyJhbGciOiJIUzI1NiJ9.eyJ1IjoxfQ.c2ln";
      const unbound = await issue(server.origin, name, jwt);
      expect(unbound.token).not.toContain(".");
      const rewritten = `fast_session=eyJhbGciOiJIUzI1NiJ9.eyJ1IjoyfQ.b3RoZXI; ${unbound.cookie}`;
      expect((await submit(server.origin, `_csrf=${unbound.token}`, rewritten)).status).toBe(200);
    });

    it("a route with export const csrf = false takes a post without a token", async () => {
      const hook = await submit(
        server.origin,
        "event=paid",
        "",
        undefined,
        {},
        "POST",
        "/api/hook",
      );
      expect(await hook.json()).toEqual({ hook: "paid" });
    });

    it("JSON keeps today's defence: no token needed", async () => {
      expect(await (await postJson(server.origin, "/api/json", { a: 1 })).json()).toEqual({
        got: { a: 1 },
      });
    });

    if (command === "start") {
      it("Studio's path is exempt only while Studio is on: fast start checks it", async () => {
        const saved = await submit(server.origin, "x=1", "", undefined, {}, "POST", "/tools/save");
        expect(saved.status).toBe(403);
      });
    }
  });
}

describe("security.csrf: false", () => {
  it("fast start takes a form post without a token", async () => {
    const dir = writeApp("csrf-off", CSRF_APP, `export default { security: { csrf: false } };\n`);
    build(dir);
    const server = await serve(dir, "start");
    try {
      expect(await (await submit(server.origin, "name=ada", "")).json()).toEqual({ name: "ada" });
    } finally {
      await server.stop();
    }
  }, 60_000);

  it("is a boolean, refused otherwise and a type error", () => {
    expect(validateFastConfig({ security: { csrf: false } }, root)).toBeDefined();
    expect(messageOf({ security: { csrf: "off" } })).toBe(
      'fast.config.ts: security.csrf must be true or false, not "off".',
    );
    const dir = fixtureDir("csrf-types");
    writeFixture(dir, {
      "routes/config.ts":
        `import { defineConfig } from "@fast/core/config";\n` +
        `import { CSRF_FIELD, csrfToken } from "@fast/core/server";\n` +
        `export const off = defineConfig({ security: { csrf: false } });\n` +
        `export const field: "_csrf" = CSRF_FIELD;\n` +
        `export const token: string = csrfToken();\n` +
        `export const text = defineConfig({ security: { csrf: "off" } });\n` +
        `import type { Route } from "@fast/core";\n` +
        `export const routeOff: Route["csrf"] = false;\n` +
        `export const routeOn: Route["csrf"] = true;\n`,
    });
    try {
      const { exitCode, output } = typecheck(dir);
      expect(exitCode).not.toBe(0);
      const lines = [...output.matchAll(/config\.ts\((\d+),\d+\): error/g)].map((m) =>
        Number(m[1]),
      );
      expect([...new Set(lines)]).toEqual([6, 9]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("server.trustProxy", () => {
  it("validates proxy settings before serving", () => {
    expect(messageOf({ server: { trustProxy: ["invalid"] } })).toContain("trustProxy");
  });
  for (const command of ["dev", "start"] as const) {
    for (const trusted of [false, true]) {
      it(`fast ${command} reads ${trusted ? "forwarded" : "direct"} request details`, async () => {
        const dir = writeApp(
          "peer-" + command + String(trusted),
          {
            ...CSRF_APP,
            "routes/api/peer.ts": `import { Fast } from "@fast/core/server";
 export function GET({ip,protocol}) {
 Fast.server.cookies.set("visitor","one");
 return {ip, protocol, serverIp:Fast.server.ip, serverProtocol: Fast.server.protocol};
 }`,
            "routes/visitor.tsx": `export const renderMode="isr";
 export const revalidate=60;
 export function loader({ip,protocol}) {return {peer:protocol+"@"+ip};}
 export default function Visitor({data}){return <p>{data.peer}</p>;}`,
            "routes/seen/_middleware.ts": `export default function read(ctx){return Response.json({ip:ctx.ip,protocol:ctx.protocol});}`,
            "routes/seen/index.tsx": `export default function Home(){return <p>seen</p>;}`,
          },
          trusted
            ? 'export default { server: { trustProxy: ["loopback","10.0.0.0/8"] } };'
            : undefined,
        );
        if (command === "start") build(dir);
        const app = await serve(dir, command);
        try {
          const base = app.origin.replace("localhost", "127.0.0.1");
          const headers = {
            "x-forwarded-for": "192.0.2.21, 10.0.0.2",
            "x-forwarded-proto": "https",
          };
          const ip = trusted ? "192.0.2.21" : "127.0.0.1";
          const protocol = trusted ? "https" : "http";
          const response = await fetch(base + "/api/peer", { headers });
          expect(await response.json()).toEqual({
            ip,
            protocol,
            serverIp: ip,
            serverProtocol: protocol,
          });
          const secure = trusted || command === "start";
          expect(response.headers.get("set-cookie")?.includes("Secure")).toBe(secure);
          expect(await (await fetch(base + "/seen", { headers })).json()).toEqual({ ip, protocol });
          const form = await fetch(base + "/form", { headers });
          expect(form.headers.get("set-cookie")).toContain(
            secure ? "__Host-fast-csrf=" : "fast-csrf=",
          );
          await form.text();
          expect(await (await fetch(base + "/visitor", { headers })).text()).toContain(
            protocol + "@" + ip,
          );
          expect(await (await fetch(base + "/visitor")).text()).toContain("http@127.0.0.1");
          const direct = await fetch(base + "/api/peer");
          expect(await direct.json()).toEqual({
            ip: "127.0.0.1",
            protocol: "http",
            serverIp: "127.0.0.1",
            serverProtocol: "http",
          });
        } finally {
          await app.stop();
        }
      }, 30000);
    }
  }
});

describe("rateLimit at the HTTP boundary", () => {
  for (const command of ["dev", "start"] as const) {
    for (const trusted of [false, true]) {
      it(`fast ${command} uses ${trusted ? "trusted proxy" : "socket"} identity and accepts a later retry`, async () => {
        const dir = writeApp(
          "quota-" + command + String(trusted),
          {
            "routes/index.tsx": APP["routes/index.tsx"] ?? "",
            "routes/api/_middleware.ts": `import {rateLimit} from "@fast/core/server";export default rateLimit({window:"1s",max:1});`,
            "routes/api/data.ts": `export function GET(){return Response.json({ok:true},{headers:{"X-App":"kept"}})}`,
          },
          trusted ? 'export default { server:{trustProxy:"loopback"} };' : undefined,
        );
        if (command === "start") build(dir);
        const server = await serve(dir, command);
        try {
          const read = (ip: string) =>
            fetch(server.origin + "/api/data", { headers: { "X-Forwarded-For": ip } });
          const first = await read("192.0.2.1");
          expect(first.status).toBe(200);
          expect(first.headers.get("RateLimit-Policy")).toBe('"default";q=1;w=1');
          expect(first.headers.get("RateLimit")).toBe('"default";r=0');
          expect(first.headers.get("X-App")).toBe("kept");
          expect(await first.json()).toEqual({ ok: true });
          const other = await read("192.0.2.2");
          expect(other.status).toBe(trusted ? 200 : 429);
          await other.text();
          const denied = await read("192.0.2.1");
          expect(denied.status).toBe(429);
          expect(denied.headers.get("content-type")).toContain("application/problem+json");
          const retry = Number(denied.headers.get("retry-after"));
          expect([1, 2]).toContain(retry);
          expect(denied.headers.get("ratelimit")).toBe('"default";r=0;t=' + retry);
          expect(await denied.json()).toMatchObject({
            status: 429,
            requestId: denied.headers.get("x-request-id"),
          });
          const home = await fetch(server.origin);
          expect(home.headers.has("ratelimit")).toBe(false);
          await home.text();
          await Bun.sleep(retry * 1000 + 25);
          const later = await read("192.0.2.1");
          expect(later.status).toBe(200);
          await later.text();
        } finally {
          await server.stop();
        }
      }, 30000);
    }
  }
  for (const redis of [false, true]) {
    it.skipIf(redis && !process.env.REDIS_TEST_URL)(
      `fast start enforces concurrent ${redis ? "Redis" : "memory"} limits`,
      async () => {
        const dir = writeApp("burst-" + String(redis), {
          "routes/index.tsx": APP["routes/index.tsx"] ?? "",
          "routes/api/_middleware.ts":
            (redis ? 'import { RedisAdapter } from "@fast/cache";' : "") +
            `import {rateLimit} from "@fast/core/server";export default rateLimit({max:4,window:"1m",${redis ? 'namespace:"' + crypto.randomUUID() + '",store:new RedisAdapter({url:process.env.REDIS_TEST_URL})' : ""}});`,
          "routes/api/data.ts": `export function GET(){return {ok:true}}`,
          "routes/offline/_middleware.ts": `import {rateLimit} from "@fast/core/server";export default rateLimit({max:1,window:"1m",namespace:"offline",store:{rateLimitStore(){return {async consume(){throw new Error("unavailable backend")}}}}});`,
          "routes/offline/data.ts": `export function GET(){return {ok:true}}`,
        });
        if (redis)
          symlinkSync(join(REPO, "packages", "cache"), join(dir, "node_modules", "@fast", "cache"));
        build(dir);
        const server = await serve(dir, "start");
        try {
          const results = await Promise.all(
            Array.from({ length: 24 }, async () => {
              const response = await fetch(server.origin + "/api/data");
              await response.text();
              return response.status;
            }),
          );
          expect(results.filter((code) => code === 200)).toHaveLength(4);
          expect(results.filter((code) => code === 429)).toHaveLength(20);
          const unavailable = await fetch(server.origin + "/offline/data");
          expect(unavailable.status).toBe(503);
          expect(await unavailable.text()).not.toContain("unavailable backend");
        } finally {
          await server.stop();
        }
      },
      30000,
    );
  }
});

it("fast start refuses an invalid rateLimit policy before listening", async () => {
  const dir = writeApp("quota-invalid", {
    "routes/index.tsx": APP["routes/index.tsx"] ?? "",
    "routes/_middleware.ts": `import {rateLimit} from "@fast/core/server";export default rateLimit({max:0,window:"1m"});`,
  });
  build(dir);
  const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
    cwd: dir,
    env: { ...process.env, NODE_ENV: "production" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), 10000);
  try {
    const [code, out, err] = await Promise.all([
      proc.exited,
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]);
    expect(code).toBe(1);
    expect(out).not.toContain("Server active");
    expect(err).toContain("Invalid rateLimit max");
  } finally {
    clearTimeout(timer);
  }
}, 20000);
