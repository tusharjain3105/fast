// PRD-160 task 2: `fast build` resolves every page that declares no renderMode,
// pre-renders the static ones through the static path a declared static page takes,
// prints the route table and records the modes; `fast start` serves them as it
// serves declared static pages. render.default: "ssr" restores the old default.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  cpSync,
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

import { STATIC_CACHE_CONTROL } from "../src/render-modes";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

function counter(testId: string): string {
  return `  const clicks = state(0);
  return <button type="button" data-testid="${testId}" onClick={() => clicks.value++}>{clicks.value}</button>;`;
}

// The render log path is filled in per app: every render of /about appends a line.
// process.getBuiltinModule: a node:fs import would not build for the browser.
const ABOUT = `import { state } from "@fast/core";
export default function About(): Node {
  const fs = (globalThis as { process?: { getBuiltinModule?: (name: string) => unknown } }).process?.getBuiltinModule?.("node:fs") as
    | { appendFileSync: (file: string, text: string) => void }
    | undefined;
  fs?.appendFileSync(RENDER_LOG, "about\\n");
${counter("about")}
}
`;

const TWIN = `import { state } from "@fast/core";
export function Twin(): Node {
  const clicks = state(0);
  return <section><h1>Twin</h1><button type="button" onClick={() => clicks.value++}>{clicks.value}</button></section>;
}
`;

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "static-by-default", type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core", strict: true },
  }),
  "routes/_layout.tsx": `export default function Layout({ children }: { children?: Node }): Node {
  return <div><nav><a href="/">Home</a></nav><main>{children}</main></div>;
}
`,
  "routes/index.tsx": `export default function Home(): Node { return <p>home</p>; }\n`,
  "routes/about.tsx": ABOUT,
  "components/twin.tsx": TWIN,
  "routes/twin-declared.tsx": `import { Twin } from "../components/twin";
export const renderMode = "static";
export default function Page(): Node { return <Twin />; }
`,
  "routes/twin-auto.tsx": `import { Twin } from "../components/twin";
export default function Page(): Node { return <Twin />; }
`,
  "routes/cookie.tsx": `import { server } from "@fast/core";
export default function Cookie(): Node {
  return <p>{String(server?.cookies.get("theme") ?? "none")}</p>;
}
`,
  "routes/admin.tsx": `export const renderMode = "ssr";
export default function Admin(): Node { return <p>admin</p>; }
`,
  "routes/docs/[slug].tsx": `export function params(): { slug: string }[] {
  return [{ slug: "a" }, { slug: "b" }];
}
export default function Doc(props: { params: { slug: string } }): Node {
  return <p>doc {props.params.slug}</p>;
}
`,
  "routes/posts/[slug].tsx": `export default function Post(props: { params: { slug: string } }): Node {
  return <p>post {props.params.slug}</p>;
}
`,
  "routes/members/_middleware.ts": `export default async function members(_ctx: unknown, next: () => Promise<Response>): Promise<Response> {
  return next();
}
`,
  // One path reads the request: each path is served in its own mode.
  "routes/mixed/[slug].tsx": `import { server } from "@fast/core";
export function params(): { slug: string }[] {
  return [{ slug: "a" }, { slug: "b" }];
}
export default function Mixed(props: { params: { slug: string } }): Node {
  const extra = props.params.slug === "b" ? String(server?.cookies.get("theme") ?? "none") : "";
  return <p>mixed {props.params.slug} {extra}</p>;
}
`,
  // A params() entry that names no slug: resolved static, but the build cannot write it.
  "routes/gaps/[slug].tsx": `export function params(): Record<string, string>[] {
  return [{ slug: "a" }, { other: "x" }];
}
export default function Gap(props: { params: Record<string, string> }): Node {
  return <p>gap {props.params.slug ?? "none"}</p>;
}
`,
  "routes/served.tsx": `export const navigation = "server";
export default function Served(): Node { return <p>served</p>; }
`,
  "routes/members/index.tsx": `export default function Members(): Node { return <p>members</p>; }\n`,
};

