import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { rpcId } from "../../core/src/rpc/marker";
import { isInvalidConfig, validateFastConfig } from "../src/config";
import { CSP_REPORT_PATH } from "../src/csp-violations";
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
  if (config !== undefined) write("fast.config.ts", config);
  return dir;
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
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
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
      const streamed = await fetch(`${server.origin}/api/echo`, { method: "POST", body: stream });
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
        `export default { security: { bodyLimit: false } };\n`,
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
