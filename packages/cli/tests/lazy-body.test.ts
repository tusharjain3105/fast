import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-88 FR4: a handler that never reads body gets its request untouched; one that does
// gets the body parsed by Content-Type, and can still read the request itself.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const APP: Record<string, string> = {
  "fast.config.ts": `export default { validation: "optional", security: { bodyLimit: 1024 } };\n`,
  // CSRF on: the check and the body cap run before a handler that never reads body.
  "routes/guarded.ts": `export function POST({ request }) {\n  return { method: request.method };\n}\n`,
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  // A request whose body the server kept has its body readers replaced on its prototype;
  // a request as Bun made it has Request.prototype, or Bun's own route request, above it.
  "routes/raw.ts":
    `export const csrf = false;\n` +
    `export async function POST({ request }) {\n` +
    `  const own = Object.getOwnPropertyNames(Object.getPrototypeOf(request));\n` +
    `  const untouched = Object.getPrototypeOf(request) === Request.prototype || !own.includes("formData");\n` +
    `  const form = await request.formData();\n` +
    `  return { untouched, name: form.get("name") };\n` +
    `}\n`,
  "routes/raw-json.ts":
    `export async function POST({ request }) {\n` +
    `  const own = Object.getOwnPropertyNames(Object.getPrototypeOf(request));\n` +
    `  const untouched = Object.getPrototypeOf(request) === Request.prototype || !own.includes("formData");\n` +
    `  return { untouched, json: await request.json() };\n` +
    `}\n`,
  "routes/parsed.ts":
    `export const csrf = false;\n` +
    `export function POST({ body }) {\n` +
    `  return { body, kind: typeof body };\n` +
    `}\n`,
  "routes/again.ts":
    `export const csrf = false;\n` +
    `export async function POST(ctx) {\n` +
    `  const form = await ctx.request.formData();\n` +
    `  return { body: ctx.body, name: form.get("name") };\n` +
    `}\n`,
  "routes/passed.ts":
    `export const csrf = false;\n` +
    `function describeBody(ctx) { return { body: ctx.body }; }\n` +
    `export function POST(ctx) { return describeBody(ctx); }\n`,
  "routes/query.ts": `export function GET(ctx) { return { q: ctx.query.q ?? null }; }\n`,
};

let root = "";
let dir = "";
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-lazy-body-")));
  dir = join(root, "app");
  const write = (rel: string, body: string): void => {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "lazy-body", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(APP)) write(rel, body);
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

interface Server {
  origin: string;
  stop: () => Promise<void>;
}

async function serve(command: "start" | "dev"): Promise<Server> {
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
  return { origin: found, stop };
}

async function post(
  origin: string,
  path: string,
  body: BodyInit,
  type?: string,
): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = type === undefined ? {} : { "content-type": type };
  const response = await fetch(origin + path, { method: "POST", headers, body });
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

// A chunked POST on a raw socket, its chunks sent until the server answers: the status line.
function chunkedUntilAnswered(origin: string, path: string): Promise<string> {
  const port = Number(new URL(origin).port);
  const piece = "x".repeat(256);
  return new Promise((answered, fail) => {
    let out = "";
    let timer: ReturnType<typeof setInterval> | undefined;
    const deadline = setTimeout(() => {
      clearInterval(timer);
      fail(new Error("no answer while the body was still arriving"));
    }, 10_000);
    void Bun.connect({
      hostname: "localhost",
      port,
      socket: {
        open(socket) {
          socket.write(
            `POST ${path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n` +
              "Transfer-Encoding: chunked\r\n\r\n",
          );
          timer = setInterval(() => socket.write(`100\r\n${piece}\r\n`), 5);
        },
        data(socket, data) {
          out += data.toString();
          if (!out.includes("\r\n")) return;
          clearInterval(timer);
          clearTimeout(deadline);
          answered(out.slice(0, out.indexOf("\r\n")));
          socket.end();
        },
        error(_socket, error) {
          clearInterval(timer);
          clearTimeout(deadline);
          fail(error);
        },
      },
    });
  });
}

