// PRD-81 task 1 — every app request in the dev server becomes a trace.
//
// Driven over HTTP against the real dev server, because the instrumentation is
// spread across the CLI's fetch handler, the rpc endpoint, the middleware
// runner and the database handle, and only a running server connects them.

import { createHash } from "node:crypto";

import { expect, type APIRequestContext, test } from "@playwright/test";

type Span = { id: number; parentId: number | null; name: string; kind: string; attrs: Record<string, unknown> };
type Trace = { id: string; kind: string; status: number; path: string; attrs: Record<string, unknown>; spans: Span[] };

const TRACE_HEADER = "x-fast-trace";

function rpcId(modulePath: string, exportName: string): string {
  return createHash("sha256").update(`${modulePath}#${exportName}`).digest("hex").slice(0, 32);
}

async function traceFor(request: APIRequestContext, id: string | undefined): Promise<Trace> {
  expect(id, "response carries X-Fast-Trace").toBeTruthy();
  const res = await request.get(`/__studio/api/traces/${id}`);
  expect(res.status()).toBe(200);
  return (await res.json()) as Trace;
}

test.describe("dev server traces", () => {
  test("a page records its load and render, with its route and render mode", async ({ request }) => {
    const res = await request.get("/");
    const trace = await traceFor(request, res.headers()[TRACE_HEADER]);
    expect(trace).toMatchObject({ kind: "page", status: 200, path: "/" });
    // PRD-160: the mode the server served, auto-resolved or ssr while it resolves.
    expect(trace.attrs.renderMode).toBe(res.headers()["x-fast-render-mode"]);
    expect(String(trace.attrs.file)).toContain("routes/index.tsx");
    expect(Number(trace.attrs.htmlBytes)).toBeGreaterThan(0);
    const kinds = trace.spans.map((s) => s.kind);
    expect(kinds).toContain("load");
    expect(kinds).toContain("render");
  });

  test("a route handler call records its handler", async ({ request }) => {
    const res = await request.get("/api/echo?x=1");
    const trace = await traceFor(request, res.headers()[TRACE_HEADER]);
    expect(trace.kind).toBe("api");
    expect(trace.spans.find((s) => s.kind === "handler")?.name).toBe("GET routes/api/echo/index.ts");
  });

  test("an rpc call records the function, and its SQL without the parameter", async ({
    request,
  }) => {
    const res = await request.post("/__fast/rpc", {
      data: { id: rpcId("server/trace.server.ts", "tracedLookup"), args: ["ada@example.com"] },
    });
    expect(res.status()).toBe(200);
    const trace = await traceFor(request, res.headers()[TRACE_HEADER]);
    expect(trace.kind).toBe("rpc");
    expect(trace.attrs.fn).toBe("server/trace.server.ts#tracedLookup");
    const fn = trace.spans.find((s) => s.kind === "rpc");
    const sql = trace.spans.find((s) => s.kind === "sql");
    expect(sql?.attrs.sql).toBe("SELECT ? AS email");
    expect(sql?.parentId).toBe(fn?.id);
    expect(JSON.stringify(trace)).not.toContain("ada@example.com");
  });

  test("Studio's own requests and module requests are not traced", async ({ request }) => {
    const studio = await request.get("/__studio/api/traces");
    expect(studio.headers()[TRACE_HEADER]).toBeUndefined();
    const traces = (await studio.json()) as Trace[];
    expect(traces.some((t) => t.path.startsWith("/__studio"))).toBe(false);

    const module = await request.get("/@fast/core/index.ts");
    expect(module.headers()[TRACE_HEADER]).toBeUndefined();
  });
});
