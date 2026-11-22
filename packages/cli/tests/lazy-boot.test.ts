import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { type AppServer, buildApp, serveApp, writeApp } from "./helpers/app-server";

// PRD-69: the boot script imports only the current route and its layouts; every other
// route's modules load when it is visited. A build splits each route into its own chunk.

const FILES: Record<string, string> = {
  "routes/_layout.tsx": `export default function Layout(props: { children: unknown }) {
  return <main>{props.children}</main>;
}
`,
  // Declared: an ssr page names its chunks in the response; a pure page is static by default.
  "routes/index.tsx": `export const renderMode = "ssr";
export const homeMarker = "home-module-marker";
export default function Home() { return <p>{homeMarker}</p>; }
`,
  "routes/frozen.tsx": `export const renderMode = "static";
export default function Frozen() { return <p>frozen</p>; }
`,
  "routes/about.tsx": `export const renderMode = "ssr";
export const aboutMarker = "about-module-marker";
export default function About() { return <p>{aboutMarker}</p>; }
`,
};

/** The inline module script that boots the dev page. */
function bootScript(html: string): string {
  const scripts = [...html.matchAll(/<script type="module"[^>]*>([\s\S]*?)<\/script>/g)];
  return (
    scripts.map((match) => match[1] ?? "").find((body) => body.includes("registerRoutes")) ?? ""
  );
}

describe("fast dev: the boot script", () => {
  let dir: string;
  let server: AppServer;

  beforeAll(async () => {
    dir = writeApp("lazy-boot-dev", FILES);
    server = await serveApp(dir, "dev");
  });
  afterAll(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("imports the page being served and its layout, and no other route", async () => {
    const boot = bootScript(await (await fetch(`${server.origin}/about`)).text());
    expect(boot).toContain('import * as Route1 from "/routes/about.tsx";');
    expect(boot).toContain('import * as Layout0 from "/routes/_layout.tsx";');
    expect(boot).not.toMatch(/import \* as \w+ from "\/routes\/index\.tsx"/);
  });

  it("registers every other route to load when visited", async () => {
    const boot = bootScript(await (await fetch(`${server.origin}/about`)).text());
    expect(boot).toContain('lazy: () => Promise.all([import("/routes/index.tsx")');
    expect(boot).toContain('preload: ["/routes/index.tsx", "/routes/_layout.tsx"]');
  });

  it("hydrates only once the page's route has loaded", async () => {
    const boot = bootScript(await (await fetch(`${server.origin}/`)).text());
    expect(boot.indexOf("await _loadRouteFor(location.pathname)")).toBeGreaterThan(-1);
    expect(boot.indexOf("hydrateApp(Outlet)")).toBeGreaterThan(
      boot.indexOf("await _loadRouteFor(location.pathname)"),
    );
  });
});

// The chunks a page names: its preload links and its boot script.
function pageAssets(html: string): { preloads: string[]; entry: string } {
  const preloads = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map(
    (match) => match[1] ?? "",
  );
  const entry = /<script type="module" src="([^"]+)"/.exec(html)?.[1] ?? "";
  return { preloads, entry };
}

function readClient(client: string, url: string): string {
  return readFileSync(join(client, url), "utf8");
}

