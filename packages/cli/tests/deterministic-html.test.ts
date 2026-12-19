import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";

import { Dynamic } from "../../core/src/dom/dynamic";
import { h } from "../../core/src/dom/h";
import { compute } from "../../core/src/reactivity/compute";
import { state } from "../../core/src/reactivity/state";
import { _clearISRCache } from "../../core/src/ssr/isr";
import { prerenderStaticRoutes } from "../src/build";
import { readDevRenderModesRecord } from "../src/build-render-modes";
import { type CachedPage, renderForMode } from "../src/render-modes";

// PRD-77 FR1: a CSP hash over Fast's inline content only holds if the same page
// renders to the same bytes every time. Static, ISR and PPR output is generated
// once and served to everyone, so these build or render it twice and compare.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

// A page that awaits before it renders, with bindings and a hole, as a real route does.
function page(label: string): (data: unknown) => Promise<Node> {
  return async () => {
    await Bun.sleep(2);
    const name = state(label);
    return h(
      "main",
      null,
      h(
        "p",
        null,
        compute(() => name.value),
      ),
      h(Dynamic, { fallback: h("i", null, "wait") as Node }, h("b", null, label) as Node),
      h(
        "p",
        null,
        compute(() => `${name.value}!`),
      ),
    ) as Node;
  };
}

// A route component: synchronous, as the Outlet renders it.
function routePage(label: string): () => Node {
  return () => {
    const name = state(label);
    return h(
      "main",
      null,
      h(
        "p",
        null,
        compute(() => name.value),
      ),
    ) as Node;
  };
}

function loaded(data: unknown): () => Promise<{ kind: "data"; data: unknown }> {
  return async () => {
    await Bun.sleep(1);
    return { kind: "data", data };
  };
}

function freshCaches(): { pages: Map<string, CachedPage>; shells: Map<string, CachedPage> } {
  return { pages: new Map(), shells: new Map() };
}

// ---------------------------------------------------------------------------
// Task 1: render modes render the same bytes twice
// ---------------------------------------------------------------------------
describe("renderForMode(): byte-stable cached output", () => {
  for (const mode of ["static", "isr", "ppr", "ssr"] as const) {
    it(`${mode}: the same page rendered fresh twice, and twice at once, is the same bytes`, async () => {
      async function render(): Promise<string> {
        _clearISRCache();
        const result = await renderForMode(page("ada"), mode, {
          caches: freshCaches(),
          cacheKey: "/p",
          hydrationState: { "q:b": [2], "q:a": { z: 1, y: 2 } },
          load: loaded({ list: [1, 2] }),
        });
        return result.content;
      }
      const first = await render();
      const second = await render();
      _clearISRCache();
      const [third, fourth] = await Promise.all([
        renderForMode(page("ada"), mode, {
          caches: freshCaches(),
          cacheKey: "/p3",
          hydrationState: { "q:a": { z: 1, y: 2 }, "q:b": [2] },
          load: loaded({ list: [1, 2] }),
        }),
        renderForMode(page("ada"), mode, {
          caches: freshCaches(),
          cacheKey: "/p4",
          hydrationState: { "q:b": [2], "q:a": { z: 1, y: 2 } },
          load: loaded({ list: [1, 2] }),
        }),
      ]);
      expect(second).toBe(first);
      expect(third.content).toBe(first);
      expect(fourth.content).toBe(first);
    });
  }
});

