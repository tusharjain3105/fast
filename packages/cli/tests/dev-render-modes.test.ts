// PRD-160 FR3: `fast dev` resolves each undeclared page in the resolver's subprocess,
// in batches, off the request path. Until a page's first resolution lands it is served
// ssr ("resolving"); an edit to the page, a layout, middleware or an import it follows
// forgets the result and resolves the page again.
import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDevRenderModes, type DevPage } from "../src/dev-render-modes";
import type { PageRequest, PageResult, ResolveBatchOptions } from "../src/resolve-render-mode";
import { cachedRenderMode, forgetRenderMode, RESOLVING } from "../src/resolved-render-mode";

const ROOT = "/app";
const ROUTES = "/app/routes";

interface Call {
  options: ResolveBatchOptions;
  pages: PageRequest[];
}

// A resolver that answers from `answers` by page file, and records every batch.
function fakeResolver(answers: Record<string, Partial<PageResult>[]>) {
  const calls: Call[] = [];
  let gate: Promise<void> = Promise.resolve();
  const resolve = async (
    options: ResolveBatchOptions,
    pages: PageRequest[],
  ): Promise<PageResult[][]> => {
    calls.push({ options, pages });
    // What the files said when the batch read them: an edit during the wait is not seen.
    const seen = pages.map((page) => answers[page.file] ?? [{ mode: "static" }]);
    await gate;
    return pages.map((page, i) =>
      (seen[i] ?? []).map((answer) => ({
        file: page.file,
        path: page.pattern,
        params: {},
        mode: "static",
        source: "auto",
        deps: [page.file, ...(page.layoutFiles ?? [])],
        ...answer,
      })),
    );
  };
  return {
    calls,
    resolve,
    hold(): () => void {
      let release = (): void => undefined;
      gate = new Promise((done) => {
        release = done;
      });
      return () => {
        gate = Promise.resolve();
        release();
      };
    },
  };
}

function devPage(name: string, overrides: Partial<DevPage> = {}): DevPage {
  return {
    file: `${ROUTES}/${name}.tsx`,
    pattern: `/${name}`,
    layoutFiles: [],
    declared: false,
    ...overrides,
  };
}

let stopAll: (() => void)[] = [];
afterEach(() => {
  for (const stop of stopAll) stop();
  stopAll = [];
  forgetRenderMode();
});

function setup(
  pages: DevPage[],
  answers: Record<string, Partial<PageResult>[]> = {},
  extra: { renderDefault?: "auto" | "ssr"; recordDir?: string } = {},
) {
  const resolver = fakeResolver(answers);
  const warnings: string[] = [];
  const list = { pages };
  const modes = createDevRenderModes({
    root: ROOT,
    routesDir: ROUTES,
    renderDefault: extra.renderDefault ?? "auto",
    pages: () => list.pages,
    resolve: resolver.resolve,
    warn: (line) => warnings.push(line),
    debounceMs: 0,
    ...(extra.recordDir === undefined ? {} : { recordDir: extra.recordDir }),
  });
  stopAll.push(() => modes.stop());
  return { modes, resolver, warnings, list };
}

// ---------------------------------------------------------------------------
// Task 3: dev resolution, cached per page and invalidated by the watcher
// ---------------------------------------------------------------------------
describe("createDevRenderModes(): first resolution", () => {
  it("before it lands a page is ssr, resolving; after, its resolved mode", async () => {
    const about = devPage("about");
    const { modes, resolver } = setup([about]);
    modes.start();
    expect(cachedRenderMode(about.file, undefined)).toEqual({
      mode: "ssr",
      source: "auto",
      reason: RESOLVING,
    });
    await modes.idle();
    expect(cachedRenderMode(about.file, undefined)).toEqual({ mode: "static", source: "auto" });
    // One batch, in the subprocess resolver, with params() expanded as the build does.
    expect(resolver.calls).toHaveLength(1);
    expect(resolver.calls[0]?.options).toMatchObject({ remember: false, reportDeps: true });
    expect(resolver.calls[0]?.pages).toEqual([
      { file: about.file, pattern: "/about", layoutFiles: [], expandParams: true },
    ]);
  });

  it("declared pages are not resolved", async () => {
    const { modes, resolver } = setup([devPage("about"), devPage("admin", { declared: true })]);
    modes.start();
    await modes.idle();
    expect(resolver.calls.flatMap((call) => call.pages.map((page) => page.pattern))).toEqual([
      "/about",
    ]);
  });

  it("render.default ssr: nothing resolves and the reason says why", async () => {
    const about = devPage("about");
    const { modes, resolver } = setup([about], {}, { renderDefault: "ssr" });
    modes.start();
    await modes.idle();
    expect(resolver.calls).toHaveLength(0);
    expect(cachedRenderMode(about.file, undefined)).toEqual({
      mode: "ssr",
      source: "auto",
      reason: 'render.default "ssr"',
    });
  });

  it("a params() page keeps each path's mode", async () => {
    const doc = devPage("docs/[slug]", { pattern: "/docs/:slug" });
    const { modes } = setup([doc], {
      [doc.file]: [
        { path: "/docs/a", mode: "static" },
        { path: "/docs/b", mode: "ssr", reason: 'reads cookie "x"' },
      ],
    });
    modes.start();
    await modes.idle();
    expect(cachedRenderMode(doc.file, undefined, "/docs/a").mode).toBe("static");
    expect(cachedRenderMode(doc.file, undefined, "/docs/b").mode).toBe("ssr");
    expect(cachedRenderMode(doc.file, undefined).mode).toBe("ssr");
  });
});

