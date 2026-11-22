import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { readTitleConfig, titleTag } from "../src/title-config";

// PRD-125 task 2: fast.config.ts `title` and `titleTemplate`, and the config
// title in the document shell of fast dev, fast start and fast build.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const TRICKY = `Tom & Jerry <Live> "HD"`;
const TRICKY_TAG = `<title>Tom &amp; Jerry &lt;Live&gt; "HD"</title>`;

const PAGES: Record<string, string> = {
  "routes/index.tsx": `export default function Home() { return <p>home</p>; }\n`,
  "routes/loaded.tsx": `export function loader() { return { n: 1 }; }

export default function Loaded() { return <p>loaded</p>; }
`,
  "routes/fixed.tsx": `export const renderMode = "static";

export default function Fixed() { return <p>fixed</p>; }
`,
};

function configFile(body: string): Record<string, string> {
  return { "fast.config.ts": `export default ${body};\n` };
}

function writeApp(name: string, files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `fast-${name}-`)));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const all: Record<string, string> = {
    "package.json": JSON.stringify({ name, type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    ...PAGES,
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

function build(dir: string): { exitCode: number; output: string } {
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  return { exitCode: built.exitCode, output: built.stdout.toString() + built.stderr.toString() };
}

interface Server {
  origin: string;
  stop(): Promise<void>;
}

async function serve(dir: string, command: "dev" | "start"): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = [proc.stdout, proc.stderr].map(async (stream) => {
    for await (const chunk of stream as ReadableStream<Uint8Array>) out += decoder.decode(chunk);
  });
  const deadline = Date.now() + 20_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await Promise.all(reading);
  };
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, stop };
}

/** Runs a command that should refuse to start, and returns its exit code and output. */
async function refused(
  dir: string,
  command: "dev" | "start",
): Promise<{ exitCode: number; output: string }> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const timer = setTimeout(() => proc.kill(), 20_000);
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const exitCode = await proc.exited;
  clearTimeout(timer);
  return { exitCode, output: stdout + stderr };
}

async function titleOf(origin: string, path: string): Promise<string | undefined> {
  const res = await fetch(`${origin}${path}`);
  expect(res.status).toBe(200);
  return /<title>[^]*?<\/title>/.exec(await res.text())?.[0];
}

// ---------------------------------------------------------------------------
// Task 2: config validation
// ---------------------------------------------------------------------------

describe("readTitleConfig(): fast.config.ts title and titleTemplate", () => {
  it("is empty with no config or neither key", () => {
    expect(readTitleConfig(undefined)).toEqual({});
    expect(readTitleConfig({})).toEqual({});
  });

  it("accepts a string title, a one-%s template and titleTemplate false", () => {
    expect(readTitleConfig({ title: "Riffline", titleTemplate: "%s | Riffline" })).toEqual({
      title: "Riffline",
      titleTemplate: "%s | Riffline",
    });
    expect(readTitleConfig({ titleTemplate: false })).toEqual({ titleTemplate: false });
  });

  it("refuses a title that is not a string, naming the field", () => {
    expect(() => readTitleConfig({ title: 42 })).toThrow("fast.config.ts title must be a string");
    expect(() => readTitleConfig({ title: () => "x" })).toThrow(
      "fast.config.ts title must be a string",
    );
  });

  it("refuses a titleTemplate without exactly one %s, or of another type, naming the field", () => {
    for (const bad of ["Riffline", "%s | %s", true, 3, null]) {
      expect(() => readTitleConfig({ titleTemplate: bad })).toThrow(
        'fast.config.ts titleTemplate must be a string containing exactly one "%s", or false',
      );
    }
  });
});

describe("titleTag(): the shell's <title>", () => {
  it("no title: the byte-for-byte default", () => {
    expect(titleTag(undefined)).toBe("<title>Fast App</title>");
  });

  it("escapes &, < and > in the title text", () => {
    expect(titleTag(TRICKY)).toBe(TRICKY_TAG);
  });
});

// ---------------------------------------------------------------------------
// Task 2: dev, start and build carry the config title
// ---------------------------------------------------------------------------