describe("fast build and fast start: route chunks", () => {
  let dir: string;
  let server: AppServer;
  let client: string;

  beforeAll(async () => {
    dir = writeApp("lazy-boot-build", FILES);
    const built = buildApp(dir);
    if (built.exitCode !== 0) throw new Error(built.output);
    client = join(dir, ".fast", "dist", "client");
    // A file the build did not hash, as an older build or a hand-copied one leaves.
    writeFileSync(join(client, "plain.js"), "export const plain = 1;\n");
    server = await serveApp(dir, "start");
  });
  afterAll(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("every chunk a page names is content-hashed", async () => {
    const { preloads, entry } = pageAssets(await (await fetch(`${server.origin}/about`)).text());
    expect(entry).toMatch(/^\/\.fast\/dist\/client-entry-[a-z0-9]{8}\.js$/);
    expect(preloads).toHaveLength(2);
    expect(preloads[0]).toMatch(/^\/routes\/about-[a-z0-9]{8}\.js$/);
    expect(preloads[1]).toMatch(/^\/routes\/_layout-[a-z0-9]{8}\.js$/);
  });

  it("an SSR page's preload links carry the response's nonce", async () => {
    const res = await fetch(`${server.origin}/about`);
    const nonce = /'nonce-([^']+)'/.exec(res.headers.get("content-security-policy") ?? "")?.[1];
    expect(nonce).toBeDefined();
    const links = [...(await res.text()).matchAll(/<link rel="modulepreload"[^>]*>/g)].map(
      (match) => match[0],
    );
    expect(links).toHaveLength(2);
    for (const link of links) expect(link).toContain(` nonce="${nonce}"`);
  });

  it("a pre-rendered page adds its preloads from a script its policy hashes", async () => {
    const html = await (await fetch(`${server.origin}/frozen`)).text();
    expect(html).not.toContain('<link rel="modulepreload"');
    expect(html).toMatch(/l\.rel="modulepreload"/);
    expect(html).toMatch(/"\/routes\/frozen-[a-z0-9]{8}\.js"/);
    expect(html).not.toContain("nonce=");
  });

  it("the client entry holds no route's code, and imports each route's chunk", async () => {
    const { entry, preloads } = pageAssets(await (await fetch(`${server.origin}/about`)).text());
    const code = readClient(client, entry);
    expect(code).not.toContain("home-module-marker");
    expect(code).not.toContain("about-module-marker");
    expect(code).toMatch(/import\("\.\.\/\.\.\/routes\/index-[a-z0-9]{8}\.js"\)/);
    // The URLs <a prefetch> preloads are the chunks the imports load.
    expect(code).toContain(JSON.stringify(preloads[0]));
    expect(code).not.toContain("__FAST_PRELOAD__");
  });

  it("each route's code is in its own chunk", async () => {
    const about = pageAssets(await (await fetch(`${server.origin}/about`)).text());
    const home = pageAssets(await (await fetch(`${server.origin}/`)).text());
    expect(readClient(client, home.preloads[0] ?? "")).toContain("home-module-marker");
    expect(readClient(client, home.preloads[0] ?? "")).not.toContain("about-module-marker");
    expect(readClient(client, about.preloads[0] ?? "")).toContain("about-module-marker");
  });

  it("hashed chunks are cached forever; a file the build did not hash is revalidated", async () => {
    const { preloads, entry } = pageAssets(await (await fetch(`${server.origin}/about`)).text());
    for (const url of [entry, ...preloads]) {
      const res = await fetch(`${server.origin}${url}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("javascript");
      expect(res.headers.get("cache-control")).toContain("immutable");
    }
    const plain = await fetch(`${server.origin}/plain.js`);
    expect(plain.status).toBe(200);
    expect(plain.headers.get("cache-control")).toBe("no-cache");
    const etag = plain.headers.get("etag");
    expect(etag).not.toBeNull();
    const again = await fetch(`${server.origin}/plain.js`, {
      headers: { "If-None-Match": etag ?? "" },
    });
    expect(again.status).toBe(304);
  });
});

describe("a redeploy: a changed route gets new chunk URLs", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("lazy-boot-redeploy", FILES);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("the changed route's chunk and the client entry move; the old URLs are gone", async () => {
    expect(buildApp(dir).exitCode).toBe(0);
    let server = await serveApp(dir, "start");
    const before = pageAssets(await (await fetch(`${server.origin}/about`)).text());
    await server.stop();

    writeFileSync(
      join(dir, "routes", "about.tsx"),
      `export const renderMode = "ssr";
export const aboutMarker = "about-module-marker-2";
export default function About() { return <p>{aboutMarker}</p>; }
`,
    );
    expect(buildApp(dir).exitCode).toBe(0);
    server = await serveApp(dir, "start");
    try {
      const after = pageAssets(await (await fetch(`${server.origin}/about`)).text());
      expect(after.preloads[0]).not.toBe(before.preloads[0]);
      expect(after.entry).not.toBe(before.entry);
      // An unchanged layout keeps its URL, so a returning visitor's cache still serves it.
      expect(after.preloads[1]).toBe(before.preloads[1]);
      // A page from the old build asking for its chunk gets a 404, which the router answers
      // with a full load of the new build (packages/core/tests/router/lazy-routes.test.ts).
      const stale = await fetch(`${server.origin}${before.preloads[0]}`);
      expect(stale.status).toBe(404);
    } finally {
      await server.stop();
    }
  });
});
