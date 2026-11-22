import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// PRD-152: `fast build --compile` makes a binary that starts and serves the built app.
const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

let app: string;
let elsewhere: string;
let build: { exitCode: number; output: string };

beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-compile-")));
  elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "fast-compile-run-")));
  for (const dir of ["routes", "routes/api", "public", "node_modules/@fast"]) {
    mkdirSync(join(app, dir), { recursive: true });
  }
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(
    join(app, "package.json"),
    JSON.stringify({ name: "compile-binary", type: "module" }),
  );
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(
    join(app, "routes", "index.tsx"),
    `import { state } from "@fast/core";\n` +
      // Declared: the binary's ssr page beside the static one.
      `export const renderMode = "ssr";\n` +
      `export default function Home() {\n` +
      `  const n = state(41);\n` +
      `  return <p id="n">{n.value + 1}</p>;\n` +
      `}\n`,
  );
  writeFileSync(
    join(app, "routes", "about.tsx"),
    `export const renderMode = "static";\n` +
      `export default function About() {\n  return <h1>About the binary</h1>;\n}\n`,
  );
  writeFileSync(
    join(app, "routes", "api", "ping.ts"),
    `export function GET() {\n  return Response.json({ pong: true });\n}\n`,
  );
  writeFileSync(join(app, "public", "hello.txt"), "hello from public\n");
  writeFileSync(
    join(app, "fast.config.ts"),
    `export default { server: { health: "/healthz" } };\n`,
  );
  const built = Bun.spawnSync(["bun", CLI, "build", "--compile"], { cwd: app });
  build = { exitCode: built.exitCode, output: built.stdout.toString() + built.stderr.toString() };
}, 240_000);

afterAll(() => {
  rmSync(app, { recursive: true, force: true });
  rmSync(elsewhere, { recursive: true, force: true });
});

interface Running {
  origin: string;
  stop: () => Promise<void>;
}

async function run(
  binary: string,
  cwd: string,
  env: Record<string, string> = {},
): Promise<Running> {
  const proc = Bun.spawn([binary], {
    cwd,
    env: { ...process.env, PORT: "0", NODE_ENV: "production", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  let out = "";
  const decoder = new TextDecoder();
  const read = async (stream: ReadableStream<Uint8Array>): Promise<void> => {
    for await (const chunk of stream) out += decoder.decode(chunk);
  };
  const reading = Promise.all([read(proc.stdout), read(proc.stderr)]);
  const stop = async (): Promise<void> => {
    proc.kill();
    await proc.exited;
    await reading;
  };
  const deadline = Date.now() + 20_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline && proc.exitCode === null) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await Bun.sleep(25);
  }
  if (origin === undefined) {
    await stop();
    throw new Error(`the binary did not come up:\n${out.slice(-2000)}`);
  }
  return { origin, stop };
}

describe("fast build --compile (PRD-152)", () => {
  const binary = (): string => join(app, ".fast", "dist", "bin", "server-entry");

  it("builds a binary and exits 0", () => {
    expect(build.exitCode, build.output.slice(-2000)).toBe(0);
    expect(existsSync(binary())).toBe(true);
  });

  it("starts and serves pages, static pages, handlers, client bundles and public files", async () => {
    const server = await run(binary(), elsewhere);
    try {
      const home = await fetch(`${server.origin}/`);
      expect(home.status).toBe(200);
      const html = await home.text();
      expect(html).toContain('id="n"');
      expect(html).toContain("42");
      const about = await fetch(`${server.origin}/about`);
      expect(await about.text()).toContain("About the binary");
      expect(await (await fetch(`${server.origin}/api/ping`)).json()).toEqual({ pong: true });
      expect(await (await fetch(`${server.origin}/hello.txt`)).text()).toBe("hello from public\n");
      const script = /<script[^>]+src="([^"]+\.js)"/.exec(html)?.[1];
      expect(script).toBeDefined();
      expect((await fetch(new URL(script ?? "", server.origin))).status).toBe(200);
    } finally {
      await server.stop();
    }
  }, 60_000);

  // The binary bundles the CLI: Studio's dev-only sign-in is stubbed out of it.
  it("holds no Studio dev sign-in code (PRD-154, PRD-159)", () => {
    const bundled = readFileSync(join(app, ".fast", "dist", "server-entry-bundled.js"), "utf8");
    expect(bundled.includes("That sign-in ticket")).toBe(false);
  });

  it("answers server.health (PRD-130)", async () => {
    const server = await run(binary(), elsewhere);
    try {
      const res = await fetch(`${server.origin}/healthz`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ status: "ok" });
    } finally {
      await server.stop();
    }
  }, 60_000);

  it("keeps no build-machine path, and runs after the app folder moves, without node_modules", async () => {
    expect(readFileSync(binary()).includes(app)).toBe(false);
    const moved = `${app}-moved`;
    renameSync(app, moved);
    // Nothing from node_modules is needed at runtime.
    rmSync(join(moved, "node_modules"), { recursive: true, force: true });
    try {
      // Found from where the binary sits: <app>/.fast/dist/bin/server-entry.
      const inPlace = await run(join(moved, ".fast", "dist", "bin", "server-entry"), elsewhere);
      try {
        expect(await (await fetch(`${inPlace.origin}/about`)).text()).toContain("About the binary");
      } finally {
        await inPlace.stop();
      }
      // Or named by FAST_APP_DIR, wherever the binary itself lives.
      const loose = join(elsewhere, "server-entry");
      copyFileSync(join(moved, ".fast", "dist", "bin", "server-entry"), loose);
      const named = await run(loose, elsewhere, { FAST_APP_DIR: moved });
      try {
        expect(await (await fetch(`${named.origin}/`)).text()).toContain("42");
        expect(await (await fetch(`${named.origin}/hello.txt`)).text()).toBe("hello from public\n");
      } finally {
        await named.stop();
      }
    } finally {
      renameSync(moved, app);
    }
  }, 60_000);
});
