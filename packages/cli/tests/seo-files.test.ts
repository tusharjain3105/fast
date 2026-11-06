import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { badParam, robotsTxt, SITEMAP_LIMIT, sitemapPaths, sitemapXml } from "../src/seo-files";
import { type AppServer, buildApp, serveApp, writeApp } from "./helpers/app-server";

// PRD-127 task 3: sitemap.xml and robots.txt, generated from the route table and params().

function page(
  path: string,
  module: Record<string, unknown> = {},
): {
  path: string;
  load: () => Promise<Record<string, unknown>>;
} {
  return { path, load: async () => module };
}

// ---------------------------------------------------------------------------
// Task 3: the documents
// ---------------------------------------------------------------------------

describe("sitemapPaths(): what the sitemap lists", () => {
  it("every static page, and each params() set of a dynamic page", async () => {
    expect(
      await sitemapPaths([
        page("/"),
        page("/about"),
        page("/blog/:slug", { params: () => [{ slug: "hello" }, { slug: "world" }] }),
        page("/docs/*rest", { params: async () => [{ rest: ["a", "b"] }] }),
      ]),
    ).toEqual(["/", "/about", "/blog/hello", "/blog/world", "/docs/a/b"]);
  });

  it("leaves out a dynamic page with no params(), and a page exporting sitemap = false", async () => {
    expect(
      await sitemapPaths([
        page("/users/:id"),
        page("/private", { sitemap: false }),
        page("/drafts/:id", { sitemap: false, params: () => [{ id: "1" }] }),
        page("/kept", { sitemap: true }),
      ]),
    ).toEqual(["/kept"]);
  });

  it("encodes param values, and skips a set missing a param", async () => {
    expect(
      await sitemapPaths([
        page("/tags/:tag", { params: () => [{ tag: "a b&c" }, { other: "x" }] }),
      ]),
    ).toEqual(["/tags/a%20b%26c"]);
  });

  it("lists a path once, and a page whose module fails to load is left out", async () => {
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      expect(
        await sitemapPaths([
          page("/"),
          page("/"),
          {
            path: "/broken/:id",
            load: async () => {
              throw new Error("boom");
            },
          },
        ]),
      ).toEqual(["/"]);
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
  });
});

describe("sitemapXml() and robotsTxt(): the documents", () => {
  it("absolute, XML-escaped URLs in a urlset", () => {
    expect(sitemapXml(["/", "/a&b", "/q'\"<>"], "https://example.com")).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        "  <url><loc>https://example.com/</loc></url>",
        "  <url><loc>https://example.com/a&amp;b</loc></url>",
        "  <url><loc>https://example.com/q&apos;%22%3C%3E</loc></url>",
        "</urlset>",
        "",
      ].join("\n"),
    );
  });

  it("robots.txt allows every crawler and names the sitemap when there is one", () => {
    expect(robotsTxt("https://example.com/sitemap.xml")).toBe(
      "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n",
    );
    expect(robotsTxt(undefined)).toBe("User-agent: *\nAllow: /\n");
  });
});

// ---------------------------------------------------------------------------
// Task 3: fast build, fast dev and fast start
// ---------------------------------------------------------------------------

const PAGES: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/about.tsx": `export default function About() { return <p>about</p>; }\n`,
  "routes/blog/[slug].tsx": `export function params() { return [{ slug: "hello" }, { slug: "a&b" }]; }
export default function Post() { return <p>post</p>; }
`,
  "routes/users/[id].tsx": `export default function User() { return <p>user</p>; }\n`,
  "routes/account.tsx": `export const sitemap = false;
export default function Account() { return <p>account</p>; }
`,
  "routes/api/ping.ts": `export function GET() { return { ok: true }; }\n`,
};

const EXPECTED_SITEMAP = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  "  <url><loc>https://example.com/</loc></url>",
  "  <url><loc>https://example.com/about</loc></url>",
  "  <url><loc>https://example.com/blog/hello</loc></url>",
  "  <url><loc>https://example.com/blog/a%26b</loc></url>",
  "</urlset>",
  "",
].join("\n");

const EXPECTED_ROBOTS = "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml\n";

function config(seo: string, origin = `server: { origin: "https://example.com" }, `): string {
  return `export default { ${origin}seo: ${seo} };\n`;
}

async function body(
  server: AppServer,
  path: string,
): Promise<{ status: number; text: string; type: string }> {
  const res = await fetch(`${server.origin}${path}`);
  return {
    status: res.status,
    text: await res.text(),
    type: res.headers.get("content-type") ?? "",
  };
}

