import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { rmSync } from "node:fs";

import { writeApp } from "./helpers/app-server";
import { type RunningStudio, startStudio } from "./helpers/studio";

const dirs: string[] = [];
let running: RunningStudio | null = null;

const PAGE = { "routes/index.tsx": "export default function Home() { return <h1>home</h1>; }\n" };

function app(): string {
  const dir = writeApp("studio-wb", PAGE);
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await running?.stop();
  running = null;
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// Task 3: the workbench shell, its modules, and the dev server traces behind the token
// ---------------------------------------------------------------------------

describe("fast studio: workbench shell", () => {
  it("serves the shell at / with a nonce CSP that frames only loopback and is never framed", async () => {
    running = await startStudio(app());
    const res = await running.get("/");
    expect(res.status).toBe(200);
    const csp = res.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeDefined();
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("frame-src http://127.0.0.1:* http://localhost:*");
    expect(csp).not.toContain("'unsafe-inline' https");
    const html = await res.text();
    expect(html).toContain(`<script type="importmap" nonce="${nonce}">`);
    expect(html).toContain('src="/_client/workbench/app.tsx"');
    expect(html).toContain('data-mount-path="/dev/__studio"');
  });

  it("compiles the workbench and @fast/core for the browser, behind the token", async () => {
    running = await startStudio(app());
    const ui = await running.get("/_client/workbench/app.tsx");
    expect(ui.status).toBe(200);
    expect(ui.headers.get("content-type")).toContain("javascript");
    expect(await ui.text()).toContain("@fast/core");
    const core = await running.get("/@fast/core/index.ts");
    expect(core.status).toBe(200);
    expect(await core.text()).toMatch(/from "\/@fast\/core\/[\w/-]+\.ts"/);
    const anonymous = await fetch(`${running.origin}/_client/workbench/app.tsx`);
    expect(anonymous.status).toBe(401);
  });

  it("a malformed escape in a module path is a 400, not a crash", async () => {
    running = await startStudio(app());
    expect((await running.get("/_client/%E0%A4%A")).status).toBe(400);
    expect((await running.get("/@fast/core/%zz")).status).toBe(400);
    expect((await running.get("/api/status")).status).toBe(200);
  });

  it("serves nothing outside the UI and core source folders", async () => {
    running = await startStudio(app());
    for (const path of [
      "/_client/../supervisor.ts",
      "/_client/%2e%2e/supervisor.ts",
      "/@fast/core/../../cli/src/studio/guard.ts",
      "/_client/workbench/missing.tsx",
    ]) {
      expect((await running.get(path)).status).toBe(404);
    }
  });
});

describe("fast studio: trace proxy", () => {
  it("refuses traces without the token, and answers them with it once the app runs", async () => {
    running = await startStudio(app());
    const studio = running;
    const ready = await studio.waitFor((s) => s.devServer.state === "running");
    expect((await fetch(`${studio.origin}/dev/__studio/api/traces`)).status).toBe(401);
    await fetch(`${ready.devServer.url}/`);
    const deadline = Date.now() + 10_000;
    let traces: { id: string; path: string }[] = [];
    while (traces.length === 0 && Date.now() < deadline) {
      const res = await studio.get("/dev/__studio/api/traces");
      expect(res.status).toBe(200);
      traces = (await res.json()) as typeof traces;
      if (traces.length === 0) await Bun.sleep(100);
    }
    const home = traces.find((t) => t.path === "/");
    expect(home).toBeDefined();
    const one = await studio.get(`/dev/__studio/api/traces/${home?.id}`);
    expect(((await one.json()) as { path: string }).path).toBe("/");
    expect((await studio.get(`/dev/__studio/api/traces/${home?.id}/details`)).status).toBe(200);
  });

  it("hides any Studio cookie in a request's details", async () => {
    running = await startStudio(app());
    const studio = running;
    const ready = await studio.waitFor((s) => s.devServer.state === "running");
    await fetch(`${ready.devServer.url}/`, {
      headers: { cookie: "fast_studio_4700=supersecret; theme=dark" },
    });
    let id: string | undefined;
    const deadline = Date.now() + 10_000;
    while (id === undefined && Date.now() < deadline) {
      const traces = (await (await studio.get("/dev/__studio/api/traces")).json()) as {
        id: string;
        path: string;
      }[];
      id = traces.find((t) => t.path === "/")?.id;
      if (id === undefined) await Bun.sleep(100);
    }
    let text = "";
    for (let i = 0; i < 20 && !text.includes("theme"); i++) {
      const res = await studio.get(`/dev/__studio/api/traces/${id}/details`);
      text = res.ok ? await res.text() : "";
      if (!text.includes("theme")) await Bun.sleep(100);
    }
    expect(text).toContain("theme");
    expect(text).not.toContain("supersecret");
    expect(text).toContain("fast_studio_4700");
  });

  it("proxies only trace reads: no database, playground or write", async () => {
    running = await startStudio(app());
    await running.waitFor((s) => s.devServer.state === "running");
    for (const path of ["/dev/__studio/api/db", "/dev/__studio/api/endpoints", "/dev/__studio/"]) {
      expect((await running.get(path)).status).toBe(404);
    }
    const post = await running.get("/dev/__studio/api/traces", { method: "POST", body: "{}" });
    expect(post.status).toBe(404);
  });

  it("without a dev server: no traces yet, and a trace's details say it is not running", async () => {
    const dir = writeApp("studio-wb-empty", {});
    dirs.push(dir);
    running = await startStudio(dir);
    const list = await running.get("/dev/__studio/api/traces");
    expect([list.status, await list.json()]).toEqual([200, []]);
    expect((await running.get("/dev/__studio/api/traces/abc/details")).status).toBe(503);
    const live = await running.get("/dev/__studio/api/live");
    expect([live.status, await live.json()]).toEqual([200, { connected: 0, tabs: [] }]);
    const stream = await running.get("/dev/__studio/live-events");
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    expect(await stream.text()).toContain("retry:");
  });

  it("reads the app's live data through the token proxy (PRD-85)", async () => {
    running = await startStudio(app());
    const studio = running;
    const ready = await studio.waitFor((s) => s.devServer.state === "running");
    expect((await fetch(`${studio.origin}/dev/__studio/api/live`)).status).toBe(401);
    const socket = new WebSocket(
      `${(ready.devServer.url as string).replace("http", "ws")}/__studio/reactivity?tab=tab-proxy1`,
    );
    await new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error("socket failed"));
    });
    let tabs: { id: string; connected: boolean }[] = [];
    const deadline = Date.now() + 10_000;
    while (!tabs.some((t) => t.id === "tab-proxy1") && Date.now() < deadline) {
      const res = await studio.get("/dev/__studio/api/live");
      expect(res.status).toBe(200);
      tabs = ((await res.json()) as { tabs: typeof tabs }).tabs;
      if (!tabs.some((t) => t.id === "tab-proxy1")) await Bun.sleep(100);
    }
    socket.close();
    expect(tabs.find((t) => t.id === "tab-proxy1")?.connected).toBe(true);
    const controller = new AbortController();
    const stream = await studio.get("/dev/__studio/live-events", { signal: controller.signal });
    expect(stream.headers.get("content-type")).toBe("text/event-stream");
    controller.abort();
    // Writes stay out of the proxy: Studio highlights over postMessage, not through here.
    expect(
      (await studio.get("/dev/__studio/api/live/highlight", { method: "POST", body: "{}" })).status,
    ).toBe(404);
  });
});

