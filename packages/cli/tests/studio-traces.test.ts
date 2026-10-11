import { afterEach, describe, expect, it } from "bun:test";

import {
  annotateTrace,
  createTraceBuffer,
  disableTracing,
  enableTracing,
  runTraced,
  type Trace,
} from "../../core/src/server/trace";
import { createStudioHandler } from "../src/studio";

function trace(overrides: Partial<Trace> = {}): Trace {
  return {
    id: "t1",
    startedAt: 1_700_000_000_000,
    method: "GET",
    path: "/x",
    kind: "page",
    status: 200,
    durationMs: 4.6,
    attrs: {},
    spans: [],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// PRD-81 Task 1: traces over HTTP, the one shape every consumer reads
// ---------------------------------------------------------------------------
describe("createStudioHandler() — trace endpoints", () => {
  afterEach(() => disableTracing());

  it("serves traces from /api/traces and one by id", async () => {
    const buffer = createTraceBuffer();
    buffer.record(trace({ id: "a" }));
    buffer.record(trace({ id: "b", path: "/y" }));
    const handler = createStudioHandler({ enabled: true, traceBuffer: buffer });

    const list = (await handler(new Request("http://localhost/__studio/api/traces"))) as Response;
    expect(((await list.json()) as Trace[]).map((t) => t.id)).toEqual(["a", "b"]);

    const one = (await handler(new Request("http://localhost/__studio/api/traces/b"))) as Response;
    expect(((await one.json()) as Trace).path).toBe("/y");

    const missing = (await handler(
      new Request("http://localhost/__studio/api/traces/nope"),
    )) as Response;
    expect(missing.status).toBe(404);
  });

  it("streams new traces as server-sent events, opening with a comment", async () => {
    const buffer = createTraceBuffer();
    enableTracing(buffer);
    const handler = createStudioHandler({ enabled: true, traceBuffer: buffer });

    const res = (await handler(new Request("http://localhost/__studio/trace-events"))) as Response;
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    // Flushes the headers at once, so the browser's EventSource opens before any event.
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(": connected\n\n");
    await runTraced({ method: "GET", path: "/live" }, async () => {
      annotateTrace({ kind: "page" });
      return new Response("ok");
    });
    const chunk = new TextDecoder().decode((await reader.read()).value);
    expect(chunk).toContain("data:");
    expect(chunk).toContain("/live");
    expect(chunk).toContain('"spans"');
    await reader.cancel();
  });

  it("serves a request's full details beside its trace, and 404s once they are gone (PRD-83)", async () => {
    const details = { request: { method: "GET" }, response: { status: 200 } } as never;
    const handler = createStudioHandler({
      enabled: true,
      traceBuffer: createTraceBuffer(),
      getDetails: (id) => (id === "a" ? details : undefined),
    });
    const found = (await handler(
      new Request("http://localhost/__studio/api/traces/a/details"),
    )) as Response;
    expect(await found.json()).toEqual(details);
    const gone = (await handler(
      new Request("http://localhost/__studio/api/traces/b/details"),
    )) as Response;
    expect(gone.status).toBe(404);
  });

  it("no longer serves the Studio 1 log endpoints", async () => {
    const handler = createStudioHandler({ enabled: true, traceBuffer: createTraceBuffer() });
    for (const path of ["/__studio/api/logs", "/__studio/events"]) {
      const res = (await handler(new Request(`http://localhost${path}`))) as Response;
      expect(res.status).toBe(404);
    }
  });
});

// ---------------------------------------------------------------------------
// PRD-81 Task 2: the Studio 2 shell
// ---------------------------------------------------------------------------
describe("createStudioHandler() — Studio 2 shell", () => {
  async function shell(appName?: string): Promise<string> {
    const handler = createStudioHandler({ enabled: true, appName });
    const res = (await handler(new Request("http://localhost/__studio"))) as Response;
    return res.text();
  }

  it("carries the design tokens, light by default with a dark override", async () => {
    const html = await shell();
    expect(html).toContain("--bg: #F4F4F0");
    expect(html).toContain("--sig: #E8590C");
    expect(html).toContain("--srv: #2F5BEA");
    expect(html).toContain(':root[data-theme="dark"]');
    expect(html).toContain("prefers-color-scheme: dark");
    expect(html).toContain("family=Geist");
  });

  it("applies a stored theme before the stylesheet, so it never flashes", async () => {
    const html = await shell();
    const bootstrap = html.indexOf("fast-studio-theme");
    expect(bootstrap).toBeGreaterThan(-1);
    expect(bootstrap).toBeLessThan(html.indexOf("<style>"));
  });

  it("names the app, escaped", async () => {
    expect(await shell('my "app"')).toContain('data-app-name="my &quot;app&quot;"');
  });

  it("tells the UI the routes directory, routes/ unless routesDir moves it", async () => {
    expect(await shell()).toContain('data-routes-dir="routes"');
    const handler = createStudioHandler({ enabled: true, routesDir: "src/app" });
    const res = (await handler(new Request("http://localhost/__studio"))) as Response;
    expect(await res.text()).toContain('data-routes-dir="src/app"');
  });

  it("has none of Studio 1's panels", async () => {
    const html = await shell();
    for (const old of ["sidebar", "nav-item", "pg-row", "Route Explorer", "#0b0d12"]) {
      expect(html).not.toContain(old);
    }
  });
});
