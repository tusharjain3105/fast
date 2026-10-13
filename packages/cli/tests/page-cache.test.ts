// PRD-105: cached pages, end to end through `fast dev` and `fast build` + `fast start`.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

// Every loader bumps a per-process counter that /calls reports, so a test can
// tell a cache hit (no loader call) from a re-render that happens to match.
const COUNT = `function count(name: string): number {
  const g = globalThis as { __calls?: Record<string, number> };
  g.__calls ??= {};
  g.__calls[name] = (g.__calls[name] ?? 0) + 1;
  return g.__calls[name];
}
`;

function loaderPage(name: string, exports: string): string {
  return `import type { PageProps } from "@fast/core";
${COUNT}
${exports}
export async function loader() {
  return { n: count(${JSON.stringify(name)}) };
}
export default function Page({ data }: PageProps<typeof loader>): Node {
  return <p data-testid="out">{\`${name} n=\${data.n}\`}</p>;
}
`;
}

const ISR = `export const renderMode = "isr";\nexport const revalidate = 60;`;

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "page-cache", type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core", strict: true },
  }),
  "routes/index.tsx": `export default function Home(): Node { return <p>home</p>; }\n`,
  "routes/calls.ts": `export function GET(): Record<string, number> {
  return (globalThis as { __calls?: Record<string, number> }).__calls ?? {};
}
`,
  "routes/isr/index.tsx": loaderPage("isr", ISR),
  "routes/zero/index.tsx": loaderPage(
    "zero",
    `export const renderMode = "isr";\nexport const revalidate = 0;`,
  ),
  "routes/fixed/index.tsx": loaderPage("fixed", `export const renderMode = "static";`),
  "routes/cookie/index.tsx": loaderPage("cookie", ISR),
  "routes/cookie/_middleware.ts": `import type { Middleware } from "@fast/core/server";
const middleware: Middleware = async (_ctx, next) => {
  const response = await next();
  response.headers.append("Set-Cookie", "sid=abc; Path=/");
  return response;
};
export default middleware;
`,
  "routes/boom/index.tsx": `${COUNT}
${ISR}
export async function loader() {
  if (count("boom") === 1) throw new Error("first loader call fails");
  return { ok: true };
}
export default function Boom(): Node { return <p>boom recovered</p>; }
`,
  "routes/posts/[slug].tsx": `import type { PageProps } from "@fast/core";
${COUNT}
export const renderMode = "static";
export function params(): Array<{ slug: string }> {
  return [{ slug: "first" }];
}
export async function loader({ params }: { params: { slug: string } }) {
  count("post");
  return { title: \`Post \${params.slug}\` };
}
export default function Post({ data }: PageProps<typeof loader>): Node {
  return <h1 data-testid="title">{data.title}</h1>;
}
`,
  // Pre-rendered, behind a middleware that sets a cookie.
  "routes/members/[slug].tsx": `export const renderMode = "static";
export function params(): Array<{ slug: string }> {
  return [{ slug: "one" }];
}
export default function Member({ slug }: { slug: string }): Node {
  return <p>{\`member \${slug}\`}</p>;
}
`,
  "routes/members/_middleware.ts": `import type { Middleware } from "@fast/core/server";
const middleware: Middleware = async (_ctx, next) => {
  const response = await next();
  response.headers.append("Set-Cookie", "seen=1; Path=/");
  return response;
};
export default middleware;
`,
  // Per-user loaders on cached pages: never cached.
  "routes/me/index.tsx": `import type { LoaderArgs, PageProps } from "@fast/core";
${COUNT}
${ISR}
export async function loader({ request }: LoaderArgs) {
  count("me");
  return { user: request.headers.get("cookie") ?? "nobody" };
}
export default function Me({ data }: PageProps<typeof loader>): Node {
  return <p>{\`user \${data.user}\`}</p>;
}
`,
  "routes/greet/index.tsx": `import { Dynamic, type LoaderArgs, type PageProps } from "@fast/core";
export const renderMode = "ppr";
export async function loader({ request }: LoaderArgs) {
  return { user: request.headers.get("cookie") ?? "nobody" };
}
export default function Greet({ data }: PageProps<typeof loader>): Node {
  return (
    <section>
      <h1>shared shell</h1>
      <Dynamic fallback={<p>wait</p>}>
        <p>{\`hello \${data.user}\`}</p>
      </Dynamic>
    </section>
  );
}
`,
  // Request reads through each route Fast offers (review fix E and F).
  "routes/r-cookies/index.tsx": `import { Fast, type PageProps } from "@fast/core";
${ISR}
export async function loader() {
  return { user: Fast.server?.cookies.get("u") ?? "nobody" };
}
export default function Page({ data }: PageProps<typeof loader>): Node {
  return <p>{\`cookies \${data.user}\`}</p>;
}
`,
  "routes/r-session/_middleware.ts": `import type { Middleware } from "@fast/core/server";
const middleware: Middleware = async (ctx, next) => {
  ctx.session = { name: ctx.cookies.get("u") ?? "nobody" };
  return next();
};
export default middleware;
`,
  "routes/r-session/index.tsx": `import { Fast, type PageProps } from "@fast/core";
${ISR}
export async function loader() {
  return { user: (Fast.server?.session as { name: string } | null)?.name ?? "nobody" };
}
export default function Page({ data }: PageProps<typeof loader>): Node {
  return <p>{\`session \${data.user}\`}</p>;
}
`,
  "lib/who.ts": `import { Fast } from "@fast/core";
export function whoAmI(): string {
  return Fast.server?.headers.cookie ?? "nobody";
}
`,
  "routes/r-helper/index.tsx": `import type { PageProps } from "@fast/core";
import { whoAmI } from "../../lib/who";
${ISR}
export async function loader() {
  await new Promise((resolve) => setTimeout(resolve, 1));
  return { user: whoAmI() };
}
export default function Page({ data }: PageProps<typeof loader>): Node {
  return <p>{\`helper \${data.user}\`}</p>;
}
`,
  "routes/r-regen/index.tsx": `import { Fast, type PageProps } from "@fast/core";
${COUNT}
export const renderMode = "isr";
export const revalidate = 1;
export async function loader() {
  const n = count("regen");
  // Only the regenerations read the request.
  if (n >= 2) Fast.server?.cookies.get("u");
  return { n };
}
export default function Page({ data }: PageProps<typeof loader>): Node {
  return <p>{\`regen n=\${data.n}\`}</p>;
}
`,
  "routes/r-render/index.tsx": `import { Fast } from "@fast/core";
${ISR}
export default function Page(): Node {
  return <p>{\`render \${Fast.server?.cookies.get("u") ?? "nobody"}\`}</p>;
}
`,
  // A static page filled from a URL with a query (review fix B).
  "routes/bare/index.tsx": `import { type LoaderArgs, type PageProps, url } from "@fast/core";
export const renderMode = "static";
export async function loader({ request }: LoaderArgs) {
  return { search: new URL(request.url).search };
}
export default function Bare({ data }: PageProps<typeof loader>): Node {
  return <p>{\`loader=[\${data.search}] component=[\${url.query.ref ?? ""}]\`}</p>;
}
`,
  // What a static page's loader is handed.
  "routes/plain/index.tsx": `import type { LoaderArgs, PageProps } from "@fast/core";
export const renderMode = "static";
export async function loader({ url, query }: LoaderArgs) {
  return { search: url.search, keys: Object.keys(query).length };
}
export default function Plain({ data }: PageProps<typeof loader>): Node {
  return <p>{\`search=[\${data.search}] keys=\${data.keys}\`}</p>;
}
`,
};

