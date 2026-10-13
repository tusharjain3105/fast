import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-68: `fast start` serves route paths through Bun's router with a plan made
// at startup. These pin what that must not change.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

let app: string;
let origin: string;
let stop: () => Promise<void>;
let output: () => string;

function write(rel: string, body: string): void {
  const full = join(app, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

beforeAll(async () => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-start-routes-")));
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "start-routes", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  write(
    "routes/api/value.ts",
    `import { error } from "@fast/core";\n` +
      `export function GET({ query }) { return { ok: true, query }; }\n` +
      `export function POST({ body }) { return { body: body ?? null }; }\n` +
      `export function DELETE() { throw error(418, "teapot"); }\n` +
      `export async function PATCH() { throw new Error("patch failed"); }\n`,
  );
  write(
    "routes/items/[id].ts",
    `export function GET({ params }) {\n` +
      `  const before = JSON.stringify(params);\n` +
      `  params.seen = "yes";\n` +
      `  return { before };\n` +
      `}\n`,
  );
  write(
    "routes/ctx.ts",
    `export function GET(ctx) {\n` +
      `  ctx.url.searchParams.set("b", "2");\n` +
      `  const query = ctx.query;\n` +
      `  ctx.url = new URL("http://x/elsewhere");\n` +
      `  return { query, path: ctx.url.pathname, keys: Object.keys(ctx) };\n` +
      `}\n`,
  );
  write("routes/plain.ts", `export function GET() { return new Response("plain"); }\n`);
  write("routes/page.tsx", `export default function Page() { return <p>a page</p>; }\n`);
  write(
    "routes/frozen.tsx",
    `export const renderMode = "static";\nexport default function F() { return <p>frozen</p>; }\n`,
  );
  write("routes/mw/index.ts", `export function GET() { return { mw: true }; }\n`);
  write(
    "routes/mw/_middleware.ts",
    `export default async function (ctx, next) {\n` +
      `  const response = await next();\n` +
      `  response.headers.set("X-Mw", "ran");\n` +
      `  return response;\n` +
      `}\n`,
  );
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: app });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }

  const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = (async (): Promise<void> => {
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  output = () => out;
  stop = async (): Promise<void> => {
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
    throw new Error(`fast start did not come up:\n${out}`);
  }
  origin = found;
}, 60_000);

afterAll(async () => {
  await stop?.();
  rmSync(app, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Route handlers
// ---------------------------------------------------------------------------

describe("fast start - route handlers through Bun's router", () => {
  it("a returned value is JSON with the Content-Type it always had", async () => {
    const res = await fetch(`${origin}/api/value?a=1`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ ok: true, query: { a: "1" } });
  });

  it("a trailing slash, which Bun's router does not match, answers the same", async () => {
    const res = await fetch(`${origin}/api/value/`);
    expect(await res.json()).toEqual({ ok: true, query: {} });
  });

  it("the context reads as it did when built up front", async () => {
    const res = await fetch(`${origin}/ctx?a=1`);
    expect(await res.json()).toEqual({
      query: { a: "1" },
      path: "/elsewhere",
      keys: ["request", "url", "params", "query", "body", "locals"],
    });
  });

  it("a returned Response is sent as is", async () => {
    expect(await (await fetch(`${origin}/plain`)).text()).toBe("plain");
  });

  it("a POST body is parsed as JSON", async () => {
    const res = await fetch(`${origin}/api/value`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ n: 1 }),
    });
    expect(await res.json()).toEqual({ body: { n: 1 } });
  });

  it("each request gets its own params", async () => {
    for (let i = 0; i < 2; i++) {
      const res = await fetch(`${origin}/items/7`);
      expect(await res.json()).toEqual({ before: '{"id":"7"}' });
    }
  });

  it("a thrown error(status) answers with that status, anything else with 500", async () => {
    expect((await fetch(`${origin}/api/value`, { method: "DELETE" })).status).toBe(418);
    const failed = await fetch(`${origin}/api/value`, { method: "PATCH" });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "patch failed" });
  });

  it("an unanswered method is 405 with Allow, OPTIONS is 204", async () => {
    const refused = await fetch(`${origin}/api/value`, { method: "PUT" });
    expect(refused.status).toBe(405);
    expect(refused.headers.get("allow")).toBe("DELETE, GET, PATCH, POST");
    const options = await fetch(`${origin}/api/value`, { method: "OPTIONS" });
    expect(options.status).toBe(204);
    expect(options.headers.get("allow")).toBe("DELETE, GET, PATCH, POST");
  });

  it("middleware still wraps a planned route", async () => {
    const res = await fetch(`${origin}/mw`);
    expect(res.headers.get("x-mw")).toBe("ran");
    expect(await res.json()).toEqual({ mw: true });
  });
});

// ---------------------------------------------------------------------------
// Pages, files and everything else
// ---------------------------------------------------------------------------

describe("fast start - pages and the fetch fallback", () => {
  it("renders a page", async () => {
    const res = await fetch(`${origin}/page`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<p>a page</p>");
  });

  it("serves a pre-rendered page with its cache headers", async () => {
    const res = await fetch(`${origin}/frozen`);
    expect(res.headers.get("content-type")).toBe("text/html");
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    expect(res.headers.get("x-fast-cache")).toBe("HIT");
    expect(await res.text()).toContain("frozen");
  });

  it("a navigation's data request to a pre-rendered page reaches the route", async () => {
    const res = await fetch(`${origin}/frozen`, { headers: { "x-fast-loader": "1" } });
    expect(res.headers.get("content-type")).toContain("application/json");
  });

  it("a pre-rendered page still refuses other methods and answers HEAD", async () => {
    const refused = await fetch(`${origin}/frozen`, { method: "POST" });
    expect(refused.status).toBe(405);
    expect(refused.headers.get("allow")).toBe("GET, HEAD");
    const head = await fetch(`${origin}/frozen`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("text/html");
  });

  it("serves the built client entry", async () => {
    const res = await fetch(`${origin}/.fast/dist/client-entry.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/javascript");
  });

  it("an unknown path is 404", async () => {
    const res = await fetch(`${origin}/nope`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
  });

  it("writes no log line per page render unless asked to", async () => {
    expect((await fetch(`${origin}/page`)).status).toBe(200);
    await Bun.sleep(50);
    expect(output()).not.toContain("[200] GET /page");
  });
});
