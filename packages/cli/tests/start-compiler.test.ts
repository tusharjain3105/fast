import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

let app: string;

beforeAll(() => {
  // Real path: macOS tmpdir is a symlink, and the plugin logs the resolved path.
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-start-compiler-")));
  mkdirSync(join(app, "routes"));
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "start-compiler", type: "module" }),
  );
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(
    join(app, "routes", "index.tsx"),
    `import { state } from "@fast/core";\n` +
      `export default function Home() {\n` +
      `  const n = state(1);\n` +
      `  return <p>{n.value}</p>;\n` +
      `}\n`,
  );
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: app });
  if (built.exitCode !== 0) {
    throw new Error(`fast build failed (${built.exitCode}):\n${built.stderr.toString()}`);
  }
});

afterAll(() => {
  rmSync(app, { recursive: true, force: true });
});

interface StartedServer {
  origin: string;
  output: () => string;
  stop: () => Promise<void>;
}

// `--port 0` lets the OS pick a free port; the server prints the one it got.
async function startServer(): Promise<StartedServer> {
  const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
    cwd: app,
    env: { ...process.env, FAST_TRACE_PLUGIN: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const reading = (async (): Promise<void> => {
    for await (const chunk of proc.stdout) out += decoder.decode(chunk);
  })();
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
  };
  const deadline = Date.now() + 15_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await Bun.sleep(25);
  }
  if (origin === undefined) {
    await stop();
    throw new Error(`fast start did not come up:\n${out}`);
  }
  return { origin, output: () => out, stop };
}

describe("fast start — the Fast compiler runs on the server (PRD-104)", () => {
  const routeFile = (): string => join(app, "routes", "index.tsx");

  it("registers the SSR compiler plugin before the first route import", async () => {
    const server = await startServer();
    await server.stop();
    const out = server.output();
    const registered = out.indexOf("[ssr-plugin] registering");
    const firstRouteLoad = out.indexOf(`[ssr-plugin] onLoad ${routeFile()}`);
    expect(registered).toBeGreaterThanOrEqual(0);
    // Bun caches a module on first import, so an onLoad for the route at all
    // means the plugin was in place before the manifest imported it.
    expect(firstRouteLoad).toBeGreaterThan(registered);
  }, 30_000);

  // Whatever loads modules from source without a manifest (middleware, and any
  // .tsx they import) gets the same compiler as the manifest path.
  it("registers the plugin before serving even without a manifest", async () => {
    rmSync(join(app, ".fast", "dist", "manifest.ts"));
    const server = await startServer();
    await server.stop();
    const out = server.output();
    const registered = out.indexOf("[ssr-plugin] registering");
    expect(registered).toBeGreaterThanOrEqual(0);
    expect(out.indexOf("Server active at")).toBeGreaterThan(registered);
  }, 30_000);
});
