// PRD-85 Task 2 against a real `fast dev`: the trace meta tag, the two-way socket, the live
// API and its stream, highlight delivery, and none of it under `fast start`.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";

import { type AppServer, buildApp, serveApp, writeApp } from "./helpers/app-server";

const PAGE = {
  // Declared: the meta tag below names a mode that does not wait on dev's resolution (PRD-160).
  "routes/index.tsx":
    'export const renderMode = "ssr";\nexport default function Home() { return <h1>home</h1>; }\n',
  "routes/loaded.tsx":
    "export function loader() { return { n: 1 }; }\n" +
    "export default function Loaded(props: { data: { n: number } }) { return <p>{props.data.n}</p>; }\n",
  "routes/moved.tsx":
    'export function loader() { return Response.redirect("http://localhost/", 302); }\n' +
    "export default function Moved() { return <p>moved</p>; }\n",
};

/** The route and render mode headers on a page, its navigation partial and its loader data. */
async function pageHeaders(base: string): Promise<(string | null)[]> {
  const found: (string | null)[] = [];
  for (const path of ["/", "/__fast/nav/", "/__fast/data/loaded"]) {
    const res = await fetch(`${base}${path}`);
    found.push(res.headers.get("X-Fast-Route"), res.headers.get("X-Fast-Render-Mode"));
  }
  return found;
}

let dir = "";
let dev: AppServer | null = null;

beforeAll(async () => {
  dir = writeApp("studio-live", PAGE);
  dev = await serveApp(dir, "dev");
});

afterAll(async () => {
  await dev?.stop();
  rmSync(dir, { recursive: true, force: true });
});

function origin(): string {
  if (dev === null) throw new Error("dev server not started");
  return dev.origin;
}

function socketUrl(tab: string): string {
  return `${origin().replace("http", "ws")}/__studio/reactivity?tab=${tab}`;
}

/** Opens the reactivity socket as an app tab would, collecting what the hub sends it. */
async function openTab(tab: string): Promise<{ socket: WebSocket; received: unknown[] }> {
  const socket = new WebSocket(socketUrl(tab));
  const received: unknown[] = [];
  socket.onmessage = (event) => received.push(JSON.parse(String(event.data)));
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("socket failed"));
  });
  return { socket, received };
}

async function until<T>(read: () => Promise<T> | T, ok: (value: T) => boolean): Promise<T> {
  const deadline = Date.now() + 5_000;
  let value = await read();
  while (!ok(value) && Date.now() < deadline) {
    await Bun.sleep(25);
    value = await read();
  }
  return value;
}

interface LiveJson {
  connected: number;
  tabs: { id: string; connected: boolean; page: unknown; actions: { id: number }[] }[];
}

async function live(): Promise<LiveJson> {
  return (await (await fetch(`${origin()}/__studio/api/live`)).json()) as LiveJson;
}

const ACTION = {
  type: "action",
  id: 1,
  at: 1,
  ms: 3,
  event: { type: "click", tag: "button", src: "routes/index.tsx:2", component: null },
  calls: [],
  writes: [{ id: "state#1", name: "count", component: null, old: 0, new: 1, at: 1 }],
  patches: { count: 1, nodes: [] },
};

// ---------------------------------------------------------------------------
// Task 2: the document's trace id
// ---------------------------------------------------------------------------

describe("fast dev: the fast-trace meta tag", () => {
  it("names the page's own trace, with its route and render mode", async () => {
    const res = await fetch(`${origin()}/`);
    const html = await res.text();
    const id = res.headers.get("X-Fast-Trace");
    expect(id).not.toBeNull();
    expect(html).toContain(
      `<meta name="fast-trace" content="${id}" data-route="/" data-mode="ssr" data-mode-source="declared">`,
    );
  });

  it("measures hydration for the bridge in the boot script", async () => {
    const html = await (await fetch(`${origin()}/`)).text();
    expect(html).toContain("fast:hydrated");
  });
});

// ---------------------------------------------------------------------------
// Task 2: the hub over the socket, /api/live and its stream
// ---------------------------------------------------------------------------

