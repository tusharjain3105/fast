import { afterEach, describe, expect, it } from "bun:test";

import {
  createTraceBuffer,
  disableTracing,
  enableTracing,
  TRACE_HEADER,
} from "../../core/src/server/trace";
import { isTracedRequest, withTracing } from "../src/studio/tracing";

const SKIP = ["/__studio", "/__fast_hmr", "/__studio/reactivity"];

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost:3000${path}`, init);
}

// ---------------------------------------------------------------------------
// Task 1: which requests become traces
// ---------------------------------------------------------------------------
describe("isTracedRequest() — app requests only", () => {
  it("traces pages, route.ts paths and the rpc endpoint", () => {
    for (const path of ["/", "/todos", "/api/echo", "/__fast/rpc", "/user/7"]) {
      expect(isTracedRequest(req(path), SKIP)).toBe(true);
    }
  });

  it("skips Studio, HMR and the framework's module and build paths", () => {
    for (const path of [
      "/__studio",
      "/__studio/api/traces",
      "/__fast_hmr",
      "/@fast/core/index.ts",
      "/.fast/dist/x.js",
    ]) {
      expect(isTracedRequest(req(path), SKIP)).toBe(false);
    }
  });

  it("skips files with an extension, which are modules and assets", () => {
    for (const path of ["/routes/page.tsx", "/favicon.ico", "/styles/app.css"]) {
      expect(isTracedRequest(req(path), SKIP)).toBe(false);
    }
  });

  it("skips websocket upgrades", () => {
    expect(isTracedRequest(req("/chat", { headers: { upgrade: "websocket" } }), SKIP)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 1: the fetch wrapper
// ---------------------------------------------------------------------------
describe("withTracing() — wraps Bun.serve options", () => {
  afterEach(() => disableTracing());

  type Opts = {
    port: number;
    fetch: (req: Request, server: unknown) => Promise<Response | undefined>;
  };

  it("records traced requests and leaves the rest untouched", async () => {
    const buffer = createTraceBuffer();
    enableTracing(buffer);
    const options = withTracing<Opts>({ port: 1, fetch: async () => new Response("hi") }, SKIP);
    expect(options.port).toBe(1);

    const page = await options.fetch(req("/todos"), {});
    expect(page?.headers.get(TRACE_HEADER)).not.toBeNull();
    const studio = await options.fetch(req("/__studio"), {});
    expect(studio?.headers.get(TRACE_HEADER)).toBeNull();
    expect(buffer.entries().map((t) => t.path)).toEqual(["/todos"]);
  });

  it("records the names of the cookies sent, never their values", async () => {
    const buffer = createTraceBuffer();
    enableTracing(buffer);
    const options = withTracing<Opts>({ port: 1, fetch: async () => new Response("hi") }, SKIP);
    await options.fetch(
      req("/todos", { headers: { cookie: "fast.session=s3cret; theme=dark" } }),
      {},
    );
    const trace = buffer.entries()[0];
    expect(trace?.attrs.cookies).toBe("fast.session, theme");
    expect(JSON.stringify(trace)).not.toContain("s3cret");
  });

  it("passes an upgrade's undefined through", async () => {
    enableTracing(createTraceBuffer());
    const options = withTracing<Opts>({ port: 1, fetch: async () => undefined }, SKIP);
    expect(
      await options.fetch(req("/chat", { headers: { upgrade: "websocket" } }), {}),
    ).toBeUndefined();
  });

  it("hands copies of the request and response to afterResponse, leaving the app's intact (PRD-83)", async () => {
    enableTracing(createTraceBuffer());
    const seen: { id: string; sent: string; got: string }[] = [];
    const pending: Promise<void>[] = [];
    const options = withTracing<Opts>(
      {
        port: 1,
        // The app reads the body itself, which a request allows only once.
        fetch: async (r) => new Response(`echo:${await r.text()}`),
      },
      SKIP,
      {
        afterResponse: (id, r, res) => {
          pending.push(
            (async () => {
              seen.push({ id, sent: await r.text(), got: await res.text() });
            })(),
          );
        },
      },
    );
    const res = await options.fetch(req("/api/x", { method: "POST", body: "hello" }), {});
    expect(await res?.text()).toBe("echo:hello");
    await Promise.all(pending);
    expect(seen).toEqual([
      { id: res?.headers.get(TRACE_HEADER) ?? "", sent: "hello", got: "echo:hello" },
    ]);
  });
});
