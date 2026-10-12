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
  const decoder = new TextDecoder();
  const reading = (async (): Promise<void> => {
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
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

    if (command === "start") {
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
    }
  });
}

describeCachedPages("dev");
describeCachedPages("start");