describe("fast dev: the config title in the shell", () => {
  let dir: string;
  let dev: Server;

  beforeAll(async () => {
    dir = writeApp("title-dev", configFile(JSON.stringify({ title: TRICKY })));
    dev = await serve(dir, "dev");
  });

  afterAll(async () => {
    await dev.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes the escaped config title on a plain page and a page with a loader", async () => {
    expect(await titleOf(dev.origin, "/")).toBe(TRICKY_TAG);
    expect(await titleOf(dev.origin, "/loaded")).toBe(TRICKY_TAG);
  });
});

describe("fast build and fast start: the config title", () => {
  let dir: string;
  let start: Server;

  beforeAll(async () => {
    dir = writeApp(
      "title-start",
      configFile(JSON.stringify({ title: TRICKY, titleTemplate: "%s | Site" })),
    );
    const built = build(dir);
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    start = await serve(dir, "start");
  });

  afterAll(async () => {
    await start.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes the escaped config title, untemplated, into the pre-rendered file", () => {
    const file = join(dir, ".fast", "dist", "static", "fixed", "index.html");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain(TRICKY_TAG);
  });

  it("serves the same title for a plain page, a loader page and the static page", async () => {
    expect(await titleOf(start.origin, "/")).toBe(TRICKY_TAG);
    expect(await titleOf(start.origin, "/loaded")).toBe(TRICKY_TAG);
    expect(await titleOf(start.origin, "/fixed")).toBe(TRICKY_TAG);
  });
});

describe("no config title: output unchanged", () => {
  let dir: string;
  let dev: Server;
  let start: Server;

  beforeAll(async () => {
    dir = writeApp("title-none", {});
    const built = build(dir);
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    start = await serve(dir, "start");
    dev = await serve(dir, "dev");
  });

  afterAll(async () => {
    await dev.stop();
    await start.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the client entry sets no title config", () => {
    expect(readFileSync(join(dir, ".fast", "dist", "client-entry.ts"), "utf8")).not.toContain(
      "setTitleConfig",
    );
  });

  it("dev, start and the static file all say Fast App", async () => {
    const file = join(dir, ".fast", "dist", "static", "fixed", "index.html");
    expect(readFileSync(file, "utf8")).toContain("<title>Fast App</title>");
    for (const origin of [dev.origin, start.origin]) {
      for (const path of ["/", "/loaded", "/fixed"]) {
        expect(await titleOf(origin, path)).toBe("<title>Fast App</title>");
      }
    }
  });
});

describe("a bad title config: dev, start and build refuse to run", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("title-bad", configFile(`{ titleTemplate: "Site" }`));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("fast build exits 1 naming titleTemplate", () => {
    const built = build(dir);
    expect(built.exitCode).toBe(1);
    expect(built.output).toContain("fast.config.ts titleTemplate");
  });

  it("fast dev and fast start exit 1 naming titleTemplate", async () => {
    for (const command of ["dev", "start"] as const) {
      const run = await refused(dir, command);
      expect(run.exitCode).toBe(1);
      expect(run.output).toContain("fast.config.ts titleTemplate");
    }
  });

  it("fast dev exits 1 naming title for a non-string title", async () => {
    writeFileSync(join(dir, "fast.config.ts"), `export default { title: 42 };\n`);
    const run = await refused(dir, "dev");
    expect(run.exitCode).toBe(1);
    expect(run.output).toContain("fast.config.ts title must be a string");
  });
});

// ---------------------------------------------------------------------------
// Task 3: SSR and the nav partial resolve the page title, layouts and loader data included
// ---------------------------------------------------------------------------

const SHOP_LAYOUT = `export const titleTemplate = "%s - Shop";
export const title = "Catalog";

export default function Shop(props: { children: unknown }) { return <section>{props.children}</section>; }
`;

const ITEM_TITLE = `export const title = (params: { id: string }, { data }: { data: { name: string } }) =>
  \`\${data.name} #\${params.id}\`;
`;

function itemPage(extra: string): string {
  return `export function loader({ params }: { params: { id: string } }) {
  return { name: \`Item \${params.id} & Co\` };
}
${ITEM_TITLE}${extra}
export default function Item() { return <p>item</p>; }
`;
}

