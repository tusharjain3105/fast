import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { type AppServer, buildApp, serveApp, writeApp } from "./helpers/app-server";
import { withoutDevTags } from "./helpers/dev-tags";

// PRD-127 and PRD-128 off switches: an app with no `seo` and no `app` block serves exactly
// what it served before PRD-127, byte for byte, and gains no routes. The expected bytes in fixtures/seo-off were
// captured from the commit before PRD-127; FAST_UPDATE_GOLDEN=1 rewrites them after a
// deliberate shell change.

const GOLDEN = join(import.meta.dir, "fixtures", "seo-off");
const UPDATE = process.env.FAST_UPDATE_GOLDEN === "1";

// Pages that export description, image and sitemap: without a seo block they change nothing.
const FILES: Record<string, string> = {
  "fast.config.ts": `export default { title: "Plain", titleTemplate: "%s | Plain" };\n`,
  "routes/_layout.tsx": `export const description = "Layout description";
export const image = "/layout.png";

export default function Layout(props: { children: unknown }) {
  return <main>{props.children}</main>;
}
`,
  // Declared ssr: the goldens pin the ssr documents as they were before PRD-127.
  "routes/index.tsx": `export const title = "Home";
export const renderMode = "ssr";
export const description = "The home page";
export const image = "/home.png";

export default function Home() { return <p>home</p>; }
`,
  "routes/fixed.tsx": `export const renderMode = "static";
export const description = "A fixed page";

export default function Fixed() { return <p>fixed</p>; }
`,
  "routes/posts/[slug].tsx": `export const renderMode = "static";
export const sitemap = false;
export function params() { return [{ slug: "hello" }]; }
export const description = (params: { slug: string }) => "Post " + params.slug;

export default function Post(props: { params: { slug: string } }) {
  return <p>post {props.params.slug}</p>;
}
`,
  "routes/served.tsx": `export const navigation = "server";
export const renderMode = "ssr";
export const description = "A server-nav page";

export default function Served() { return <p>served</p>; }
`,
};

// Per response or per build: the CSP nonce, the content hashes in asset names, and the dev
// page's trace id (PRD-85).
function normalized(html: string): string {
  return withoutDevTags(html)
    .replace(/nonce="[^"]*"/g, 'nonce="NONCE"')
    .replace(/(<meta name="fast-trace" content=")[^"]*"/g, '$1TRACE"')
    .replace(/-[a-z0-9]{8}\.(js|css)\b/g, "-HASH.$1");
}

function expectGolden(name: string, actual: string): void {
  const file = join(GOLDEN, name);
  if (UPDATE) writeFileSync(file, actual);
  expect(actual).toBe(readFileSync(file, "utf8"));
}

async function page(server: AppServer, path: string): Promise<string> {
  const res = await fetch(`${server.origin}${path}`);
  expect(res.status).toBe(200);
  return normalized(await res.text());
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();
}

// ---------------------------------------------------------------------------
// Task 2: no seo block, no change
// ---------------------------------------------------------------------------

describe("no seo or app block: output byte for byte as before PRD-127", () => {
  let dir: string;
  let dev: AppServer;
  let start: AppServer;
  let buildOutput: string;

  beforeAll(async () => {
    dir = writeApp("off-switch", FILES);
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

  it("fast dev serves the same document for an SSR page", async () => {
    expectGolden("dev-index.html", await page(dev, "/"));
  });

  it("fast start serves the same document for an SSR page and a static page", async () => {
    expectGolden("start-index.html", await page(start, "/"));
    expectGolden("start-fixed.html", await page(start, "/fixed"));
  });

  it("fast build writes the same static files and client entry", () => {
    const dist = join(dir, ".fast", "dist");
    expectGolden(
      "static-fixed.html",
      normalized(readFileSync(join(dist, "static", "fixed", "index.html"), "utf8")),
    );
    expectGolden(
      "static-post.html",
      normalized(readFileSync(join(dist, "static", "posts", "hello", "index.html"), "utf8")),
    );
    expectGolden(
      "client-entry.txt",
      readFileSync(join(dist, "client-entry.ts"), "utf8").replaceAll(dir, "APP"),
    );
  });

  it("the nav partial carries the title alone", async () => {
    for (const server of [dev, start]) {
      const res = await fetch(`${server.origin}/served`, { headers: { "X-Fast-Nav": "1" } });
      const partial = (await res.json()) as { head?: Record<string, unknown> };
      expect(partial.head).toEqual({ title: "Plain" });
    }
  });

  it("adds no sitemap.xml, robots.txt or manifest route, and no file to the build", async () => {
    for (const server of [dev, start]) {
      for (const path of ["/sitemap.xml", "/robots.txt", "/manifest.webmanifest"]) {
        expect((await fetch(`${server.origin}${path}`)).status).toBe(404);
      }
    }
    const dist = join(dir, ".fast", "dist");
    const names = filesUnder(dist);
    expect(names.filter((name) => /sitemap|robots|manifest\.webmanifest/.test(name))).toEqual([]);
    expect(existsSync(join(dist, "public"))).toBe(false);
  });

  it("fast build prints no SEO or manifest line", () => {
    expect(buildOutput).not.toMatch(/seo|sitemap|server\.origin|webmanifest/i);
  });
});
