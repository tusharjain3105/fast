// PRD-160: a strict tracked render records what a page reads from the request
// beyond PRD-105's set (route params, the query, the url) and the data it loads,
// each with the app-relative file:line it was read at.
import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { column, createDb, table } from "../../src/db";
import { h } from "../../src/dom/h";
import { query } from "../../src/reactivity/query";
import { _setSSRUrl, url } from "../../src/router/url";
import { rpc } from "../../src/rpc/marker";
import { Fast, type FastServerContext } from "../../src/server/context";
import { createCookieAPIFromHeader } from "../../src/server/cookie";
import { createTableSQL } from "../../src/server/db-ddl";
import { _noteRenderRead } from "../../src/ssr/read-probe";
import { renderToString } from "../../src/ssr/render";
import {
  _appLocation,
  isTrackedRunTimeout,
  type RequestRead,
  trackRequestReads,
} from "../../src/ssr/request-reads";

const ROOT = import.meta.dir;
const AT = /^render-reads\.test\.ts:\d+$/;

function context(req: Request, pattern = "/page"): FastServerContext {
  return {
    cookies: createCookieAPIFromHeader("sid=abc"),
    headers: Object.fromEntries(req.headers),
    styles: new Set<string>(),
    session: { id: "s1" },
    user: null,
    locale: "en",
    request: req,
    routeUrl: { href: "/page", pattern },
  };
}

/** Renders `Page` in a strict tracked scope and returns what it recorded. */
async function recordRender(
  Page: () => Node,
  options: { pattern?: string; strict?: boolean } = {},
): Promise<readonly RequestRead[]> {
  const req = new Request("http://localhost/page");
  const tracked = trackRequestReads(req, context(req, options.pattern), undefined, {
    strict: options.strict ?? true,
    root: ROOT,
  });
  await tracked.run(() => renderToString(() => h("main", null, Page())));
  return tracked.records();
}

function whats(records: readonly RequestRead[]): string[] {
  return records.map((record) => `${record.kind}:${record.what}`);
}

// ---------------------------------------------------------------------------
// Task 1: route params, the query string and url reads
// ---------------------------------------------------------------------------
describe("trackRequestReads(): strict url reads", () => {
  it("url.query read in a render: recorded with its file:line", async () => {
    const records = await recordRender(() => h("p", null, String(url.query.q)));
    expect(whats(records)).toContain("request:url.query");
    expect(records.find((r) => r.what === "url.query")?.at).toMatch(AT);
  });

  it("url.params read in a render: recorded", async () => {
    const records = await recordRender(() => h("p", null, String(url.params.id)), {
      pattern: "/p/:id",
    });
    expect(whats(records)).toContain("request:url.params");
  });

  it("url.href read in a render: recorded, url.pathname is not", async () => {
    const records = await recordRender(() => h("p", null, url.pathname + url.href));
    expect(whats(records)).toEqual(["request:url.href"]);
  });

  it("request.url read: recorded in strict mode only", () => {
    const req = new Request("http://localhost/page?q=1");
    const strict = trackRequestReads(req, undefined, undefined, { strict: true });
    void strict.request.url;
    expect(strict.reads()).toEqual(["request.url"]);
    const plain = trackRequestReads(req, undefined);
    void plain.request.url;
    expect(plain.reads()).toEqual([]);
  });

  it("the context url's query: recorded, its path is not", () => {
    const req = new Request("http://localhost/page?q=1");
    const tracked = trackRequestReads(req, context(req), undefined, { strict: true });
    const scope = tracked.context as unknown as { url: URL };
    expect(scope.url.pathname).toBe("/page");
    expect(tracked.reads()).toEqual([]);
    void scope.url.searchParams;
    expect(tracked.reads()).toEqual(["url.search"]);
  });

  it("a plain fill records no url reads, as before", async () => {
    const records = await recordRender(() => h("p", null, String(url.query.q) + url.href), {
      strict: false,
    });
    expect(records).toEqual([]);
  });

  it("a request read records its kind and file:line", async () => {
    const records = await recordRender(() => {
      const scope = Fast.server;
      return h("p", null, String(scope?.cookies.get("sid")));
    });
    expect(whats(records)).toEqual(["load:Fast.server", 'request:cookie "sid"']);
    expect(records[1]?.at).toMatch(AT);
  });
});

