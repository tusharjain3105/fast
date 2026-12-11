import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { appHeadTags, manifestJson, planManifest } from "../src/app-manifest";
import { type AppServer, buildApp, serveApp, writeApp } from "./helpers/app-server";

// PRD-128 task 2: manifest.webmanifest served and built, and the shell tags.

const ICON_FILES: Record<string, string> = {
  "public/icon.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>\n`,
  "public/icon-192.png": "png192",
  "public/icon-512.png": "png512",
  "public/apple-touch-icon.png": "apple",
};

const APP_BLOCK = `app: {
    name: "My \\"Quoted\\" </script> App",
    shortName: "Mine",
    themeColor: "#0f172a",
    backgroundColor: "white",
    icons: {
      svg: "/icon.svg",
      png192: "/icon-192.png",
      png512: "/icon-512.png",
      apple: "/apple-touch-icon.png",
    },
  }`;

const EXPECTED_MANIFEST = {
  name: 'My "Quoted" </script> App',
  short_name: "Mine",
  start_url: "/",
  display: "standalone",
  background_color: "white",
  theme_color: "#0f172a",
  icons: [
    { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
  ],
};

const EXPECTED_TAGS = [
  `<link rel="manifest" href="/manifest.webmanifest">`,
  `<meta name="theme-color" content="#0f172a">`,
  `<link rel="icon" href="/icon.svg" type="image/svg+xml">`,
  `<link rel="apple-touch-icon" href="/apple-touch-icon.png">`,
].join("\n    ");

const PAGES: Record<string, string> = {
  "routes/index.tsx": `export const title = "Home";
export default function Home() { return <p>home</p>; }
`,
  "routes/loaded.tsx": `export function loader() { return { n: 1 }; }
export default function Loaded() { return <p>loaded</p>; }
`,
  "routes/fixed.tsx": `export const renderMode = "static";
export default function Fixed() { return <p>fixed</p>; }
`,
  "routes/fresh.tsx": `export const renderMode = "isr";
export const revalidate = 60;
export default function Fresh() { return <p>fresh</p>; }
`,
  "routes/partial.tsx": `export const renderMode = "ppr";
export default function Partial() { return <p>partial</p>; }
`,
};

function headOf(html: string): string {
  return html.slice(0, html.indexOf("</head>"));
}

async function headAt(server: AppServer, path: string): Promise<string> {
  const res = await fetch(`${server.origin}${path}`);
  expect(res.status).toBe(200);
  return headOf(await res.text());
}

async function manifestAt(
  server: AppServer,
): Promise<{ status: number; type: string; text: string }> {
  const res = await fetch(`${server.origin}/manifest.webmanifest`);
  return {
    status: res.status,
    type: res.headers.get("content-type") ?? "",
    text: await res.text(),
  };
}

// ---------------------------------------------------------------------------
// Task 2: the manifest document and the tags
// ---------------------------------------------------------------------------

describe("manifestJson(): the document", () => {
  it("writes the names, start_url, display, colors and icons with sizes and types", () => {
    const json = manifestJson({
      name: "A",
      shortName: "B",
      themeColor: "#000",
      backgroundColor: "#fff",
      icons: { svg: "/i.svg", png192: "/a.png", png512: "/b.png", apple: "/c.png" },
    });
    expect(JSON.parse(json)).toEqual({
      name: "A",
      short_name: "B",
      start_url: "/",
      display: "standalone",
      background_color: "#fff",
      theme_color: "#000",
      icons: [
        { src: "/i.svg", sizes: "any", type: "image/svg+xml" },
        { src: "/a.png", sizes: "192x192", type: "image/png" },
        { src: "/b.png", sizes: "512x512", type: "image/png" },
      ],
    });
  });

  it("leaves out what is unset, and the Apple icon, which no manifest lists", () => {
    expect(JSON.parse(manifestJson({ icons: { apple: "/c.png" } }))).toEqual({
      start_url: "/",
      display: "standalone",
    });
  });

  it("JSON-encodes every value", () => {
    const name = `"},"start_url":"https://evil.example/","x":"\n `;
    expect(JSON.parse(manifestJson({ name, icons: {} })).name).toBe(name);
    expect(JSON.parse(manifestJson({ name, icons: {} })).start_url).toBe("/");
  });
});

describe("appHeadTags(): the shell tags", () => {
  it("none without an app block", () => {
    expect(appHeadTags(null)).toBe("");
  });

  it("the manifest link alone for an empty block", () => {
    expect(appHeadTags({ icons: {} })).toBe(
      `\n    <link rel="manifest" href="/manifest.webmanifest">`,
    );
  });

  it("the four tags, in order, for whichever icons are set", () => {
    expect(
      appHeadTags({
        themeColor: "#0f172a",
        icons: { svg: "/icon.svg", png192: "/x.png", apple: "/apple-touch-icon.png" },
      }),
    ).toBe(`\n    ${EXPECTED_TAGS}`);
    expect(appHeadTags({ icons: { apple: "/a.png" } })).not.toContain("theme-color");
  });

  it("escapes every attribute value", () => {
    const html = appHeadTags({ themeColor: `"><script>x</script>`, icons: { svg: `/a"&.svg` } });
    expect(html).toContain(`content="&quot;&gt;&lt;script&gt;x&lt;/script&gt;"`);
    expect(html).toContain(`href="/a&quot;&amp;.svg"`);
  });
});

describe("planManifest(): what wins over the generated file", () => {
  it("generates with no public file and no route", () => {
    expect(planManifest({ publicDir: null, publicName: "public", routeAt: () => false })).toEqual({
      generate: true,
      overridden: null,
    });
  });

  it("a route at the path wins", () => {
    expect(
      planManifest({
        publicDir: null,
        publicName: "public",
        routeAt: (path) => path === "/manifest.webmanifest",
      }),
    ).toEqual({ generate: false, overridden: null });
  });
});

describe("app manifest: fast dev, fast start and fast build", () => {
  let dir: string;
  let dev: AppServer;
  let start: AppServer;
  let buildOutput: string;

  beforeAll(async () => {
    dir = writeApp("app-manifest", {
      "fast.config.ts": `export default {
  title: "Titled",
  ${APP_BLOCK},
  security: { csp: { manifestSrc: ["https://cdn.example"] } },
};
`,
      ...ICON_FILES,
      ...PAGES,
    });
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

  it("fast build writes manifest.webmanifest beside the public files", () => {
    const file = join(dir, ".fast", "dist", "public", "manifest.webmanifest");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(EXPECTED_MANIFEST);
    expect(buildOutput).toContain("manifest.webmanifest");
  });

  it("fast dev and fast start serve the same document as application/manifest+json", async () => {
    const built = readFileSync(
      join(dir, ".fast", "dist", "public", "manifest.webmanifest"),
      "utf8",
    );
    for (const server of [dev, start]) {
      const manifest = await manifestAt(server);
      expect(manifest.status).toBe(200);
      expect(manifest.type).toStartWith("application/manifest+json");
      expect(manifest.text).toBe(built);
    }
  });

  it("every icon the manifest lists is served", async () => {
    for (const server of [dev, start]) {
      for (const path of ["/icon.svg", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"]) {
        expect((await fetch(`${server.origin}${path}`)).status).toBe(200);
      }
    }
  });

  it("SSR pages, with and without a loader, carry the tags", async () => {
    for (const server of [dev, start]) {
      for (const path of ["/", "/loaded"]) {
        expect(await headAt(server, path)).toContain(EXPECTED_TAGS);
      }
    }
  });

  it("static, ISR and PPR pages carry the tags, cached answers too", async () => {
    for (const server of [dev, start]) {
      expect(await headAt(server, "/fixed")).toContain(EXPECTED_TAGS);
      for (let i = 0; i < 2; i++) {
        expect(await headAt(server, "/fresh")).toContain(EXPECTED_TAGS);
        expect(await headAt(server, "/partial")).toContain(EXPECTED_TAGS);
      }
    }
  });

  it("fast build writes the tags into each static page", () => {
    const html = readFileSync(join(dir, ".fast", "dist", "static", "fixed", "index.html"), "utf8");
    expect(headOf(html)).toContain(EXPECTED_TAGS);
  });

  it("a user-set manifestSrc keeps 'self', so the same-origin manifest still loads", async () => {
    for (const server of [dev, start]) {
      for (const path of ["/", "/fixed"]) {
        const res = await fetch(`${server.origin}${path}`);
        const csp = res.headers.get("content-security-policy") ?? "";
        const manifestSrc = csp
          .split(";")
          .map((part) => part.trim())
          .find((part) => part.startsWith("manifest-src"));
        expect(manifestSrc).toBe("manifest-src 'self' https://cdn.example");
      }
    }
  });
});

describe("app manifest: a file in public/ wins", () => {
  const HAND = `{"name":"Hand written"}\n`;
  let dir: string;
  let dev: AppServer;
  let start: AppServer;

  beforeAll(async () => {
    dir = writeApp("app-manifest-public", {
      "fast.config.ts": `export default { ${APP_BLOCK} };\n`,
      ...ICON_FILES,
      "public/manifest.webmanifest": HAND,
      "routes/index.tsx": PAGES["routes/index.tsx"] as string,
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

  it("dev, start and the build all keep the hand-written file, and the tags", async () => {
    const built = join(dir, ".fast", "dist", "public", "manifest.webmanifest");
    expect(readFileSync(built, "utf8")).toBe(HAND);
    for (const server of [dev, start]) {
      const manifest = await manifestAt(server);
      expect(manifest.text).toBe(HAND);
      expect(manifest.type).toStartWith("application/manifest+json");
      expect(await headAt(server, "/")).toContain(EXPECTED_TAGS);
    }
  });

  it("fast dev says so once", async () => {
    await manifestAt(dev);
    await manifestAt(dev);
    expect(
      dev.output().match(/public\/manifest\.webmanifest is served in place of the generated one/g),
    ).toHaveLength(1);
  });
});

describe("app manifest: a route at the path wins", () => {
  let dir: string;
  let dev: AppServer;
  let start: AppServer;

  beforeAll(async () => {
    dir = writeApp("app-manifest-route", {
      "fast.config.ts": `export default { app: { name: "Generated" } };\n`,
      "routes/index.tsx": PAGES["routes/index.tsx"] as string,
      "routes/manifest.ts": `export const path = "/manifest.webmanifest";
export function GET() {
  return new Response('{"name":"From a route"}', {
    headers: { "Content-Type": "application/manifest+json" },
  });
}
`,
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

  it("the build writes no manifest, and both servers answer from the route", async () => {
    expect(existsSync(join(dir, ".fast", "dist", "public", "manifest.webmanifest"))).toBe(false);
    for (const server of [dev, start]) {
      expect((await manifestAt(server)).text).toBe('{"name":"From a route"}');
    }
  });
});
