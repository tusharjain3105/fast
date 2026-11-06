import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { type AppServer, buildApp, serveApp, writeApp } from "./helpers/app-server";

// PRD-127 task 2: the SEO head tags in fast dev, fast start and fast build, in every render
// mode, and in the server-navigation partial.

const EVIL = `"><script>alert(1)</script>`;
const EVIL_ATTR = `&quot;><script>alert(1)</script>`;

const FILES: Record<string, string> = {
  "fast.config.ts": `export default {
  title: "My App",
  titleTemplate: "%s | My App",
  server: { origin: "https://example.com" },
  seo: { description: "Default description", image: "/og.png" },
};
`,
  "routes/_layout.tsx": `export default function Layout(props: { children: unknown }) {
  return <main>{props.children}</main>;
}
`,
  "routes/index.tsx": `export const title = "Home";

export default function Home() { return <p>home</p>; }
`,
  "routes/blog/[slug].tsx": `export function loader(ctx: { params: { slug: string } }) {
  return { post: { title: "Hello", summary: "How we built it", cover: "/covers/" + ctx.params.slug + ".png" } };
}
export const title = (_p: unknown, { data }: { data: { post: { title: string } } }) => data.post.title;
export const description = (_p: unknown, { data }: { data: { post: { summary: string } } }) => data.post.summary;
export const image = (_p: unknown, { data }: { data: { post: { cover: string } } }) => data.post.cover;

export default function Post() { return <p>post</p>; }
`,
  "routes/fixed.tsx": `export const renderMode = "static";
export const title = "Fixed";
export const description = "A fixed page";

export default function Fixed() { return <p>fixed</p>; }
`,
  "routes/docs/[name].tsx": `export const renderMode = "static";
export function params() { return [{ name: "intro" }]; }
export const description = (p: { name: string }) => "Docs: " + p.name;
export const image = "https://cdn.example.org/docs.png";

export default function Doc() { return <p>doc</p>; }
`,
  "routes/fresh.tsx": `export const renderMode = "isr";
export const revalidate = 60;
export const description = "Fresh";

export default function Fresh() { return <p>fresh</p>; }
`,
  "routes/partial.tsx": `export const renderMode = "ppr";
export const description = "Partial";

export default function Partial() { return <p>partial</p>; }
`,
  "routes/evil.tsx": `export const title = ${JSON.stringify(EVIL)};
export const description = ${JSON.stringify(EVIL)};
export const image = "javascript:alert(1)";

export default function Evil() { return <p>evil</p>; }
`,
  "routes/served.tsx": `export const navigation = "server";
export const title = "Served";
export const description = "Served description";

export default function Served() { return <p>served</p>; }
`,
};

function headOf(html: string): string {
  return html.slice(0, html.indexOf("</head>"));
}

function meta(head: string, key: string): string | undefined {
  const pattern = new RegExp(`<meta (?:name|property)="${key}" content="([^"]*)">`);
  return pattern.exec(head)?.[1];
}

function canonical(head: string): string | undefined {
  return /<link rel="canonical" href="([^"]*)">/.exec(head)?.[1];
}

async function headAt(server: AppServer, path: string): Promise<string> {
  const res = await fetch(`${server.origin}${path}`);
  expect(res.status).toBe(200);
  return headOf(await res.text());
}

function expectPostTags(head: string): void {
  expect(meta(head, "description")).toBe("How we built it");
  expect(canonical(head)).toBe("https://example.com/blog/hello");
  expect(meta(head, "og:title")).toBe("Hello | My App");
  expect(meta(head, "og:description")).toBe("How we built it");
  expect(meta(head, "og:url")).toBe("https://example.com/blog/hello");
  expect(meta(head, "og:image")).toBe("https://example.com/covers/hello.png");
  expect(meta(head, "og:type")).toBe("website");
  expect(meta(head, "twitter:card")).toBe("summary_large_image");
}