describe("createDevRenderModes(): re-resolution", () => {
  it("a change to a file a page depends on resolves that page alone again", async () => {
    const layout = `${ROUTES}/shop/_layout.tsx`;
    const about = devPage("about");
    const shop = devPage("shop/index", { pattern: "/shop", layoutFiles: [layout] });
    const { modes, resolver } = setup([about, shop]);
    modes.start();
    await modes.idle();
    modes.changed(`${ROOT}/lib/unrelated.ts`);
    await modes.idle();
    expect(resolver.calls).toHaveLength(1);

    modes.changed(about.file);
    expect(cachedRenderMode(about.file, undefined).reason).toBe(RESOLVING);
    expect(cachedRenderMode(shop.file, undefined).mode).toBe("static");
    await modes.idle();
    expect(resolver.calls[1]?.pages.map((page) => page.pattern)).toEqual(["/about"]);
  });

  it("editing a page to read a cookie flips it to ssr, and back", async () => {
    const about = devPage("about");
    const answers: Record<string, Partial<PageResult>[]> = {};
    const { modes } = setup([about], answers);
    modes.start();
    await modes.idle();
    expect(cachedRenderMode(about.file, undefined).mode).toBe("static");

    answers[about.file] = [
      { mode: "ssr", reason: 'reads cookie "theme"', at: "routes/about.tsx:3" },
    ];
    modes.changed(about.file);
    await modes.idle();
    expect(cachedRenderMode(about.file, undefined)).toEqual({
      mode: "ssr",
      source: "auto",
      reason: 'reads cookie "theme"',
      at: "routes/about.tsx:3",
    });

    delete answers[about.file];
    modes.changed(about.file);
    await modes.idle();
    expect(cachedRenderMode(about.file, undefined)).toEqual({ mode: "static", source: "auto" });
  });

  it("a layout or middleware file added anywhere resolves every page again", async () => {
    const { modes, resolver } = setup([devPage("a"), devPage("b")]);
    modes.start();
    await modes.idle();
    modes.changed(`${ROUTES}/_middleware.ts`);
    await modes.idle();
    expect(resolver.calls[1]?.pages.map((page) => page.pattern)).toEqual(["/a", "/b"]);
  });

  it("a result an edit made stale while it resolved is dropped and resolved again", async () => {
    const about = devPage("about");
    const answers: Record<string, Partial<PageResult>[]> = {};
    const { modes, resolver } = setup([about], answers);
    const release = resolver.hold();
    modes.start();
    await Bun.sleep(5);
    // The edit lands while the first batch, which saw the old file, is still out.
    answers[about.file] = [{ mode: "ssr", reason: 'reads cookie "theme"' }];
    modes.changed(about.file);
    release();
    await modes.idle();
    expect(resolver.calls).toHaveLength(2);
    expect(cachedRenderMode(about.file, undefined).mode).toBe("ssr");
  });

  it("an imported file edited during the first batch: the result is dropped, the page ends ssr", async () => {
    const about = devPage("about");
    const nav = `${ROOT}/components/Nav.tsx`;
    const answers: Record<string, Partial<PageResult>[]> = {
      [about.file]: [{ mode: "static", deps: [about.file, nav] }],
    };
    const { modes, resolver } = setup([about], answers);
    const release = resolver.hold();
    modes.start();
    await Bun.sleep(5);
    // No deps are recorded yet: the edit still has to reach the batch in flight.
    answers[about.file] = [
      { mode: "ssr", reason: 'reads cookie "theme"', deps: [about.file, nav] },
    ];
    modes.changed(nav);
    release();
    await modes.idle();
    expect(resolver.calls).toHaveLength(2);
    expect(cachedRenderMode(about.file, undefined).mode).toBe("ssr");
  });

  it("an import the page gains in the edit, then edited while it re-resolves: ends ssr", async () => {
    const about = devPage("about");
    const nav = `${ROOT}/components/Nav.tsx`;
    const answers: Record<string, Partial<PageResult>[]> = {};
    const { modes, resolver } = setup([about], answers);
    modes.start();
    await modes.idle();
    // The page now imports Nav; its recorded deps are still the old ones.
    answers[about.file] = [{ mode: "static", deps: [about.file, nav] }];
    const release = resolver.hold();
    modes.changed(about.file);
    await Bun.sleep(5);
    answers[about.file] = [
      { mode: "ssr", reason: 'reads cookie "theme"', deps: [about.file, nav] },
    ];
    modes.changed(nav);
    release();
    await modes.idle();
    expect(cachedRenderMode(about.file, undefined).mode).toBe("ssr");
  });

  it("a new page is resolved; a page that is gone is forgotten", async () => {
    const { modes, resolver, list } = setup([devPage("a")]);
    modes.start();
    await modes.idle();
    list.pages = [devPage("b")];
    modes.changed(`${ROUTES}/b.tsx`);
    await modes.idle();
    expect(resolver.calls[1]?.pages.map((page) => page.pattern)).toEqual(["/b"]);
    expect(cachedRenderMode(`${ROUTES}/a.tsx`, undefined).reason).toBe(RESOLVING);
  });
});