const TITLE_APP: Record<string, string> = {
  ...configFile(JSON.stringify({ title: "Fallback", titleTemplate: "%s (App)" })),
  "routes/_layout.tsx": `export const titleTemplate = "%s | Site";

export default function Root(props: { children: unknown }) { return <main>{props.children}</main>; }
`,
  "routes/shop/_layout.tsx": SHOP_LAYOUT,
  "routes/shop/index.tsx": `export default function Shop() { return <p>shop</p>; }\n`,
  "routes/shop/items/[id].tsx": itemPage(`export const navigation = "server";\n`),
  "routes/shop/cached/[id].tsx": itemPage(`export const renderMode = "isr";\n`),
  "routes/shop/partial/[id].tsx": itemPage(`export const renderMode = "ppr";\n`),
  "routes/shop/fixed/[id].tsx": itemPage(`export const renderMode = "static";
export function params() { return [{ id: "9" }]; }
`),
  "routes/shop/broken.tsx": `export const title = () => { throw new Error("title broke"); };

export default function Broken() { return <p>broken</p>; }
`,
};

const ITEM_7 = "<title>Item 7 &amp; Co #7 - Shop | Site (App)</title>";

async function navTitle(origin: string, path: string): Promise<unknown> {
  const res = await fetch(`${origin}/__fast/nav${path}`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("application/json");
  return ((await res.json()) as { head: { title?: unknown } }).head.title;
}

for (const command of ["dev", "start"] as const) {
  describe(`fast ${command}: the resolved page title`, () => {
    let dir: string;
    let server: Server;

    beforeAll(async () => {
      dir = writeApp(`title-pages-${command}`, TITLE_APP);
      if (command === "start") {
        const built = build(dir);
        if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
      }
      server = await serve(dir, command);
    });

    afterAll(async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });

    it("a direct load and a refresh: title(params, { data }) wrapped by both layouts, then the config", async () => {
      expect(await titleOf(server.origin, "/shop/items/7")).toBe(ITEM_7);
      expect(await titleOf(server.origin, "/shop/items/7")).toBe(ITEM_7);
    });

    it("a nav partial: the same resolved title, raw", async () => {
      expect(await navTitle(server.origin, "/shop/items/7")).toBe(
        "Item 7 & Co #7 - Shop | Site (App)",
      );
    });

    it("no page title: the layout's own default, wrapped by its template and the ones above", async () => {
      expect(await titleOf(server.origin, "/shop")).toBe(
        "<title>Catalog - Shop | Site (App)</title>",
      );
    });

    it("no title anywhere: the config fallback, untemplated", async () => {
      expect(await titleOf(server.origin, "/")).toBe("<title>Fallback</title>");
    });

    it("an isr page: the title on the fill and on the cached hit", async () => {
      const tag = "<title>Item 3 &amp; Co #3 - Shop | Site (App)</title>";
      expect(await titleOf(server.origin, "/shop/cached/3")).toBe(tag);
      const hit = await fetch(`${server.origin}/shop/cached/3`);
      expect(hit.headers.get("x-fast-cache")).toBe("HIT");
      expect(/<title>[^]*?<\/title>/.exec(await hit.text())?.[0]).toBe(tag);
    });

    it("a ppr page: the title on the shell fill and on the cached shell", async () => {
      const tag = "<title>Item 4 &amp; Co #4 - Shop | Site (App)</title>";
      expect(await titleOf(server.origin, "/shop/partial/4")).toBe(tag);
      expect(await titleOf(server.origin, "/shop/partial/4")).toBe(tag);
    });

    it("a static page: the title from its params and loader data", async () => {
      const tag = "<title>Item 9 &amp; Co #9 - Shop | Site (App)</title>";
      expect(await titleOf(server.origin, "/shop/fixed/9")).toBe(tag);
      if (command === "start") {
        const file = join(dir, ".fast", "dist", "static", "shop", "fixed", "9", "index.html");
        expect(readFileSync(file, "utf8")).toContain(tag);
      }
    });

    it("the client entry registers the title exports and the config (task 4)", async () => {
      const entry =
        command === "start"
          ? readFileSync(join(dir, ".fast", "dist", "client-entry.ts"), "utf8")
          : await (await fetch(`${server.origin}/shop/items/7`)).text();
      expect(entry).toContain('setTitleConfig({"title":"Fallback","titleTemplate":"%s (App)"})');
      // PRD-69: dev imports the page being served up front, a build loads every route lazily.
      expect(entry).toMatch(
        command === "start"
          ? /\{ title: m\d+\.title, titleTemplate: m\d+\.titleTemplate \}/
          : /\{ title: Layout\d+\.title, titleTemplate: Layout\d+\.titleTemplate \}/,
      );
      expect(entry).toMatch(command === "start" ? /title: m0\.title/ : /title: Route\d+\.title/);
    });

    it("a throwing title: the request succeeds with the next title down", async () => {
      expect(await titleOf(server.origin, "/shop/broken")).toBe(
        "<title>Catalog - Shop | Site (App)</title>",
      );
    });
  });
}

