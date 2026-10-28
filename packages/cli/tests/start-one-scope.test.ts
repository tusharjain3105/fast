import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// A page request under `fast start` opens one AsyncLocalStorage scope: the
// one runWithServerUrl opens, which the render then runs in. The page counts
// every scope the process opens and reports the count as it renders, so two
// requests in a row differ by exactly the scopes the second one opened.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const CONTEXT = join(REPO, "packages", "core", "src", "server", "context.ts");
const SERVER_URL = join(REPO, "packages", "core", "src", "ssr", "server-url.ts");

let app: string;

beforeAll(() => {
  app = realpathSync(mkdtempSync(join(tmpdir(), "fast-start-one-scope-")));
  mkdirSync(join(app, "routes"));
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "one-scope", type: "module" }));
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  // The same files the CLI imports, so this is the process's one storage.
  writeFileSync(
    join(app, "routes", "index.tsx"),
    `import { Fast } from "@fast/core";\n` +
      `import { serverStorage } from ${JSON.stringify(CONTEXT)};\n` +
      `import { _isPageScope } from ${JSON.stringify(SERVER_URL)};\n` +
      `let scopes = 0;\n` +
      `const run = serverStorage.run.bind(serverStorage);\n` +
      `serverStorage.run = ((store, fn) => { scopes++; return run(store, fn); }) as typeof serverStorage.run;\n` +
      `export default function Home() {\n` +
      `  const server = Fast.server;\n` +
      `  const page = server !== null && _isPageScope(server);\n` +
      `  return <p id="scopes" data-page={String(page)}>{String(scopes)}</p>;\n` +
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

// ---------------------------------------------------------------------------
// Task 1: one scope per page request
// ---------------------------------------------------------------------------

describe("fast start - request scopes", () => {
  it("renders a page request in exactly one AsyncLocalStorage scope", async () => {
    const proc = Bun.spawn(["bun", CLI, "start", "--port", "0"], {
      cwd: app,
      stdout: "pipe",
      stderr: "pipe",
    });
    let out = "";
    const decoder = new TextDecoder();
    const reading = (async (): Promise<void> => {
      for await (const chunk of proc.stdout) out += decoder.decode(chunk);
    })();
    try {
      const deadline = Date.now() + 15_000;
      let origin: string | undefined;
      while (origin === undefined && Date.now() < deadline) {
        origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
        if (origin === undefined) await Bun.sleep(25);
      }
      if (origin === undefined) throw new Error(`fast start did not come up:\n${out}`);

      function count(html: string): { scopes: number; page: string } {
        const match = /<p id="scopes" data-page="(\w+)">(\d+)<\/p>/.exec(html);
        if (match === null) throw new Error(`no scope count in:\n${html}`);
        return { page: match[1] as string, scopes: Number(match[2]) };
      }
      const first = count(await (await fetch(`${origin}/`)).text());
      const second = count(await (await fetch(`${origin}/`)).text());
      expect(second.page).toBe("true");
      expect(second.scopes - first.scopes).toBe(1);
    } finally {
      proc.kill();
      await proc.exited;
      await reading;
    }
  }, 60_000);
});
