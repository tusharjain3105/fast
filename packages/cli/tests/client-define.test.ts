import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { transpileForBrowser } from "../src/browser-transpile";
import { clientDefine, serverDefine, serverDefineFlags } from "../src/build-define";

// Dev-only code reads process.env.NODE_ENV, which every client build defines:
// "development" under `fast dev`, "production" under `fast build`. A browser has
// no `process`, so before this the dev branches ran in production browsers.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const QUERY_SRC = join(REPO, "packages", "core", "src", "reactivity", "query.ts");
const ENV_SRC = join(REPO, "packages", "core", "src", "reactivity", "env.ts");
// A string only query.ts's dev warning contains.
const QUERY_WARNING = "fetch with different getters";

const PAGE = [
  'import { query } from "@fast/core";',
  "export default function Home() {",
  '  const me = query(async () => "ann", { key: "me" });',
  "  return <p>{me.data.value}</p>;",
  "}",
  "",
].join("\n");

function writeApp(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-client-define-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "client-define", type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" },
    }),
    "routes/index.tsx": PAGE,
  };
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

function clientJs(dir: string): string {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".js")) out.push(readFileSync(full, "utf8"));
    }
  };
  walk(join(dir, ".fast", "dist", "client"));
  return out.join("\n");
}

describe("clientDefine(): the NODE_ENV a client build sees", () => {
  it("defines process.env.NODE_ENV as a string literal", () => {
    expect(clientDefine("production")).toEqual({ "process.env.NODE_ENV": '"production"' });
    expect(clientDefine("development")).toEqual({ "process.env.NODE_ENV": '"development"' });
  });

  it("server bundles keep the read for run time", () => {
    expect(serverDefine()).toEqual({ "process.env.NODE_ENV": "process.env.NODE_ENV" });
    expect(serverDefineFlags()).toEqual(["--define=process.env.NODE_ENV=process.env.NODE_ENV"]);
  });
});

describe("fast build: dev-only code leaves the production client bundle", () => {
  let dir = "";
  let bundle = "";

  beforeAll(() => {
    dir = writeApp();
    const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir, timeout: 120_000 });
    if (result.exitCode !== 0) throw new Error(`build failed:\n${result.stdout}${result.stderr}`);
    bundle = clientJs(dir);
  }, 180_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("ships query() but not its dev warning", () => {
    expect(bundle).toContain("AbortController");
    expect(bundle).not.toContain(QUERY_WARNING);
  });

  it("leaves no process.env.NODE_ENV read for a browser to run", () => {
    expect(bundle).not.toContain("process.env.NODE_ENV");
  });

  // Bun inlines the build machine's NODE_ENV unless told not to: the server must
  // still decide when it runs, as `fast start` sets production.
  it("the server bundle keeps the warning and reads NODE_ENV at run time", () => {
    const server = readFileSync(join(dir, ".fast", "dist", "server", "index.js"), "utf8");
    expect(server).toContain(QUERY_WARNING);
    expect(server).toContain("process.env.NODE_ENV");
    expect(server).not.toContain('Object.is("development","production")');
  });
});

describe("fast dev: the browser transpile keeps dev code and reads no process", () => {
  it("query.ts keeps its dev warning", async () => {
    const js = await transpileForBrowser(readFileSync(QUERY_SRC, "utf8"), "ts");
    expect(js).toContain(QUERY_WARNING);
  });

  // A browser has no `process`: the dev build must not leave a read of it behind.
  it("query.ts and env.ts read no process.env in the browser", async () => {
    for (const file of [QUERY_SRC, ENV_SRC]) {
      const js = await transpileForBrowser(readFileSync(file, "utf8"), "ts");
      expect(js).not.toContain("process.env");
    }
  });
});
