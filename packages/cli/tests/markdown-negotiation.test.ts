// PRD-165 task 1: a .md route is served as written at /x.md and at /x for Accept: text/markdown,
// in fast dev and fast start, through the same middleware as the page, with markdown: false
// as the off switch.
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

import { isInvalidConfig, validateFastConfig } from "../src/config";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const ABOUT = `---
title: About us
description: Who we are.
---

# About us

We build **quiet** tools.
`;

const NOTE = "# A note\n\nSome words.\n";

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "markdown-negotiation", type: "module" }),
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core", strict: true },
  }),
  "routes/_layout.tsx": `export default function Layout({ children }: { children?: Node }): Node {
  return <div><nav>site nav</nav><main>{children}</main></div>;
}
`,
  "routes/index.tsx": `export default function Home(): Node { return <p>home</p>; }\n`,
  "routes/about.md": ABOUT,
  "routes/docs/intro.md": "# Intro\n\nStart here.\n",
  // A catch-all page: /docs/anything.md must not be rendered by it.
  "routes/docs/[...rest].tsx": `export default function Docs(): Node { return <p>docs catch-all</p>; }\n`,
  "routes/pricing.tsx": `export default function Pricing(): Node { return <h1>Pricing</h1>; }\n`,
  "routes/private/_middleware.ts": `export default async function guard(
  ctx: { request: Request },
  next: () => Promise<Response>,
): Promise<Response> {
  if (ctx.request.headers.get("x-auth") !== "yes") return new Response("Unauthorized", { status: 401 });
  return next();
}
`,
  "routes/private/plan.md": "# Secret plan\n",
  // A group middleware covers its routes by exact URL, so /vault.md is not one of them.
  "routes/(members)/_middleware.ts": `export default async function guard(
  ctx: { request: Request },
  next: () => Promise<Response>,
): Promise<Response> {
  if (ctx.request.headers.get("x-auth") !== "yes") return new Response("Unauthorized", { status: 401 });
  return next();
}
`,
  "routes/(members)/vault.md": "# Vault\n",
  "public/notes.md": "# Public note\n",
  // Exact routes whose URL ends in .md: nothing here is a markdown twin, so they are untouched.
  "routes/feed.md.ts": `export function GET(): Response { return new Response("feed handler"); }\n`,
  "routes/y.md.tsx": `export default function Y(): Node { return <h1>Y page</h1>; }\n`,
  "routes/dbl.md.md": "# Dbl page\n",
  // A dynamic .md page: one file behind many URLs.
  "routes/notes/[id].md": NOTE,
  // A dotfile is never served, so it has no markdown twin either.
  "routes/.dot.md": "# Dot\n",
};

let root: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-markdown-negotiation-")));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string, config?: string): string {
  const app = join(root, name);
  const files = config === undefined ? FILES : { ...FILES, "fast.config.ts": config };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), body);
  }
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  return app;
}

interface Server {
  get: (path: string, headers?: Record<string, string>, method?: string) => Promise<Response>;
  stop: () => Promise<void>;
}

