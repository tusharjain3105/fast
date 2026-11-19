import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// `fast build` writes .fast/dist/server/index.js, which starts the production server
// the way `fast start` does when run with plain `bun`.
const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const ENV_TS = `import { defineEnv, string } from "@fast/core/env";

export const env = defineEnv({ server: { GREETING: string() } });
`;

// fast start checks apply with oxc-parser, which the bundle cannot load: the build checked it.
const CONFIG = `import { defineConfig } from "@fast/core/config";

export default defineConfig({
  server: { health: "/healthz" },
  preferences: {
    density: {
      values: ["comfortable", "compact"],
      default: "comfortable",
      apply: (value, html) => html.style.setProperty("--row-h", value === "compact" ? "28px" : "40px"),
    },
  },
});
`;

const PAGE = `import { env } from "../env";

export function loader(): { greeting: string } {
  return { greeting: env.GREETING };
}

export default function Home({ data }: { data: { greeting: string } }) {
  return <p id="greeting">{data.greeting}</p>;
}
`;

let app: string;
let build: { exitCode: number; output: string };

beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-server-bundle-")));
  mkdirSync(join(app, "routes"), { recursive: true });
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "bundle", type: "module" }));
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(join(app, "env.ts"), ENV_TS);
  writeFileSync(join(app, "fast.config.ts"), CONFIG);
  writeFileSync(join(app, "routes", "index.tsx"), PAGE);
  const built = Bun.spawnSync(["bun", CLI, "build"], { cwd: app, env: { ...process.env } });
  build = { exitCode: built.exitCode, output: built.stdout.toString() + built.stderr.toString() };
}, 240_000);

afterAll(() => {
  rmSync(app, { recursive: true, force: true });
});

interface Started {
  origin: string | undefined;
  output: () => string;
  stop: () => Promise<number>;
}

async function startBundle(env: Record<string, string>): Promise<Started> {
  const proc = Bun.spawn(["bun", join(app, ".fast", "dist", "server", "index.js")], {
    cwd: app,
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
  const deadline = Date.now() + 20_000;
  let origin: string | undefined;
  while (origin === undefined && Date.now() < deadline && proc.exitCode === null) {
    origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
    if (origin === undefined) await Bun.sleep(25);
  }
  const stop = async (): Promise<number> => {
    proc.kill();
    const code = await proc.exited;
    await reading;
    return code;
  };
  return { origin, output: () => out, stop };
}

describe("server bundle: bun .fast/dist/server/index.js", () => {
  it("fast build writes the bundle", () => {
    expect(build.exitCode, build.output.slice(-2000)).toBe(0);
    expect(build.output).toContain("Server bundle");
  });

  it("starts the production server on PORT and serves a page", async () => {
    const server = await startBundle({ GREETING: "hello from the bundle" });
    try {
      expect(server.origin, server.output().slice(-2000)).toBeDefined();
      expect(server.output()).not.toContain("Usage");
      const res = await fetch(`${server.origin}/`);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("hello from the bundle");
    } finally {
      await server.stop();
    }
  }, 60_000);

  it("answers server.health (PRD-130)", async () => {
    const server = await startBundle({ GREETING: "hi" });
    try {
      const res = await fetch(`${server.origin}/healthz`);
      expect(res.status, server.output().slice(-2000)).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ status: "ok" });
    } finally {
      await server.stop();
    }
  }, 60_000);

  it("an invalid environment: lists the problem and exits 1 before serving", async () => {
    const server = await startBundle({});
    const code = await server.stop();
    expect(server.origin).toBeUndefined();
    expect(code, server.output()).toBe(1);
    expect(server.output()).toContain("GREETING");
  }, 60_000);
});