let app: string;

beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-page-cache-")));
  for (const [file, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), body);
  }
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
});

afterAll(() => {
  rmSync(app, { recursive: true, force: true });
});

interface StartedServer {
  origin: string;
  /** Everything the server printed, stdout and stderr. */
  output: () => string;
  get: (path: string) => Promise<Response>;
  calls: () => Promise<Record<string, number | undefined>>;
  stop: () => Promise<void>;
}

async function startServer(command: "dev" | "start"): Promise<StartedServer> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  let err = "";
  const reading = (async (): Promise<void> => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  const readingErr = (async (): Promise<void> => {
    const decoder = new TextDecoder();
    for await (const chunk of proc.stderr) err += decoder.decode(chunk);
  })();
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
    await readingErr;
  };
  const deadline = Date.now() + 20_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await Bun.sleep(25);
  }
  if (origin === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  const base = origin;
  return {
    origin: base,
    output: () => out + err,
    get: (path) => fetch(`${base}${path}`),
    calls: async () =>
      (await (await fetch(`${base}/calls`)).json()) as Record<string, number | undefined>,
    stop,
  };
}

function describeCachedPages(command: "dev" | "start"): void {
  describe(`fast ${command} — cached pages`, () => {
    let server: StartedServer;

    beforeAll(async () => {
      if (command === "start") {
        const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: app });
        if (built.exitCode !== 0) {
          throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
        }
      }
      server = await startServer(command);
    }, 120_000);

    afterAll(async () => {
      await server.stop();
    });

    it("isr — MISS then HIT, the loader runs once, and the hit still carries its data", async () => {
      const miss = await server.get("/isr");
      const hit = await server.get("/isr");
      expect(miss.headers.get("x-fast-cache")).toBe("MISS");
      expect(hit.headers.get("x-fast-cache")).toBe("HIT");
      expect(hit.headers.get("cache-control")).toBe(
        "public, s-maxage=60, stale-while-revalidate=86400",
      );
      const html = await hit.text();
      expect(html).toContain("isr n=1");
      expect(html).toContain('"fast:loader":{"href":"/isr","data":{"n":1}}');
      expect((await server.calls()).isr).toBe(1);
    });

    it("isr — the query string is part of the key, in any parameter order", async () => {
      const a = await server.get("/isr?q=a&z=1");
      const sameA = await server.get("/isr?z=1&q=a");
      const b = await server.get("/isr?q=b");
      expect(a.headers.get("x-fast-cache")).toBe("MISS");
      expect(sameA.headers.get("x-fast-cache")).toBe("HIT");
      expect(b.headers.get("x-fast-cache")).toBe("MISS");
    });

    it("revalidate = 0 — the loader and the render run on every request", async () => {
      await server.get("/zero");
      const second = await server.get("/zero");
      expect(await second.text()).toContain("zero n=2");
      expect(second.headers.get("cache-control")).toBeNull();
    });

    it("static — the loader runs once, the query is ignored, with the static Cache-Control", async () => {
      await server.get("/fixed");
      const hit = await server.get("/fixed?ignored=1");
      expect(hit.headers.get("x-fast-cache")).toBe("HIT");
      expect(hit.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
      expect(await hit.text()).toContain("fixed n=1");
      // A built app pre-rendered it at `fast build`, so its server never runs the loader.
      expect((await server.calls()).fixed).toBe(command === "dev" ? 1 : undefined);
    });

    it("a cacheable page whose middleware sets a cookie is private, no-store", async () => {
      const response = await server.get("/cookie");
      expect(response.headers.get("set-cookie")).toContain("sid=abc");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    });

    it("a throwing loader gets the error page and is not cached", async () => {
      const first = await server.get("/boom");
      expect(first.status).toBe(500);
      const second = await server.get("/boom");
      expect(second.status).toBe(200);
      expect(second.headers.get("x-fast-cache")).toBe("MISS");
      expect(await second.text()).toContain("boom recovered");
    });

    it("a cached page whose loader reads a cookie is BYPASS, and each user gets their own data", async () => {
      const ada = await fetch(`${server.origin}/me`, { headers: { cookie: "u=ada" } });
      const grace = await fetch(`${server.origin}/me`, { headers: { cookie: "u=grace" } });
      expect(ada.headers.get("x-fast-cache")).toBe("BYPASS");
      expect(ada.headers.get("cache-control")).toBe("private, no-store");
      expect(await ada.text()).toContain("user u=ada");
      const graceHtml = await grace.text();
      expect(graceHtml).toContain("user u=grace");
      expect(graceHtml).not.toContain("u=ada");
      expect((await server.calls()).me).toBe(2);
      // Once per page and process: the full hint in dev, one line in production.
      const warnings = server.output().split("[cache] routes/me/index.tsx").length - 1;
      expect(warnings).toBe(1);
      expect(server.output()).toContain('read header "cookie"');
      if (command === "dev") {
        expect(server.output()).toContain("move per-user parts into <Dynamic>");
      } else {
        expect(server.output()).toContain("[cache] routes/me/index.tsx served BYPASS");
      }
    });

    it("ppr — a hole fed by a cookie-reading loader never shows user A's data to user B", async () => {
      const a = await fetch(`${server.origin}/greet`, { headers: { cookie: "u=user-a" } });
      const b = await fetch(`${server.origin}/greet`, { headers: { cookie: "u=user-b" } });
      expect(a.headers.get("x-fast-cache")).toBe("BYPASS");
      expect(await a.text()).toContain("hello u=user-a");
      const html = await b.text();
      expect(html).toContain("hello u=user-b");
      expect(html).not.toContain("user-a");
    });

    for (const [path, label] of [
      ["/r-cookies", "cookies"],
      ["/r-session", "session"],
      ["/r-helper", "helper"],
      ["/r-render", "render"],
    ] as const) {
      it(`a read through ${label} makes the page BYPASS, and each user gets their own`, async () => {
        const a = await fetch(`${server.origin}${path}`, { headers: { cookie: "u=ann" } });
        const b = await fetch(`${server.origin}${path}`, { headers: { cookie: "u=bob" } });
        expect(a.headers.get("x-fast-cache")).toBe("BYPASS");
        expect(b.headers.get("x-fast-cache")).toBe("BYPASS");
        expect(await a.text()).toContain("ann");
        const html = await b.text();
        expect(html).toContain("bob");
        expect(html).not.toContain("ann");
      });
    }

    it("an ISR regeneration that reads the request drops the entry: STALE, then BYPASS", async () => {
      const first = await server.get("/r-regen");
      expect(first.headers.get("x-fast-cache")).toBe("MISS");
      await Bun.sleep(1100);
      const stale = await fetch(`${server.origin}/r-regen`, { headers: { cookie: "u=ann" } });
      expect(stale.headers.get("x-fast-cache")).toBe("STALE");
      await Bun.sleep(200);
      const next = await fetch(`${server.origin}/r-regen`, { headers: { cookie: "u=bob" } });
      expect(next.headers.get("x-fast-cache")).toBe("BYPASS");
      expect(await next.text()).toContain("regen n=3");
    });

    it("static — filled from a URL with a query, neither the loader nor a component sees it", async () => {
      const response = await server.get("/bare?ref=x");
      const html = await response.text();
      expect(html).toContain("loader=[] component=[]");
      expect(response.headers.get("x-fast-cache")).not.toBe("BYPASS");
    });

    it("static — the loader sees no query, and the data is recorded for the path alone", async () => {
      const html = await (await server.get("/plain?q=1")).text();
      expect(html).toContain("search=[] keys=0");
      expect(html).toContain('"fast:loader":{"href":"/plain"');
    });

    it("isr — the hydration href is the cache key's form of the URL", async () => {
      const html = await (await server.get("/isr?z=9&c=3")).text();
      expect(html).toContain('"fast:loader":{"href":"/isr?c=3&z=9"');
    });

    it("a client navigation's data request is served from the cache on a hit", async () => {
      await server.get("/isr?nav=1");
      const before = (await server.calls()).isr ?? 0;
      const reply = await fetch(`${server.origin}/isr?nav=1`, {
        headers: { "X-Fast-Nav": "1", "X-Fast-Loader": "1" },
      });
      expect(await reply.json()).toEqual({ data: { n: before } });
      expect((await server.calls()).isr).toBe(before);
    });

    it("a data request for a BYPASS page runs the loader live", async () => {
      const reply = await fetch(`${server.origin}/me`, {
        headers: { "X-Fast-Nav": "1", "X-Fast-Loader": "1", cookie: "u=live" },
      });
      expect(await reply.json()).toEqual({ data: { user: "u=live" } });
    });

    if (command === "start") {
      it("a pre-rendered page whose middleware sets a cookie is private, no-store", async () => {
        const response = await server.get("/members/one");
        expect(response.headers.get("x-fast-cache")).toBe("HIT");
        expect(response.headers.get("set-cookie")).toContain("seen=1");
        expect(response.headers.get("cache-control")).toBe("private, no-store");
      });

      it("a pre-rendered static page holds its loader data and is served as a HIT", async () => {
        const response = await server.get("/posts/first");
        expect(response.headers.get("x-fast-cache")).toBe("HIT");
        expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
        const html = await response.text();
        expect(html).toContain("Post first");
        expect(html).toContain('"fast:loader":{"href":"/posts/first"');
        // Built at `fast build`: this server never ran the loader.
        expect((await server.calls()).post).toBeUndefined();
      });

      // After the test above: this one runs the loader on the server.
      it("a data request for a pre-rendered page is answered by the route, not the file", async () => {
        const reply = await fetch(`${server.origin}/posts/first`, {
          headers: { "X-Fast-Nav": "1", "X-Fast-Loader": "1" },
        });
        expect(reply.headers.get("content-type")).toContain("application/json");
        expect(await reply.json()).toEqual({ data: { title: "Post first" } });
      });
    }
  });
}

describeCachedPages("dev");
describeCachedPages("start");
