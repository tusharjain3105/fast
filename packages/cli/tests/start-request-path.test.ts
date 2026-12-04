import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { CLIENT_ENTRY_URL } from "./helpers/client-build";

// PRD-153: what `fast start` answers on the paths its speed fixes touch, pinned on the wire
// before and after them. Each route below is one of the server bench's, or the security
// behaviour around it: the headers, a fresh nonce per page, the request boundary,
// validation, cookies and a middleware chain like the batteries app's.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const CORE_MODULES = join(REPO, "packages", "core", "node_modules");

const BARE: Record<string, string> = {
  "routes/plaintext.ts": `export function GET() { return new Response("Hello, World!", { headers: { "content-type": "text/plain" } }); }\n`,
  // Not provably constant, so it is answered per request as the bench's json route is.
  "routes/json.ts": `export function GET() { return { message: "Hello, World!", on: Date.now() > 0 }; }\n`,
  "routes/big.ts": `export function GET() { return { items: Array.from({ length: 200 }, (_, i) => ({ id: i, name: "item " + i })), on: Date.now() > 0 }; }\n`,
  "routes/users/[id].ts": `export function GET({ params }) { params.id += "!"; return { id: params.id }; }\n`,
  "routes/users/[id]/posts/[post].ts": `export function GET({ params }) { return params; }\n`,
  // A pattern handler reading its URL and query, and two patterns one path can match.
  "routes/q/[id].ts": `export function GET({ params, query, url }) { return { id: params.id, query, path: url.pathname }; }\n`,
  "routes/shop/[item].ts": `export function GET({ params }) { return { item: params.item }; }\n`,
  "routes/shop/[...rest].ts": `export function GET({ params }) { return { rest: params.rest }; }\n`,
  // Static segments the URL parser percent-encodes: a raw request never matches them.
  "routes/a^b/[id].ts": `export function GET({ params }) { return { caret: params.id }; }\n`,
  "routes/{c}/[id].ts": `export function GET({ params }) { return { brace: params.id }; }\n`,
  "routes/echo.ts": `export function POST({ body }) { return body ?? { none: true }; }\n`,
  // Every unsafe method on one handler, and a pattern handler taking a body.
  "routes/item.ts":
    `export function PUT({ body }) { return { put: body ?? null }; }\n` +
    `export function PATCH({ body }) { return { patch: body ?? null }; }\n` +
    `export function DELETE({ body }) { return { deleted: body ?? null }; }\n`,
  "routes/notes/[id].ts": `export function POST({ params, body }) { return { id: params.id, body: body ?? null }; }\n`,
  "routes/reread.ts":
    `export async function POST({ request, body }) {\n` +
    `  const before = request.bodyUsed;\n` +
    `  const text = await request.text();\n` +
    `  return { body: body ?? null, text, before, after: request.bodyUsed };\n` +
    `}\n`,
  "routes/checked.ts":
    `import { route } from "@fast/core/server";\n` +
    `import { z } from "zod";\n` +
    `export const POST = route({ body: z.object({ title: z.string().min(1) }) }, ({ body }) => ({ title: body.title }));\n`,
  "routes/form.ts": `export async function POST({ request }) { return Object.fromEntries(await request.formData()); }\n`,
  // Declared: these pages pin the ssr request path, and a pure page is static by default.
  "routes/ssr.tsx":
    `import { state } from "@fast/core";\n` +
    `export const renderMode = "ssr";\n` +
    `export default function Ssr() { const n = state(1); return <main><h1>Items</h1><button onClick={() => n.value++}>{n.value}</button></main>; }\n`,
  // A JSX <script src> on this origin gets Fast's mark as it renders.
  "routes/scripted.tsx": `export const renderMode = "ssr";\nexport default function Scripted() { return <main><script src="/app.js"></script></main>; }\n`,
  // A handler and a page that write a cookie or issue the CSRF token: the visitor's own.
  "routes/cookie.ts":
    `import { Fast } from "@fast/core/server";\n` +
    `export function GET() { Fast.server?.cookies.set("seen", "1"); return { items: Array.from({ length: 200 }, (_, i) => i), on: Date.now() > 0 }; }\n`,
  "routes/token.tsx":
    `import { csrfToken } from "@fast/core/server";\n` +
    `export default function Token() { return <main><input name="_csrf" value={csrfToken()} /><p>{"x".repeat(2000)}</p></main>; }\n`,
  "routes/fresh.tsx":
    `export const renderMode = "isr";\n` +
    `export const revalidate = 60;\n` +
    `export default function Fresh() { return <main><p>fresh</p></main>; }\n`,
  "routes/partial.tsx":
    `import { Dynamic } from "@fast/core";\n` +
    `export const renderMode = "ppr";\n` +
    `export default function Partial() { return <main><Dynamic fallback={<i>wait</i>}><b>hole</b></Dynamic></main>; }\n`,
  // Script marks in the page's own content, not only the shell's. An app's inline <style> is
  // never marked (ssr/inline-sources.ts), so the content carries none.
  "routes/marked.tsx": `export const renderMode = "ssr";\nexport default function Marked() { return <main><p>x</p><script src="/one.js"></script><section><script src="/two.js"></script></section></main>; }\n`,
  "routes/items/[id].tsx": `export default function Item({ params }) { return <main><p id="item">{params.id}</p></main>; }\n`,
};