describe("fast dev: the live hub", () => {
  it("greets a tab with its id and files its messages under it", async () => {
    const { socket, received } = await openTab("tab-live01");
    await until(
      () => received,
      (r) => r.length > 0,
    );
    expect(received[0]).toEqual({ type: "hello", tab: "tab-live01" });
    socket.send(
      JSON.stringify({
        type: "batch",
        messages: [
          {
            type: "page",
            navigation: false,
            at: 1,
            path: "/",
            route: "/",
            mode: "ssr",
            trace: "x",
            timings: { firstPaint: null, hydrate: 1, jsBytes: null },
            mismatches: [],
          },
          ACTION,
        ],
      }),
    );
    const body = await until(
      live,
      (l) => (l.tabs.find((t) => t.id === "tab-live01")?.actions.length ?? 0) > 0,
    );
    const tab = body.tabs.find((t) => t.id === "tab-live01");
    expect(tab?.connected).toBe(true);
    expect(tab?.page).toMatchObject({ path: "/", mode: "ssr" });
    expect(tab?.actions.map((a) => a.id)).toEqual([1]);
    socket.close();
    const after = await until(
      live,
      (l) => l.tabs.find((t) => t.id === "tab-live01")?.connected === false,
    );
    expect(after.tabs.find((t) => t.id === "tab-live01")?.connected).toBe(false);
  });

  it("streams live messages over SSE", async () => {
    const controller = new AbortController();
    const res = await fetch(`${origin()}/__studio/live-events`, { signal: controller.signal });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const { socket } = await openTab("tab-sse001");
    socket.send(JSON.stringify({ type: "batch", messages: [{ ...ACTION, id: 42 }] }));
    let text = "";
    const decoder = new TextDecoder();
    const deadline = Date.now() + 5_000;
    while (!text.includes('"id":42') && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    controller.abort();
    socket.close();
    expect(text).toContain('"tab":"tab-sse001"');
    expect(text).toContain('"id":42');
  });

  it("delivers Studio's highlight and select to the tab", async () => {
    const { socket, received } = await openTab("tab-hl0001");
    const target = { src: "routes/index.tsx:2" };
    const res = await fetch(`${origin()}/__studio/api/live/highlight`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tab: "tab-hl0001", target }),
    });
    expect(await res.json()).toEqual({ ok: true, delivered: 1 });
    await fetch(`${origin()}/__studio/api/live/select`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tab: "tab-hl0001", target: null }),
    });
    const got = await until(
      () => received,
      (r) => r.length >= 3,
    );
    expect(got.slice(1)).toEqual([
      { type: "highlight", target },
      { type: "select", target: null },
    ]);
    const bad = await fetch(`${origin()}/__studio/api/live/highlight`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ target: { src: 5 } }),
    });
    expect(bad.status).toBe(400);
    socket.close();
  });

  it("refuses a highlight posted from another origin", async () => {
    const res = await fetch(`${origin()}/__studio/api/live/highlight`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://evil.test" },
      body: JSON.stringify({ target: null }),
    });
    expect(res.status).toBe(403);
  });

  it("refuses the socket to a page on another origin", async () => {
    const res = await fetch(`${origin()}/__studio/reactivity?tab=tab-evil01`, {
      headers: {
        upgrade: "websocket",
        connection: "Upgrade",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-version": "13",
        origin: "http://evil.test",
      },
    });
    expect(res.status).toBe(403);
  });
});

// ---------------------------------------------------------------------------
// Task 2: a client navigation's request names its route and render mode
// ---------------------------------------------------------------------------

describe("fast dev: navigation responses", () => {
  it("carry the route and render mode beside the trace id, for the bridge's page", async () => {
    const res = await fetch(`${origin()}/__fast/nav/`);
    expect(res.headers.get("X-Fast-Trace")).not.toBeNull();
    expect(res.headers.get("X-Fast-Route")).toBe("/");
    expect(res.headers.get("X-Fast-Render-Mode")).toBe("ssr");
  });

  it("loader data names them too", async () => {
    const res = await fetch(`${origin()}/__fast/data/loaded`);
    expect(await res.json()).toEqual({ data: { n: 1 } });
    expect(res.headers.get("X-Fast-Route")).toBe("/loaded");
    expect(res.headers.get("X-Fast-Render-Mode")).toBe("ssr");
  });

  it("names them on a response with immutable headers, such as Response.redirect", async () => {
    const res = await fetch(`${origin()}/moved`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("http://localhost/");
    expect(res.headers.get("X-Fast-Route")).toBe("/moved");
  });
});

// ---------------------------------------------------------------------------
// Task 2: studio: false turns the bridge off
// ---------------------------------------------------------------------------

describe("fast dev with studio: false", () => {
  it("serves no trace meta, no hydrate measure, no live API and no reactivity socket", async () => {
    const offDir = writeApp("studio-live-off", {
      ...PAGE,
      "fast.config.ts": "export default { studio: false };\n",
    });
    let server: AppServer | null = null;
    try {
      server = await serveApp(offDir, "dev");
      const res = await fetch(`${server.origin}/`);
      const html = await res.text();
      expect(html).toContain("home");
      expect(html).not.toContain("fast-trace");
      expect(html).not.toContain("fast:hydrated");
      expect(html).not.toContain(`import "@fast/core/studio-bridge"`);
      expect(await pageHeaders(server.origin)).toEqual([null, null, null, null, null, null]);
      expect((await fetch(`${server.origin}/__studio/api/live`)).status).toBe(404);
      const upgrade = await fetch(`${server.origin}/__studio/reactivity?tab=tab-off001`, {
        headers: {
          upgrade: "websocket",
          connection: "Upgrade",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "sec-websocket-version": "13",
        },
      });
      expect(upgrade.status).toBe(404);
      const socket = new WebSocket(`${server.origin.replace("http", "ws")}/__studio/reactivity`);
      const opened = await new Promise<boolean>((resolve) => {
        socket.onopen = () => resolve(true);
        socket.onerror = () => resolve(false);
        socket.onclose = () => resolve(false);
      });
      expect(opened).toBe(false);
    } finally {
      await server?.stop();
      rmSync(offDir, { recursive: true, force: true });
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 2: dev only
// ---------------------------------------------------------------------------

describe("fast start: no live bridge", () => {
  it("serves pages without the fast-trace meta or the hydrate measure", async () => {
    const prodDir = writeApp("studio-live-prod", PAGE);
    let server: AppServer | null = null;
    try {
      const built = buildApp(prodDir);
      expect(built.exitCode, built.output).toBe(0);
      server = await serveApp(prodDir, "start");
      const res = await fetch(`${server.origin}/`);
      const html = await res.text();
      expect(html).toContain("home");
      expect(html).not.toContain("fast-trace");
      expect(html).not.toContain("fast:hydrated");
      expect(await pageHeaders(server.origin)).toEqual([null, null, null, null, null, null]);
      expect((await fetch(`${server.origin}/__studio/api/live`)).status).toBe(404);
    } finally {
      await server?.stop();
      rmSync(prodDir, { recursive: true, force: true });
    }
  }, 120_000);
});