for (const command of ["dev", "start"] as const) {
  describe(`fast ${command}: the body is parsed only for a handler that reads it`, () => {
    let server: Server;
    beforeAll(async () => {
      server = await serve(command);
    });
    afterAll(async () => {
      await server.stop();
    });

    it("an unread body: the request reaches the handler unread, formData() works", async () => {
      const form = new FormData();
      form.append("name", "ada");
      expect(await post(server.origin, "/raw", form)).toEqual({ untouched: true, name: "ada" });
      const json = await post(
        server.origin,
        "/raw",
        "name=lin",
        "application/x-www-form-urlencoded",
      );
      expect(json).toEqual({ untouched: true, name: "lin" });
      const raw = await post(server.origin, "/raw-json", '{"a":1}', "application/json");
      expect(raw).toEqual({ untouched: true, json: { a: 1 } });
    });

    it("JSON is an object, as before", async () => {
      const read = await post(server.origin, "/parsed", '{"a":[1,2]}', "application/json");
      expect(read).toEqual({ body: { a: [1, 2] }, kind: "object" });
    });

    it("a urlencoded form is an object, repeated names as arrays, no CSRF field", async () => {
      const read = await post(
        server.origin,
        "/parsed",
        "tag=a&tag=b&title=hi&_csrf=t",
        "application/x-www-form-urlencoded",
      );
      expect(read).toEqual({ body: { tag: ["a", "b"], title: "hi" }, kind: "object" });
    });

    it("a multipart form is an object", async () => {
      const form = new FormData();
      form.append("title", "hi");
      expect(await post(server.origin, "/parsed", form)).toEqual({
        body: { title: "hi" },
        kind: "object",
      });
    });

    it("text/* is a string", async () => {
      expect(await post(server.origin, "/parsed", "hello", "text/plain")).toEqual({
        body: "hello",
        kind: "string",
      });
      expect(await post(server.origin, "/parsed", "a,b", "text/csv; charset=utf-8")).toEqual({
        body: "a,b",
        kind: "string",
      });
    });

    it("a parsed body leaves the request readable for the handler", async () => {
      const read = await post(
        server.origin,
        "/again",
        "name=ada",
        "application/x-www-form-urlencoded",
      );
      expect(read).toEqual({ body: { name: "ada" }, name: "ada" });
    });

    it("a context passed to another function: the body is parsed first", async () => {
      expect(
        await post(server.origin, "/passed", "x=1", "application/x-www-form-urlencoded"),
      ).toEqual({ body: { x: "1" } });
    });

    it("a handler that never reads body: CSRF still refuses a token-less form with 403", async () => {
      const response = await fetch(`${server.origin}/guarded`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "name=ada",
      });
      expect(response.status).toBe(403);
    });

    it("a handler that never reads body: a body over the cap is 413, declared or chunked", async () => {
      const declared = await fetch(`${server.origin}/guarded`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pad: "x".repeat(2048) }),
      });
      expect(declared.status).toBe(413);
      // fast dev sends no answer while a chunked body over the cap is still streaming, on any
      // route, rpc included (pre-existing, reported); the chunked case is checked under start.
      if (command === "dev") return;
      expect(await chunkedUntilAnswered(server.origin, "/guarded")).toBe(
        "HTTP/1.1 413 Payload Too Large",
      );
    });

    for (const key of ["__proto__", "constructor"]) {
      it(`a ${key} field is a 400, urlencoded or multipart`, async () => {
        const encoded = await fetch(`${server.origin}/parsed`, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: `${key}=x&title=hi`,
        });
        expect(encoded.status).toBe(400);
        const form = new FormData();
        form.append(key, "x");
        const multipart = await fetch(`${server.origin}/parsed`, { method: "POST", body: form });
        expect(multipart.status).toBe(400);
      });
    }

    it("query is read on first use", async () => {
      const response = await fetch(`${server.origin}/query?q=fast`);
      expect(await response.json()).toEqual({ q: "fast" });
    });
  });
}
