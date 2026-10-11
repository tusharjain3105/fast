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

// Reads the server's stdout until `done` says it has seen enough, then stops it.
async function startOutput(done: (out: string) => boolean): Promise<string> {
  const port = 41000 + Math.floor(Math.random() * 2000);
  const proc = Bun.spawn(["bun", CLI, "start", "--port", String(port)], {
    cwd: app,
    env: { ...process.env, FAST_TRACE_PLUGIN: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const deadline = setTimeout(() => proc.kill(), 15_000);
  try {
    for await (const chunk of proc.stdout) {
      out += decoder.decode(chunk);
      if (done(out)) break;
    }
  } finally {
    clearTimeout(deadline);
    proc.kill();
    await proc.exited;
  }
  return out;
}

describe("fast start — the Fast compiler runs on the server (PRD-104)", () => {
  it("registers the SSR compiler plugin before the first route import", async () => {
    const routeFile = join(app, "routes", "index.tsx");
    const out = await startOutput((text) => text.includes("Server active at"));
    const registered = out.indexOf("[ssr-plugin] registering");
    const firstRouteLoad = out.indexOf(`[ssr-plugin] onLoad ${routeFile}`);
    expect(registered).toBeGreaterThanOrEqual(0);
    // Bun caches a module on first import, so an onLoad for the route at all
    // means the plugin was in place before the manifest imported it.
    expect(firstRouteLoad).toBeGreaterThan(registered);
  }, 30_000);
});
