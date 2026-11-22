// PRD-160 task 3: `fast dev` serves each undeclared page in its resolved mode, as
// `fast start` does; an edit that makes a page read the request flips it to ssr and
// back; a static render that reads the clock warns once per page with file:line, in
// the build output and in dev's terminal. Resolution never runs in the dev server.
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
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

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

// Every render appends the rendering process's pid, so the test can tell where it ran.
// process.getBuiltinModule: a node:fs import would not build for the browser.
const ABOUT = `export default function About(): Node {
  const fs = (globalThis as { process?: { getBuiltinModule?: (name: string) => unknown; pid?: number } }).process;
  const write = fs?.getBuiltinModule?.("node:fs") as { appendFileSync: (file: string, text: string) => void } | undefined;
  write?.appendFileSync(RENDER_LOG, \`\${fs?.pid}\\n\`);
  return <p>about</p>;
}
`;
const PURE_ABOUT = ABOUT;
const COOKIE_ABOUT = `import { server } from "@fast/core";
${ABOUT.replace("return <p>about</p>;", 'return <p>about {String(server?.cookies.get("theme") ?? "none")}</p>;')}`;

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "dev-static-by-default", type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core", strict: true },
  }),
  "routes/_layout.tsx": `export default function Layout({ children }: { children?: Node }): Node {
  return <main>{children}</main>;
}
`,
  "routes/index.tsx": `export default function Home(): Node { return <p>home</p>; }\n`,
  "routes/about.tsx": PURE_ABOUT,
  "routes/clock.tsx": `export default function Clock(): Node {
  const now = Date.now();
  return <p>{String(now > 0)}</p>;
}
`,
  "routes/cookie.tsx": `import { server } from "@fast/core";
export default function Cookie(): Node {
  return <p>{String(server?.cookies.get("theme") ?? "none")}</p>;
}
`,
  "routes/admin.tsx": `export const renderMode = "ssr";
export default function Admin(): Node { return <p>admin</p>; }
`,
  "routes/docs/[slug].tsx": `import { server } from "@fast/core";
export function params(): { slug: string }[] {
  return [{ slug: "a" }, { slug: "b" }];
}
export default function Doc(props: { params: { slug: string } }): Node {
  const extra = props.params.slug === "b" ? String(server?.cookies.get("theme") ?? "none") : "";
  return <p>doc {props.params.slug} {extra}</p>;
}
`,
};

const FROZEN =
  '/clock is static: Date.now() (routes/clock.tsx:2) frozen at build. Declare renderMode = "ssr" for a per-request value.';

let root: string;

function makeApp(name: string): string {
  const app = join(root, name);
  for (const [file, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), body);
  }
  writeAbout(app, PURE_ABOUT);
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  return app;
}

function writeAbout(app: string, source: string): void {
  writeFileSync(
    join(app, "routes", "about.tsx"),
    source.replace("RENDER_LOG", JSON.stringify(join(app, "renders.log"))),
  );
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-dev-static-")));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

interface StudioRouteRow {
  path: string;
  kind: string;
  renderMode?: string;
  renderModeSource?: string;
  renderModeLabel?: string;
  renderModeReason?: string;
  renderModeAt?: string;
}

interface SpeedRowLite {
  path: string;
  renderMode: string;
  source: string;
  label: string;
  reason: string;
  at: string | null;
  frozen: { what: string; at: string }[] | null;
  suggestion: unknown;
}

interface DevServer {
  pid: number;
  get: (path: string, headers?: Record<string, string>) => Promise<Response>;
  output: () => string;
  stop: () => Promise<void>;
}

async function dev(app: string): Promise<DevServer> {
  const proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
    cwd: app,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = Promise.all(
    [proc.stdout, proc.stderr].map(async (stream) => {
      for await (const chunk of stream) out += decoder.decode(chunk);
    }),
  );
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
    throw new Error(`fast dev did not come up:\n${out}`);
  }
  const base = origin;
  return {
    pid: proc.pid,
    get: (path, headers = {}) => fetch(`${base}${path}`, { headers }),
    output: () => out,
    stop,
  };
}

