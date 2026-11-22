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

import { Dynamic } from "../../core/src/dom/dynamic";
import { h } from "../../core/src/dom/h";
import { _INLINE_MARK, _PER_REQUEST_MARK } from "../../core/src/ssr/inline-sources";
import { _clearISRCache } from "../../core/src/ssr/isr";
import {
  injectAssetTags,
  INLINE_SOURCES_FILE,
  prerenderStaticRoutes,
  PROD_BOOT_SCRIPT,
  readInlineSourcesFile,
} from "../src/build";
import { ERROR_OVERLAY_SCRIPT } from "../src/error-overlay";
import { fastUpdateNoticeScript } from "../src/fast-update-notice";
import { clientScript, styleTag } from "../src/hmr";
import { type CachedPage, renderForMode } from "../src/render-modes";
import { withoutDevTags } from "./helpers/dev-tags";
import { inlineBlocks, parseScripts, type Sources, uncovered } from "./helpers/inline-blocks";

// PRD-77 FR2: every inline script and style Fast emits carries the response's
// nonce (ssr, client) or matches one of its hashes (static, isr, ppr), in fast
// dev and fast start, dev tooling included. The tests parse the served HTML and
// recompute sha256 over each inline block's bytes.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const SOURCES_MODULE = join(REPO, "packages", "core", "src", "ssr", "inline-sources.ts");
const SOURCES_HEADER = "x-test-inline-sources";

function freshCaches(): { pages: Map<string, CachedPage>; shells: Map<string, CachedPage> } {
  return { pages: new Map(), shells: new Map() };
}

// ---------------------------------------------------------------------------
// Task 2: the blocks Fast emits are marked
// ---------------------------------------------------------------------------
describe("inline blocks: each carries Fast's mark", () => {
  it("dev tooling: HMR client, style tags, error overlay and the update notice", () => {
    // Per request, so they wear a nonce dev tooling can borrow on a hashed page too.
    expect(clientScript("/__fast_hmr").startsWith(`<script${_PER_REQUEST_MARK}>`)).toBe(true);
    expect(styleTag("routes/a.css", "a{}")).toContain(`${_PER_REQUEST_MARK}>a{}</style>`);
    expect(ERROR_OVERLAY_SCRIPT.startsWith(`<script${_INLINE_MARK}>`)).toBe(true);
    expect(fastUpdateNoticeScript("updated").startsWith(`<script${_INLINE_MARK}>`)).toBe(true);
  });

  it("external scripts: the production boot script and Studio's app", () => {
    expect(PROD_BOOT_SCRIPT).toContain(`${_INLINE_MARK}></script>`);
    expect(
      injectAssetTags("<head></head><body></body>", { file: "a.js", css: [], imports: [] }),
    ).toContain(`<script type="module" src="/a.js"${_INLINE_MARK}></script>`);
  });

  it("renderForMode(): the PPR patch is marked per request; the JSON state block is not marked", async () => {
    for (const mode of ["static", "isr", "ppr", "ssr"] as const) {
      _clearISRCache();
      const { content } = await renderForMode(
        () => h("main", null, h(Dynamic, { fallback: "wait" }, h("b", null, "hi"))) as Node,
        mode,
        { caches: freshCaches(), cacheKey: "/m", markInline: true },
      );
      expect(content).toContain(`<script id="fast-state" type="application/json">`);
      if (Object.is(mode, "ppr")) expect(content).toContain(`<script${_PER_REQUEST_MARK}>`);
    }
    _clearISRCache();
  });

  it("the PPR patch escapes < in its JSON, so a hole cannot close the script", async () => {
    const { content } = await renderForMode(
      () =>
        h(
          "main",
          null,
          h(Dynamic, { fallback: "wait" }, h("b", null, "</script><i>x</i>")),
        ) as Node,
      "ppr",
      { caches: freshCaches(), cacheKey: "/e", markInline: true },
    );
    const patch = content.slice(content.indexOf(`<script${_PER_REQUEST_MARK}>`));
    const holes = /var h=(\{.*?\});/.exec(patch)?.[1] ?? "";
    expect(holes).toContain("\\u003cb>");
    expect(holes).not.toContain("<");
  });
});

