import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  annotateTrace,
  createTraceBuffer,
  currentTraceId,
  disableTracing,
  enableTracing,
  recordSpan,
  reportSql,
  runTraced,
  span,
  TRACE_HEADER,
  type TraceBuffer,
} from "../../src/server/trace";
import { instrumentSqlite } from "../../src/server/trace-sqlite";

function ok(body = "ok"): Response {
  return new Response(body, { status: 200 });
}

async function traced(
  buffer: TraceBuffer,
  fn: () => Promise<Response>,
  path = "/x",
): Promise<{ res: Response; id: string }> {
  const res = await runTraced({ method: "GET", path }, fn);
  const id = res.headers.get(TRACE_HEADER) ?? "";
  expect(buffer.get(id)).toBeDefined();
  return { res, id };
}

// ---------------------------------------------------------------------------
// Task 1: tracing is off unless a dev server turns it on
// ---------------------------------------------------------------------------
describe("trace: disabled", () => {
  it("span() outside a trace runs fn and records nothing", async () => {
    const buffer = createTraceBuffer();
    expect(await span("work", "handler", async () => 42)).toBe(42);
    expect(buffer.entries()).toHaveLength(0);
  });

  it("runTraced() while disabled returns the response untouched", async () => {
    const original = ok();
    const res = await runTraced({ method: "GET", path: "/" }, async () => original);
    expect(res).toBe(original);
    expect(res.headers.get(TRACE_HEADER)).toBeNull();
  });

  it("reportSql() outside a trace is a no-op", () => {
    expect(() => reportSql("SELECT 1", 0.1, 1)).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Task 1: a traced request is a tree of timed spans
// ---------------------------------------------------------------------------
describe("trace: enabled", () => {
  let buffer: TraceBuffer;
  beforeEach(() => {
    buffer = createTraceBuffer();
    enableTracing(buffer);
  });
  afterEach(() => disableTracing());

  it("currentTraceId() names the request's trace inside it, for the dev page's meta tag (PRD-85)", async () => {
    let inside = null as string | null;
    const { id } = await traced(buffer, async () => {
      inside = currentTraceId();
      return ok();
    });
    expect(inside).toBe(id);
    expect(currentTraceId()).toBeNull();
  });

  it("records the request with method, path, status and duration, and names it in a header", async () => {
    const { id } = await traced(buffer, async () => new Response("nope", { status: 404 }), "/a");
    const trace = buffer.get(id);
    expect(trace).toMatchObject({ method: "GET", path: "/a", status: 404 });
    expect(trace?.durationMs).toBeGreaterThanOrEqual(0);
    expect(trace?.startedAt).toBeGreaterThan(0);
  });

  it("nests spans by the async call they ran inside", async () => {
    const { id } = await traced(buffer, async () => {
      await span("chain", "middleware", async () => {
        await span("todos#add", "rpc", async () => {
          await span("insert", "sql", async () => undefined);
        });
      });
      await span("render", "render", async () => undefined, { renderMode: "ssr" });
      return ok();
    });
    const spans = buffer.get(id)?.spans ?? [];
    const byName = Object.fromEntries(spans.map((s) => [s.name, s]));
    expect(byName.chain?.parentId).toBeNull();
    expect(byName["todos#add"]?.parentId).toBe(byName.chain?.id ?? -1);
    expect(byName.insert?.parentId).toBe(byName["todos#add"]?.id ?? -1);
    expect(byName.render?.parentId).toBeNull();
    expect(byName.render?.attrs).toEqual({ renderMode: "ssr" });
    for (const s of spans) {
      expect(s.startMs).toBeGreaterThanOrEqual(0);
      expect(s.durationMs).toBeGreaterThanOrEqual(0);
    }
  });

  it("keeps concurrent requests apart", async () => {
    const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 2));
    const [a, b] = await Promise.all([
      traced(buffer, async () => {
        await span("a1", "handler", tick);
        await span("a2", "handler", tick);
        return ok();
      }),
      traced(buffer, async () => {
        await span("b1", "handler", tick);
        return ok();
      }),
    ]);
    expect(buffer.get(a.id)?.spans.map((s) => s.name)).toEqual(["a1", "a2"]);
    expect(buffer.get(b.id)?.spans.map((s) => s.name)).toEqual(["b1"]);
  });

  it("recordSpan() adds an already-measured span under the current parent", async () => {
    const { id } = await traced(buffer, async () => {
      await span("render", "render", async () => {
        recordSpan("compile routes/x.tsx", "compile", 3);
      });
      return ok();
    });
    const spans = buffer.get(id)?.spans ?? [];
    const compile = spans.find((s) => s.kind === "compile");
    expect(compile?.durationMs).toBe(3);
    expect(compile?.parentId).toBe(spans.find((s) => s.kind === "render")?.id ?? -1);
  });

  it("annotateTrace() sets trace-level attributes and kind", async () => {
    const { id } = await traced(buffer, async () => {
      annotateTrace({ kind: "page", attrs: { renderMode: "static", file: "routes/page.tsx" } });
      annotateTrace({ attrs: { htmlBytes: 120 } });
      return ok();
    });
    expect(buffer.get(id)).toMatchObject({
      kind: "page",
      attrs: { renderMode: "static", file: "routes/page.tsx", htmlBytes: 120 },
    });
  });

  it("a throwing span records the error and rethrows", async () => {
    const { id } = await traced(buffer, async () => {
      await span("boom", "handler", async () => {
        throw new Error("bad");
      }).catch(() => undefined);
      return ok();
    });
    expect(buffer.get(id)?.spans[0]?.attrs).toMatchObject({ error: "bad" });
  });

  it("a throwing request is recorded as a 500 and rethrown", async () => {
    await expect(
      runTraced({ method: "POST", path: "/fail" }, async () => {
        throw new Error("down");
      }),
    ).rejects.toThrow("down");
    const trace = buffer.entries().at(-1);
    expect(trace).toMatchObject({ path: "/fail", status: 500, attrs: { error: "down" } });
  });

  it("adds the header to a response whose headers are immutable", async () => {
    const res = await runTraced({ method: "GET", path: "/r" }, async () =>
      Response.redirect("http://localhost/elsewhere", 302),
    );
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("http://localhost/elsewhere");
    expect(res.headers.get(TRACE_HEADER)).not.toBeNull();
  });

  it("reportSql() records the statement and duration, never the parameters", async () => {
    const { id } = await traced(buffer, async () => {
      reportSql("SELECT * FROM users WHERE email = ?", 0.4, 1);
      return ok();
    });
    const sql = buffer.get(id)?.spans.find((s) => s.kind === "sql");
    expect(sql).toMatchObject({
      kind: "sql",
      durationMs: 0.4,
      attrs: { sql: "SELECT * FROM users WHERE email = ?", rows: 1 },
    });
  });
});

// ---------------------------------------------------------------------------
// Task 1: the trace buffer
// ---------------------------------------------------------------------------
describe("createTraceBuffer(): bounded ring", () => {
  afterEach(() => disableTracing());

  it("keeps only the newest traces", async () => {
    const buffer = createTraceBuffer(2);
    enableTracing(buffer);
    for (const path of ["/1", "/2", "/3"])
      await runTraced({ method: "GET", path }, async () => ok());
    expect(buffer.entries().map((t) => t.path)).toEqual(["/2", "/3"]);
  });

  it("notifies subscribers until they unsubscribe, and survives a failing one", async () => {
    const buffer = createTraceBuffer();
    enableTracing(buffer);
    const seen: string[] = [];
    buffer.subscribe(() => {
      throw new Error("closed stream");
    });
    const off = buffer.subscribe((t) => seen.push(t.path));
    await runTraced({ method: "GET", path: "/a" }, async () => ok());
    off();
    await runTraced({ method: "GET", path: "/b" }, async () => ok());
    expect(seen).toEqual(["/a"]);
    expect(buffer.entries()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Task 1: SQLite queries are timed inside a trace
// ---------------------------------------------------------------------------
describe("instrumentSqlite(): timed queries", () => {
  let buffer: TraceBuffer;
  let db: Database;
  beforeEach(() => {
    buffer = createTraceBuffer();
    enableTracing(buffer);
    db = instrumentSqlite(new Database(":memory:"));
    db.run("CREATE TABLE todos (id INTEGER PRIMARY KEY, title TEXT)");
  });
  afterEach(() => {
    disableTracing();
    db.close();
  });

  it("is still a Database and returns the same results", () => {
    expect(db).toBeInstanceOf(Database);
    db.run("INSERT INTO todos (title) VALUES (?)", ["a"]);
    db.query("INSERT INTO todos (title) VALUES (?)").run("b");
    expect(db.query("SELECT title FROM todos ORDER BY id").all()).toEqual([
      { title: "a" },
      { title: "b" },
    ]);
    expect(db.prepare("SELECT count(*) AS n FROM todos").get()).toEqual({ n: 2 });
  });

  it("records each statement run inside a trace, without its parameters", async () => {
    const { id } = await traced(buffer, async () => {
      db.run("INSERT INTO todos (title) VALUES (?)", ["secret title"]);
      db.query("SELECT * FROM todos WHERE title = ?").all("secret title");
      db.prepare("SELECT count(*) AS n FROM todos").get();
      return ok();
    });
    const sql = (buffer.get(id)?.spans ?? []).filter((s) => s.kind === "sql");
    expect(sql.map((s) => s.attrs.sql)).toEqual([
      "INSERT INTO todos (title) VALUES (?)",
      "SELECT * FROM todos WHERE title = ?",
      "SELECT count(*) AS n FROM todos",
    ]);
    expect(sql[1]?.attrs.rows).toBe(1);
    expect(JSON.stringify(buffer.get(id))).not.toContain("secret title");
  });

  it("records nothing outside a trace", () => {
    db.query("SELECT 1").get();
    expect(buffer.entries()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Task 1: tracing is cheap enough to leave on in every dev server
// ---------------------------------------------------------------------------
describe("instrumentSqlite(): statement wrappers", () => {
  it("a statement hands back one wrapper per method, made on first access", () => {
    const db = instrumentSqlite(new Database(":memory:"));
    const statement = db.query("SELECT 1 AS one");
    expect(statement.all).toBe(statement.all);
    expect(statement.all()).toEqual([{ one: 1 }]);
    expect(db.query("SELECT 2 AS two").get()).toEqual({ two: 2 });
    db.close();
  });
});

describe("trace: overhead", () => {
  afterEach(() => disableTracing());

  // A dev page request makes about six spans: middleware, load, two compiles,
  // queries, render.
  async function request(): Promise<Response> {
    return runTraced({ method: "GET", path: "/" }, async () => {
      for (const kind of ["middleware", "load", "compile", "compile", "load", "render"] as const) {
        await span(kind, kind, async () => undefined);
      }
      annotateTrace({ kind: "page", attrs: { renderMode: "ssr" } });
      return ok();
    });
  }

  async function perRequestMs(): Promise<number> {
    const start = performance.now();
    for (let i = 0; i < 200; i++) await request();
    return (performance.now() - start) / 200;
  }

  it("adds under 0.3 ms per request", async () => {
    await perRequestMs(); // warm up the JIT for both paths
    const off = await perRequestMs();
    enableTracing(createTraceBuffer());
    await perRequestMs();
    const on = await perRequestMs();
    expect(on - off).toBeLessThan(0.3);
  });
});

// ---------------------------------------------------------------------------
// Task 1: apps' databases come from createDb(), so its handle is timed
// ---------------------------------------------------------------------------
describe("createDb(): traced handle", () => {
  afterEach(() => disableTracing());

  it("times queries an app runs on db._db", async () => {
    const { createDb } = await import("../../src/db");
    const buffer = createTraceBuffer();
    enableTracing(buffer);
    const db = createDb({ url: ":memory:" });
    const { id } = await traced(buffer, async () => {
      db._db.query("SELECT 1 AS one").get();
      return ok();
    });
    expect(buffer.get(id)?.spans.map((s) => s.attrs.sql)).toEqual(["SELECT 1 AS one"]);
    db._db.close();
  });
});

// ---------------------------------------------------------------------------
// PRD-153: span() outside a trace adds no async frame
// ---------------------------------------------------------------------------

describe("span(): outside a trace, fn's own promise", () => {
  it("hands back fn's promise, wraps a value, and turns a throw into a rejection", async () => {
    const promise = Promise.resolve(7);
    expect(span("work", "handler", () => promise)).toBe(promise);
    expect(await span("work", "handler", () => 8)).toBe(8);
    const thrown = span("work", "handler", () => {
      throw new Error("sync");
    });
    expect(thrown).toBeInstanceOf(Promise);
    expect(thrown).rejects.toThrow("sync");
  });
});