describe("titleTemplate false: no template runs, layouts included", () => {
  let dir: string;
  let dev: Server;
  let start: Server;

  beforeAll(async () => {
    dir = writeApp("title-off", {
      ...configFile(`{ title: "Fallback", titleTemplate: false }`),
      "routes/shop/_layout.tsx": SHOP_LAYOUT,
      "routes/shop/index.tsx": `export const title = "Deals";\n\nexport default function Shop() { return <p>shop</p>; }\n`,
      "routes/shop/fixed.tsx": `export const renderMode = "static";
export const title = "Fixed";

export default function Fixed() { return <p>fixed</p>; }
`,
    });
    const built = build(dir);
    if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
    start = await serve(dir, "start");
    dev = await serve(dir, "dev");
  });

  afterAll(async () => {
    await dev.stop();
    await start.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("dev, start and the static file all serve the bare title", async () => {
    const file = join(dir, ".fast", "dist", "static", "shop", "fixed", "index.html");
    expect(readFileSync(file, "utf8")).toContain("<title>Fixed</title>");
    for (const origin of [dev.origin, start.origin]) {
      expect(await titleOf(origin, "/shop")).toBe("<title>Deals</title>");
      expect(await titleOf(origin, "/shop/fixed")).toBe("<title>Fixed</title>");
      expect(await titleOf(origin, "/")).toBe("<title>Fallback</title>");
    }
  });
});

describe("a non-string config title: build and start refuse too", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("title-bad-title", configFile(`{ title: 42 }`));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("fast build exits 1 naming title", () => {
    const built = build(dir);
    expect(built.exitCode).toBe(1);
    expect(built.output).toContain("fast.config.ts title must be a string");
  });

  it("fast start exits 1 naming title", async () => {
    const run = await refused(dir, "start");
    expect(run.exitCode).toBe(1);
    expect(run.output).toContain("fast.config.ts title must be a string");
  });
});

// ---------------------------------------------------------------------------
// Task 3 review: markup in a title is inert everywhere it is written
// ---------------------------------------------------------------------------

const HOSTILE = "</title><script>alert(1)</script>";
const HOSTILE_TAG = "<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>";

const HOSTILE_PAGE = `export function loader() { return { name: ${JSON.stringify(HOSTILE)} }; }
export const title = (_params: unknown, { data }: { data: { name: string } }) => data.name;
`;

const HOSTILE_APP: Record<string, string> = {
  "routes/hostile.tsx": `${HOSTILE_PAGE}export const navigation = "server";

export default function Hostile() { return <p>hostile</p>; }
`,
  "routes/hostile-static.tsx": `${HOSTILE_PAGE}export const renderMode = "static";

export default function HostileStatic() { return <p>hostile static</p>; }
`,
  "routes/untitled.tsx": `export const navigation = "server";

export default function Untitled() { return <p>untitled</p>; }
`,
};

/** The document holds one title element, escaped, and no live script from the title. */
function expectInert(html: string): void {
  expect(html.split("<title>").length - 1).toBe(1);
  expect(/<title>[^]*?<\/title>/.exec(html)?.[0]).toBe(HOSTILE_TAG);
  expect(html).not.toContain("<script>alert(1)");
}

for (const command of ["dev", "start"] as const) {
  describe(`fast ${command}: a title holding markup stays text`, () => {
    let dir: string;
    let server: Server;

    beforeAll(async () => {
      dir = writeApp(`title-hostile-${command}`, HOSTILE_APP);
      if (command === "start") {
        const built = build(dir);
        if (built.exitCode !== 0) throw new Error(`fast build failed:\n${built.output}`);
      }
      server = await serve(dir, command);
    });

    afterAll(async () => {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    });

    it("the full render shell escapes it", async () => {
      for (const path of ["/hostile", "/hostile-static"]) {
        const res = await fetch(`${server.origin}${path}`);
        expect(res.status).toBe(200);
        expectInert(await res.text());
      }
    });

    it("the nav partial sends it as JSON text, with no markup in the partial html", async () => {
      const res = await fetch(`${server.origin}/__fast/nav/hostile`);
      expect(res.headers.get("content-type")).toContain("application/json");
      const partial = (await res.json()) as { html: string; head: { title?: string } };
      expect(partial.head.title).toBe(HOSTILE);
      expect(partial.html).not.toContain("<script>alert(1)");
    });

    it("the built file escapes it", () => {
      if (command !== "start") return;
      expectInert(
        readFileSync(join(dir, ".fast", "dist", "static", "hostile-static", "index.html"), "utf8"),
      );
    });

    it("a nav partial with no title anywhere sends the default a full load shows", async () => {
      expect(await titleOf(server.origin, "/untitled")).toBe("<title>Fast App</title>");
      expect(await navTitle(server.origin, "/untitled")).toBe("Fast App");
    });
  });
}

// ---------------------------------------------------------------------------
// PM decision: a malformed layout titleTemplate is caught at startup
// ---------------------------------------------------------------------------

// Declared ssr: these pages pin what fast start does with the layout at request time.
const PAGE_UNDER_LAYOUT: Record<string, string> = {
  "routes/index.tsx": `export const title = "Home";
export const renderMode = "ssr";

export default function Home() { return <p>home</p>; }
`,
  "routes/nav.tsx": `export const title = "Nav";
export const navigation = "server";
export const renderMode = "ssr";

export default function Nav() { return <p>nav</p>; }
`,
};

function layoutWithTemplate(template: string): Record<string, string> {
  return {
    "routes/_layout.tsx": `export const titleTemplate = ${template};

export default function Root(props: { children: unknown }) { return <main>{props.children}</main>; }
`,
  };
}

describe("a literal layout titleTemplate without one %s: dev and build refuse to run", () => {
  let dir: string;

  beforeAll(() => {
    dir = writeApp("title-bad-layout", { ...PAGE_UNDER_LAYOUT, ...layoutWithTemplate(`"Site"`) });
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("fast build exits 1 naming the layout file and titleTemplate", () => {
    const built = build(dir);
    expect(built.exitCode).toBe(1);
    expect(built.output).toContain(join("routes", "_layout.tsx"));
    expect(built.output).toContain('titleTemplate = "Site"');
  });

  it("fast dev exits 1 naming the layout file and titleTemplate", async () => {
    const run = await refused(dir, "dev");
    expect(run.exitCode).toBe(1);
    expect(run.output).toContain(join("routes", "_layout.tsx"));
    expect(run.output).toContain('titleTemplate = "Site"');
  });
});

describe("a computed layout titleTemplate without one %s", () => {
  let dir: string;
  let dev: Server;

  beforeAll(async () => {
    dir = writeApp("title-bad-computed", {
      ...PAGE_UNDER_LAYOUT,
      ...layoutWithTemplate(`["Site", "only"].join(" ")`),
    });
    dev = await serve(dir, "dev");
  });

  afterAll(async () => {
    await dev.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it("fast dev, full render: the request fails naming the layout file", async () => {
    const res = await fetch(`${dev.origin}/`);
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain(
      "routes/_layout.tsx titleTemplate must be a string containing exactly one",
    );
  });

  it("fast dev, nav partial: the request fails naming the layout file", async () => {
    const res = await fetch(`${dev.origin}/__fast/nav/nav`);
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("routes/_layout.tsx titleTemplate");
  });

  it("fast start refuses to run once built, naming the layout file", async () => {
    const built = build(dir);
    expect(built.exitCode).toBe(0);
    const run = await refused(dir, "start");
    expect(run.exitCode).toBe(1);
    expect(run.output).toContain(
      "routes/_layout.tsx titleTemplate must be a string containing exactly one",
    );
  });
});
