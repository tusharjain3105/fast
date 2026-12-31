import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { CLIENT_ENTRY_URL } from "./helpers/client-build";

// PRD-68: `fast start` serves route paths through Bun's router with a plan made
// at startup. These pin what that must not change.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

interface StartedApp {
  dir: string;
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

/** Writes an app, runs `fast build`, then `fast start` (or `fast dev`) on a free port. */
async function startApp(
  name: string,
  files: Record<string, string>,
  command: "start" | "dev" = "start",
): Promise<StartedApp> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `fast-${name}-`)));
  function write(rel: string, body: string): void {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name, type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  // These apps exercise routing with bare POST, PUT and DELETE calls; PRD-78's CSRF check
  // has its own tests (request-boundary.test.ts), so it is off here.
  write("fast.config.ts", `export default { security: { csrf: false } };\n`);
  for (const [rel, body] of Object.entries(files)) write(rel, body);
  // Routing is tested through plain handlers that read params, query and body; PRD-145's
  // schema requirement has its own tests (validation-required.test.ts).
  write(
    "fast.config.ts",
    (files["fast.config.ts"] ?? `export default { security: { csrf: false } };\n`).replace(
      "export default {",
      'export default { validation: "optional",',
    ),
  );

  if (Object.is(command, "start")) {
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
    if (built.exitCode !== 0) {
      throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
    }
  }
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = (async (): Promise<void> => {
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
    rmSync(dir, { recursive: true, force: true });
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
  return { dir, origin: found, output: () => out, stop };
}

// A cached page whose loader reports the URL its fill saw.
const ORIGIN_PAGES: Record<string, string> = {
  "routes/origin.tsx":
    `export const renderMode = "isr";\n` +
    `export async function loader({ request, url }) {\n` +
    `  return { href: request.url, origin: url.origin };\n` +
    `}\n` +
    `export default function Origin({ data }) { return <p>{data.href + " " + data.origin}</p>; }\n`,
  "routes/still/[id].tsx":
    `export const renderMode = "static";\n` +
    `export async function loader({ request, url }) {\n` +
    `  return { href: request.url, origin: url.origin };\n` +
    `}\n` +
    `export default function Still({ data }) { return <p>{data.href + " " + data.origin}</p>; }\n`,
  "routes/api/host.ts": `export function GET({ request }) { return { url: request.url }; }\n`,
};

/**
 * What every fill-origin test checks: a fill sees `expected` as its origin, not
 * the Host header the first visitor sent, and the next visitor is served it.
 */
async function expectPinnedFill(base: string, expected: string, dev = false): Promise<void> {
  // Use an allowed alternative to localhost in dev so the request reaches the cache.
  const visitorHost = dev ? "127.0.0.1" : "evil.example";
  // The Host header does reach the request, as the handler shows.
  const echoed = await fetch(`${base}/api/host`, { headers: { host: visitorHost } });
  expect(((await echoed.json()) as { url: string }).url).toContain(visitorHost);

  const first = await fetch(`${base}/origin?q=1`, { headers: { host: visitorHost } });
  expect(first.headers.get("x-fast-cache")).toBe("MISS");
  const firstBody = await first.text();
  expect(firstBody).toContain(`${expected}/origin?q=1 ${expected}`);
  expect(firstBody).not.toContain(visitorHost);
  const second = await fetch(`${base}/origin?q=1`);
  expect(second.headers.get("x-fast-cache")).toBe("HIT");
  // fast dev lends each response of a hashed page its own nonce (PRD-77 task 4) and names its
  // own trace (PRD-85); fast start serves the fill byte for byte.
  const unnonced = (text: string): string =>
    dev
      ? text
          .replace(/ nonce="[^"]*"/g, "")
          .replace(/(<meta name="fast-trace" content=")[^"]*"/g, '$1TRACE"')
      : text;
  expect(unnonced(await second.text())).toBe(unnonced(firstBody));

  // A static page's fill sees its path without the query.
  const still = await fetch(`${base}/still/1?q=2`, { headers: { host: visitorHost } });
  const stillBody = await still.text();
  expect(stillBody).toContain(`${expected}/still/1 ${expected}`);
  expect(stillBody).not.toContain(visitorHost);
}

const MAIN_APP: Record<string, string> = {
  "routes/api/value.ts":
    `import { error } from "@fast/core";\n` +
    `export function GET({ query }) { return { ok: true, query }; }\n` +
    `export function POST({ body }) { return { body: body ?? null }; }\n` +
    `export function DELETE() { throw error(418, "teapot"); }\n` +
    `export async function PATCH() { throw new Error("patch failed"); }\n`,
  "routes/api/post-only.ts": `export function POST() { return { posted: true }; }\n`,
  "routes/api/plain.ts":
    `export function GET({ request, params, body, locals }) {\n` +
    `  return { url: request.url, params, body: body ?? null, locals };\n` +
    `}\n` +
    `export function POST({ body }) { return { body: body ?? null }; }\n` +
    `export function PUT() { throw new Error("put failed"); }\n` +
    `export async function PATCH({ body }) { return { later: body }; }\n`,
  "routes/items/[id].ts":
    `export function GET({ params }) {\n` +
    `  const before = JSON.stringify(params);\n` +
    `  params.seen = "yes";\n` +
    `  return { before };\n` +
    `}\n`,
  "routes/items/new.ts": `export function GET() { return { fresh: true }; }\n`,
  "routes/docs/[...slug].ts": `export function GET({ params }) { return { params }; }\n`,
  "routes/ctx.ts":
    `export function GET(ctx) {\n` +
    `  ctx.url.searchParams.set("b", "2");\n` +
    `  const query = ctx.query;\n` +
    `  ctx.url = new URL("http://x/elsewhere");\n` +
    `  return { query, path: ctx.url.pathname, keys: Object.keys(ctx) };\n` +
    `}\n`,
  "routes/plain.ts": `export function GET() { return new Response("plain"); }\n`,
  "routes/page.tsx": `export default function Page() { return <p>a page</p>; }\n`,
  "routes/dual.tsx":
    `export const GET = () => ({ dual: "api" });\n` +
    `export default function Dual() { return <p>dual page</p>; }\n`,
  "routes/frozen.tsx": `export const renderMode = "static";\nexport default function F() { return <p>frozen</p>; }\n`,
  "routes/isr.tsx":
    `export const renderMode = "isr";\n` +
    `export async function loader({ request }) {\n` +
    `  return { session: request.cookies?.get?.("session") ?? "none" };\n` +
    `}\n` +
    `export default function Isr({ data }) { return <p>{"session-" + data.session}</p>; }\n`,
  ...ORIGIN_PAGES,
  "routes/mw/index.ts": `export function GET() { return { mw: true }; }\n`,
  "routes/mw/page.tsx": `export default function MwPage() { return <p>covered</p>; }\n`,
  "routes/mw/_middleware.ts":
    `export default async function (ctx, next) {\n` +
    `  const response = await next();\n` +
    `  response.headers.set("X-Mw", "ran");\n` +
    `  return response;\n` +
    `}\n`,
  "routes/cookie/_middleware.ts":
    `export default async function (ctx, next) {\n` +
    `  const response = await next();\n` +
    `  response.headers.append("Set-Cookie", "seen=1; Path=/");\n` +
    `  return response;\n` +
    `}\n`,
  "routes/cookie/page.tsx":
    `export const renderMode = "isr";\n` +
    `export default function CookiePage() { return <p>cookie page</p>; }\n`,
};

let main: StartedApp;
let origin: string;

beforeAll(async () => {
  main = await startApp("start-routes", MAIN_APP);
  origin = main.origin;
}, 60_000);

afterAll(async () => {
  await main?.stop();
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

  it("a static path wins over the dynamic one next to it", async () => {
    expect(await (await fetch(`${origin}/items/new`)).json()).toEqual({ fresh: true });
    expect(await (await fetch(`${origin}/items/8`)).json()).toEqual({ before: '{"id":"8"}' });
  });

  it("params are decoded, and one that does not decode matches nothing", async () => {
    expect(await (await fetch(`${origin}/items/a%20b`)).json()).toEqual({
      before: '{"id":"a b"}',
    });
    expect((await fetch(`${origin}/items/%E0%A4%A`)).status).toBe(404);
  });

  it("a catch-all takes one segment or more", async () => {
    expect(await (await fetch(`${origin}/docs/a/b`)).json()).toEqual({
      params: { slug: ["a", "b"] },
    });
    expect((await fetch(`${origin}/docs`)).status).toBe(404);
    expect((await fetch(`${origin}/docs/`)).status).toBe(404);
  });

  it("an encoded path is not decoded into a route", async () => {
    const encoded = await fetch(`${origin}/%61pi/value`);
    expect(encoded.status).toBe(404);
    const slash = await fetch(`${origin}/mw%2Fpage`);
    expect(slash.status).toBe(404);
    expect(slash.headers.get("x-mw")).toBeNull();
  });

  it("a thrown error(status) answers with that status, anything else with 500", async () => {
    expect((await fetch(`${origin}/api/value`, { method: "DELETE" })).status).toBe(418);
    const failed = await fetch(`${origin}/api/value`, { method: "PATCH" });
    expect(failed.status).toBe(500);
    // PRD-78: fast start hides the message behind a request id.
    expect(await failed.json()).toEqual({
      error: "Internal Server Error",
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it("an unanswered method is 405 with Allow, OPTIONS is 204", async () => {
    const refused = await fetch(`${origin}/api/value`, { method: "PUT" });
    expect(refused.status).toBe(405);
    expect(refused.headers.get("allow")).toBe("DELETE, GET, HEAD, PATCH, POST");
    const options = await fetch(`${origin}/api/value`, { method: "OPTIONS" });
    expect(options.status).toBe(204);
    expect(options.headers.get("allow")).toBe("DELETE, GET, HEAD, PATCH, POST");
  });

  it("HEAD and a method Bun's router has no key for answer as the fetch fallback does", async () => {
    for (const method of ["HEAD", "PROPFIND"]) {
      const routed = await fetch(`${origin}/api/value`, { method });
      const fallback = await fetch(`${origin}/api/value/`, { method });
      expect(routed.status).toBe(fallback.status);
      expect(routed.headers.get("allow")).toBe(fallback.headers.get("allow"));
      expect(routed.headers.get("content-type")).toBe(fallback.headers.get("content-type"));
    }
  });

  it("a handler that reads no url or query gets the same values", async () => {
    const get = await fetch(`${origin}/api/plain?a=1`);
    expect(get.headers.get("content-type")).toBe("application/json");
    expect(await get.json()).toEqual({
      url: `${origin}/api/plain?a=1`,
      params: {},
      body: null,
      locals: {},
    });
    // PRD-78: ctx.body is parsed under a JSON Content-Type only.
    const post = await fetch(`${origin}/api/plain`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"n":1}',
    });
    expect(await post.json()).toEqual({ body: { n: 1 } });
    const bad = await fetch(`${origin}/api/plain`, { method: "POST", body: "not json" });
    expect(await bad.json()).toEqual({ body: null });
    const failed = await fetch(`${origin}/api/plain`, { method: "PUT" });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({
      error: "Internal Server Error",
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    const later = await fetch(`${origin}/api/plain`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: "[2]",
    });
    expect(await later.json()).toEqual({ later: [2] });
  });

  it("HEAD on a handler-only path answers as GET does, with no body", async () => {
    const get = await fetch(`${origin}/api/value`);
    for (const path of ["/api/value", "/api/value/", "/__fast/data/api/value"]) {
      const head = await fetch(`${origin}${path}`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.headers.get("content-type")).toBe(get.headers.get("content-type"));
      expect(await head.text()).toBe("");
    }
    const ids = await fetch(`${origin}/items/7`, { method: "HEAD" });
    expect(ids.status).toBe(200);
  });

  it("HEAD on a handler-only path with no GET is 405 with Allow", async () => {
    for (const path of ["/api/post-only", "/api/post-only/"]) {
      const head = await fetch(`${origin}${path}`, { method: "HEAD" });
      expect(head.status).toBe(405);
      expect(head.headers.get("allow")).toBe("POST");
    }
  });

  it("a GET with a page at the same path: a fetch gets the handler, a document the page", async () => {
    const api = await fetch(`${origin}/dual`, { headers: { accept: "application/json" } });
    expect(await api.json()).toEqual({ dual: "api" });
    const page = await fetch(`${origin}/dual`, { headers: { "sec-fetch-dest": "document" } });
    expect(await page.text()).toContain("dual page");
    const nav = await fetch(`${origin}/dual`, { headers: { "x-fast-nav": "1" } });
    expect(nav.headers.get("content-type")).not.toBe("application/json");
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

  it("a pre-rendered page sends the headers the fetch fallback sends, plus Bun's ETag", async () => {
    // The trailing slash misses Bun's router, so the fetch serves the same file.
    const routed = await fetch(`${origin}/frozen`);
    const fallback = await fetch(`${origin}/frozen/`);
    const headers = (res: Response): [string, string][] =>
      [...res.headers].filter(([name]) => !Object.is(name, "date") && !Object.is(name, "etag"));
    expect(headers(routed)).toEqual(headers(fallback));
    expect(await routed.text()).toBe(await fallback.text());
    // A static Response in Bun's router: Bun tags it and answers revalidation itself.
    const etag = routed.headers.get("etag");
    expect(etag).not.toBeNull();
    expect(fallback.headers.get("etag")).toBeNull();
    const revalidated = await fetch(`${origin}/frozen`, {
      headers: { "if-none-match": etag ?? "" },
    });
    expect(revalidated.status).toBe(304);
  });

  it("a navigation's data request to a pre-rendered page has its own URL, and reaches the route", async () => {
    const res = await fetch(`${origin}/__fast/data/frozen`);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ data: null });
  });

  it("the pre-PRD-68 navigation headers still work on the dynamic path", async () => {
    const res = await fetch(`${origin}/frozen/`, { headers: { "x-fast-loader": "1" } });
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

  it("an ISR fill whose loader reads request.cookies is not cached", async () => {
    const first = await fetch(`${origin}/isr`, { headers: { cookie: "session=secret" } });
    expect(first.headers.get("x-fast-cache")).toBe("BYPASS");
    expect(await first.text()).toContain("session-secret");
    const second = await fetch(`${origin}/isr`);
    expect(await second.text()).not.toContain("secret");
  });

  it("a cache fill sees the server's own origin, never the Host header a visitor sent", async () => {
    await expectPinnedFill(origin, origin);
  });

  it("a cookie a middleware sets makes a cacheable page private", async () => {
    const res = await fetch(`${origin}/cookie/page`);
    expect(res.headers.get("set-cookie")).toContain("seen=1");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
  });

  it("serves the built client entry", async () => {
    const page = await (await fetch(`${origin}/page`)).text();
    const res = await fetch(`${origin}${CLIENT_ENTRY_URL.exec(page)?.[0] ?? "/missing"}`);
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
    expect(main.output()).not.toContain("[200] GET /page");
  });
});

// ---------------------------------------------------------------------------
// A root catch-all next to the framework's own paths
// ---------------------------------------------------------------------------

describe("fast start - a server-rendered page through Bun's router", () => {
  let pages: StartedApp;

  // Each page is fetched through Bun's router (/x) and through the fetch
  // fallback (/x/, which the router does not match): both must answer alike.
  async function both(path: string, init?: RequestInit): Promise<[Response, Response]> {
    return [
      await fetch(`${pages.origin}${path}`, init),
      await fetch(`${pages.origin}${path}/`, init),
    ];
  }

  // The CSP names each response's own nonce (PRD-77); the rest must match.
  function headersOf(res: Response): [string, string][] {
    return [...res.headers]
      .filter(([name]) => !Object.is(name, "date"))
      .map(([name, value]) => [name, value.replace(/'nonce-[^']*'/g, "'nonce'")]);
  }

  // Each response carries a nonce of its own (PRD-77); the rest must match.
  async function textOf(res: Response): Promise<string> {
    // A hidden error names its own request id (PRD-78).
    return (await res.text())
      .replace(/ nonce="[^"]*"/g, "")
      .replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "<request id>");
  }

  beforeAll(async () => {
    pages = await startApp("start-ssr-pages", {
      // Every page here stands for an ssr page: none is resolved static.
      "fast.config.ts": `export default { render: { default: "ssr" } };\n`,
      "routes/_layout.tsx": `export default function Layout({ children }) { return <div class="shell">{children}</div>; }\n`,
      "routes/plain.tsx": `export default function Plain() { return <p>plain</p>; }\n`,
      "routes/reactive.tsx":
        `import { state } from "@fast/core";\n` +
        `export default function Reactive() {\n` +
        `  const count = state(3);\n` +
        `  return <p data-n={count.value}>{count.value} & more</p>;\n` +
        `}\n`,
      "routes/headers.tsx":
        `import { Fast } from "@fast/core/server";\n` +
        `export default function Headers() {\n` +
        `  const server = Fast.server;\n` +
        `  return <p>{server.headers["x-who"] + " " + server.cookies.get("c")}</p>;\n` +
        `}\n`,
      "routes/broken.tsx": `export default function Broken() { throw new Error("render failed"); }\n`,
      "routes/loaded.tsx":
        `export function loader() { return { from: "loader" }; }\n` +
        `export default function Loaded({ data }) { return <p>{data.from}</p>; }\n`,
    });
  }, 60_000);

  afterAll(async () => {
    await pages?.stop();
  });

  it("answers as the fetch fallback does: markup, layout and headers", async () => {
    const [routed, fallback] = await both("/plain");
    expect(routed.status).toBe(200);
    expect(headersOf(routed)).toEqual(headersOf(fallback));
    const html = await textOf(routed);
    expect(html).toBe(await textOf(fallback));
    expect(html).toContain(
      '<!--outlet-0-start--><div class="shell"><!--outlet-1-start--><p>plain</p>',
    );
    expect(html).toContain('<script id="fast-state" type="application/json">{}</script>');
  });

  it("a page with bindings carries the same hydration state", async () => {
    const [routed, fallback] = await both("/reactive");
    const html = await textOf(routed);
    expect(html).toBe(await textOf(fallback));
    expect(html).toContain("&amp; more");
  });

  it("a page reads the request's headers and cookies through Fast.server", async () => {
    const init = { headers: { "x-who": "ada", cookie: "c=1" } };
    const [routed, fallback] = await both("/headers", init);
    const html = await textOf(routed);
    expect(html).toBe(await textOf(fallback));
    expect(html).toContain("<p>ada 1</p>");
  });

  it("a page that throws answers a 500 as the fetch fallback does", async () => {
    const [routed, fallback] = await both("/broken");
    expect(routed.status).toBe(500);
    expect(headersOf(routed)).toEqual(headersOf(fallback));
    expect(await textOf(routed)).toBe(await textOf(fallback));
  });

  it("a page with a loader answers as the fetch fallback does", async () => {
    const [routed, fallback] = await both("/loaded");
    expect(routed.status).toBe(fallback.status);
    expect(routed.headers.get("content-type")).toBe(fallback.headers.get("content-type"));
    const html = await textOf(routed);
    expect(html).toContain("<p>loader</p>");
    // The hydration state records the path each was asked for.
    expect(html).toBe((await textOf(fallback)).replace('"/loaded/"', '"/loaded"'));
  });

  it("HEAD, OPTIONS and a method Bun's router has no key for answer as the fallback does", async () => {
    for (const method of ["HEAD", "OPTIONS", "PROPFIND"]) {
      const [routed, fallback] = await both("/plain", { method });
      expect(routed.status).toBe(fallback.status);
      // A 405 names the path it was asked for, so the fallback's is a byte longer.
      const sized = (res: Response): [string, string][] =>
        headersOf(res).filter(([name]) => !Object.is(name, "content-length"));
      expect(sized(routed)).toEqual(sized(fallback));
      expect(await routed.text()).toBe((await fallback.text()).replace("/plain/", "/plain"));
    }
  });

  it("a navigation's data request and other methods still reach the route", async () => {
    const data = await fetch(`${pages.origin}/__fast/data/plain`);
    expect(data.headers.get("content-type")).toContain("application/json");
    const legacy = await fetch(`${pages.origin}/plain`, { headers: { "x-fast-loader": "1" } });
    expect(legacy.headers.get("content-type")).toContain("application/json");
    const refused = await fetch(`${pages.origin}/plain`, { method: "POST" });
    expect(refused.status).toBe(405);
  });
});

describe("cache fill origin - server.origin and fast dev", () => {
  let configured: StartedApp;
  let dev: StartedApp;

  beforeAll(async () => {
    configured = await startApp("fill-origin-config", {
      ...ORIGIN_PAGES,
      "fast.config.ts": `export default { server: { origin: "https://shop.example" }, security: { csrf: false } };\n`,
    });
    dev = await startApp("fill-origin-dev", ORIGIN_PAGES, "dev");
  }, 90_000);

  afterAll(async () => {
    await configured?.stop();
    await dev?.stop();
  });

  it("a configured server.origin is the origin every fill sees", async () => {
    await expectPinnedFill(configured.origin, "https://shop.example");
  });

  it("fast dev rejects an unlisted host before the cache fill", async () => {
    const refused = await fetch(`${dev.origin}/origin?q=1`, { headers: { host: "evil.example" } });
    expect(refused.status).toBe(421);
    expect(refused.headers.has("x-fast-cache")).toBe(false);
  });

  it("fast dev pins a fill to the server's own origin too", async () => {
    await expectPinnedFill(dev.origin, dev.origin, true);
  });
});

describe("fast start - a root catch-all route", () => {
  let catchAll: StartedApp;

  beforeAll(async () => {
    catchAll = await startApp("start-catch-all", {
      "routes/[...all].ts":
        `export function GET({ params }) { return { caught: params.all }; }\n` +
        `export function POST() { return { caught: "post" }; }\n`,
      "routes/pages/[...rest].tsx":
        `export async function loader({ params }) { return { rest: params.rest }; }\n` +
        `export default function Rest({ data }) { return <p>{data.rest.join("/")}</p>; }\n`,
      "server/hello.server.ts":
        `import { rpc } from "@fast/core/server";\n` +
        `export const hello = rpc(async () => "hi");\n`,
    });
  }, 60_000);

  afterAll(async () => {
    await catchAll?.stop();
  });

  it("answers any path", async () => {
    const res = await fetch(`${catchAll.origin}/a/b`);
    expect(await res.json()).toEqual({ caught: ["a", "b"] });
  });

  it("a navigation URL reaches a catch-all page's loader with its own params", async () => {
    const res = await fetch(`${catchAll.origin}/__fast/data/pages/x/y?q=1`);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ data: { rest: ["x", "y"] } });
  });

  it("the root catch-all sees a navigation as its page path, never the /__fast URL", async () => {
    const res = await fetch(`${catchAll.origin}/__fast/data/a/b`);
    expect(await res.json()).toEqual({ caught: ["a", "b"] });
  });

  it("a navigation URL answers only GET and HEAD: 405 for any other method", async () => {
    for (const prefix of ["/__fast/nav", "/__fast/data"]) {
      for (const method of ["POST", "PUT", "DELETE"]) {
        const res = await fetch(`${catchAll.origin}${prefix}/a`, { method });
        expect(res.status).toBe(405);
        expect(res.headers.get("allow")).toBe("GET, HEAD");
        expect(await res.text()).not.toContain("caught");
      }
      // HEAD reads like GET: a page answers it (a handler-only path has no HEAD of its own).
      const head = await fetch(`${catchAll.origin}${prefix}/pages/x`, { method: "HEAD" });
      expect(head.status).toBe(200);
    }
  });

  it("does not take the rpc endpoint or Studio's prefix", async () => {
    const rpc = await fetch(`${catchAll.origin}/__fast/rpc`, { method: "POST", body: "{}" });
    expect(await rpc.text()).not.toContain("caught");
    const studio = await fetch(`${catchAll.origin}/__studio`);
    expect(studio.status).toBe(404);
    expect(await studio.text()).not.toContain("caught");
  });
});

// ---------------------------------------------------------------------------
// PRD-68 round 3: constant handlers served natively
// ---------------------------------------------------------------------------

// The bench app's shapes: a primitive const imported from another module.
const CONSTANT_APP: Record<string, string> = {
  "lib/consts.ts":
    `export const TEXT = "Hello, World!";\n` +
    `export const BODY = { message: "Hello, World!", list: [1, 2] };\n`,
  "routes/text.ts":
    `import { TEXT } from "../lib/consts.ts";\n` +
    `export function GET() {\n` +
    `  return new Response(TEXT, { status: 201, headers: { "content-type": "text/plain", "x-a": "b" } });\n` +
    `}\n`,
  "routes/json.ts":
    `import { TEXT } from "../lib/consts.ts";\n` +
    `export function GET() { return { message: TEXT, list: [1, 2] }; }\n` +
    `export function POST({ body }) { return { posted: body }; }\n`,
  // A named object is one shared value, so these stay dynamic: the bench json route's shape,
  // and a counter another method changes.
  "routes/shared-object.ts":
    `import { BODY } from "../lib/consts.ts";\n` + `export function GET() { return BODY; }\n`,
  "routes/stats.ts":
    `const stats = { hits: 0 };\n` +
    `export const GET = () => stats;\n` +
    `export function POST() { stats.hits++; return stats; }\n`,
  "routes/built-json.ts": `export const GET = () => Response.json({ ok: true });\n`,
  // Not constant: each reads the request, the time or has something in front of it.
  "routes/reads.ts": `export function GET(ctx) { return { path: ctx.url.pathname }; }\n`,
  "routes/clock.ts": `export function GET() { return { at: Date.now() }; }\n`,
  "routes/with-head.ts":
    `export function GET() { return "get"; }\n` +
    `export function HEAD() { return new Response(null, { headers: { "x-head": "own" } }); }\n`,
  "routes/dual.tsx":
    `export const GET = () => ({ dual: "api" });\n` +
    `export default function Dual() { return <p>dual page</p>; }\n`,
  "routes/guarded/index.ts": `export function GET() { return { guarded: true }; }\n`,
  // PRD-107: cors() is a middleware like any other, so it keeps the route dynamic too.
  "routes/shared/_middleware.ts":
    `import { cors } from "@fast/core/server";\n` +
    `export default cors({ origin: "https://app.example" });\n`,
  "routes/shared/text.ts": `export const GET = () => new Response("shared");\n`,
  "routes/guarded/_middleware.ts":
    `export default async function (ctx, next) {\n` +
    `  const response = await next();\n` +
    `  response.headers.set("X-Mw", "ran");\n` +
    `  return response;\n` +
    `}\n`,
};

describe("fast start - constant handlers as pre-built static Responses", () => {
  let on: StartedApp;
  let off: StartedApp;

  beforeAll(async () => {
    on = await startApp("constant-on", CONSTANT_APP);
    off = await startApp("constant-off", {
      ...CONSTANT_APP,
      "fast.config.ts": `export default { server: { constantRoutes: false }, security: { csrf: false } };\n`,
    });
  }, 90_000);

  afterAll(async () => {
    await on?.stop();
    await off?.stop();
  });

  function headersOf(res: Response): [string, string][] {
    return [...res.headers].filter(
      ([name]) => !Object.is(name, "date") && !Object.is(name, "etag"),
    );
  }

  // Bun tags a static route with an ETag; no Fast path does, so it shows which path answered.
  async function isNative(app: StartedApp, path: string): Promise<boolean> {
    return (await fetch(`${app.origin}${path}`)).headers.get("etag") !== null;
  }

  it("answers the bytes, status and headers the dynamic path sends", async () => {
    for (const path of ["/text", "/json", "/built-json"]) {
      const native = await fetch(`${on.origin}${path}`);
      const dynamic = await fetch(`${off.origin}${path}`);
      expect(native.status).toBe(dynamic.status);
      expect(headersOf(native)).toEqual(headersOf(dynamic));
      expect(await native.text()).toBe(await dynamic.text());
    }
    const json = await fetch(`${on.origin}/json`);
    expect(json.headers.get("content-type")).toBe("application/json");
    expect(await json.json()).toEqual({ message: "Hello, World!", list: [1, 2] });
    const text = await fetch(`${on.origin}/text`);
    expect(text.status).toBe(201);
    expect(text.headers.get("x-a")).toBe("b");
  });

  it("is served natively: an ETag, a 304 on revalidation, and HEAD with no body", async () => {
    for (const path of ["/text", "/json", "/built-json"]) {
      expect(await isNative(on, path)).toBe(true);
      expect(await isNative(off, path)).toBe(false);
    }
    const etag = (await fetch(`${on.origin}/json`)).headers.get("etag") ?? "";
    expect((await fetch(`${on.origin}/json`, { headers: { "if-none-match": etag } })).status).toBe(
      304,
    );
    const head = await fetch(`${on.origin}/text`, { method: "HEAD" });
    expect(head.status).toBe(201);
    expect(head.headers.get("x-a")).toBe("b");
    expect(await head.text()).toBe("");
  });

  it("the module's other methods keep their handlers", async () => {
    const res = await fetch(`${on.origin}/json`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ n: 1 }),
    });
    expect(await res.json()).toEqual({ posted: { n: 1 } });
    expect((await fetch(`${on.origin}/json`, { method: "PUT" })).status).toBe(405);
  });

  it("a handler returning a named object stays dynamic, so a mutation shows", async () => {
    expect(await isNative(on, "/shared-object")).toBe(false);
    expect(await (await fetch(`${on.origin}/shared-object`)).json()).toEqual({
      message: "Hello, World!",
      list: [1, 2],
    });
    expect(await isNative(on, "/stats")).toBe(false);
    expect(await (await fetch(`${on.origin}/stats`)).json()).toEqual({ hits: 0 });
    await fetch(`${on.origin}/stats`, { method: "POST" });
    expect(await (await fetch(`${on.origin}/stats`)).json()).toEqual({ hits: 1 });
  });

  it("a handler that reads the request or the time stays dynamic", async () => {
    expect(await isNative(on, "/reads")).toBe(false);
    expect(await (await fetch(`${on.origin}/reads`)).json()).toEqual({ path: "/reads" });
    expect(await isNative(on, "/clock")).toBe(false);
  });

  it("a HEAD export, a page at the path or a middleware keeps the route dynamic", async () => {
    expect(await isNative(on, "/with-head")).toBe(false);
    const head = await fetch(`${on.origin}/with-head`, { method: "HEAD" });
    expect(head.headers.get("x-head")).toBe("own");
    expect(await isNative(on, "/dual")).toBe(false);
    const page = await fetch(`${on.origin}/dual`, { headers: { "sec-fetch-dest": "document" } });
    expect(await page.text()).toContain("dual page");
    expect(await isNative(on, "/guarded")).toBe(false);
    expect((await fetch(`${on.origin}/guarded`)).headers.get("x-mw")).toBe("ran");
  });

  it("a cors() middleware keeps the route dynamic, so every answer carries its headers", async () => {
    expect(await isNative(on, "/shared/text")).toBe(false);
    const res = await fetch(`${on.origin}/shared/text`, {
      headers: { origin: "https://app.example" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(await res.text()).toBe("shared");
    const preflight = await fetch(`${on.origin}/shared/text`, {
      method: "OPTIONS",
      headers: { origin: "https://app.example", "access-control-request-method": "GET" },
    });
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://app.example");
  });
});

// ---------------------------------------------------------------------------
// PRD-153 round 2: handlers under a root middleware, answered inside its chain
// ---------------------------------------------------------------------------

const CHAINED_APP: Record<string, string> = {
  "routes/_middleware.ts":
    `import { Fast } from "@fast/core/server";\n` +
    `export default async function (ctx, next) {\n` +
    `  if (ctx.request.headers.get("x-refuse") === "1") return new Response("refused", { status: 403 });\n` +
    `  ctx.user = { id: ctx.cookies.get("sid") ?? "anon" };\n` +
    `  const seen = ctx.url.pathname + ctx.url.search;\n` +
    `  ctx.url.searchParams.set("mw", "1");\n` +
    `  const response = await next();\n` +
    `  response.headers.set("X-Mw", seen);\n` +
    `  if (ctx.request.headers.get("x-quiet") === "1") return;\n` +
    `  return response;\n` +
    `}\n`,
  "routes/hits.ts": `let hits = 0;\n` + `export function GET() { hits += 1; return { hits }; }\n`,
  "routes/me.ts":
    `import { Fast } from "@fast/core/server";\n` +
    `export function GET({ url, query }) {\n` +
    `  return { user: Fast.server?.user ?? null, href: url.pathname + url.search, query };\n` +
    `}\n` +
    `export function POST({ body }) { return { body: body ?? null }; }\n`,
  "routes/users/[id].ts":
    `import { Fast } from "@fast/core/server";\n` +
    `export function GET({ params, url }) {\n` +
    `  return { id: params.id, user: Fast.server?.user ?? null, href: url.pathname + url.search };\n` +
    `}\n` +
    `export function DELETE() { throw new Error("delete failed"); }\n`,
};

describe("fast start - handlers inside a root middleware's chain", () => {
  let app: StartedApp;

  beforeAll(async () => {
    app = await startApp("chained", CHAINED_APP);
  }, 60_000);

  afterAll(async () => {
    await app?.stop();
  });

  it("a static path's handler runs inside the chain, reading what the middleware set", async () => {
    const res = await fetch(`${app.origin}/me?q=1`, { headers: { cookie: "sid=7" } });
    expect(res.headers.get("x-mw")).toBe("/me?q=1");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    // The handler's url is the request's, not the one the middleware edited.
    expect(await res.json()).toEqual({ user: { id: "7" }, href: "/me?q=1", query: { q: "1" } });
  });

  it("a pattern's handler runs inside the chain, with its own params", async () => {
    const res = await fetch(`${app.origin}/users/42`);
    expect(res.headers.get("x-mw")).toBe("/users/42");
    expect(await res.json()).toEqual({ id: "42", user: { id: "anon" }, href: "/users/42" });
  });

  it("a middleware's refusal answers before the handler runs", async () => {
    const before = (await (await fetch(`${app.origin}/hits`)).json()) as { hits: number };
    const refused = await fetch(`${app.origin}/hits`, { headers: { "x-refuse": "1" } });
    expect(refused.status).toBe(403);
    expect(await refused.text()).toBe("refused");
    const after = (await (await fetch(`${app.origin}/hits`)).json()) as { hits: number };
    expect(after.hits).toBe(before.hits + 1);
    const pattern = await fetch(`${app.origin}/users/1`, { headers: { "x-refuse": "1" } });
    expect(pattern.status).toBe(403);
  });

  it("a middleware returning nothing after next() answers with the handler's response", async () => {
    const res = await fetch(`${app.origin}/me`, { headers: { "x-quiet": "1" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-mw")).toBe("/me");
    expect(((await res.json()) as { href: string }).href).toBe("/me");
  });

  it("HEAD, a POST body and a handler's throw answer as before, inside the chain", async () => {
    const head = await fetch(`${app.origin}/me`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("x-mw")).toBe("/me");
    expect(await head.text()).toBe("");
    const posted = await fetch(`${app.origin}/me`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ a: 1 }),
    });
    expect(posted.headers.get("x-mw")).toBe("/me");
    expect(await posted.json()).toEqual({ body: { a: 1 } });
    const thrown = await fetch(`${app.origin}/users/1`, { method: "DELETE" });
    expect(thrown.status).toBe(500);
    expect(thrown.headers.get("x-mw")).toBe("/users/1");
    const refusedMethod = await fetch(`${app.origin}/users/1`, { method: "PUT" });
    expect(refusedMethod.status).toBe(405);
    expect(refusedMethod.headers.get("x-mw")).toBe("/users/1");
  });
});
