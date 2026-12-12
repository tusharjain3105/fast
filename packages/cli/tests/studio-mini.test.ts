// PRD-85 task 3 against a real `fast dev`: the mini studio replaces the launcher, each off
// switch drops it, `fast studio`'s frame never gets it, and POST /__studio/api/open.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type AppServer, serveApp, writeApp } from "./helpers/app-server";

const MINI_MARKER = "/@fast/core/devtools/mini/index.ts";

const FILES: Record<string, string> = {
  "routes/index.tsx": "export default function Home() { return <h1>home</h1>; }\n",
  "routes/still.tsx":
    "export const hydrate = false;\nexport default function Still() { return <p>still</p>; }\n",
  "server/boom.server.ts":
    'import { rpc } from "@fast/core/server";\n' +
    "\n" +
    "export const boom = rpc(async () => {\n" +
    '  throw new Error("on fire");\n' +
    "});\n",
  // A name a shell would act on: a space, a semicolon and a command substitution.
  "lib/odd name;$(touch pwned).ts": "export const odd = 1;\n",
  "routes/rpc.tsx":
    'import { boom } from "../server/boom.server";\n' +
    "export default function Rpc() { return <button onClick={() => boom()}>go</button>; }\n",
};

async function html(server: AppServer, path = "/"): Promise<string> {
  const res = await fetch(`${server.origin}${path}`);
  expect(res.status).toBe(200);
  return res.text();
}

// ---------------------------------------------------------------------------
// Task 3: on by default, in place of the launcher
// ---------------------------------------------------------------------------