describe("seo files: generated from the route table", () => {
  let dir: string;
  let dev: AppServer;
  let start: AppServer;
  let buildOutput: string;

  beforeAll(async () => {
    dir = writeApp("seo-files", { ...PAGES, "fast.config.ts": config(`{ description: "x" }`) });
    const built = buildApp(dir);
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    buildOutput = built.output;
    start = await serveApp(dir, "start");
    dev = await serveApp(dir, "dev");
  });

  afterAll(async () => {
    await dev?.stop();
    await start?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("fast build writes sitemap.xml and robots.txt beside the public files", () => {
    const pub = join(dir, ".fast", "dist", "public");
    expect(readFileSync(join(pub, "sitemap.xml"), "utf8")).toBe(EXPECTED_SITEMAP);
    expect(readFileSync(join(pub, "robots.txt"), "utf8")).toBe(EXPECTED_ROBOTS);
    expect(buildOutput).toContain("sitemap.xml");
  });

  it("fast dev and fast start serve the same documents", async () => {
    for (const server of [dev, start]) {
      const sitemap = await body(server, "/sitemap.xml");
      expect(sitemap.status).toBe(200);
      expect(sitemap.type).toContain("xml");
      expect(sitemap.text).toBe(EXPECTED_SITEMAP);
      const robots = await body(server, "/robots.txt");
      expect(robots.status).toBe(200);
      expect(robots.type).toContain("text/plain");
      expect(robots.text).toBe(EXPECTED_ROBOTS);
    }
  });
});

describe("seo files: a file in public/ wins", () => {
  let dir: string;
  let dev: AppServer;
  let start: AppServer;

  beforeAll(async () => {
    dir = writeApp("seo-public", {
      ...PAGES,
      "fast.config.ts": config(`{}`),
      "public/robots.txt": "User-agent: *\nDisallow: /\n",
      "public/sitemap.xml": "<urlset>hand written</urlset>\n",
    });
    const built = buildApp(dir);
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    start = await serveApp(dir, "start");
    dev = await serveApp(dir, "dev");
  });

  afterAll(async () => {
    await dev?.stop();
    await start?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("dev, start and the build all keep the hand-written files", async () => {
    const pub = join(dir, ".fast", "dist", "public");
    expect(readFileSync(join(pub, "robots.txt"), "utf8")).toBe("User-agent: *\nDisallow: /\n");
    expect(readFileSync(join(pub, "sitemap.xml"), "utf8")).toBe("<urlset>hand written</urlset>\n");
    for (const server of [dev, start]) {
      expect((await body(server, "/robots.txt")).text).toBe("User-agent: *\nDisallow: /\n");
      expect((await body(server, "/sitemap.xml")).text).toBe("<urlset>hand written</urlset>\n");
    }
  });

  it("fast dev says so once per file", async () => {
    await body(dev, "/robots.txt");
    await body(dev, "/robots.txt");
    const out = dev.output();
    expect(out.match(/public\/robots\.txt is served in place of the generated one/g)).toHaveLength(
      1,
    );
    expect(out.match(/public\/sitemap\.xml is served in place of the generated one/g)).toHaveLength(
      1,
    );
  });
});

describe("seo files: turned off, or no origin", () => {
  let dirs: string[] = [];

  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it("sitemap: false and robots: false: neither is written or served", async () => {
    const dir = writeApp("seo-off-files", {
      ...PAGES,
      "fast.config.ts": config(`{ sitemap: false, robots: false }`),
    });
    dirs.push(dir);
    const built = buildApp(dir);
    expect(built.exitCode).toBe(0);
    const pub = join(dir, ".fast", "dist", "public");
    expect(existsSync(join(pub, "sitemap.xml"))).toBe(false);
    expect(existsSync(join(pub, "robots.txt"))).toBe(false);
    const dev = await serveApp(dir, "dev");
    try {
      expect((await body(dev, "/sitemap.xml")).status).toBe(404);
      expect((await body(dev, "/robots.txt")).status).toBe(404);
    } finally {
      await dev.stop();
    }
  });

  it("sitemap: false alone: robots.txt names no sitemap", async () => {
    const dir = writeApp("seo-robots-only", {
      ...PAGES,
      "fast.config.ts": config(`{ sitemap: false }`),
    });
    dirs.push(dir);
    expect(buildApp(dir).exitCode).toBe(0);
    expect(readFileSync(join(dir, ".fast", "dist", "public", "robots.txt"), "utf8")).toBe(
      "User-agent: *\nAllow: /\n",
    );
  });

  it("no server.origin: no sitemap, one build warning, robots.txt without a Sitemap line", async () => {
    const dir = writeApp("seo-no-origin", { ...PAGES, "fast.config.ts": config(`{}`, "") });
    dirs.push(dir);
    const built = buildApp(dir);
    expect(built.exitCode).toBe(0);
    const warnings = built.output.match(/No sitemap\.xml written/g) ?? [];
    expect(warnings).toHaveLength(1);
    expect(built.output).toContain("set server.origin in fast.config.ts");
    const pub = join(dir, ".fast", "dist", "public");
    expect(existsSync(join(pub, "sitemap.xml"))).toBe(false);
    expect(readFileSync(join(pub, "robots.txt"), "utf8")).toBe("User-agent: *\nAllow: /\n");
    const dev = await serveApp(dir, "dev");
    try {
      expect((await body(dev, "/sitemap.xml")).status).toBe(404);
      expect((await body(dev, "/robots.txt")).text).toBe("User-agent: *\nAllow: /\n");
    } finally {
      await dev.stop();
    }
  });
});

describe("fast build: create-fast's placeholders", () => {
  it("warns naming each key and the file while they remain", () => {
    const dir = writeApp("seo-placeholders", {
      ...PAGES,
      "fast.config.ts": `export default {
  server: { origin: "https://example.com" },
  seo: { description: "TODO: one sentence about My App", image: "/og.png" },
};
`,
    });
    try {
      const built = buildApp(dir);
      expect(built.exitCode).toBe(0);
      expect(built.output).toContain("fast.config.ts server.origin is still the placeholder");
      expect(built.output).toContain('fast.config.ts seo.description still starts with "TODO"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// PRD-127 review 1: a pre-rendered page's canonical, its file and the sitemap agree
// ---------------------------------------------------------------------------

const AWKWARD = ["a&b", "a?b", "a#b", "a b", "héllo"];

describe("static pages with awkward param values", () => {
  let dir: string;
  let start: AppServer;

  beforeAll(async () => {
    dir = writeApp("seo-awkward", {
      "fast.config.ts": config(`{}`),
      "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
      "routes/p/[id].tsx": `export const renderMode = "static";
export function params() { return ${JSON.stringify(AWKWARD.map((id) => ({ id })))}; }
export default function P(props: { params: { id: string } }) { return <p>id {props.params.id}</p>; }
`,
    });
    const built = buildApp(dir);
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    start = await serveApp(dir, "start");
  });

  afterAll(async () => {
    await start?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes each page at its encoded path, with the canonical the sitemap lists", () => {
    const dist = join(dir, ".fast", "dist");
    const sitemap = readFileSync(join(dist, "public", "sitemap.xml"), "utf8");
    for (const id of AWKWARD) {
      const encoded = encodeURIComponent(id);
      const url = `https://example.com/p/${encoded}`;
      const file = join(dist, "static", "p", encoded, "index.html");
      expect(existsSync(file)).toBe(true);
      const html = readFileSync(file, "utf8");
      expect(html).toContain(`<link rel="canonical" href="${url}">`);
      expect(html).toContain(`<meta property="og:url" content="${url}">`);
      expect(sitemap).toContain(`<loc>${url}</loc>`);
    }
  });

  it("fast start serves the pre-rendered file for the encoded and the raw request path", async () => {
    for (const path of [
      "/p/a%26b",
      "/p/a&b",
      "/p/a%20b",
      "/p/h%C3%A9llo",
      "/p/a%3Fb",
      "/p/a%23b",
    ]) {
      const res = await fetch(`${start.origin}${path}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-fast-cache")).toBe("HIT");
    }
  });
});

// ---------------------------------------------------------------------------
// PRD-127 review 3: a params() that throws leaves its page out, with one warning
// ---------------------------------------------------------------------------

describe("sitemapPaths(): a params() that throws", () => {
  it("leaves that page out and warns once, naming the page and the error", async () => {
    const warnings: string[] = [];
    const paths = await sitemapPaths(
      [
        page("/"),
        page("/a/:id", {
          params: () => {
            throw new Error("db down");
          },
        }),
        page("/b/:id", { params: async () => Promise.reject(new Error("timeout")) }),
        page("/c/:id", { params: () => [{ id: "1" }] }),
      ],
      (message) => warnings.push(message),
    );
    expect(paths).toEqual(["/", "/c/1"]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("/a/:id");
    expect(warnings[0]).toContain("db down");
    expect(warnings[1]).toContain("/b/:id");
    expect(warnings[1]).toContain("timeout");
  });
});

describe("seo files: a params() that throws in an app", () => {
  let dir: string;
  let dev: AppServer;
  let buildOutput: string;

  beforeAll(async () => {
    dir = writeApp("seo-throwing-params", {
      ...PAGES,
      "fast.config.ts": config(`{}`),
      "routes/broken/[id].tsx": `export function params(): { id: string }[] { throw new Error("params exploded"); }
export default function Broken() { return <p>broken</p>; }
`,
    });
    const built = buildApp(dir);
    buildOutput = built.output;
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    dev = await serveApp(dir, "dev");
  });

  afterAll(async () => {
    await dev?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("fast build writes the sitemap without the page and warns once", () => {
    expect(readFileSync(join(dir, ".fast", "dist", "public", "sitemap.xml"), "utf8")).toBe(
      EXPECTED_SITEMAP,
    );
    expect(buildOutput.match(/\/broken\/:id.*params exploded/g)).toHaveLength(1);
  });

  it("fast dev serves the sitemap and warns once, however often it is asked", async () => {
    for (let i = 0; i < 2; i++) {
      const sitemap = await body(dev, "/sitemap.xml");
      expect(sitemap.status).toBe(200);
      expect(sitemap.text).toBe(EXPECTED_SITEMAP);
    }
    expect(dev.output().match(/\/broken\/:id.*params exploded/g)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// PRD-127 review 4: a param value that is not a URL segment
// ---------------------------------------------------------------------------

describe("badParam(): values that are not a URL segment", () => {
  it("names the first empty, dot or slashed value, a catch-all part by part", () => {
    for (const value of ["", ".", "..", "a/b"]) {
      expect(badParam("/p/:id", { id: value })).toEqual({ name: "id", value });
    }
    expect(badParam("/docs/*rest", { rest: ["a", ".."] })).toEqual({ name: "rest", value: ".." });
    expect(badParam("/docs/*rest", { rest: [] })).toEqual({ name: "rest", value: "" });
    expect(badParam("/p/:id", { id: "a..b" })).toBeNull();
    expect(badParam("/docs/*rest", { rest: ["a", "b"] })).toBeNull();
  });

  it("sitemapPaths(): leaves such sets out, with one warning per page", async () => {
    const warnings: string[] = [];
    const paths = await sitemapPaths(
      [
        page("/p/:id", {
          params: () => [{ id: ".." }, { id: "" }, { id: "a/b" }, { id: "." }, { id: "ok" }],
        }),
        page("/docs/*rest", { params: () => [{ rest: ["a", ".."] }, { rest: ["a", "b"] }] }),
      ],
      (message) => warnings.push(message),
    );
    expect(paths).toEqual(["/p/ok", "/docs/a/b"]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("/p/:id");
    expect(warnings[0]).toContain('".."');
  });
});

describe('fast build: a static page whose params() gives ".."', () => {
  let dir: string;

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("stops with an error naming the page and the value, and the home page survives", () => {
    dir = writeApp("seo-dotdot", {
      "routes/index.tsx": `export const renderMode = "static";
export default function Home() { return <p>the real home</p>; }
`,
      "routes/p/[id].tsx": `export const renderMode = "static";
export function params() { return [{ id: "fine" }, { id: ".." }]; }
export default function P() { return <p>impostor</p>; }
`,
    });
    const built = buildApp(dir);
    expect(built.exitCode).toBe(1);
    expect(built.output).toContain("/p/:id");
    expect(built.output).toContain('id = ".."');
    const home = join(dir, ".fast", "dist", "static", "index.html");
    if (existsSync(home)) {
      expect(readFileSync(home, "utf8")).toContain("the real home");
      expect(readFileSync(home, "utf8")).not.toContain("impostor");
    }
  });
});

// ---------------------------------------------------------------------------
// PRD-127 review 5: at most 50,000 URLs
// ---------------------------------------------------------------------------

describe("sitemapPaths(): the 50,000 URL limit", () => {
  it("keeps the first 50,000 and warns once", async () => {
    const warnings: string[] = [];
    const sets = Array.from({ length: 50_002 }, (_, i) => ({ id: String(i) }));
    const paths = await sitemapPaths(
      [page("/"), page("/items/:id", { params: () => sets })],
      (message) => warnings.push(message),
    );
    expect(paths).toHaveLength(SITEMAP_LIMIT);
    expect(SITEMAP_LIMIT).toBe(50_000);
    expect(paths[0]).toBe("/");
    expect(paths.at(-1)).toBe("/items/49998");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("50,000");
    expect(warnings[0]).toContain("50,003");
  });

  it("exactly 50,000: no warning", async () => {
    const warnings: string[] = [];
    const sets = Array.from({ length: 50_000 }, (_, i) => ({ id: String(i) }));
    const paths = await sitemapPaths([page("/items/:id", { params: () => sets })], (message) =>
      warnings.push(message),
    );
    expect(paths).toHaveLength(50_000);
    expect(warnings).toEqual([]);
  });
});