function expectEvilInert(head: string): void {
  expect(head).toContain(`<meta name="description" content="${EVIL_ATTR}">`);
  expect(head).toContain(`<meta property="og:title" content="${EVIL_ATTR} | My App">`);
  expect(head).not.toContain("javascript:");
  // Every "<script>alert" sits inside a quoted attribute value, behind an escaped quote.
  const inside = head.match(/content="&quot;><script>alert/g)?.length ?? 0;
  expect(head.match(/<script>alert/g)?.length).toBe(inside);
  expect(head).not.toMatch(/[^;]"><script>alert/);
  expect(meta(head, "twitter:card")).toBe("summary");
}

let dir: string;
let dev: AppServer;
let start: AppServer;

beforeAll(async () => {
  dir = writeApp("head-tags", FILES);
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

// ---------------------------------------------------------------------------
// Task 2: head tags
// ---------------------------------------------------------------------------

describe("seo head tags: fast dev and fast start", () => {
  it("an SSR page with a loader: every tag, from the loader data", async () => {
    for (const server of [dev, start]) expectPostTags(await headAt(server, "/blog/hello"));
  });

  it("a plain page: the config defaults, the title and an absolute image", async () => {
    for (const server of [dev, start]) {
      const head = await headAt(server, "/");
      expect(meta(head, "description")).toBe("Default description");
      expect(meta(head, "og:title")).toBe("Home | My App");
      expect(meta(head, "og:image")).toBe("https://example.com/og.png");
      expect(canonical(head)).toBe("https://example.com/");
    }
  });

  it("static, ISR and PPR pages carry their own description", async () => {
    for (const server of [dev, start]) {
      expect(meta(await headAt(server, "/fixed"), "description")).toBe("A fixed page");
      expect(meta(await headAt(server, "/docs/intro"), "description")).toBe("Docs: intro");
      // Twice: the second answer comes from the cache, which keeps the tags.
      for (let i = 0; i < 2; i++) {
        expect(meta(await headAt(server, "/fresh"), "description")).toBe("Fresh");
        expect(meta(await headAt(server, "/partial"), "description")).toBe("Partial");
      }
    }
  });

  it("escapes values and drops a javascript: image", async () => {
    for (const server of [dev, start]) expectEvilInert(await headAt(server, "/evil"));
  });

  it("a trailing slash: the canonical URL is the path the sitemap lists", async () => {
    for (const server of [dev, start]) {
      const head = await headAt(server, "/blog/hello/");
      expect(canonical(head)).toBe("https://example.com/blog/hello");
      expect(meta(head, "og:url")).toBe("https://example.com/blog/hello");
    }
  });

  it("the canonical URL leaves out the query", async () => {
    expect(canonical(await headAt(dev, "/?utm_source=x"))).toBe("https://example.com/");
  });

  it("the nav partial carries the description and image", async () => {
    for (const server of [dev, start]) {
      const res = await fetch(`${server.origin}/served`, { headers: { "X-Fast-Nav": "1" } });
      const partial = (await res.json()) as { head?: Record<string, unknown> };
      expect(partial.head).toEqual({
        title: "Served | My App",
        description: "Served description",
        image: "https://example.com/og.png",
      });
    }
  });

  it("the client entry hands the seo values to client navigation", () => {
    const entry = readFileSync(join(dir, ".fast", "dist", "client-entry.ts"), "utf8");
    expect(entry).toContain(
      'setSeoConfig({"description":"Default description","image":"/og.png","origin":"https://example.com"});',
    );
    expect(entry).toMatch(/description as Route\d+Description/);
  });
});

describe("seo head tags: fast build's pre-rendered files", () => {
  it("writes the tags into each static page", () => {
    const fixed = headOf(
      readFileSync(join(dir, ".fast", "dist", "static", "fixed", "index.html"), "utf8"),
    );
    expect(meta(fixed, "description")).toBe("A fixed page");
    expect(canonical(fixed)).toBe("https://example.com/fixed");
    expect(meta(fixed, "og:title")).toBe("Fixed | My App");
    const doc = headOf(
      readFileSync(join(dir, ".fast", "dist", "static", "docs", "intro", "index.html"), "utf8"),
    );
    expect(meta(doc, "og:image")).toBe("https://cdn.example.org/docs.png");
    expect(meta(doc, "og:url")).toBe("https://example.com/docs/intro");
  });
});