async function studioRoutes(server: DevServer): Promise<StudioRouteRow[]> {
  const response = await server.get("/__studio/api/routes");
  return ((await response.json()) as StudioRouteRow[]).filter((route) => route.kind === "page");
}

/** Waits, without requesting a page, until Studio lists no page as resolving. */
async function allResolved(server: DevServer): Promise<StudioRouteRow[]> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const pages = await studioRoutes(server);
    const resolving = pages.some((page) => page.renderModeSource === "resolving");
    if (!resolving || Date.now() > deadline) return pages;
    await Bun.sleep(50);
  }
}

/** Requests `path` until its mode is no longer resolving, and returns that response. */
async function settled(server: DevServer, path: string, want?: string): Promise<Response> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const response = await server.get(path);
    const source = response.headers.get("x-fast-render-mode-source");
    const mode = response.headers.get("x-fast-render-mode");
    const done = source !== "resolving" && (want === undefined || mode === want);
    if (done || Date.now() > deadline) return response;
    await response.arrayBuffer();
    await Bun.sleep(50);
  }
}

// ---------------------------------------------------------------------------
// Task 3: dev parity
// ---------------------------------------------------------------------------
describe("fast dev: each undeclared page in its resolved mode", () => {
  let app: string;
  let server: DevServer;

  let resolvedPages: StudioRouteRow[];

  beforeAll(async () => {
    app = makeApp("dev");
    server = await dev(app);
    resolvedPages = await allResolved(server);
  }, 60_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("no page is resolved in the dev server process", () => {
    // Before any page request: every render so far is the resolver's, in its child.
    const pids = readFileSync(join(app, "renders.log"), "utf8").trim().split("\n");
    expect(pids.length).toBeGreaterThanOrEqual(1);
    expect(pids.filter((pid) => pid === String(server.pid))).toEqual([]);
  });

  it("Studio's routes list: the resolved mode, auto or declared, with the reason", () => {
    const byPath = new Map(resolvedPages.map((page) => [page.path, page]));
    expect(byPath.get("/about")).toMatchObject({
      renderMode: "static",
      renderModeSource: "auto",
      renderModeLabel: "static (auto)",
    });
    expect(byPath.get("/cookie")).toMatchObject({
      renderMode: "ssr",
      renderModeSource: "auto",
      renderModeLabel: "ssr (auto)",
      renderModeReason: 'reads cookie "theme"',
      renderModeAt: "routes/cookie.tsx:3",
    });
    expect(byPath.get("/admin")).toMatchObject({
      renderMode: "ssr",
      renderModeSource: "declared",
      renderModeLabel: "ssr (declared)",
    });
  });

  it("the Speed report: the resolved mode and reason, no line to paste for undeclared pages", async () => {
    const response = await server.get("/__studio/api/speed");
    const rows = ((await response.json()) as { pages: SpeedRowLite[] }).pages;
    const byPath = new Map(rows.map((row) => [row.path, row]));
    expect(byPath.get("/about")).toMatchObject({
      renderMode: "static",
      label: "static (auto)",
      suggestion: null,
    });
    expect(byPath.get("/cookie")).toMatchObject({
      renderMode: "ssr",
      label: "ssr (auto)",
      reason: 'Auto: reads cookie "theme".',
      at: "routes/cookie.tsx:3",
      suggestion: null,
    });
    expect(byPath.get("/clock")?.frozen).toEqual([
      { what: "Date.now()", at: "routes/clock.tsx:2" },
    ]);
    // Declared: the developer chose, so no suggestion either.
    expect(byPath.get("/admin")).toMatchObject({ label: "ssr (declared)", suggestion: null });
  });

  it("a pure page: static (auto), rendered once and served from memory", async () => {
    const first = await settled(server, "/about");
    expect(first.headers.get("x-fast-render-mode")).toBe("static");
    expect(first.headers.get("x-fast-render-mode-source")).toBe("auto");
    await first.text();
    const again = await server.get("/about");
    expect(again.headers.get("x-fast-cache")).toBe("HIT");
    expect(await again.text()).toContain("about");
  });

  it("a page reading a cookie: ssr (auto), rendered per request", async () => {
    const vanilla = await settled(server, "/cookie");
    expect(vanilla.headers.get("x-fast-render-mode")).toBe("ssr");
    expect(vanilla.headers.get("x-fast-render-mode-source")).toBe("auto");
    await vanilla.text();
    const mint = await server.get("/cookie", { cookie: "theme=mint" });
    expect(await mint.text()).toContain("mint");
  });

  it("declared pages say so; each params() path has its own mode", async () => {
    const admin = await settled(server, "/admin");
    expect(admin.headers.get("x-fast-render-mode")).toBe("ssr");
    expect(admin.headers.get("x-fast-render-mode-source")).toBe("declared");
    expect((await settled(server, "/docs/a")).headers.get("x-fast-render-mode")).toBe("static");
    expect((await settled(server, "/docs/b")).headers.get("x-fast-render-mode")).toBe("ssr");
  });

  it("the frozen-value warning is printed once, with file:line", async () => {
    const clock = await settled(server, "/clock");
    expect(clock.headers.get("x-fast-render-mode")).toBe("static");
    expect(server.output()).toContain(FROZEN);
    expect(server.output().split(FROZEN)).toHaveLength(2);
  });

  it("editing a page to read a cookie flips it to ssr, and back to static", async () => {
    writeAbout(app, COOKIE_ABOUT);
    const ssr = await settled(server, "/about", "ssr");
    expect(ssr.headers.get("x-fast-render-mode")).toBe("ssr");
    await ssr.text();
    const mint = await server.get("/about", { cookie: "theme=mint" });
    expect(await mint.text()).toContain("mint");

    writeAbout(app, PURE_ABOUT);
    const back = await settled(server, "/about", "static");
    expect(back.headers.get("x-fast-render-mode")).toBe("static");
    expect(back.headers.get("x-fast-render-mode-source")).toBe("auto");
  }, 60_000);
});

describe('fast dev, render.default "ssr": Speed suggests and Apply writes the line', () => {
  let app: string;
  let server: DevServer;

  beforeAll(async () => {
    app = makeApp("off");
    writeFileSync(join(app, "fast.config.ts"), 'export default { render: { default: "ssr" } };\n');
    server = await dev(app);
  }, 60_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("an undeclared page that reads nothing: the static line; a declared page: none", async () => {
    const response = await server.get("/__studio/api/speed");
    const rows = ((await response.json()) as { pages: SpeedRowLite[] }).pages;
    const byPath = new Map(rows.map((row) => [row.path, row]));
    expect(byPath.get("/")).toMatchObject({
      renderMode: "ssr",
      reason: 'Auto: render.default "ssr".',
      suggestion: { mode: "static", line: 'export const renderMode = "static";' },
    });
    expect(byPath.get("/admin")?.suggestion).toBeNull();
  });

  it("Apply adds the line to the page", async () => {
    const origin = new URL((await server.get("/")).url).origin;
    const response = await fetch(`${origin}/__studio/api/speed/apply`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ path: "/" }),
    });
    expect(await response.json()).toMatchObject({ file: "routes/index.tsx" });
    expect(readFileSync(join(app, "routes", "index.tsx"), "utf8")).toContain(
      'export const renderMode = "static";',
    );
  });
});

describe("fast build: the frozen-value warning", () => {
  it("is printed once per page, with file:line, and the page stays static", () => {
    const app = makeApp("build");
    const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: app, timeout: 120_000 });
    const output = result.stdout.toString() + result.stderr.toString();
    expect(result.exitCode).toBe(0);
    expect(output.split(FROZEN)).toHaveLength(2);
    const record = JSON.parse(
      readFileSync(join(app, ".fast", "dist", "render-modes.json"), "utf8"),
    ) as Record<string, { mode: string }>;
    expect(record["routes/clock.tsx"]?.mode).toBe("static");
  }, 120_000);
});
