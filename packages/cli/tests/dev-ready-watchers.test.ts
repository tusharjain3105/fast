// `fast dev` prints "Server active" only once its file watchers are armed: Studio's
// dev child and these tests read that line as "ready", and a file written right
// after it has to be seen.
import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { readDevRenderModesRecord } from "../src/build-render-modes";
import { smokeRoutes } from "../src/studio/build-checks";
import { CLI, serveApp, writeApp } from "./helpers/app-server";

const FILES: Record<string, string> = {
  "routes/index.tsx": `export default function Home() {
  return <p>home</p>;
}
`,
  // Many stylesheets: dev scans them before it watches, which used to widen the window
  // between the ready line and an armed watcher.
  ...Object.fromEntries(
    Array.from({ length: 400 }, (_, i) => [`routes/styles/s${i}.css`, `.s${i} { color: red; }\n`]),
  ),
};

const dirs: string[] = [];

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

interface Started {
  output(): string;
  stop(): Promise<void>;
}

// Writes `edits` the moment the ready line arrives, from the same chunk handler, so
// there is no polling gap for a late watcher to hide in.
async function startDevAndEdit(dir: string, edits: Record<string, string>): Promise<Started> {
  const proc = Bun.spawn(["bun", CLI, "dev", "--port", "0"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  let edited = false;
  const decoder = new TextDecoder();
  const reading = [proc.stdout, proc.stderr].map(async (stream) => {
    for await (const chunk of stream as ReadableStream<Uint8Array>) {
      out += decoder.decode(chunk);
      if (edited || !/Server active at http:\/\/localhost:\d+/.test(out)) continue;
      edited = true;
      for (const [rel, body] of Object.entries(edits)) writeFileSync(join(dir, rel), body);
    }
  });
  const deadline = Date.now() + 20_000;
  while (!edited && Date.now() < deadline) await Bun.sleep(10);
  return {
    output: () => out,
    stop: async (): Promise<void> => {
      proc.kill();
      await proc.exited;
      await Promise.all(reading);
    },
  };
}

async function waitFor(check: () => boolean, ms: number): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check() && Date.now() < deadline) await Bun.sleep(25);
}

describe("fast dev: the ready line", () => {
  it("a file written right after Server active is seen by both watchers", async () => {
    const dir = writeApp("dev-ready", FILES);
    dirs.push(dir);
    const dev = await startDevAndEdit(dir, {
      // Seen only by the project watcher: a new env.ts is checked, and this one fails.
      "env.ts": `throw new Error("env.ts written after ready");\n`,
      "routes/fresh.tsx": `export default function Fresh() {\n  return <p>fresh</p>;\n}\n`,
    });
    try {
      expect(dev.output()).toContain("Server active");
      await waitFor(
        () => dev.output().includes("written after ready") && dev.output().includes("fresh.tsx"),
        20_000,
      );
      expect(dev.output(), dev.output()).toContain("env.ts written after ready");
      expect(dev.output(), dev.output()).toMatch(/\[hmr\] \w+: fresh\.tsx/);
    } finally {
      await dev.stop();
    }
  }, 60_000);
});

it("serves a nested route created between the initial scan and watcher installation", async () => {
  const dir = writeApp("dev-startup-route", {
    "routes/index.tsx": "export default function Home() { return <p>home</p>; }",
    // Server modules are registered after route discovery and before dev arms its watchers.
    "setup.server.ts": `
      import { mkdirSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      const team = join(import.meta.dir, "routes/team");
      mkdirSync(team, { recursive: true });
      writeFileSync(join(team, "index.tsx"), "export default function Team() { return <p>Team roster</p>; }");
    `,
  });
  dirs.push(dir);
  const dev = await serveApp(dir, "dev");
  try {
    const smoke = await smokeRoutes(dev.origin, [{ pattern: "/team", kind: "page" }], {
      roles: ["owner", "member"],
      firstIds: {},
    });
    expect(smoke.hits.map(({ role, status }) => [role, status])).toEqual([
      [null, 200],
      ["owner", 200],
      ["member", 200],
    ]);
    const response = await fetch(dev.origin + "/team");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Team roster");
    const mode = () =>
      readDevRenderModesRecord(join(dir, ".fast"))?.get("routes/team/index.tsx")?.mode;
    await waitFor(() => mode() === "static", 10_000);
    expect(mode()).toBe("static");
  } finally {
    await dev.stop();
  }
}, 30_000);

it("keeps the latest middleware when an earlier module finishes loading later", async () => {
  const middleware = (value: string) => `export default () => new Response("${value}");`;
  const dir = writeApp("middleware-order", {
    "routes/index.tsx": "export default function Home() { return <p>home</p>; }",
    "routes/_middleware.ts": middleware("initial"),
  });
  dirs.push(dir);
  const dev = await serveApp(dir, "dev");
  const path = join(dir, "routes/_middleware.ts");
  try {
    writeFileSync(
      path,
      `
      import { existsSync, writeFileSync } from "node:fs";
      writeFileSync("older-loading", "");
      while (!existsSync("continue-loading")) await Bun.sleep(10);
      writeFileSync("older-loaded", "");
      ${middleware("older")}
    `,
    );
    await waitFor(() => existsSync(join(dir, "older-loading")), 5000);
    expect(existsSync(join(dir, "older-loading"))).toBe(true);
    writeFileSync(path, middleware("latest"));
    const body = async () => (await fetch(dev.origin)).text();
    const deadline = Date.now() + 5000;
    while ((await body()) !== "latest" && Date.now() < deadline) await Bun.sleep(20);
    expect(await body()).toBe("latest");
    writeFileSync(join(dir, "continue-loading"), "");
    await waitFor(() => existsSync(join(dir, "older-loaded")), 5000);
    expect(existsSync(join(dir, "older-loaded"))).toBe(true);
    expect(await body()).toBe("latest");
  } finally {
    await dev.stop();
  }
}, 30_000);
