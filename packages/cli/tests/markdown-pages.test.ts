// PRD-164 task 2: a .md file under routes/ is a page. `fast build` resolves it static and
// pre-renders it inside its layout with its title and description, `fast start` serves the
// file, and `fast dev` resolves it static too.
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

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

// The fence reads like data loading, which a .md page never runs.
const ABOUT = `---
title: About us
description: Who we are.
---

# About us

We build **quiet** tools.

\`\`\`ts
const user = await fetch("/api/me");
const theme = server.cookies.get("theme");
\`\`\`
`;

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "markdown-pages", type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core", strict: true },
  }),
  // A seo block, so pages carry the description tag.
  "fast.config.ts": `export default { seo: { description: "The site." } };\n`,
  "routes/_layout.tsx": `export default function Layout({ children }: { children?: Node }): Node {
  return <div><nav data-testid="nav"><a href="/">Home</a></nav><main>{children}</main></div>;
}
`,
  "routes/index.tsx": `export default function Home(): Node { return <p>home</p>; }\n`,
  "routes/about.md": ABOUT,
  "routes/docs/index.md": "# Docs\n\nThe docs.\n",
  "routes/README.md": "# Readme\n",
  // What is above a .md page decides it too: each of these makes the page ssr.
  "routes/members/_layout.tsx": `import { server } from "@fast/core";
export default function Members({ children }: { children?: Node }): Node {
  return <section data-theme={String(server?.cookies.get("theme") ?? "none")}>{children}</section>;
}
`,
  "routes/members/notes.md": "# Notes\n",
  "routes/private/_middleware.ts": `export default async function guard(_ctx: unknown, next: () => Promise<Response>): Promise<Response> {
  return next();
}
`,
  "routes/private/plan.md": "# Plan\n",
  "routes/loaded/_layout.tsx": `export async function loader(): Promise<{ n: number }> {
  return { n: 1 };
}
export default function Loaded({ children }: { children?: Node }): Node {
  return <section>{children}</section>;
}
`,
  "routes/loaded/info.md": "# Info\n",
};

let root: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-markdown-pages-")));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string): string {
  const app = join(root, name);
  for (const [file, body] of Object.entries(FILES)) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), body);
  }
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  return app;
}

