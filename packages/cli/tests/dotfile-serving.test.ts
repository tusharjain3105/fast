import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The dev server answers any project path as a module, and `A=hunter2` is valid JavaScript:
// a .env file must never be one of those paths, nor anything under a dot folder.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const FILES: Record<string, string> = {
  ".env": "A=hunter2\n",
  ".env.local": "A=hunter2\n",
  ".env.production": "A=hunter2\n",
  ".env.example": "A=hunter2\n",
  ".git/config": "A=hunter2\n",
  ".fast/secret.ts": "export const A = 'hunter2';\n",
  ".hidden/mod.ts": "export const A = 'hunter2';\n",
  "lib/.private.ts": "export const A = 'hunter2';\n",
  "routes/.draft.tsx": "export default function D() {\n  return <p>hunter2</p>;\n}\n",
  "routes/index.tsx": "export default function Home() {\n  return <p>home</p>;\n}\n",
  "lib/visible.ts": "export const visible = 'shown';\n",
};

// Sent as written: fetch() would resolve `..` and decode nothing, hiding what a raw client can send.
const RAW_PATHS = [
  "/.env",
  "/.env.local",
  "/.env.production",
  "/.env.example",
  "/%2Eenv",
  "/%2eenv.local",
  "/sub/../.env",
  "/lib/%2E%2E/.env",
  "/.git/config",
  "/.fast/secret.ts",
  "/.fast/secret",
  "/.hidden/mod",
  "/lib/.private",
  "/lib/.private.ts",
  "/routes/.draft.tsx",
  "/routes/.draft",
];

let root: string;
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-dotfiles-")));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string): string {
  const app = join(root, name);
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(join(app, "package.json"), JSON.stringify({ name, private: true }));
  for (const [file, contents] of Object.entries(FILES)) {
    mkdirSync(join(app, file, ".."), { recursive: true });
    writeFileSync(join(app, file), contents);
  }
  return app;
}

function rawGet(port: number, path: string): Promise<string> {
  return new Promise((resolveText, reject) => {
    const socket = connect(port, "127.0.0.1");
    let text = "";
    socket.on("data", (chunk) => {
      text += chunk.toString();
    });
    socket.on("end", () => resolveText(text));
    socket.on("error", reject);
    socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`);
  });
}

async function serve(
  app: string,
  command: "dev" | "start",
): Promise<{
  port: number;
  stop: () => Promise<void>;
}> {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.NODE_ENV;
  delete env.A;
  const proc = Bun.spawn(["bun", CLI, command, "--port", "0"], {
    cwd: app,
    env,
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
  const deadline = Date.now() + 15_000;
  let found: string | undefined;
  while (found === undefined && Date.now() < deadline) {
    found = /Server active at http:\/\/localhost:(\d+)/.exec(out)?.[1];
    if (found === undefined) await Bun.sleep(25);
  }
  if (found === undefined) {
    await stop();
    throw new Error(`fast ${command} did not come up:\n${out}`);
  }
  return { port: Number(found), stop };
}

async function expectRefused(port: number): Promise<void> {
  // The ordinary module path still answers, so a refusal below is not a dead server.
  expect(await rawGet(port, "/lib/visible.ts")).toContain("shown");
  for (const path of RAW_PATHS) {
    const response = await rawGet(port, path);
    expect(response, path).not.toContain("hunter2");
    expect(response.split("\r\n")[0], path).toContain("404");
  }
}

describe("fast dev: dotfiles and dot folders are never served", () => {
  it("answers 404 for .env files, .git, .fast and any dot segment", async () => {
    const server = await serve(makeApp("dev"), "dev");
    try {
      await expectRefused(server.port);
    } finally {
      await server.stop();
    }
  }, 30_000);
});

describe("fast start: dotfiles and dot folders are never served", () => {
  it("answers 404 for the same paths after a build", async () => {
    const app = makeApp("start");
    const build = Bun.spawnSync(["bun", CLI, "build", "--no-audit"], { cwd: app });
    expect(build.exitCode, build.stdout.toString() + build.stderr.toString()).toBe(0);
    const server = await serve(app, "start");
    try {
      for (const path of RAW_PATHS) {
        const response = await rawGet(server.port, path);
        expect(response, path).not.toContain("hunter2");
      }
    } finally {
      await server.stop();
    }
  }, 120_000);
});