describe("createDevRenderModes(): frozen values and the record", () => {
  it("warns once per page, again only when what it froze changes", async () => {
    const clock = devPage("clock");
    const answers: Record<string, Partial<PageResult>[]> = {
      [clock.file]: [
        { mode: "static", frozen: [{ what: "Date.now()", at: "routes/clock.tsx:4" }] },
      ],
    };
    const { modes, warnings } = setup([clock], answers);
    modes.start();
    await modes.idle();
    modes.changed(clock.file);
    await modes.idle();
    expect(warnings).toEqual([
      '/clock is static: Date.now() (routes/clock.tsx:4) frozen at build. Declare renderMode = "ssr" for a per-request value.',
    ]);
    answers[clock.file] = [
      { mode: "static", frozen: [{ what: "Date.now()", at: "routes/clock.tsx:5" }] },
    ];
    modes.changed(clock.file);
    await modes.idle();
    expect(warnings).toHaveLength(2);
    expect(cachedRenderMode(clock.file, undefined).frozen).toEqual([
      { what: "Date.now()", at: "routes/clock.tsx:5" },
    ]);
  });

  it("writes the resolved modes for Studio's other process, and removes them on stop", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fast-dev-modes-"));
    try {
      const { modes } = setup(
        [devPage("about"), devPage("cookie")],
        {
          [`${ROUTES}/cookie.tsx`]: [
            { mode: "ssr", reason: 'reads cookie "t"', at: "routes/cookie.tsx:2" },
          ],
        },
        { recordDir: dir },
      );
      modes.start();
      await modes.idle();
      // Stamped with the dev server's pid: a record a killed server left behind is ignored.
      const record = JSON.parse(readFileSync(join(dir, "dev-render-modes.json"), "utf8"));
      expect(record.pid).toBe(process.pid);
      // The process's own start time, so a reused pid is not mistaken for this server.
      expect(Math.abs(record.startedAt - (Date.now() - process.uptime() * 1000))).toBeLessThan(
        2000,
      );
      // Written to a temporary file and renamed: nothing else is left in the directory.
      expect(readdirSync(dir)).toEqual(["dev-render-modes.json"]);
      expect(record.pages).toEqual({
        "routes/about.tsx": { mode: "static", source: "auto" },
        "routes/cookie.tsx": {
          mode: "ssr",
          source: "auto",
          reason: 'reads cookie "t"',
          at: "routes/cookie.tsx:2",
        },
      });
      modes.stop();
      expect(existsSync(join(dir, "dev-render-modes.json"))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
