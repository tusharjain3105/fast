import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";

import { type AppServer, buildApp, serveApp, writeApp } from "./helpers/app-server";

// PRD-128 review 1: a root dynamic route does not shadow the generated sitemap.xml,
// robots.txt or manifest.webmanifest in fast dev, as it does not in fast start. A route at
// exactly the path still wins.

const CONFIG = `export default {
  server: { origin: "https://example.com" },
  seo: { description: "x" },
  app: { name: "Generated" },
};
`;

const HOME = `export default function Home() { return <p>home</p>; }\n`;

async function fetchText(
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

async function expectGenerated(server: AppServer): Promise<void> {
  const sitemap = await fetchText(server, "/sitemap.xml");
  expect(sitemap.status).toBe(200);
  expect(sitemap.text).toContain("<urlset");
  const robots = await fetchText(server, "/robots.txt");
  expect(robots.status).toBe(200);
  expect(robots.text).toContain("User-agent: *");
  const manifest = await fetchText(server, "/manifest.webmanifest");
  expect(manifest.status).toBe(200);
  expect(manifest.type).toStartWith("application/manifest+json");
  expect(JSON.parse(manifest.text).name).toBe("Generated");
}

function appWith(
  name: string,
  routes: Record<string, string>,
): {
  servers: () => AppServer[];
} {
  let dir: string;
  let dev: AppServer;
  let start: AppServer;
  beforeAll(async () => {
    dir = writeApp(name, { "fast.config.ts": CONFIG, "routes/index.tsx": HOME, ...routes });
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
  return { servers: () => [dev, start] };
}

describe("generated files: a root [slug] page does not shadow them", () => {
  const app = appWith("gen-root-param", {
    "routes/[slug].tsx": `export default function Slug() { return <p>slug</p>; }\n`,
  });

  it("fast dev and fast start serve all three", async () => {
    for (const server of app.servers()) await expectGenerated(server);
  });
});

describe("generated files: a root catch-all page does not shadow them", () => {
  const app = appWith("gen-root-catchall", {
    "routes/[...rest].tsx": `export default function Rest() { return <p>rest</p>; }\n`,
  });

  it("fast dev and fast start serve all three", async () => {
    for (const server of app.servers()) await expectGenerated(server);
  });
});

describe("generated files: a root [slug] route handler does not shadow them", () => {
  const app = appWith("gen-root-param-api", {
    "routes/[slug].ts": `export function GET() { return new Response("handler"); }\n`,
  });

  it("fast dev and fast start serve all three", async () => {
    for (const server of app.servers()) await expectGenerated(server);
  });
});

describe("generated files: a route at exactly the path wins", () => {
  // A [slug] handler, not a page: a page beside a handler takes a browser's GET (PRD-25).
  const app = appWith("gen-exact-route", {
    "routes/[slug].ts": `export function GET() { return new Response("handler"); }\n`,
    "routes/robots.txt.ts": `export function GET() { return new Response("from the route"); }\n`,
  });

  it("fast dev and fast start answer robots.txt from the route, the others generated", async () => {
    for (const server of app.servers()) {
      expect((await fetchText(server, "/robots.txt")).text).toBe("from the route");
      expect((await fetchText(server, "/sitemap.xml")).text).toContain("<urlset");
      expect(JSON.parse((await fetchText(server, "/manifest.webmanifest")).text).name).toBe(
        "Generated",
      );
    }
  });
});