// ---------------------------------------------------------------------------
// Task 1: data loads during a tracked render
// ---------------------------------------------------------------------------
describe("trackRequestReads(): data loads", () => {
  it("query() made in a render: recorded at the call", async () => {
    const records = await recordRender(() => {
      const posts = query(async () => [1, 2]);
      return h("p", null, String(posts.loading.value));
    });
    expect(whats(records)).toEqual(["load:query()"]);
    expect(records[0]?.at).toMatch(AT);
  });

  it("an rpc() call in a render: recorded", async () => {
    const load = rpc(async () => "x");
    const records = await recordRender(() => {
      void load();
      return h("p", null, "rpc");
    });
    expect(whats(records)).toEqual(["load:rpc()"]);
  });

  it("fetch in a render: recorded, and fetch is restored after the run", async () => {
    const original = globalThis.fetch;
    const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
    try {
      let response: Promise<string> = Promise.resolve("");
      const records = await recordRender(() => {
        response = fetch(`http://127.0.0.1:${server.port}/data`).then((res) => res.text());
        return h("p", null, "fetch");
      });
      expect(await response).toBe("ok");
      expect(whats(records)).toEqual(["load:fetch()"]);
      expect(records[0]?.at).toMatch(AT);
    } finally {
      server.stop();
    }
    expect(globalThis.fetch).toBe(original);
  });

  it("a createDb read in a render: recorded with its SQL", async () => {
    const db = createDb({ url: ":memory:" });
    const records = await recordRender(() => {
      const row = db._db.query("select 1 as one").get() as { one: number };
      return h("p", null, String(row.one));
    });
    expect(whats(records)).toEqual(['load:db query "select 1 as one"']);
    expect(records[0]?.at).toMatch(AT);
  });

  it("a table API read in a render: recorded with its SQL (PRD-162)", async () => {
    const notes = table("notes", { id: column.integer().primaryKey(), body: column.text() });
    const db = createDb({ url: ":memory:", schema: { notes } });
    db._db.exec(createTableSQL(notes));
    const records = await recordRender(() => h("p", null, String(db.notes.count())));
    expect(whats(records)).toEqual(['load:db query "SELECT count(*) AS n FROM "notes""']);
    db._db.close();
  });

  it("Fast.server access in a render: recorded", async () => {
    const records = await recordRender(() => {
      void Fast.server;
      return h("p", null, "server");
    });
    expect(whats(records)).toEqual(["load:Fast.server"]);
  });

  it("a pure render: records nothing", async () => {
    _setSSRUrl("/page", "/page");
    const records = await recordRender(() => h("p", null, "hello"));
    expect(records).toEqual([]);
  });

  it("outside a strict run: a noted read goes nowhere and fetch is the original", async () => {
    const original = globalThis.fetch;
    const req = new Request("http://localhost/page");
    const tracked = trackRequestReads(req, context(req), undefined, { strict: true, root: ROOT });
    _noteRenderRead("load", "fetch()");
    expect(tracked.records()).toEqual([]);
    expect(globalThis.fetch).toBe(original);
  });
});

// ---------------------------------------------------------------------------
// Task 1 review: module loads, timeouts and where a read is placed
// ---------------------------------------------------------------------------
describe("trackRequestReads(): strict runs that import and that hang", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-render-reads-")));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("a module imported in a strict run: its top-level load is recorded at its line", async () => {
    const file = join(dir, "store.ts");
    writeFileSync(
      file,
      `import { query } from "${join(import.meta.dir, "../../src/reactivity/query")}";\n` +
        `export const posts = query(async () => [1]);\n`,
    );
    const req = new Request("http://localhost/page");
    const tracked = trackRequestReads(req, context(req), undefined, { strict: true, root: dir });
    await tracked.run(() => import(file), { moduleLoads: true });
    expect(tracked.records()).toEqual([{ kind: "load", what: "query()", at: "store.ts:2" }]);
  });

  it("a run that never settles: rejects after the timeout and restores fetch", async () => {
    const original = globalThis.fetch;
    const req = new Request("http://localhost/page");
    const tracked = trackRequestReads(req, context(req), undefined, { strict: true });
    let seenInside: typeof fetch | null = null;
    const failure = await tracked
      .run(
        () => {
          seenInside = globalThis.fetch;
          return new Promise<never>(() => undefined);
        },
        { timeoutMs: 50 },
      )
      .catch((error: unknown) => error);
    expect(isTrackedRunTimeout(failure)).toBe(true);
    expect(seenInside).not.toBe(original);
    expect(globalThis.fetch).toBe(original);
  });
});

describe("_appLocation(): the first app frame", () => {
  it("an app's own packages/core/src folder is app code, not Fast", () => {
    const stack = "Error\n    at Page (/work/app/packages/core/src/page.tsx:7:3)";
    expect(_appLocation(stack, "/work/app")).toBe("packages/core/src/page.tsx:7");
  });

  it("Windows paths: separators normalised, relative to the root", () => {
    const stack = "Error\n    at Page (C:\\work\\app\\routes\\a.tsx:4:1)";
    expect(_appLocation(stack, "C:\\work\\app")).toBe("routes/a.tsx:4");
  });

  it("Fast's own frames are skipped wherever the app is", () => {
    const fastFile = join(import.meta.dir, "../../src/ssr/render.ts");
    const stack = `Error\n    at x (${fastFile}:1:1)\n    at Page (${ROOT}/page.tsx:3:1)`;
    expect(_appLocation(stack, join(import.meta.dir, "../.."))).toBe("tests/ssr/page.tsx:3");
    expect(_appLocation(stack, ROOT)).toBe("page.tsx:3");
  });
});