function staticFile(app: string, path: string): string {
  return join(app, ".fast", "dist", "static", path.replace(/^\//, ""), "index.html");
}

function tableRow(stdout: string, route: string): string[] | undefined {
  return stdout
    .split("\n")
    .map((line) => line.trim().split(/\s{3,}/))
    .find((cells) => cells[0] === route && cells.length === 3);
}

interface Server {
  get: (path: string) => Promise<Response>;
  output: () => string;
  stop: () => Promise<void>;
}

async function serve(app: string, command: "start" | "dev"): Promise<Server> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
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
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  const base = origin;
  return { get: (path) => fetch(`${base}${path}`), output: () => out, stop };
}

function expectPage(html: string): void {
  expect(html).toContain("<title>About us</title>");
  expect(html).toContain('<meta name="description" content="Who we are.">');
  expect(html).toContain('<nav data-testid="nav">');
  expect(html).toMatch(/<h1[^>]* id="about-us"[^>]*>About us<\/h1>/);
  expect(html).toContain("data-fast-hydrate");
}

// ---------------------------------------------------------------------------
// Task 2: fast build and fast start
// ---------------------------------------------------------------------------

describe("fast build: a .md page", () => {
  let app: string;
  let stdout = "";
  let output = "";
  let server: Server | undefined;

  beforeAll(async () => {
    app = makeApp("build");
    const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: app, timeout: 120_000 });
    stdout = result.stdout.toString();
    output = stdout + result.stderr.toString();
    if (result.exitCode !== 0) throw new Error(stdout + result.stderr.toString());
    server = await serve(app, "start");
  }, 120_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("resolves static: its source runs nothing, whatever its code fences say", () => {
    expect(tableRow(stdout, "/about")).toEqual(["/about", "static", "auto"]);
    expect(tableRow(stdout, "/docs")).toEqual(["/docs", "static", "auto"]);
    const record = JSON.parse(
      readFileSync(join(app, ".fast", "dist", "render-modes.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(record["routes/about.md"]).toEqual({ mode: "static", source: "auto" });
  });

  it("warns once that routes/README.md is served", () => {
    const warning =
      "routes/README.md is served at /README; rename it to _README.md to keep it out of routes";
    expect(output.split(warning).length - 1).toBe(1);
  });

  it("resolves ssr under a layout that reads a cookie", () => {
    const row = tableRow(stdout, "/members/notes");
    expect(row?.slice(0, 2)).toEqual(["/members/notes", "ssr"]);
    expect(row?.[2]).toMatch(/^auto: reads cookie "theme" \(routes\/members\/_layout\.tsx:\d+\)$/);
    expect(existsSync(staticFile(app, "/members/notes"))).toBe(false);
  });

  it("resolves ssr under a middleware that is not pure", () => {
    const row = tableRow(stdout, "/private/plan");
    expect(row?.slice(0, 2)).toEqual(["/private/plan", "ssr"]);
    expect(row?.[2]).toMatch(
      /^auto: middleware runs per request \(routes\/private\/_middleware\.ts:\d+\)$/,
    );
  });

  it("resolves ssr under a layout with a loader", () => {
    const row = tableRow(stdout, "/loaded/info");
    expect(row?.slice(0, 2)).toEqual(["/loaded/info", "ssr"]);
    expect(row?.[2]).toMatch(/^auto: loads data: loader \(routes\/loaded\/_layout\.tsx:\d+\)$/);
  });

  it("is pre-rendered in its layout, with its title and description", () => {
    expect(existsSync(staticFile(app, "/about"))).toBe(true);
    expectPage(readFileSync(staticFile(app, "/about"), "utf8"));
  });

  it("fast start serves the pre-rendered file", async () => {
    const response = await (server as Server).get("/about");
    expect(response.status).toBe(200);
    expect(response.headers.get("x-fast-cache")).toBe("HIT");
    expectPage(await response.text());
    const docs = await (server as Server).get("/docs");
    expect(await docs.text()).toMatch(/<h1[^>]* id="docs"[^>]*>Docs<\/h1>/);
  });
});

// ---------------------------------------------------------------------------
// Task 2: fast dev
// ---------------------------------------------------------------------------

describe("fast dev: a .md page", () => {
  let app: string;
  let server: Server | undefined;

  beforeAll(async () => {
    app = makeApp("dev");
    server = await serve(app, "dev");
  }, 60_000);

  afterAll(async () => {
    await server?.stop();
  });

  it("renders in its layout with its title and description", async () => {
    const response = await (server as Server).get("/about");
    expect(response.status).toBe(200);
    expectPage((await response.text()).replace(/ data-fast-(?:src|c)="[^"]*"/g, ""));
  });

  it("warns once that routes/README.md is served", () => {
    const warning =
      "routes/README.md is served at /README; rename it to _README.md to keep it out of routes";
    expect((server as Server).output().split(warning).length - 1).toBe(1);
  });

  it("resolves static, as fast build does", async () => {
    const file = join(app, ".fast", "dev-render-modes.json");
    const deadline = Date.now() + 20_000;
    let record: Record<string, { mode?: string }> = {};
    while (Date.now() < deadline) {
      if (existsSync(file)) {
        record = JSON.parse(readFileSync(file, "utf8")) as Record<string, { mode?: string }>;
        const pages = (record as { pages?: Record<string, { mode?: string }> }).pages ?? record;
        if (pages["routes/about.md"]?.mode !== undefined) {
          record = pages;
          break;
        }
      }
      await Bun.sleep(100);
    }
    expect(record["routes/about.md"]).toEqual({ mode: "static", source: "auto" } as never);
  }, 30_000);
});