describe("fast studio: framing the app", () => {
  it("the dev server lets this Studio frame its pages and loads the frame helper", async () => {
    running = await startStudio(app());
    const ready = await running.waitFor((s) => s.devServer.state === "running");
    const page = await fetch(`${ready.devServer.url}/`);
    const csp = page.headers.get("content-security-policy") ?? "";
    expect(csp).toContain(
      `frame-ancestors http://127.0.0.1:${running.port} http://localhost:${running.port}`,
    );
    expect(await page.text()).toContain("startStudioFrame");
  });
});

describe("fast studio: Claude and git endpoints", () => {
  it("reports a missing claude, refuses a turn, and lists no threads", async () => {
    // A PATH with bun and git but no claude.
    const path = [process.execPath.replace(/\/bun$/, ""), "/usr/bin", "/bin"].join(":");
    running = await startStudio(app(), [], { PATH: path });
    const claude = (await (await running.get("/api/claude")).json()) as {
      availability: { state: string };
    };
    expect(claude.availability.state).toBe("missing");
    const turn = await running.get("/api/claude/turn", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: "hi" }),
    });
    expect(turn.status).toBe(409);
    expect(await (await running.get("/api/threads")).json()).toMatchObject({ threads: [] });
    expect(await (await running.get("/api/git")).json()).toMatchObject({ repo: false });
  });

  it("refuses a turn posted from another origin", async () => {
    running = await startStudio(app());
    const res = await running.get("/api/claude/turn", {
      method: "POST",
      headers: { origin: "http://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ prompt: "hi" }),
    });
    expect(res.status).toBe(403);
  });
});