// As the batteries bench app: a root middleware reading a session cookie into Fast.server,
// writing a cookie on demand and a header on every response.
const MIDDLEWARE: Record<string, string> = {
  "routes/_middleware.ts":
    `export default async function session(ctx, next) {\n` +
    `  ctx.user = ctx.cookies.get("sid") === "good" ? { id: "u1", name: "Ada" } : null;\n` +
    `  if (new URL(ctx.request.url).searchParams.has("login")) ctx.cookies.set("sid", "good");\n` +
    `  const response = await next();\n` +
    `  response.headers.set("x-request-id", "fixed");\n` +
    `  return response;\n` +
    `}\n`,
  "routes/me.ts":
    `import { error, Fast } from "@fast/core/server";\n` +
    `export function GET() { const user = Fast.server?.user; if (user == null) throw error(401, "Unauthorized"); return user; }\n`,
};

// Pages under middleware (PRD-153 task 3): a nested middleware that looks at, copies or edits
// the page's response, and pages that read the session, mark content or throw.
const PAGE_MIDDLEWARE: Record<string, string> = {
  "routes/mw/_middleware.ts":
    `export default async function inspect(ctx, next) {\n` +
    `  const q = new URL(ctx.request.url).searchParams;\n` +
    `  if (q.has("stop")) return new Response("stopped", { status: 418, headers: { "content-type": "text/plain" } });\n` +
    `  const response = await next();\n` +
    `  const saw = ["content-security-policy", "x-content-type-options", "cache-control"].filter((n) => response.headers.has(n)).join(",") || "none";\n` +
    `  if (q.has("copy")) { const copy = new Response(response.body, response); copy.headers.set("x-saw", saw); return copy; }\n` +
    `  if (q.has("own-csp")) response.headers.set("content-security-policy", "default-src 'none'");\n` +
    `  if (q.has("drop")) response.headers.delete("x-content-type-options");\n` +
    `  response.headers.set("x-saw", saw);\n` +
    `  return response;\n` +
    `}\n`,
  "routes/mw/page.tsx":
    `import { Fast } from "@fast/core/server";\n` +
    `export default function Page() { return <main><p id="who">{Fast.server?.user?.name ?? "anon"}</p><script src="/one.js"></script></main>; }\n`,
  "routes/mw/plain.tsx": `export default function Plain() { return <main><p>plain</p></main>; }\n`,
  "routes/mw/big.tsx": `export default function Big() { return <main><p>{"x".repeat(4000)}</p></main>; }\n`,
  "routes/mw/boom.tsx": `export default function Boom() { throw new Error("boom"); }\n`,
};

// As the bare bench app: a socket route elsewhere, so `fast start` has sockets to upgrade.
const SOCKET: Record<string, string> = {
  "routes/live.ts":
    `import { defineSocket } from "@fast/core";\n` +
    `export const socket = defineSocket({ message(ws, message) { ws.send(message); } });\n`,
};

const OPTIONAL = `export default { validation: "optional" };\n`;
const NO_CSP = `export default { validation: "optional", security: { csp: false } };\n`;

const COMMON: Record<string, string> = {
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-content-type-options": "nosniff",
};

const POLICY =
  "default-src 'self'; script-src 'nonce-N' 'strict-dynamic' 'self' https:; " +
  "style-src 'self' 'nonce-N'; style-src-attr 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'self'; " +
  "form-action 'self'; frame-ancestors 'none'; object-src 'none'";

let root = "";
const apps: Record<"bare" | "batteries" | "sockets" | "nocsp" | "nocspMiddleware", string> = {
  bare: "",
  batteries: "",
  sockets: "",
  nocsp: "",
  nocspMiddleware: "",
};

function writeApp(name: string, files: Record<string, string>, config: string): string {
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
  symlinkSync(realpathSync(join(CORE_MODULES, "zod")), join(dir, "node_modules", "zod"));
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(files)) write(rel, body);
  write("fast.config.ts", config);
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
  return dir;
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-request-path-")));
  apps.bare = writeApp("bare", BARE, OPTIONAL);
  apps.batteries = writeApp("batteries", { ...BARE, ...MIDDLEWARE, ...PAGE_MIDDLEWARE }, OPTIONAL);
  apps.sockets = writeApp("sockets", { ...BARE, ...SOCKET }, OPTIONAL);
  apps.nocsp = writeApp("nocsp", BARE, NO_CSP);
  apps.nocspMiddleware = writeApp(
    "nocsp-middleware",
    { ...BARE, ...MIDDLEWARE, ...PAGE_MIDDLEWARE },
    NO_CSP,
  );
});
afterAll(() => {
  if (root !== "") rmSync(root, { recursive: true, force: true });
});