// ---------------------------------------------------------------------------
// Task 2: prerendered static pages
// ---------------------------------------------------------------------------
describe("prerenderStaticRoutes(): hashes beside the page", () => {
  it("writes the page without a nonce and its hashes to the sources file", async () => {
    const out = mkdtempSync(join(tmpdir(), "fast-inline-static-"));
    try {
      const [result] = await prerenderStaticRoutes(
        [
          {
            path: "/about",
            render: "static",
            page: () => h("p", null, "about") as Node,
            loader: async () => ({ a: "</script>" }),
          },
        ],
        { outputDir: out, manifest: {}, bootScript: PROD_BOOT_SCRIPT },
      );
      const html = readFileSync(result?.file ?? "", "utf8");
      expect(html).not.toContain("nonce=");
      const sources = readInlineSourcesFile(out)["about/index.html"];
      // One hash: the loader that inserts the boot script. The JSON state needs none.
      expect(sources?.scriptSrc).toHaveLength(1);
      expect(uncovered(html, sources ?? { scriptSrc: [], styleSrc: [] })).toEqual([]);
      expect(parseScripts(html).external).toEqual([]);
      expect(inlineBlocks(html)[0]?.content).toContain('"/.fast/dist/client-entry.js"');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Task 2: served documents, fast dev and fast start
// ---------------------------------------------------------------------------

// A root middleware hands the test what Fast attached to each response, as the
// security middleware of task 3 will read it.
const MIDDLEWARE =
  `import { _INLINE_SLOT, _inlineSourcesOf } from ${JSON.stringify(SOURCES_MODULE)};\n` +
  `export default async function expose(ctx, next) {\n` +
  `  if (ctx.url.pathname === "/slot") return new Response(_INLINE_SLOT);\n` +
  `  const res = await next();\n` +
  `  const sources = _inlineSourcesOf(res);\n` +
  `  if (sources === undefined) return res;\n` +
  `  const out = new Response(res.body, res);\n` +
  `  out.headers.set(${JSON.stringify(SOURCES_HEADER)}, JSON.stringify(sources));\n` +
  `  return out;\n` +
  `}\n`;

const PAGES: Record<string, string> = {
  "routes/global.css": `main { color: rebeccapurple; }\n`,
  "routes/_layout.tsx":
    `import "./global.css";\n` +
    `export default function Layout({ children }) { return <div class="shell">{children}</div>; }\n`,
  "routes/live.tsx":
    `import { state } from "@fast/core";\n` +
    `export async function loader({ url }) { return { who: url.searchParams.get("who") ?? "ada" }; }\n` +
    `export default function Live({ data }) {\n` +
    `  const n = state(data.who);\n` +
    `  return <main><p>{n.value}</p><button onClick={() => {}}>x</button></main>;\n` +
    `}\n`,
  "routes/broken.tsx": `export default function Broken() { throw new Error("broken on purpose"); }\n`,
  // Declared ssr: the plain ssr page; a pure page is static by default.
  "routes/plain.tsx": `export const renderMode = "ssr";\nexport default function Plain() { return <main><p>plain</p></main>; }\n`,
  "routes/spa.tsx":
    `export const renderMode = "client";\n` +
    `export default function Spa() { return <main><p>spa</p></main>; }\n`,
  "routes/still.tsx":
    `import { state } from "@fast/core";\n` +
    `export const renderMode = "static";\n` +
    `export async function loader() { return { a: "</script>" }; }\n` +
    `export default function Still({ data }) {\n` +
    `  const n = state(1);\n` +
    `  return <main><p>{n.value}</p><p>{data.a}</p></main>;\n` +
    `}\n`,
  "routes/fresh.tsx":
    `import { state } from "@fast/core";\n` +
    `export const renderMode = "isr";\n` +
    `export const revalidate = 60;\n` +
    `export async function loader() { return { a: 1 }; }\n` +
    `export default function Fresh({ data }) {\n` +
    `  const n = state(data.a);\n` +
    `  return <main><p>{n.value}</p></main>;\n` +
    `}\n`,
  // Server navigation: its partial is markup, never a document, so it carries no marks.
  "routes/hop.tsx":
    `export const navigation = "server";\n` +
    `export default function Hop() { return <main><script src="/hop.js"></script><p>hop</p></main>; }\n`,
  "routes/partial.tsx":
    `import { Dynamic, state } from "@fast/core";\n` +
    `export const renderMode = "ppr";\n` +
    `export async function loader() { return { who: "</script>ada" }; }\n` +
    `function Hole({ who }) { const n = state(who); return <b>{n.value}</b>; }\n` +
    `export default function Partial({ data }) {\n` +
    `  const n = state(1);\n` +
    `  return <main><p>{n.value}</p><Dynamic fallback={<i>wait</i>}><Hole who={data.who} /></Dynamic></main>;\n` +
    `}\n`,
};

function writeApp(withMiddleware: boolean): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-inline-sources-")));
  const write = (rel: string, body: string): void => {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "inline-sources", type: "module" }));
  write(
    "tsconfig.json",
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  for (const [rel, body] of Object.entries(PAGES)) write(rel, body);
  if (withMiddleware) write("routes/_middleware.ts", MIDDLEWARE);
  return dir;
}

function build(dir: string): void {
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
}

async function serve(
  dir: string,
  command: "start" | "dev",
): Promise<{ origin: string; stop: () => Promise<void> }> {
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = (async (): Promise<void> => {
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
  };
  const deadline = Date.now() + 15_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { origin: found, stop };
}

interface Served {
  html: string;
  sources: Sources;
}

async function fetchPage(origin: string, path: string): Promise<Served> {
  const response = await fetch(origin + path);
  expect(response.status).toBe(200);
  const header = response.headers.get(SOURCES_HEADER);
  expect(header).not.toBeNull();
  const html = await response.text();
  // The JSON state block is not governed by CSP, so it is left alone.
  expect(parseScripts(html).stateNonce).toBeNull();
  return { html, sources: JSON.parse(header ?? "{}") as Sources };
}

// The served text of every kind of response, to show the per-process slot never leaves.
async function served(origin: string, dev: boolean): Promise<string[]> {
  const texts: string[] = [];
  const get = async (path: string, status: number): Promise<void> => {
    const response = await fetch(origin + path);
    expect(response.status).toBe(status);
    texts.push(await response.text());
  };
  for (const path of ["/live", "/plain", "/spa", "/still", "/fresh", "/partial"]) {
    await get(path, 200);
    await get(path, 200);
  }
  await get("/nope", 404);
  await get("/broken", 500);
  await get("/__fast/nav/live", 200);
  await get("/__fast/data/still", 200);
  if (dev) {
    await get("/__studio", 200);
    await get("/routes/global.css?import", 200);
    await get("/routes/live.tsx", 200);
  }
  return texts;
}

function nonces(html: string): Set<string | null> {
  return new Set(inlineBlocks(html).map((block) => block.nonce));
}

// What a hashed page's nonced blocks may be: in fast dev, the dev style tags and the
// HMR client wear one nonce, lent so dev tooling can borrow it (task 4); in fast
// start, only the PPR holes patch.
function isDevTooling(block: { tag: string; content: string }): boolean {
  return Object.is(block.tag, "style") || block.content.includes("__fast_hmr");
}

// Each mode's document is covered; ssr and client get a new nonce per request,
// static and isr carry no nonce at all, ppr only on its holes patch. In dev a hashed
// page also lends one nonce to its dev tooling, listed in script-src and style-src.
async function checkModes(origin: string, dev: boolean): Promise<void> {
  for (const path of ["/live?who=bob", "/spa"]) {
    const first = await fetchPage(origin, path);
    const second = await fetchPage(origin, path);
    for (const served of [first, second]) {
      expect(uncovered(served.html, served.sources)).toEqual([]);
      const external = parseScripts(served.html).external.map((script) => script.nonce);
      expect(external.every((nonce) => nonces(served.html).has(nonce))).toBe(true);
      expect(served.sources.scriptSrc).toHaveLength(1);
      expect(nonces(served.html).size).toBe(1);
      expect(nonces(served.html).has(null)).toBe(false);
    }
    expect(second.sources.scriptSrc[0]).not.toBe(first.sources.scriptSrc[0]);
  }
  const lent = (served: Served): string[] =>
    served.sources.scriptSrc.filter((s) => s.startsWith("'nonce-"));
  for (const path of ["/still", "/fresh"]) {
    for (let i = 0; i < 2; i++) {
      const served = await fetchPage(origin, path);
      expect(uncovered(served.html, served.sources)).toEqual([]);
      expect(parseScripts(served.html).external).toEqual([]);
      const nonced = inlineBlocks(served.html).filter((block) => block.nonce !== null);
      if (dev) {
        expect(nonced.length).toBeGreaterThan(0);
        expect(nonced.every(isDevTooling)).toBe(true);
        expect(lent(served)).toHaveLength(1);
        expect(served.sources.styleSrc).toContain(lent(served)[0] as string);
      } else {
        expect(served.html).not.toContain("nonce=");
        expect(served.sources.scriptSrc.every((s) => s.startsWith("'sha256-"))).toBe(true);
      }
    }
  }
  const first = await fetchPage(origin, "/partial");
  const second = await fetchPage(origin, "/partial");
  for (const served of [first, second]) {
    expect(uncovered(served.html, served.sources)).toEqual([]);
    const nonced = inlineBlocks(served.html).filter(
      (block) => block.nonce !== null && !(dev && isDevTooling(block)),
    );
    expect(nonced).toHaveLength(1);
    expect(nonced[0]?.content).toContain("data-dynamic-id");
    expect(parseScripts(served.html).external).toEqual([]);
    expect(lent(served)).toHaveLength(1);
  }
  expect(lent(second)[0]).not.toBe(lent(first)[0]);
}

// A client navigation's partial: no slot and no nonce, whatever the page renders.
async function expectUnmarkedPartial(origin: string, slot: string): Promise<void> {
  const response = await fetch(`${origin}/__fast/nav/hop`);
  expect(response.status).toBe(200);
  const partial = (await response.json()) as { html: string };
  expect(withoutDevTags(partial.html)).toContain('<script src="/hop.js"></script>');
  expect(partial.html).not.toContain(slot);
  expect(partial.html).not.toContain("nonce=");
}

describe("fast dev and fast start: every inline block is covered", () => {
  let dir = "";

  beforeAll(() => {
    dir = writeApp(true);
  });

  afterAll(() => {
    if (dir !== "") rmSync(dir, { recursive: true, force: true });
  });

  it("fast dev: each render mode, with the HMR client, overlay, mini studio, devtools, importmap and styles", async () => {
    const dev = await serve(dir, "dev");
    try {
      await checkModes(dev.origin, true);
      for (const path of ["/live", "/still", "/partial"]) {
        const { html } = await fetchPage(dev.origin, path);
        for (const marker of [
          "__fast_hmr",
          "fast-error-overlay",
          "startMiniStudio",
          "__FAST_DEVTOOLS__",
          `type="importmap"`,
          "rebeccapurple",
          "a.active",
        ]) {
          expect(html).toContain(marker);
        }
      }
      const slot = await (await fetch(`${dev.origin}/slot`)).text();
      expect(slot).toMatch(/^fast-/);
      for (const text of await served(dev.origin, true)) expect(text).not.toContain(slot);
      await expectUnmarkedPartial(dev.origin, slot);
      // An HMR message after a stylesheet edit.
      const socket = new WebSocket(`${dev.origin.replace("http", "ws")}/__fast_hmr`);
      await new Promise((ready) => socket.addEventListener("open", ready, { once: true }));
      const message = new Promise<string>((done) =>
        socket.addEventListener("message", (event) => done(String(event.data)), { once: true }),
      );
      writeFileSync(join(dir, "routes", "global.css"), "main { color: teal; }\n");
      const payload = await message;
      socket.close();
      expect(payload).toContain("global.css");
      expect(payload).not.toContain(slot);

      // Studio's own document: one nonce on every inline block, new per request.
      const studio = async (): Promise<string> => (await fetch(`${dev.origin}/__studio`)).text();
      const studioHtml = await studio();
      expect(parseScripts(studioHtml).external.map((script) => script.nonce)).toEqual([
        ...nonces(studioHtml),
      ]);
      const [one, two] = [nonces(studioHtml), nonces(await studio())];
      expect(one.size).toBe(1);
      expect(one.has(null)).toBe(false);
      expect([...two][0]).not.toBe([...one][0]);
    } finally {
      await dev.stop();
    }
  }, 60_000);

  it("fast start: each render mode, the pre-rendered page included", async () => {
    build(dir);
    expect(existsSync(join(dir, ".fast", "dist", "static", "still", "index.html"))).toBe(true);
    const start = await serve(dir, "start");
    try {
      await checkModes(start.origin, false);
      const slot = await (await fetch(`${start.origin}/slot`)).text();
      expect(slot).toMatch(/^fast-/);
      for (const text of await served(start.origin, false)) expect(text).not.toContain(slot);
      await expectUnmarkedPartial(start.origin, slot);
    } finally {
      await start.stop();
    }
  }, 60_000);

  it("fast start: a build that wrote no hashes has its pre-rendered pages hashed at startup", async () => {
    rmSync(join(dir, ".fast", "dist", "static", INLINE_SOURCES_FILE));
    const start = await serve(dir, "start");
    try {
      for (let i = 0; i < 2; i++) {
        const page = await fetchPage(start.origin, "/still");
        expect(page.sources.scriptSrc.length).toBeGreaterThan(0);
        expect(uncovered(page.html, page.sources)).toEqual([]);
        expect(parseScripts(page.html).external).toEqual([]);
        expect(page.html).not.toContain("nonce=");
      }
    } finally {
      await start.stop();
    }
  }, 60_000);
});

describe("fast start without middleware: the pre-built paths", () => {
  let dir = "";

  beforeAll(() => {
    dir = writeApp(false);
    build(dir);
  });

  afterAll(() => {
    if (dir !== "") rmSync(dir, { recursive: true, force: true });
  });

  it("a pre-rendered page matches the hashes written beside it; a plain ssr page gets a nonce per request", async () => {
    const start = await serve(dir, "start");
    try {
      const html = await (await fetch(`${start.origin}/still`)).text();
      const staticDir = join(dir, ".fast", "dist", "static");
      const sources = readInlineSourcesFile(staticDir)["still/index.html"];
      expect(html).not.toContain("nonce=");
      expect(uncovered(html, sources ?? { scriptSrc: [], styleSrc: [] })).toEqual([]);

      const plain = async (): Promise<Set<string | null>> =>
        nonces(await (await fetch(`${start.origin}/plain`)).text());
      const [one, two] = [await plain(), await plain()];
      expect(one.size).toBe(1);
      expect(one.has(null)).toBe(false);
      expect([...two][0]).not.toBe([...one][0]);
    } finally {
      await start.stop();
    }
  }, 60_000);
});