let root: string;
let template: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-static-default-")));
  template = join(root, "template");
  for (const [file, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(template, file)), { recursive: true });
    writeFileSync(join(template, file), body);
  }
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string, config?: string): string {
  const app = join(root, name);
  cpSync(template, app, { recursive: true });
  const log = join(app, "renders.log");
  writeFileSync(log, "");
  const about = join(app, "routes", "about.tsx");
  writeFileSync(about, readFileSync(about, "utf8").replace("RENDER_LOG", JSON.stringify(log)));
  if (config !== undefined) writeFileSync(join(app, "fast.config.ts"), config);
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  return app;
}

function build(app: string): { code: number; stdout: string; output: string } {
  const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: app, timeout: 120_000 });
  const stdout = result.stdout.toString();
  return { code: result.exitCode ?? -1, stdout, output: stdout + result.stderr.toString() };
}

function staticFile(app: string, path: string): string {
  const clean = path === "/" ? "" : path.replace(/^\//, "");
  return join(app, ".fast", "dist", "static", clean, "index.html");
}

/** The table row for `route`, its cells split on the column gaps. */
function tableRow(stdout: string, route: string): string[] | undefined {
  return stdout
    .split("\n")
    .map((line) => line.trim().split(/\s{3,}/))
    .find((cells) => cells[0] === route && cells.length === 3);
}

interface StartedServer {
  get: (path: string, headers?: Record<string, string>) => Promise<Response>;
  stop: () => Promise<void>;
}

async function start(app: string): Promise<StartedServer> {
  const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const reading = (async (): Promise<void> => {
    const decoder = new TextDecoder();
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
    throw new Error(`fast start did not come up:\n${out}`);
  }
  const base = origin;
  return { get: (path, headers = {}) => fetch(`${base}${path}`, { headers }), stop };
}

interface RecordedPage {
  mode: string;
  source?: string;
  reason?: string;
  paths?: Record<string, { mode: string; source?: string; reason?: string }>;
}

// The document with the page's own chunk name, the one part that differs between two pages.
function withoutPageChunk(html: string): string {
  return html.replace(/\/routes\/twin-(?:auto|declared)-[a-z0-9]+\.js/g, "/routes/twin.js");
}

// ---------------------------------------------------------------------------
// Task 2: fast build, render.default "auto"
// ---------------------------------------------------------------------------

describe("fast build: undeclared pages resolve, static ones are pre-rendered", () => {
  let app: string;
  let result: ReturnType<typeof build>;

  beforeAll(() => {
    app = makeApp("auto");
    result = build(app);
  }, 120_000);

  it("builds", () => {
    expect(result.code, result.output).toBe(0);
  });

  it("prints the route table: route, mode, why", () => {
    expect(result.stdout).toMatch(/^ {2}Route\s{3,}Mode\s{3,}Why$/m);
    expect(tableRow(result.stdout, "/")).toEqual(["/", "static", "auto"]);
    expect(tableRow(result.stdout, "/about")).toEqual(["/about", "static", "auto"]);
    expect(tableRow(result.stdout, "/twin-auto")).toEqual(["/twin-auto", "static", "auto"]);
    expect(tableRow(result.stdout, "/twin-declared")).toEqual([
      "/twin-declared",
      "static",
      "declared",
    ]);
    expect(tableRow(result.stdout, "/admin")).toEqual(["/admin", "ssr", "declared"]);
    expect(tableRow(result.stdout, "/docs/[slug]")).toEqual(["/docs/[slug]", "static", "auto"]);
    const cookie = tableRow(result.stdout, "/cookie");
    expect(cookie?.slice(0, 2)).toEqual(["/cookie", "ssr"]);
    expect(cookie?.[2]).toMatch(/^auto: reads cookie "theme" \(routes\/cookie\.tsx:\d+\)$/);
    expect(tableRow(result.stdout, "/posts/[slug]")).toEqual([
      "/posts/[slug]",
      "ssr",
      "auto: has params (routes/posts/[slug].tsx:1)",
    ]);
    const members = tableRow(result.stdout, "/members");
    expect(members?.slice(0, 2)).toEqual(["/members", "ssr"]);
    expect(members?.[2]).toMatch(
      /^auto: middleware runs per request \(routes\/members\/_middleware\.ts:\d+\)$/,
    );
    const table = result.stdout.slice(result.stdout.indexOf("  Route"));
    expect(table.slice(0, table.indexOf("\n\n"))).not.toContain(String.fromCharCode(0x2014));
  });

  it("pre-renders the auto-static pages and each params() path", () => {
    for (const path of ["/", "/about", "/twin-auto", "/twin-declared", "/docs/a", "/docs/b"]) {
      expect(existsSync(staticFile(app, path)), path).toBe(true);
    }
    for (const path of ["/cookie", "/admin", "/members"]) {
      expect(existsSync(staticFile(app, path)), path).toBe(false);
    }
  });

  it("an auto-static page is pre-rendered exactly as a declared static one", () => {
    const auto = readFileSync(staticFile(app, "/twin-auto"), "utf8");
    const declared = readFileSync(staticFile(app, "/twin-declared"), "utf8");
    expect(auto).toContain("data-fast-hydrate");
    expect(auto).toContain("client-entry");
    expect(auto).toContain("<h1>Twin</h1>");
    expect(withoutPageChunk(auto)).toBe(withoutPageChunk(declared));
  });

  it("renders a page once: resolving it is its pre-render", () => {
    const renders = readFileSync(join(app, "renders.log"), "utf8").trim().split("\n");
    expect(renders).toEqual(["about"]);
  });

  it("records the resolved modes in the build output", () => {
    const record = JSON.parse(
      readFileSync(join(app, ".fast", "dist", "render-modes.json"), "utf8"),
    ) as Record<string, { mode: string; source: string; reason?: string }>;
    expect(record["routes/about.tsx"]).toEqual({ mode: "static", source: "auto" });
    expect(record["routes/cookie.tsx"]?.mode).toBe("ssr");
    expect(record["routes/cookie.tsx"]?.reason).toBe('reads cookie "theme"');
    // Declared pages carry their mode in their export.
    expect(record["routes/admin.tsx"]).toBeUndefined();
  });

  it("records a params() page's paths, each with its own mode", () => {
    const record = JSON.parse(
      readFileSync(join(app, ".fast", "dist", "render-modes.json"), "utf8"),
    ) as Record<string, RecordedPage>;
    const mixed = record["routes/mixed/[slug].tsx"];
    expect(mixed?.mode).toBe("ssr");
    expect(mixed?.paths?.["/mixed/a"]).toEqual({ mode: "static", source: "auto" });
    expect(mixed?.paths?.["/mixed/b"]?.mode).toBe("ssr");
    expect(existsSync(staticFile(app, "/mixed/a"))).toBe(true);
    expect(existsSync(staticFile(app, "/mixed/b"))).toBe(false);
  });

  it("a path resolved static whose pre-render was skipped is recorded ssr", () => {
    const record = JSON.parse(
      readFileSync(join(app, ".fast", "dist", "render-modes.json"), "utf8"),
    ) as Record<string, RecordedPage>;
    const gaps = record["routes/gaps/[slug].tsx"];
    expect(gaps?.mode).toBe("ssr");
    expect(gaps?.paths?.["/gaps/a"]?.mode).toBe("static");
    expect(gaps?.paths?.["/gaps/:slug"]?.mode).toBe("ssr");
    expect(gaps?.paths?.["/gaps/:slug"]?.reason).toStartWith("not pre-rendered: ");
    expect(gaps?.reason).toStartWith("not pre-rendered: ");
  });
});

// ---------------------------------------------------------------------------
// Task 2: fast start serves auto-static pages as declared static ones
// ---------------------------------------------------------------------------

describe("fast start: auto-static pages are served from the build", () => {
  let app: string;
  let server: StartedServer;

  beforeAll(async () => {
    app = makeApp("start");
    const built = build(app);
    if (built.code !== 0) throw new Error(built.output);
    server = await start(app);
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("an auto-static page: the pre-rendered file, with the static path's headers", async () => {
    for (const path of ["/about", "/docs/a"]) {
      const response = await server.get(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("x-fast-cache")).toBe("HIT");
      expect(response.headers.get("cache-control")).toBe(STATIC_CACHE_CONTROL);
      const html = await response.text();
      expect(html).toContain("data-fast-hydrate");
    }
  });

  it("the same headers as a declared static page", async () => {
    const auto = await server.get("/twin-auto");
    const declared = await server.get("/twin-declared");
    for (const name of ["x-fast-cache", "cache-control", "content-type"]) {
      expect(auto.headers.get(name), name).toBe(declared.headers.get(name));
    }
  });

  it("a client navigation to an auto-static page is answered as a static page", async () => {
    const response = await server.get("/about", { "x-fast-nav": "1" });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-fast-cache")).not.toBeNull();
  });

  it("an auto-static server-nav page: the file for a load, a partial for a navigation", async () => {
    const load = await server.get("/served");
    expect(load.headers.get("x-fast-cache")).toBe("HIT");
    const nav = await server.get("/served", { "x-fast-nav": "1" });
    expect(nav.headers.get("content-type")).toContain("application/json");
    expect(JSON.stringify(await nav.json())).toContain("served");
  });

  it("a params() page with mixed paths: each path served in its own mode", async () => {
    const a = await server.get("/mixed/a");
    expect(a.headers.get("x-fast-cache")).toBe("HIT");
    const aNav = await server.get("/mixed/a", { "x-fast-nav": "1" });
    expect(aNav.headers.get("x-fast-cache")).not.toBeNull();
    const b = await server.get("/mixed/b", { cookie: "theme=dark" });
    expect(b.headers.get("x-fast-cache")).toBeNull();
    expect(await b.text()).toContain("dark");
    const bNav = await server.get("/mixed/b", { "x-fast-nav": "1" });
    expect(bNav.headers.get("x-fast-cache")).toBeNull();
  });

  it("an ssr page is rendered per request", async () => {
    const response = await server.get("/cookie", { cookie: "theme=dark" });
    expect(response.headers.get("x-fast-cache")).toBeNull();
    expect(await response.text()).toContain("dark");
    const nav = await server.get("/cookie", { "x-fast-nav": "1" });
    expect(nav.headers.get("x-fast-cache")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 2: render.default "ssr", the off switch
// ---------------------------------------------------------------------------

describe('render.default "ssr": no page resolves, undeclared pages are ssr', () => {
  let app: string;
  let result: ReturnType<typeof build>;

  beforeAll(() => {
    app = makeApp("off", 'export default { render: { default: "ssr" } };\n');
    result = build(app);
  }, 120_000);

  it("pre-renders only the declared static page", () => {
    expect(result.code, result.output).toBe(0);
    expect(existsSync(staticFile(app, "/twin-declared"))).toBe(true);
    for (const path of ["/", "/about", "/twin-auto", "/docs/a"]) {
      expect(existsSync(staticFile(app, path)), path).toBe(false);
    }
  });

  it("never renders an undeclared page to resolve it", () => {
    expect(readFileSync(join(app, "renders.log"), "utf8")).toBe("");
  });

  it("the route table says why", () => {
    expect(tableRow(result.stdout, "/about")).toEqual(["/about", "ssr", 'render.default "ssr"']);
    expect(tableRow(result.stdout, "/twin-declared")).toEqual([
      "/twin-declared",
      "static",
      "declared",
    ]);
  });
});

describe("render.default: a wrong value stops the build", () => {
  it("fast build exits 1 naming the values", () => {
    const app = makeApp("wrong", 'export default { render: { default: "static" } };\n');
    const result = build(app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('render.default must be "auto" or "ssr", not "static".');
  }, 120_000);
});