// ---------------------------------------------------------------------------
// Task 1: prerendered static pages
// ---------------------------------------------------------------------------
describe("prerenderStaticRoutes(): byte-stable static pages", () => {
  it("a static page built twice is byte-identical", async () => {
    const out = mkdtempSync(join(tmpdir(), "fast-static-twice-"));
    try {
      async function build(dir: string): Promise<string> {
        const [result] = await prerenderStaticRoutes(
          [
            {
              path: "/",
              render: "static",
              page: routePage("ada"),
              loader: async () => ({ b: 1, a: { y: 1, x: 2 } }),
              title: "Home",
            },
          ],
          { outputDir: join(out, dir), manifest: {}, bootScript: "<script></script>" },
        );
        return readFileSync(result?.file ?? "", "utf8");
      }
      const first = await build("one");
      const second = await build("two");
      expect(first).toContain("fast-state");
      expect(second).toBe(first);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Task 1: a built app, end to end
// ---------------------------------------------------------------------------

const APP: Record<string, string> = {
  "routes/still.tsx":
    `import { state } from "@fast/core";\n` +
    `export const renderMode = "static";\n` +
    `export async function loader() { await Bun.sleep(3); return { b: 2, a: { y: 1, x: 2 } }; }\n` +
    `export default function Still({ data }) {\n` +
    `  const n = state(1);\n` +
    `  return <main><p>{n.value}</p><p>{JSON.stringify(data)}</p><button onClick={() => n.value++}>+</button></main>;\n` +
    `}\n`,
  "routes/fresh.tsx":
    `import { state } from "@fast/core";\n` +
    `export const renderMode = "isr";\n` +
    `export const revalidate = 60;\n` +
    `export async function loader() { await Bun.sleep(3); return { b: 2, a: 1 }; }\n` +
    `export default function Fresh({ data }) {\n` +
    `  const n = state(data.a);\n` +
    `  return <main><p>{n.value}</p><p>{n.value + 1}</p></main>;\n` +
    `}\n`,
  "routes/partial.tsx":
    `import { Dynamic, state } from "@fast/core";\n` +
    `export const renderMode = "ppr";\n` +
    `export async function loader() { await Bun.sleep(3); return { who: "ada" }; }\n` +
    `function Hole({ who }) { const n = state(who); return <b>{n.value}</b>; }\n` +
    `export default function Partial({ data }) {\n` +
    `  const n = state(1);\n` +
    `  return <main><p>{n.value}</p><Dynamic fallback={<i>wait</i>}><Hole who={data.who} /></Dynamic><p>{n.value + 1}</p></main>;\n` +
    `}\n`,
  "routes/live.tsx":
    `import { state } from "@fast/core";\n` +
    `export async function loader({ url }) {\n` +
    `  const who = url.searchParams.get("who");\n` +
    `  await Bun.sleep(who === "ada" ? 6 : 1);\n` +
    `  return { who };\n` +
    `}\n` +
    `export default function Live({ data }) {\n` +
    `  const n = state(data.who);\n` +
    `  return <main><p>{n.value}</p><p>{n.value + "!"}</p><button onClick={() => {}}>x</button></main>;\n` +
    `}\n`,
};

// ssr pages and the PPR holes patch carry a nonce of their own per response
// (PRD-77 task 2); everything else must be the same bytes.
// Per response in dev: the CSP nonce, and the trace id the page names for Studio (PRD-85).
function withoutNonces(html: string): string {
  return html
    .replace(/ nonce="[^"]*"/g, "")
    .replace(/(<meta name="fast-trace" content=")[^"]*"/g, '$1TRACE"');
}

function filesUnder(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  function walk(at: string): void {
    for (const item of readdirSync(at, { withFileTypes: true })) {
      const full = join(at, item.name);
      if (item.isDirectory()) walk(full);
      else files[relative(dir, full)] = readFileSync(full, "utf8");
    }
  }
  walk(dir);
  return files;
}

describe("fast build and fast start: byte-stable pages", () => {
  let dir = "";

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-deterministic-")));
    const write = (rel: string, body: string): void => {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, body);
    };
    mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
    for (const pkg of ["core", "compiler"]) {
      symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
    }
    write("package.json", JSON.stringify({ name: "deterministic", type: "module" }));
    write(
      "tsconfig.json",
      JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
    );
    for (const [rel, body] of Object.entries(APP)) write(rel, body);
  });

  afterAll(() => {
    if (dir !== "") rmSync(dir, { recursive: true, force: true });
  });

  function build(): Record<string, string> {
    const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir });
    if (built.exitCode !== 0) {
      throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
    }
    return filesUnder(join(dir, ".fast", "dist", "static"));
  }

  async function start(
    command: "start" | "dev" = "start",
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
      throw new Error(`fast start did not come up:\n${out}`);
    }
    return { origin: found, stop };
  }

  it("a static page built twice is byte-identical", () => {
    const first = build();
    const second = build();
    expect(Object.keys(first)).toContain("still/index.html");
    expect(second).toEqual(first);
  }, 60_000);

  it("isr, ppr and ssr pages: the same bytes on every fresh render, alone or at once", async () => {
    async function fetchAll(origin: string): Promise<Record<string, string[]>> {
      const get = async (path: string): Promise<string> =>
        withoutNonces(await (await fetch(origin + path)).text());
      // Fills and renders that overlap, as they do under load.
      const [fresh, partial, ...live] = await Promise.all([
        get("/fresh"),
        get("/partial"),
        get("/live?who=ada"),
        get("/live?who=bob"),
      ]);
      return { fresh: [fresh], partial: [partial], live };
    }
    const one = await start();
    let first: Record<string, string[]>;
    let alone: string;
    try {
      first = await fetchAll(one.origin);
      alone = withoutNonces(await (await fetch(`${one.origin}/live?who=ada`)).text());
    } finally {
      await one.stop();
    }
    const two = await start();
    let second: Record<string, string[]>;
    try {
      second = await fetchAll(two.origin);
    } finally {
      await two.stop();
    }
    expect(second.fresh).toEqual(first.fresh);
    expect(second.partial).toEqual(first.partial);
    expect(first.live[0]).toBe(alone);
    expect(first.live[1]).not.toContain("ada");
    expect(first.live[1]?.replaceAll("bob", "ada")).toBe(alone);
  }, 60_000);

  it("fast dev: a page's document, with every inline block, is the same bytes on every request", async () => {
    const dev = await start("dev");
    // An undeclared page is served ssr, "resolving", until the background resolver lands
    // (PRD-160); that one-way change is intended, so the bytes are compared once it has.
    async function resolved(path: string): Promise<void> {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const html = await (await fetch(dev.origin + path)).text();
        if (!html.includes('data-mode-source="resolving"')) return;
        await Bun.sleep(25);
      }
      throw new Error(`${path} never left "resolving"`);
    }
    try {
      // The ready line precedes background render-mode resolution. Compare documents
      // after the inferred route settles, not across the intended resolving transition.
      const liveMode = () => readDevRenderModesRecord(join(dir, ".fast"))?.get("routes/live.tsx");
      const deadline = Date.now() + 10_000;
      while (liveMode() === undefined && Date.now() < deadline) await Bun.sleep(20);
      expect(liveMode()?.source).toBe("auto");
      for (const path of ["/still", "/fresh", "/partial", "/live?who=ada"]) {
        await resolved(path);
        const first = withoutNonces(await (await fetch(dev.origin + path)).text());
        const second = withoutNonces(await (await fetch(dev.origin + path)).text());
        expect(first).toContain("<script>");
        expect(second).toBe(first);
      }
    } finally {
      await dev.stop();
    }
  }, 60_000);
});