interface Server {
  port: number;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(dir: string): Promise<Server> {
  // As a deploy runs it: bun test's NODE_ENV=test would keep fast start out of production.
  const env = { ...process.env };
  delete env.NODE_ENV;
  const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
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
    found = /Server active at http:\/\/localhost:(\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast start did not come up:\n${out}`);
  }
  return { port: Number(found), output: () => out, stop };
}

interface Wire {
  status: number;
  /** Lower-cased names, Date left out: it is the clock's, not the server's. */
  headers: Record<string, string>;
  body: string;
}

/**
 * One request as k6 sends it, over a raw socket: no Accept-Encoding or other header a fetch
 * client would add, and the body exactly as the server wrote it.
 */
async function raw(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<Wire> {
  const host = "Host" in headers ? [] : ["Host: localhost"];
  const lines = [`${method} ${path} HTTP/1.1`, ...host, "Connection: close"];
  for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
  // A chunked body is framed by the caller and carries no length.
  if (body !== undefined && !("Transfer-Encoding" in headers))
    lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
  const request = `${lines.join("\r\n")}\r\n\r\n${body ?? ""}`;
  const bytes = Buffer.from(request, "latin1");
  let sent = 0;
  const chunks: Uint8Array[] = [];
  await new Promise<void>((done, fail) => {
    Bun.connect({
      hostname: "127.0.0.1",
      port,
      socket: {
        // A large body is written in pieces: write() takes what the socket buffer holds.
        open(socket) {
          sent += socket.write(bytes.subarray(sent));
        },
        drain(socket) {
          if (sent < bytes.length) sent += socket.write(bytes.subarray(sent));
        },
        data(_socket, data) {
          chunks.push(new Uint8Array(data));
        },
        close() {
          done();
        },
        error(_socket, error) {
          fail(error);
        },
      },
    }).catch(fail);
  });
  const text = Buffer.concat(chunks).toString("latin1");
  const split = text.indexOf("\r\n\r\n");
  const [statusLine = "", ...headerLines] = text.slice(0, split).split("\r\n");
  const parsed: Record<string, string> = {};
  for (const line of headerLines) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).toLowerCase();
    if (Object.is(name, "date")) continue;
    const value = line.slice(colon + 1).trim();
    parsed[name] = name in parsed ? `${parsed[name]}, ${value}` : value;
  }
  return {
    status: Number(statusLine.split(" ")[1]),
    headers: parsed,
    body: text.slice(split + 4),
  };
}

function json(
  type: string,
  length: number,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    "content-type": type,
    ...COMMON,
    vary: "Accept-Encoding",
    "content-length": String(length),
    ...extra,
  };
}

// The placeholder Fast marks its inline blocks with; sealing never lets one out.
const SLOT = /fast-[A-Za-z0-9_-]{24}/;

function nonceOf(policy: string | undefined): string {
  return /'nonce-([^']+)'/.exec(policy ?? "")?.[1] ?? "";
}

// ---------------------------------------------------------------------------
// Task 2 and 3: the bench routes and the security around them, with and without middleware
// ---------------------------------------------------------------------------

for (const kind of ["bare", "batteries", "sockets"] as const) {
  describe(`fast start (${kind}): the request path, pinned on the wire`, () => {
    let server: Server;
    // The batteries middleware adds one header to every response it covers.
    const added: Record<string, string> = kind === "batteries" ? { "x-request-id": "fixed" } : {};
    beforeAll(async () => {
      server = await serve(apps[kind]);
    });
    afterAll(async () => {
      await server.stop();
    });

    it("GET /plaintext: the handler's response with the security headers, no Vary", async () => {
      const res = await raw(server.port, "GET", "/plaintext");
      expect(res.status).toBe(200);
      expect(res.body).toBe("Hello, World!");
      // With no middleware the handler is constant: Bun serves it from memory with an ETag.
      const etag: Record<string, string> =
        kind === "batteries" ? {} : { etag: res.headers.etag ?? "missing" };
      expect(res.headers).toEqual({
        "content-type": "text/plain",
        ...COMMON,
        "content-length": "13",
        ...etag,
        ...added,
      });
    });

    it("GET /json: the JSON body, its type, the security headers and Vary", async () => {
      const res = await raw(server.port, "GET", "/json");
      expect(res.status).toBe(200);
      expect(res.body).toBe('{"message":"Hello, World!","on":true}');
      expect(res.headers).toEqual(json("application/json", res.body.length, added));
    });

    it("HEAD /json: the GET's headers, no body", async () => {
      const res = await raw(server.port, "HEAD", "/json");
      expect(res.status).toBe(200);
      expect(res.body).toBe("");
      expect(res.headers).toEqual(json("application/json", 37, added));
    });

    it("GET /users/:id: params decoded and fresh per request", async () => {
      const first = await raw(server.port, "GET", "/users/a%20b");
      expect(first.body).toBe('{"id":"a b!"}');
      expect(first.headers).toEqual(json("application/json", first.body.length, added));
      // The handler appended to its params: the next request starts from the URL again.
      expect((await raw(server.port, "GET", "/users/a%20b")).body).toBe('{"id":"a b!"}');
      expect((await raw(server.port, "GET", "/users/7")).body).toBe('{"id":"7!"}');
      expect((await raw(server.port, "GET", "/users/7/posts/x%2Fy")).body).toBe(
        '{"id":"7","post":"x/y"}',
      );
    });

    it("HEAD /users/:id: the GET handler's headers, no body", async () => {
      const res = await raw(server.port, "HEAD", "/users/7");
      expect(res.status).toBe(200);
      expect(res.body).toBe("");
      expect(res.headers).toEqual(json("application/json", 11, added));
    });

    it("GET /q/:id: the handler's url and query are the request's", async () => {
      const res = await raw(server.port, "GET", "/q/7?a=1&b=x%20y");
      expect(res.body).toBe('{"id":"7","query":{"a":"1","b":"x y"},"path":"/q/7"}');
      expect(res.headers).toEqual(json("application/json", res.body.length, added));
      expect((await raw(server.port, "GET", "/q/7")).body).toBe(
        '{"id":"7","query":{},"path":"/q/7"}',
      );
    });

    it("GET /users/:id: paths the URL parser rewrites match as the parser reads them", async () => {
      const cases: [string, number, string | null][] = [
        ["/users/./7", 200, '{"id":"7!"}'],
        ["/users/7/.", 200, '{"id":"7!"}'],
        ["/users/%2e/7", 200, '{"id":"7!"}'],
        ["/users/x/..", 404, null],
        ["/users/%2E%2e", 404, null],
        ['/users/a"b', 200, '{"id":"a\\"b!"}'],
        ["/users/a{b}", 200, '{"id":"a{b}!"}'],
        ["/users/a|b", 200, '{"id":"a|b!"}'],
        ["/users/a\\b", 404, null],
        ["/users/7/", 200, '{"id":"7!"}'],
        ["/users/%41b", 200, '{"id":"Ab!"}'],
        ["/users/a;b=c", 200, '{"id":"a;b=c!"}'],
        ["/users/a@b:c", 200, '{"id":"a@b:c!"}'],
      ];
      for (const [path, status, body] of cases) {
        const res = await raw(server.port, "GET", path);
        expect([path, res.status]).toEqual([path, status]);
        if (body !== null) expect(res.body).toBe(body);
      }
      const odd = await raw(server.port, "GET", "/q/a%20b?z=1", { Host: "LocalHost:80" });
      expect(odd.body).toBe('{"id":"a b","query":{"z":"1"},"path":"/q/a%20b"}');
    });

    it("GET /users/:id: where Bun's own match decodes differently, Fast's answer stands", async () => {
      // Bun routes each of these to /users/:id with a param the URL parser and Fast's
      // matcher read otherwise: a dot segment, an escaped slash or percent, a fragment.
      const cases: [string, number, string | null][] = [
        ["/users/..", 404, null],
        ["/users/.", 404, null],
        ["/users/%2e%2e", 404, null],
        ["/users/a%2Fb", 200, '{"id":"a/b!"}'],
        ["/users/%25", 200, '{"id":"%!"}'],
        ["/users/%7e", 200, '{"id":"~!"}'],
        ["/users/a+b", 200, '{"id":"a+b!"}'],
        ["/users/a#b", 200, '{"id":"a!"}'],
        ["/users/A-z_0.9~", 200, '{"id":"A-z_0.9~!"}'],
      ];
      for (const [path, status, body] of cases) {
        const res = await raw(server.port, "GET", path);
        expect([path, res.status]).toEqual([path, status]);
        if (body !== null) expect([path, res.body]).toEqual([path, body]);
      }
    });

    it("a static segment the URL parser encodes (^, {}) is matched against the parsed path", async () => {
      // The parser reads /a^b/5 as /a%5Eb/5, which the pattern /a^b/:id does not match.
      for (const path of ["/a^b/5", "/{c}/5", "/a%5Eb/5", "/%7Bc%7D/5"]) {
        const res = await raw(server.port, "GET", path);
        expect([path, res.status]).toEqual([path, 404]);
      }
    });

    it("GET /users/:id: the Host decides the URL a handler reads, not the request target", async () => {
      const absolute = await raw(server.port, "GET", "http://elsewhere.test/q/7");
      expect(absolute.body).toBe('{"id":"7","query":{},"path":"/q/7"}');
      expect((await raw(server.port, "GET", "/users/7", { Host: "a_b" })).body).toBe('{"id":"7!"}');
      // A Host the URL parser refuses: the URL cannot be built, a 500 as before.
      const refused = await raw(server.port, "GET", "/users/7", { Host: "ex ample" });
      expect(refused.status).toBe(500);
    });

    it("GET /shop/*: of two patterns matching one path, the table's first answers", async () => {
      expect((await raw(server.port, "GET", "/shop/x")).body).toBe('{"item":"x"}');
      expect((await raw(server.port, "GET", "/shop/x/y")).body).toBe('{"rest":["x","y"]}');
    });

    it("an Upgrade header on a path with no socket is answered as a plain request", async () => {
      const upgrade = { Upgrade: "websocket" };
      const plain = await raw(server.port, "GET", "/json");
      for (const path of ["/json", "/users/7"]) {
        const res = await raw(server.port, "GET", path, upgrade);
        expect(res.status).toBe(200);
        expect(res.headers).toEqual(json("application/json", res.body.length, added));
      }
      expect((await raw(server.port, "GET", "/json", upgrade)).body).toBe(plain.body);
    });

    it("GET /users/:id: a path no route matches is a 404; a bad escape is not decoded", async () => {
      expect((await raw(server.port, "GET", "/users/7/8")).status).toBe(404);
      expect((await raw(server.port, "GET", "/users/%E0%A4%A")).status).toBe(404);
      expect((await raw(server.port, "GET", "/users//7")).status).toBe(404);
      expect((await raw(server.port, "POST", "/users/7")).status).toBe(405);
    });

    it("POST /echo: JSON parsed into ctx.body; malformed or not JSON is undefined", async () => {
      const type = { "content-type": "application/json" };
      const res = await raw(server.port, "POST", "/echo", type, '{"id":1,"tags":["a"]}');
      expect(res.status).toBe(200);
      expect(res.body).toBe('{"id":1,"tags":["a"]}');
      expect(res.headers).toEqual(json("application/json", res.body.length, added));
      expect((await raw(server.port, "POST", "/echo", type, '{"id":')).body).toBe('{"none":true}');
      const vendor = { "content-type": "application/vnd.api+json; charset=utf-8" };
      expect((await raw(server.port, "POST", "/echo", vendor, '{"v":2}')).body).toBe('{"v":2}');
      // text/plain is a CSRF-checked form type: refused before the handler runs.
      const plain = { "content-type": "text/plain" };
      expect((await raw(server.port, "POST", "/echo", plain, '{"id":1}')).status).toBe(403);
    });

    it("POST /echo: an empty or untyped body, and a text/* one", async () => {
      const type = { "content-type": "application/json" };
      const empty = await raw(server.port, "POST", "/echo", type, "");
      expect(empty.status).toBe(200);
      expect(empty.body).toBe('{"none":true}');
      expect(empty.headers).toEqual(json("application/json", empty.body.length, added));
      expect((await raw(server.port, "POST", "/echo", type)).body).toBe('{"none":true}');
      // An untyped post is checked for CSRF like a form.
      expect((await raw(server.port, "POST", "/echo", {}, '{"id":1}')).status).toBe(403);
      const csv = await raw(server.port, "POST", "/echo", { "content-type": "text/csv" }, "a,b");
      expect(csv.body).toBe('"a,b"');
      const binary = { "content-type": "application/octet-stream" };
      expect((await raw(server.port, "POST", "/echo", binary, "xyz")).body).toBe('{"none":true}');
    });

    it("PUT, PATCH and DELETE: JSON bodies parsed, a bodiless DELETE is answered", async () => {
      const type = { "content-type": "application/json" };
      const put = await raw(server.port, "PUT", "/item", type, '{"a":1}');
      expect(put.body).toBe('{"put":{"a":1}}');
      expect(put.headers).toEqual(json("application/json", put.body.length, added));
      expect((await raw(server.port, "PATCH", "/item", type, '{"b":2}')).body).toBe(
        '{"patch":{"b":2}}',
      );
      const removed = await raw(server.port, "DELETE", "/item");
      expect(removed.status).toBe(200);
      expect(removed.body).toBe('{"deleted":null}');
      // A form-typed body on DELETE is checked for CSRF.
      const form = { "content-type": "application/x-www-form-urlencoded" };
      expect((await raw(server.port, "DELETE", "/item", form, "a=1")).status).toBe(403);
      expect((await raw(server.port, "POST", "/item", type, "{}")).status).toBe(405);
    });

    it("POST /notes/:id: a pattern handler gets its params and the parsed body", async () => {
      const type = { "content-type": "application/json" };
      const res = await raw(server.port, "POST", "/notes/a%20b", type, '{"t":"x"}');
      expect(res.body).toBe('{"id":"a b","body":{"t":"x"}}');
      expect(res.headers).toEqual(json("application/json", res.body.length, added));
      const bad = await raw(server.port, "POST", "/notes/7", type, '{"constructor":1}');
      expect(bad.status).toBe(400);
    });

    it("POST /echo: a prototype key is refused 400 as problem+json before the handler", async () => {
      const type = { "content-type": "application/json" };
      const res = await raw(server.port, "POST", "/echo", type, '{"__proto__":{"x":1}}');
      expect(res.status).toBe(400);
      expect(JSON.parse(res.body)).toEqual({
        type: "https://fast.dev/errors/validation",
        title: "Unreadable input",
        status: 400,
        issues: [{ path: ["body", "__proto__"], message: 'Key "__proto__" is not allowed' }],
      });
      expect(res.headers).toEqual(json("application/problem+json", res.body.length, added));
    });

    it("POST /reread: the handler still reads the body itself after ctx.body", async () => {
      const type = { "content-type": "application/json" };
      const res = await raw(server.port, "POST", "/reread", type, '{"id":1}');
      expect(JSON.parse(res.body)).toEqual({
        body: { id: 1 },
        text: '{"id":1}',
        before: false,
        after: true,
      });
      const empty = await raw(server.port, "POST", "/reread", type);
      expect(JSON.parse(empty.body)).toEqual({ body: null, text: "", before: false, after: false });
    });

    it("POST /checked: a schema's 422 in problem+json", async () => {
      const type = { "content-type": "application/json" };
      const bad = await raw(server.port, "POST", "/checked", type, '{"title":""}');
      expect(bad.status).toBe(422);
      expect(JSON.parse(bad.body).issues).toEqual([
        { path: ["body", "title"], message: "Too small: expected string to have >=1 characters" },
      ]);
      expect(bad.headers).toEqual(json("application/problem+json", bad.body.length, added));
      const good = await raw(server.port, "POST", "/checked", type, '{"title":"t"}');
      expect(good.body).toBe('{"title":"t"}');
    });

    // The counted (chunked) path is request-boundary.test.ts's.
    it("a body over the 1 MiB cap is 413 by its Content-Length, with the headers", async () => {
      const type = { "content-type": "application/json" };
      const big = `"${"x".repeat(1_048_577)}"`;
      const declared = await raw(server.port, "POST", "/echo", type, big);
      expect(declared.status).toBe(413);
      expect(declared.headers["content-type"]).toBe("text/plain; charset=utf-8");
      expect(declared.headers["x-content-type-options"]).toBe("nosniff");
      const under = await raw(server.port, "POST", "/echo", type, `"${"x".repeat(1000)}"`);
      expect(under.status).toBe(200);
    });

    it("a chunked body over the 1 MiB cap, no Content-Length, is 413 with the headers", async () => {
      const piece = "x".repeat(65_536);
      const frame = `${piece.length.toString(16)}\r\n${piece}\r\n`;
      const body = `${frame.repeat(17)}0\r\n\r\n`;
      const headers = { "content-type": "application/json", "Transfer-Encoding": "chunked" };
      const res = await raw(server.port, "POST", "/echo", headers, body);
      expect(res.status).toBe(413);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      const small = `${(5).toString(16)}\r\n"abc"\r\n0\r\n\r\n`;
      expect((await raw(server.port, "POST", "/echo", headers, small)).body).toBe('"abc"');
    });

    it("a form post without a CSRF token is 403 with the security headers", async () => {
      const type = { "content-type": "application/x-www-form-urlencoded" };
      const res = await raw(server.port, "POST", "/form", type, "a=1");
      expect(res.status).toBe(403);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers.vary).toBeUndefined();
    });

    it("GET /ssr: one nonce on every mark and in the policy, a new one per response", async () => {
      const first = await raw(server.port, "GET", "/ssr");
      const second = await raw(server.port, "GET", "/ssr");
      for (const res of [first, second]) {
        expect(res.status).toBe(200);
        const nonce = nonceOf(res.headers["content-security-policy"]);
        expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
        expect(res.headers).toEqual({
          "content-type": "text/html",
          "content-security-policy": POLICY.replaceAll("nonce-N", `nonce-${nonce}`),
          ...COMMON,
          vary: "Accept-Encoding",
          "content-length": String(Buffer.byteLength(res.body)),
          ...added,
        });
        const marks = [...res.body.matchAll(/ nonce="([^"]*)"/g)].map((match) => match[1]);
        // The style, the boot script and each modulepreload link (PRD-69).
        const preloads = res.body.match(/<link rel="modulepreload"/g)?.length ?? 0;
        expect(preloads).toBeGreaterThan(0);
        expect(marks.length).toBe(2 + preloads);
        expect(new Set(marks)).toEqual(new Set([nonce]));
        expect(res.body).not.toMatch(SLOT);
        expect(res.body).toContain("<main><h1>Items</h1><button");
      }
      expect(nonceOf(first.headers["content-security-policy"])).not.toBe(
        nonceOf(second.headers["content-security-policy"]),
      );
    });

    it("GET /items/:id: a dynamic page, sealed and with its param", async () => {
      const res = await raw(server.port, "GET", "/items/a%20b");
      expect(res.status).toBe(200);
      expect(res.body).toContain('<p id="item">a b</p>');
      const nonce = nonceOf(res.headers["content-security-policy"]);
      expect(nonce).not.toBe("");
      expect(res.body).toMatch(
        new RegExp(
          `<script type="module" src="${CLIENT_ENTRY_URL.source}" nonce="${nonce.replace(/[+/=]/g, "\\$&")}">`,
        ),
      );
      expect(res.headers.vary).toBe("Accept-Encoding");
    });

    it("GET /scripted: an app's <script src> rendered in the page gets the page's nonce", async () => {
      for (let round = 0; round < 2; round++) {
        const res = await raw(server.port, "GET", "/scripted");
        const nonce = nonceOf(res.headers["content-security-policy"]);
        expect(nonce).not.toBe("");
        expect(res.body).toContain(`<script src="/app.js" nonce="${nonce}"></script>`);
        expect(res.body).not.toMatch(SLOT);
      }
    });

    it("GET /marked: every runnable script and style, content included, has the policy's nonce, new per response", async () => {
      const nonces: string[] = [];
      for (let round = 0; round < 2; round++) {
        const res = await raw(server.port, "GET", "/marked");
        expect(res.status).toBe(200);
        const nonce = nonceOf(res.headers["content-security-policy"]);
        expect(nonce).not.toBe("");
        // A JSON data block never runs, so the policy does not gate it.
        const tags = [...res.body.matchAll(/<(script|style)\b[^>]*>/g)]
          .map((match) => match[0])
          .filter((tag) => !tag.includes('type="application/json"'));
        expect(tags.length).toBeGreaterThanOrEqual(3);
        for (const tag of tags) expect(tag).toContain(` nonce="${nonce}"`);
        expect(res.body).toContain(`<script src="/one.js" nonce="${nonce}"></script>`);
        expect(res.body).toContain(`<script src="/two.js" nonce="${nonce}"></script>`);
        expect(res.body).not.toMatch(SLOT);
        nonces.push(nonce);
      }
      expect(nonces[0]).not.toBe(nonces[1]);
    });

    it("compression: br when asked for, Vary either way, small bodies sent as they are", async () => {
      const asked = await raw(server.port, "GET", "/big", { "Accept-Encoding": "br" });
      expect(asked.headers["content-encoding"]).toBe("br");
      expect(asked.headers.vary).toBe("Accept-Encoding");
      expect(asked.headers["x-content-type-options"]).toBe("nosniff");
      const plain = await raw(server.port, "GET", "/big");
      expect(plain.headers["content-encoding"]).toBeUndefined();
      expect(plain.headers.vary).toBe("Accept-Encoding");
      expect(JSON.parse(plain.body).items.length).toBe(200);
      const small = await raw(server.port, "GET", "/json", { "Accept-Encoding": "br" });
      expect(small.headers["content-encoding"]).toBeUndefined();
      expect(small.headers.vary).toBe("Accept-Encoding");
    });

    it("a handler's cookie: Set-Cookie, private no-store, no Vary, never compressed", async () => {
      const res = await raw(server.port, "GET", "/cookie", { "Accept-Encoding": "br" });
      expect(res.status).toBe(200);
      expect(res.headers["set-cookie"]).toBe("seen=1; Path=/; HttpOnly; Secure; SameSite=Lax");
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.headers["content-encoding"]).toBeUndefined();
      expect(res.headers.vary).toBeUndefined();
      expect(res.headers).toMatchObject(COMMON);
      expect(res.headers["content-type"]).toBe("application/json");
    });

    it("a page that issues the CSRF token: its policy and nonce, private, never compressed", async () => {
      const res = await raw(server.port, "GET", "/token", { "Accept-Encoding": "br" });
      expect(res.status).toBe(200);
      expect(res.headers["set-cookie"]).toStartWith("__Host-fast-csrf=");
      expect(res.headers["cache-control"]).toBe("private, no-store");
      expect(res.headers["content-encoding"]).toBeUndefined();
      expect(res.headers.vary).toBeUndefined();
      expect(res.headers).toMatchObject(COMMON);
      const nonce = nonceOf(res.headers["content-security-policy"]);
      expect(res.headers["content-security-policy"]).toBe(
        POLICY.replaceAll("nonce-N", `nonce-${nonce}`),
      );
      expect(res.body).toContain(`nonce="${nonce}"`);
      expect(res.body).not.toMatch(SLOT);
    });

    it("an unknown path is a 404 with the security headers", async () => {
      const res = await raw(server.port, "GET", "/nowhere");
      expect(res.status).toBe(404);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
    });

    if (kind === "batteries") {
      it("the middleware's Fast.server.user reaches the handler; none is a 401", async () => {
        const me = await raw(server.port, "GET", "/me", { Cookie: "sid=good" });
        expect(me.body).toBe('{"id":"u1","name":"Ada"}');
        expect(me.headers).toEqual(json("application/json", me.body.length, added));
        const anonymous = await raw(server.port, "GET", "/me");
        expect(anonymous.status).toBe(401);
        expect(anonymous.headers["x-request-id"]).toBe("fixed");
      });

      it("a cookie the middleware sets: Set-Cookie, private no-store, never compressed", async () => {
        const res = await raw(server.port, "GET", "/big?login", { "Accept-Encoding": "br" });
        expect(res.headers["set-cookie"]).toBe("sid=good; Path=/; HttpOnly; Secure; SameSite=Lax");
        expect(res.headers["cache-control"]).toBe("private, no-store");
        expect(res.headers["content-encoding"]).toBeUndefined();
        expect(res.headers.vary).toBeUndefined();
        expect(res.headers["x-content-type-options"]).toBe("nosniff");
      });
    }
  });
}

describe("fast start with security.csp false", () => {
  let server: Server;
  beforeAll(async () => {
    server = await serve(apps.nocsp);
  });
  afterAll(async () => {
    await server.stop();
  });

  it("a page has no policy and no nonce attribute; the other headers stay", async () => {
    for (const path of ["/ssr", "/items/7"]) {
      const res = await raw(server.port, "GET", path);
      expect(res.status).toBe(200);
      expect(res.headers["content-security-policy"]).toBeUndefined();
      expect(res.headers).toMatchObject(COMMON);
      expect(res.body).not.toContain("nonce=");
      expect(res.body).not.toMatch(SLOT);
      expect(res.body).toMatch(
        new RegExp(`<script type="module" src="${CLIENT_ENTRY_URL.source}">`),
      );
    }
  });

  it("an ISR and a PPR page: no policy, no nonce, the client entry still loads", async () => {
    for (const [path, text] of [
      ["/fresh", "<p>fresh</p>"],
      ["/partial", "hole"],
    ]) {
      for (let round = 0; round < 2; round++) {
        const res = await raw(server.port, "GET", path);
        expect(res.status).toBe(200);
        expect(res.headers["content-security-policy"]).toBeUndefined();
        expect(res.headers).toMatchObject(COMMON);
        expect(res.body).not.toContain("nonce=");
        expect(res.body).not.toMatch(SLOT);
        expect(res.body).toContain(text);
        expect(res.body).toMatch(
          new RegExp(`<script type="module" src="${CLIENT_ENTRY_URL.source}">`),
        );
      }
    }
  });

  it("an app's <script src> has no nonce either", async () => {
    const res = await raw(server.port, "GET", "/scripted");
    expect(res.body).toContain('<script src="/app.js"></script>');
    expect(res.body).not.toMatch(SLOT);
  });

  it("a route handler is answered as with the policy on", async () => {
    const res = await raw(server.port, "GET", "/json");
    expect(res.headers).toEqual(json("application/json", res.body.length));
  });
});

// ---------------------------------------------------------------------------
// PRD-153 task 3: pages under middleware, as the general render path answers them
// ---------------------------------------------------------------------------

/** The body with every nonce value and built file hash blanked, for comparing two builds. */
function withoutNonces(body: string): string {
  return body.replace(/ nonce="[^"]*"/g, ' nonce=""').replace(/-[a-z0-9]{8}\.js"/g, '-H.js"');
}

describe("fast start: a page under middleware", () => {
  let bare: Server;
  let server: Server;
  beforeAll(async () => {
    [bare, server] = await Promise.all([serve(apps.bare), serve(apps.batteries)]);
  });
  afterAll(async () => {
    await Promise.all([bare.stop(), server.stop()]);
  });

  it("GET /ssr: the same document as without middleware, but for its nonce", async () => {
    const plain = await raw(bare.port, "GET", "/ssr");
    const covered = await raw(server.port, "GET", "/ssr");
    expect(covered.status).toBe(200);
    // A covered page ships the middleware prefixes, so a client navigation asks the server.
    const expected = plain.body.replace(
      '<script id="fast-state" type="application/json">{',
      '<script id="fast-state" type="application/json">{"__fastMiddlewarePrefixes":["","/mw"],',
    );
    expect(withoutNonces(covered.body)).toBe(withoutNonces(expected));
    expect(nonceOf(covered.headers["content-security-policy"])).not.toBe(
      nonceOf(plain.headers["content-security-policy"]),
    );
  });

  it("the middleware sees the page before the headers: no policy, no security headers", async () => {
    const res = await raw(server.port, "GET", "/mw/page");
    expect(res.status).toBe(200);
    expect(res.headers["x-saw"]).toBe("none");
    const nonce = nonceOf(res.headers["content-security-policy"]);
    expect(res.headers).toEqual({
      "content-type": "text/html",
      "content-security-policy": POLICY.replaceAll("nonce-N", `nonce-${nonce}`),
      ...COMMON,
      vary: "Accept-Encoding",
      "content-length": String(Buffer.byteLength(res.body)),
      "x-request-id": "fixed",
      "x-saw": "none",
    });
    expect(res.body).toContain(`<script src="/one.js" nonce="${nonce}"></script>`);
    expect(res.body).not.toMatch(SLOT);
  });

  it("the page reads the session the middleware set; a new nonce per response", async () => {
    const nonces = new Set<string>();
    for (const cookie of ["sid=good", "sid=bad"]) {
      const res = await raw(server.port, "GET", "/mw/page", { Cookie: cookie });
      const name = Object.is(cookie, "sid=good") ? "Ada" : "anon";
      expect(res.body).toContain(`<!--fast:c0-->${name}<!--/fast--></p>`);
      const nonce = nonceOf(res.headers["content-security-policy"]);
      const marks = [...res.body.matchAll(/ nonce="([^"]*)"/g)].map((match) => match[1]);
      expect(new Set(marks)).toEqual(new Set([nonce]));
      nonces.add(nonce);
    }
    expect(nonces.size).toBe(2);
  });

  it("a middleware that copies the response: the policy still names the page's nonce", async () => {
    const res = await raw(server.port, "GET", "/mw/plain?copy");
    expect(res.status).toBe(200);
    expect(res.headers["x-saw"]).toBe("none");
    const nonce = nonceOf(res.headers["content-security-policy"]);
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    const marks = [...res.body.matchAll(/ nonce="([^"]*)"/g)].map((match) => match[1]);
    expect(marks.length).toBeGreaterThan(1);
    expect(new Set(marks)).toEqual(new Set([nonce]));
    expect(res.headers).toMatchObject(COMMON);
  });

  it("a middleware's own policy stands; a header it deletes is added back", async () => {
    const own = await raw(server.port, "GET", "/mw/plain?own-csp");
    expect(own.headers["content-security-policy"]).toBe("default-src 'none'");
    const dropped = await raw(server.port, "GET", "/mw/plain?drop");
    expect(dropped.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("a middleware that answers itself: the page never renders", async () => {
    const res = await raw(server.port, "GET", "/mw/plain?stop");
    expect(res.status).toBe(418);
    expect(res.body).toBe("stopped");
    expect(res.headers["content-security-policy"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("a page that throws: the middleware sees the 500", async () => {
    const res = await raw(server.port, "GET", "/mw/boom");
    expect(res.status).toBe(500);
    expect(res.headers["x-saw"]).toBe("none");
    expect(res.headers["x-request-id"]).toBe("fixed");
    expect(res.body).not.toContain("boom");
  });

  it("a cookie the middleware sets on a page: private, never compressed, the policy's nonce", async () => {
    const res = await raw(server.port, "GET", "/mw/page?login", { "Accept-Encoding": "br" });
    expect(res.headers["set-cookie"]).toBe("sid=good; Path=/; HttpOnly; Secure; SameSite=Lax");
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.headers["content-encoding"]).toBeUndefined();
    expect(res.headers.vary).toBeUndefined();
    const nonce = nonceOf(res.headers["content-security-policy"]);
    expect(res.body).toContain(`<script src="/one.js" nonce="${nonce}"></script>`);
  });

  it("compression: br when asked for, Vary either way", async () => {
    const res = await raw(server.port, "GET", "/mw/big", { "Accept-Encoding": "br" });
    expect(res.headers["content-encoding"]).toBe("br");
    expect(res.headers["x-saw"]).toBe("none");
    expect(res.headers.vary).toBe("Accept-Encoding");
    expect(res.headers["content-security-policy"]).toContain("'nonce-");
  });

  it("HEAD and a client navigation still take the page's general path", async () => {
    const head = await raw(server.port, "HEAD", "/mw/plain");
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
    expect(head.headers["x-saw"]).toBe("none");
    const nav = await raw(server.port, "GET", "/mw/plain", { "x-fast-nav": "1" });
    expect(nav.status).toBe(200);
    expect(nav.headers["content-type"]).toStartWith("application/json");
    expect(nav.body).not.toMatch(SLOT);
  });
});

describe("fast start with security.csp false: a page under middleware", () => {
  let server: Server;
  beforeAll(async () => {
    server = await serve(apps.nocspMiddleware);
  });
  afterAll(async () => {
    await server.stop();
  });

  it("no policy and no nonce attribute, content marks included; the other headers stay", async () => {
    for (const path of ["/ssr", "/mw/page", "/mw/plain?copy"]) {
      const res = await raw(server.port, "GET", path);
      expect(res.status).toBe(200);
      expect(res.headers["content-security-policy"]).toBeUndefined();
      expect(res.headers).toMatchObject(COMMON);
      expect(res.body).not.toContain("nonce=");
      expect(res.body).not.toMatch(SLOT);
      expect(res.body).toMatch(
        new RegExp(`<script type="module" src="${CLIENT_ENTRY_URL.source}">`),
      );
    }
  });
});