async function serve(
  app: string,
  command: "start" | "dev",
  bundle?: readonly string[],
): Promise<Server> {
  // The built server bundle starts the production server as `bun` runs it, on PORT.
  const proc = Bun.spawn(
    bundle === undefined ? ["bun", CLI, command, "--port", "0"] : ["bun", ...bundle],
    {
      cwd: app,
      env:
        bundle === undefined ? process.env : { ...process.env, PORT: "0", NODE_ENV: "production" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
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
  return {
    get: (path, headers = {}, method = "GET") => fetch(`${base}${path}`, { headers, method }),
    stop,
  };
}

function build(app: string): void {
  const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: app, timeout: 120_000 });
  if (result.exitCode !== 0) {
    throw new Error(result.stdout.toString() + result.stderr.toString());
  }
}

const SECURITY_HEADERS = [
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
  "cross-origin-opener-policy",
  "cross-origin-resource-policy",
];

/** Whether Vary names Accept, not just Accept-Encoding. */
function variesByAccept(response: Response): boolean {
  const names = (response.headers.get("vary") ?? "").split(",").map((n) => n.trim().toLowerCase());
  return names.includes("accept");
}

function expectMarkdown(response: Response): void {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
  expect(variesByAccept(response)).toBe(true);
  for (const name of SECURITY_HEADERS) expect(response.headers.get(name)).not.toBeNull();
}

function expectHtml(response: Response): void {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/html");
}

const AUTH = { "x-auth": "yes" };
const ASK = { Accept: "text/markdown" };

/** The behaviour both servers share, run against `fast dev` and a built `fast start`. */
function describeServed(label: string, start: () => Promise<Server>): void {
  describe(label, () => {
    let server: Server;
    beforeAll(async () => {
      server = await start();
    }, 180_000);
    afterAll(async () => {
      await server.stop();
    });

    it("GET /about.md is the file as written, front matter included", async () => {
      const response = await server.get("/about.md");
      expectMarkdown(response);
      expect(await response.text()).toBe(ABOUT);
    });

    it("GET /about with Accept: text/markdown is the same document", async () => {
      const response = await server.get("/about", ASK);
      expectMarkdown(response);
      expect(await response.text()).toBe(ABOUT);
    });

    it("honours q-values and list order in Accept", async () => {
      const first = await server.get("/about", { Accept: "text/markdown, text/html;q=0.1" });
      expect(first.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
      const order = await server.get("/about", { Accept: "text/html, text/markdown" });
      expectHtml(order);
      const bare = await server.get("/about", { Accept: "*/*" });
      expectHtml(bare);
    });

    it("HEAD /about.md answers the headers", async () => {
      const response = await server.get("/about.md", {}, "HEAD");
      expectMarkdown(response);
      expect(await response.text()).toBe("");
    });

    it("the page stays html, now with Vary: Accept", async () => {
      const response = await server.get("/about", {
        Accept: "text/html,application/xhtml+xml",
        "Sec-Fetch-Dest": "document",
      });
      expectHtml(response);
      expect(variesByAccept(response)).toBe(true);
      expect(await response.text()).toContain("site nav");
    });

    it("a browser navigation never gets markdown from Accept alone", async () => {
      const response = await server.get("/about", {
        Accept: "text/markdown",
        "Sec-Fetch-Dest": "document",
      });
      expectHtml(response);
    });

    it("a browser navigation to the .md URL still gets the file", async () => {
      const response = await server.get("/about.md", { "Sec-Fetch-Dest": "document" });
      expectMarkdown(response);
    });

    it("a route with no markdown twin: .md is a 404, Accept falls back to html", async () => {
      const suffix = await server.get("/pricing.md");
      expect(suffix.status).toBe(404);
      const accept = await server.get("/pricing", ASK);
      expectHtml(accept);
      expect(await accept.text()).toContain("Pricing");
    });

    it("a catch-all page does not answer .md for a path with no twin", async () => {
      const suffix = await server.get("/docs/other.md");
      expect(suffix.status).toBe(404);
      expect(await suffix.text()).not.toContain("catch-all");
      const accept = await server.get("/docs/other", ASK);
      expect(await accept.text()).toContain("docs catch-all");
      const twin = await server.get("/docs/intro.md");
      expect(await twin.text()).toBe("# Intro\n\nStart here.\n");
    });

    it("an exact route whose URL ends in .md is left to the normal dispatch", async () => {
      const handler = await server.get("/feed.md");
      expect(handler.status).toBe(200);
      expect(await handler.text()).toBe("feed handler");
      const page = await server.get("/y.md");
      expectHtml(page);
      expect(await page.text()).toContain("Y page");
      const both = await server.get("/dbl.md");
      expectHtml(both);
      expect(await both.text()).toContain("Dbl page");
      // Accept does not turn them into anything else.
      expect(await (await server.get("/feed.md", ASK)).text()).toBe("feed handler");
    });

    it("a dynamic .md page: markdown as written for every param, html with Vary: Accept", async () => {
      const suffix = await server.get("/notes/7.md");
      expectMarkdown(suffix);
      expect(await suffix.text()).toBe(NOTE);
      const accept = await server.get("/notes/7", ASK);
      expectMarkdown(accept);
      const page = await server.get("/notes/7", { "Sec-Fetch-Dest": "document" });
      expectHtml(page);
      expect(variesByAccept(page)).toBe(true);
      expect(await page.text()).toContain("A note");
    });

    it("a dotfile .md route has no twin: never markdown, however it is asked for", async () => {
      // fast dev answers a dotfile page 404 and fast start renders it, as before: the twin
      // follows the html page rather than adding a way in.
      const html = await server.get("/.dot");
      expect((await server.get("/.dot.md")).status).toBe(404);
      const accept = await server.get("/.dot", ASK);
      expect(accept.status).toBe(html.status);
      expect(accept.headers.get("content-type")).toBe(html.headers.get("content-type"));
      expect(accept.headers.get("content-type")).not.toContain("markdown");
    });

    it("a path no route claims is still a 404", async () => {
      expect((await server.get("/nothing.md")).status).toBe(404);
    });

    it("a file in public/ named .md is still served as a file", async () => {
      const response = await server.get("/notes.md");
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("# Public note\n");
    });

    it("a guarded .md route stays guarded at the .md URL and on Accept", async () => {
      for (const [path, headers] of [
        ["/private/plan.md", {}],
        ["/private/plan", ASK],
        ["/vault.md", {}],
        ["/vault", ASK],
      ] as const) {
        const refused = await server.get(path, headers);
        expect(refused.status).toBe(401);
        expect(await refused.text()).toBe("Unauthorized");
      }
      for (const [path, headers] of [
        ["/private/plan.md", AUTH],
        ["/private/plan", { ...AUTH, ...ASK }],
        ["/vault.md", AUTH],
        ["/vault", { ...AUTH, ...ASK }],
      ] as const) {
        const allowed = await server.get(path, headers);
        expectMarkdown(allowed);
      }
      expect(await (await server.get("/vault.md", AUTH)).text()).toBe("# Vault\n");
    });
  });
}

// ---------------------------------------------------------------------------
// Task 1: fast dev, fast build and fast start
// ---------------------------------------------------------------------------

describeServed("fast dev: markdown for a .md route", () => serve(makeApp("dev"), "dev"));

let builtApp = "";
describeServed("fast start: markdown for a .md route", async () => {
  builtApp = makeApp("start");
  build(builtApp);
  return serve(builtApp, "start");
});

describe("fast build: the markdown copies", () => {
  it("the built server bundle serves them with the sources gone", async () => {
    const app = makeApp("bundle");
    build(app);
    rmSync(join(app, "routes", "about.md"));
    const server = await serve(app, "start", [join(app, ".fast", "dist", "server", "index.js")]);
    try {
      const response = await server.get("/about.md");
      expect(await response.text()).toBe(ABOUT);
      expectMarkdown(response);
      expect((await server.get("/about", ASK)).headers.get("content-type")).toBe(
        "text/markdown; charset=utf-8",
      );
    } finally {
      await server.stop();
    }
  }, 180_000);

  it("writes each .md route as written under .fast/dist/markdown, for fast start to serve", () => {
    const written = join(builtApp, ".fast", "dist", "markdown", "routes", "about.md");
    expect(existsSync(written)).toBe(true);
    expect(readFileSync(written, "utf8")).toBe(ABOUT);
  });
});

// ---------------------------------------------------------------------------
// Task 1: markdown: false
// ---------------------------------------------------------------------------

const OFF = "export default { markdown: false };\n";

function describeOff(label: string, start: () => Promise<Server>): void {
  describe(label, () => {
    let server: Server;
    beforeAll(async () => {
      server = await start();
    }, 180_000);
    afterAll(async () => {
      await server.stop();
    });

    it("removes the .md URLs", async () => {
      expect((await server.get("/about.md")).status).toBe(404);
      expect((await server.get("/private/plan.md", AUTH)).status).toBe(404);
    });

    it("removes the Accept branch and the Vary header it needs", async () => {
      const response = await server.get("/about", ASK);
      expectHtml(response);
      expect(variesByAccept(response)).toBe(false);
      expect(await response.text()).toContain("site nav");
    });

    it("leaves a file in public/ alone", async () => {
      expect((await server.get("/notes.md")).status).toBe(200);
    });
  });
}

describeOff("fast dev: markdown: false", () => serve(makeApp("dev-off", OFF), "dev"));
describeOff("fast start: markdown: false", async () => {
  const app = makeApp("start-off", OFF);
  build(app);
  return serve(app, "start");
});

describe("fast.config.ts: markdown", () => {
  it("accepts false", () => {
    expect(validateFastConfig({ markdown: false }, root)).toEqual({ markdown: false });
  });

  it("refuses anything else for now", () => {
    for (const value of [true, "off", 1]) {
      try {
        validateFastConfig({ markdown: value }, root);
        throw new Error("accepted");
      } catch (error) {
        expect(isInvalidConfig(error)).toBe(true);
        expect((error as Error).message).toContain("markdown must be false");
      }
    }
  });
});