describe("fast dev: the mini studio by default", () => {
  let dir = "";
  // Outside the app, so the dev server's watcher never sees the stand-in editor's writes.
  let tools = "";
  let dev: AppServer | null = null;
  const editorLog = (): string => join(tools, "editor-args.txt");

  beforeAll(async () => {
    dir = writeApp("mini-default", FILES);
    tools = realpathSync(mkdtempSync(join(tmpdir(), "fast-mini-editor-")));
    // A stand-in editor that records its argv, one argument per line.
    const editor = join(tools, "fake-editor.sh");
    writeFileSync(editor, `#!/bin/sh\nprintf '%s\\n' "$@" > "${editorLog()}"\n`);
    chmodSync(editor, 0o755);
    dev = await serveApp(dir, "dev", { FAST_EDITOR: editor, EDITOR: "" });
  });

  afterAll(async () => {
    await dev?.stop();
    rmSync(dir, { recursive: true, force: true });
    rmSync(tools, { recursive: true, force: true });
  });

  function server(): AppServer {
    if (dev === null) throw new Error("dev server not started");
    return dev;
  }

  it("injects the overlay into every page, the launcher is gone", async () => {
    for (const path of ["/", "/still"]) {
      const page = await html(server(), path);
      expect(page).toContain(MINI_MARKER);
      const init = 'startMiniStudio({"mount":"/__studio"})';
      // Hash-sealed pages carry the inline module as a JSON string in a script loader.
      const encodedInit = JSON.stringify(init).slice(1, -1);
      expect(page.includes(init) || page.includes(encodedInit)).toBe(true);
      expect(page).not.toContain("__fast-studio-launcher");
      expect(page).not.toContain("__FAST_STUDIO_LAUNCHER__");
    }
  });

  it("serves the overlay module", async () => {
    const res = await fetch(`${server().origin}${MINI_MARKER}`);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("startMiniStudio");
  });

  it("GET /__studio/api/open says whether an editor is set, not which", async () => {
    const res = await fetch(`${server().origin}/__studio/api/open`);
    expect(await res.json()).toEqual({ editor: true });
  });

  it("POST /__studio/api/open runs $FAST_EDITOR with file:line as one argument", async () => {
    const res = await fetch(`${server().origin}/__studio/api/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: "routes/index.tsx", line: 1 }),
    });
    expect(await res.json()).toEqual({ opened: true, file: "routes/index.tsx", line: 1 });
    const deadline = Date.now() + 5_000;
    while (!existsSync(editorLog()) && Date.now() < deadline) await Bun.sleep(25);
    expect(readFileSync(editorLog(), "utf8")).toBe(`${join(dir, "routes", "index.tsx")}:1\n`);
  });

  it("passes a file name a shell would act on as one untouched argument", async () => {
    rmSync(editorLog(), { force: true });
    const file = "lib/odd name;$(touch pwned).ts";
    const res = await fetch(`${server().origin}/__studio/api/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file, line: 2 }),
    });
    expect(((await res.json()) as { opened: boolean }).opened).toBe(true);
    const deadline = Date.now() + 5_000;
    while (!existsSync(editorLog()) && Date.now() < deadline) await Bun.sleep(25);
    expect(readFileSync(editorLog(), "utf8")).toBe(`${join(dir, file)}:2\n`);
    expect(existsSync(join(dir, "pwned"))).toBe(false);
    expect(existsSync(join(tools, "pwned"))).toBe(false);
  });

  it("POST /__studio/api/open refuses a path outside the app, and a cross-origin page", async () => {
    const outside = await fetch(`${server().origin}/__studio/api/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ file: "../../etc/hosts", line: 1 }),
    });
    expect(outside.status).toBe(400);
    const foreign = await fetch(`${server().origin}/__studio/api/open`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ file: "routes/index.tsx", line: 1 }),
    });
    expect(foreign.status).toBe(403);
  });

  it("a failed server function's trace names the file:line it threw at", async () => {
    // Rendering the page registers the function; its browser stub names the id it calls.
    await html(server(), "/rpc");
    const stub = await (await fetch(`${server().origin}/server/boom.server.ts`)).text();
    const rpcId = /rpcClient\("([^"]+)"\)/.exec(stub)?.[1];
    expect(rpcId).toBeDefined();
    const res = await fetch(`${server().origin}/__fast/rpc`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: rpcId, args: [] }),
    });
    expect(res.status).toBe(500);
    const trace = res.headers.get("X-Fast-Trace");
    const recorded = (await (
      await fetch(`${server().origin}/__studio/api/traces/${trace}`)
    ).json()) as {
      attrs: Record<string, unknown>;
    };
    expect(recorded.attrs.errorAt).toBe("server/boom.server.ts:4");
  });
});

// ---------------------------------------------------------------------------
// Task 3: the off switches, and fast studio's frame
// ---------------------------------------------------------------------------

describe("fast dev: when the mini studio is off", () => {
  it("studio: { mini: false } keeps Studio and drops only the overlay", async () => {
    const dir = writeApp("mini-off", {
      ...FILES,
      "fast.config.ts": "export default { studio: { mini: false } };\n",
    });
    const dev = await serveApp(dir, "dev");
    try {
      const page = await html(dev);
      expect(page).not.toContain(MINI_MARKER);
      expect(page).toContain("__FAST_DEVTOOLS__");
      expect((await fetch(`${dev.origin}/__studio`)).status).toBe(200);
    } finally {
      await dev.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("studio: false drops the overlay with everything else", async () => {
    const dir = writeApp("mini-studio-off", {
      ...FILES,
      "fast.config.ts": "export default { studio: false };\n",
    });
    const dev = await serveApp(dir, "dev");
    try {
      const page = await html(dev);
      expect(page).not.toContain(MINI_MARKER);
      expect(page).not.toContain("__FAST_DEVTOOLS__");
      expect((await fetch(`${dev.origin}/__studio/api/open`)).status).toBe(404);
    } finally {
      await dev.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it("never under fast studio, whose frame shows the app", async () => {
    const dir = writeApp("mini-framed", FILES);
    const dev = await serveApp(dir, "dev", { FAST_STUDIO_ORIGINS: "http://127.0.0.1:4999" });
    try {
      const page = await html(dev);
      expect(page).not.toContain(MINI_MARKER);
      expect(page).toContain("startStudioFrame");
    } finally {
      await dev.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
