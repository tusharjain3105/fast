// PRD-159 task 1: Fast is not baked into the build. A built app loads @fast/* from
// node_modules when it starts, so a patch release of @fast/core reaches it with no rebuild.
//
// The packages are copies under the app's node_modules, as an install lays them out, not
// links into the repo: the CLI reaches core through `../../core/src`, which only lands on the
// installed core when the two sit side by side.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  cpSync,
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

const REPO = resolve(import.meta.dir, "..", "..", "..");
const PACKAGES = ["core", "cli", "compiler"] as const;
const PATCH_HEADER = "x-fast-patched";

const PAGE = `export default function Home() {
  return <p id="hi">hello</p>;
}
`;

let app: string;
let cli: string;
let build: { exitCode: number; output: string };

function installCopy(pkg: string, into: string): void {
  const dest = join(into, pkg);
  mkdirSync(dest, { recursive: true });
  cpSync(join(REPO, "packages", pkg, "src"), join(dest, "src"), { recursive: true });
  cpSync(join(REPO, "packages", pkg, "package.json"), join(dest, "package.json"));
  // Their own dependencies (kleur, oxc-parser) stay where the repo's install put them.
  symlinkSync(join(REPO, "packages", pkg, "node_modules"), join(dest, "node_modules"));
}

// What a patch release of @fast/core changes: request handling every response passes through.
function installPatchedCore(): void {
  const scope = join(app, "node_modules", "@fast");
  const staged = join(app, "node_modules", ".staged-core");
  installCopy("core", staged);
  const headers = join(staged, "core", "src", "security", "headers.ts");
  const source = readFileSync(headers, "utf8");
  const original = "  const list: [string, string][] = [];\n";
  expect(source).toContain(original);
  writeFileSync(
    headers,
    source.replace(original, `  const list: [string, string][] = [["${PATCH_HEADER}", "1"]];\n`),
  );
  rmSync(join(scope, "core"), { recursive: true, force: true });
  renameSync(join(staged, "core"), join(scope, "core"));
  rmSync(staged, { recursive: true, force: true });
}

beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-external-")));
  const scope = join(app, "node_modules", "@fast");
  for (const pkg of PACKAGES) installCopy(pkg, scope);
  cli = join(scope, "cli", "src", "index.ts");
  mkdirSync(join(app, "routes"), { recursive: true });
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "external", type: "module" }));
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(join(app, "routes", "index.tsx"), PAGE);
  const built = Bun.spawnSync(["bun", cli, "build"], { cwd: app, env: { ...process.env } });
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

async function startServer(cmd: string[]): Promise<Started> {
  const proc = Bun.spawn(cmd, {
    cwd: app,
    env: { ...process.env, PORT: "0", NODE_ENV: "production" },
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

async function patchHeaderOf(cmd: string[]): Promise<string | null> {
  const server = await startServer(cmd);
  try {
    expect(server.origin, server.output().slice(-2000)).toBeDefined();
    const res = await fetch(`${server.origin}/`);
    expect(res.status, server.output().slice(-2000)).toBe(200);
    expect(await res.text()).toContain("hello");
    return res.headers.get(PATCH_HEADER);
  } finally {
    await server.stop();
  }
}

describe("fast build: @fast/* stays external (PRD-159 FR1)", () => {
  const bundle = (): string[] => ["bun", join(app, ".fast", "dist", "server", "index.js")];
  const start = (): string[] => ["bun", cli, "start"];

  it("builds the app", () => {
    expect(build.exitCode, build.output.slice(-2000)).toBe(0);
    expect(build.output).toContain("Server bundle");
  });

  it("the server bundle imports @fast/* instead of holding a copy", () => {
    const text = readFileSync(join(app, ".fast", "dist", "server", "index.js"), "utf8");
    // Booleans, not toContain: a failure would print the whole bundle.
    expect(text.includes('"@fast/cli"')).toBe(true);
    // A string only @fast/core's request handling holds; minifying keeps string literals.
    expect(text.includes("Strict-Transport-Security")).toBe(false);
  });

  it("serves unpatched before the swap", async () => {
    expect(await patchHeaderOf(bundle())).toBeNull();
    expect(await patchHeaderOf(start())).toBeNull();
  }, 60_000);

  it("a patched @fast/core reaches the built app on restart, with no rebuild", async () => {
    installPatchedCore();
    expect(await patchHeaderOf(bundle())).toBe("1");
    expect(await patchHeaderOf(start())).toBe("1");
  }, 60_000);
});
