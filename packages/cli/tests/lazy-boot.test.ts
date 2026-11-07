import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { type AppServer, buildApp, serveApp, writeApp } from "./helpers/app-server";

// PRD-69: the boot script imports only the current route and its layouts; every other
// route's modules load when it is visited. A build splits each route into its own chunk.

const FILES: Record<string, string> = {
  "routes/_layout.tsx": `export default function Layout(props: { children: unknown }) {
  return <main>{props.children}</main>;
}
`,
  "routes/index.tsx": `export const homeMarker = "home-module-marker";
export default function Home() { return <p>{homeMarker}</p>; }
`,
  "routes/about.tsx": `export const aboutMarker = "about-module-marker";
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

describe("fast build and fast start: route chunks", () => {
  let dir: string;
  let server: AppServer;
  let client: string;

  beforeAll(async () => {
    dir = writeApp("lazy-boot-build", FILES);
    const built = buildApp(dir);
    if (built.exitCode !== 0) throw new Error(built.output);
    client = join(dir, ".fast", "dist", "client");
    server = await serveApp(dir, "start");
  });
  afterAll(async () => {
    await server.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the client entry holds no route's code, and imports each route's chunk", () => {
    const entry = readFileSync(join(client, ".fast", "dist", "client-entry.js"), "utf8");
    expect(entry).not.toContain("home-module-marker");
    expect(entry).not.toContain("about-module-marker");
    expect(entry).toContain('import("../../routes/index.js")');
    expect(entry).toContain('import("../../routes/about.js")');
  });

  it("each route's code is in its own chunk", () => {
    expect(readFileSync(join(client, "routes", "index.js"), "utf8")).toContain(
      "home-module-marker",
    );
    expect(readFileSync(join(client, "routes", "index.js"), "utf8")).not.toContain(
      "about-module-marker",
    );
    expect(readFileSync(join(client, "routes", "about.js"), "utf8")).toContain(
      "about-module-marker",
    );
  });

  it("a page preloads its route's and layout's chunks with the boot script", async () => {
    const html = await (await fetch(`${server.origin}/about`)).text();
    expect(html).toContain(
      '<link rel="modulepreload" href="/routes/about.js"><link rel="modulepreload" href="/routes/_layout.js"><script type="module" src="/.fast/dist/client-entry.js"',
    );
    expect(html).not.toContain('href="/routes/index.js"');
  });

  it("the preloaded URLs are the chunks the server serves", async () => {
    for (const path of ["/routes/about.js", "/routes/_layout.js", "/routes/index.js"]) {
      const res = await fetch(`${server.origin}${path}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("javascript");
    }
  });
});
