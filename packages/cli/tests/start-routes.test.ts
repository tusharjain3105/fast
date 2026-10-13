import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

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
  for (const [rel, body] of Object.entries(files)) write(rel, body);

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
async function expectPinnedFill(base: string, expected: string): Promise<void> {
  // The Host header does reach the request, as the handler shows.
  const echoed = await fetch(`${base}/api/host`, { headers: { host: "evil.example" } });
  expect(((await echoed.json()) as { url: string }).url).toContain("evil.example");

  const first = await fetch(`${base}/origin?q=1`, { headers: { host: "evil.example" } });
  expect(first.headers.get("x-fast-cache")).toBe("MISS");
  const firstBody = await first.text();
  expect(firstBody).toContain(`${expected}/origin?q=1 ${expected}`);
  expect(firstBody).not.toContain("evil.example");
  const second = await fetch(`${base}/origin?q=1`);
  expect(second.headers.get("x-fast-cache")).toBe("HIT");
  expect(await second.text()).toBe(firstBody);

  // A static page's fill sees its path without the query.
  const still = await fetch(`${base}/still/1?q=2`, { headers: { host: "evil.example" } });
  const stillBody = await still.text();
  expect(stillBody).toContain(`${expected}/still/1 ${expected}`);
  expect(stillBody).not.toContain("evil.example");
}

const MAIN_APP: Record<string, string> = {
  "routes/api/value.ts":
    `import { error } from "@fast/core";\n` +
    `export function GET({ query }) { return { ok: true, query }; }\n` +
    `export function POST({ body }) { return { body: body ?? null }; }\n` +
    `export function DELETE() { throw error(418, "teapot"); }\n` +
    `export async function PATCH() { throw new Error("patch failed"); }\n`,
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

  it("HEAD and a method Bun's router has no key for answer as the fetch fallback does", async () => {
    for (const method of ["HEAD", "PROPFIND"]) {
      const routed = await fetch(`${origin}/api/value`, { method });
      const fallback = await fetch(`${origin}/api/value/`, { method });
      expect(routed.status).toBe(fallback.status);
      expect(routed.headers.get("allow")).toBe(fallback.headers.get("allow"));
      expect(routed.headers.get("content-type")).toBe(fallback.headers.get("content-type"));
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

  it("a pre-rendered page sends the headers the fetch fallback sends", async () => {
    // The trailing slash misses Bun's router, so the fetch serves the same file.
    const routed = await fetch(`${origin}/frozen`);
    const fallback = await fetch(`${origin}/frozen/`);
    const headers = (res: Response): [string, string][] =>
      [...res.headers].filter(([name]) => !Object.is(name, "date"));
    expect(headers(routed)).toEqual(headers(fallback));
    expect(await routed.text()).toBe(await fallback.text());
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

  function headersOf(res: Response): [string, string][] {
    return [...res.headers].filter(([name]) => !Object.is(name, "date"));
  }

  beforeAll(async () => {
    pages = await startApp("start-ssr-pages", {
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
    const html = await routed.text();
    expect(html).toBe(await fallback.text());
    expect(html).toContain(
      '<!--outlet-0-start--><div class="shell"><!--outlet-1-start--><p>plain</p>',
    );
    expect(html).toContain('<script id="fast-state" type="application/json">{}</script>');
  });

  it("a page with bindings carries the same hydration state", async () => {
    const [routed, fallback] = await both("/reactive");
    const html = await routed.text();
    expect(html).toBe(await fallback.text());
    expect(html).toContain("&amp; more");
  });

  it("a page reads the request's headers and cookies through Fast.server", async () => {
    const init = { headers: { "x-who": "ada", cookie: "c=1" } };
    const [routed, fallback] = await both("/headers", init);
    const html = await routed.text();
    expect(html).toBe(await fallback.text());
    expect(html).toContain("<p>ada 1</p>");
  });

  it("a page that throws answers a 500 as the fetch fallback does", async () => {
    const [routed, fallback] = await both("/broken");
    expect(routed.status).toBe(500);
    expect(headersOf(routed)).toEqual(headersOf(fallback));
    expect(await routed.text()).toBe(await fallback.text());
  });

  it("a page with a loader answers as the fetch fallback does", async () => {
    const [routed, fallback] = await both("/loaded");
    expect(routed.status).toBe(fallback.status);
    expect(routed.headers.get("content-type")).toBe(fallback.headers.get("content-type"));
    const html = await routed.text();
    expect(html).toContain("<p>loader</p>");
    // The hydration state records the path each was asked for.
    expect(html).toBe((await fallback.text()).replace('"/loaded/"', '"/loaded"'));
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
    const data = await fetch(`${pages.origin}/plain`, { headers: { "x-fast-loader": "1" } });
    expect(data.headers.get("content-type")).toContain("application/json");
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
      "fast.config.ts": `export default { server: { origin: "https://shop.example" } };\n`,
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

  it("fast dev pins a fill to the server's own origin too", async () => {
    await expectPinnedFill(dev.origin, dev.origin);
  });
});

describe("fast start - a root catch-all route", () => {
  let catchAll: StartedApp;

  beforeAll(async () => {
    catchAll = await startApp("start-catch-all", {
      "routes/[...all].ts":
        `export function GET({ params }) { return { caught: params.all }; }\n` +
        `export function POST() { return { caught: "post" }; }\n`,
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

  it("does not take the rpc endpoint or Studio's prefix", async () => {
    const rpc = await fetch(`${catchAll.origin}/__fast/rpc`, { method: "POST", body: "{}" });
    expect(await rpc.text()).not.toContain("caught");
    const studio = await fetch(`${catchAll.origin}/__studio`);
    expect(studio.status).toBe(404);
    expect(await studio.text()).not.toContain("caught");
  });
});
