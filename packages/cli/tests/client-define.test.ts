import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  cpSync,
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
const FIXTURE = join(REPO, "tests", "e2e", "fixture-app");

// One string per client-reachable file whose dev-only warnings `_isDev()` used to
// guard: production must drop each, the dev transpile must keep each.
const DEV_WARNINGS: Record<string, string> = {
  "dom/h.ts": "is not a valid attribute name",
  "dom/control-flow.ts": "ErrorBoundary children threw on the client",
  "dom/active-link.ts": "data-active is a plain",
  "reactivity/persist.ts": "is kept in memory only",
  "ssr/hydrate.ts": "not found in server DOM",
};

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

// A copy of the e2e fixture, so this build never races the e2e or bundle-safety
// builds of the fixture itself over its .fast/dist.
function copyFixture(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-client-define-fixture-")));
  cpSync(FIXTURE, dir, {
    recursive: true,
    filter: (src) => !/[/\\](node_modules|\.fast)$|\.db$/.test(src),
  });
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  const zod = join(REPO, "packages", "core", "node_modules", "zod");
  symlinkSync(zod, join(dir, "node_modules", "zod"));
  // In the repo the fixture finds its icon sets in the root node_modules.
  const icons = join(REPO, "node_modules", "@iconify-json");
  symlinkSync(icons, join(dir, "node_modules", "@iconify-json"));
  return dir;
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
  // still decide when it runs, as `fast start` sets production. Since PRD-159 the
  // warning's code is not in the bundle at all: @fast/core loads from node_modules at
  // start, where its NODE_ENV read is never inlined.
  it("the server bundle loads query() from @fast/core and inlines no NODE_ENV", () => {
    const server = readFileSync(join(dir, ".fast", "dist", "server", "index.js"), "utf8");
    expect(server.includes('"@fast/core"')).toBe(true);
    expect(server.includes(QUERY_WARNING)).toBe(false);
    expect(server.includes('Object.is("development","production")')).toBe(false);
  });
});

describe("fast build: the e2e fixture's client bundle drops every dev warning", () => {
  let dir = "";
  let bundle = "";

  beforeAll(() => {
    dir = copyFixture();
    const result = Bun.spawnSync(["bun", CLI, "build"], { cwd: dir, timeout: 180_000 });
    if (result.exitCode !== 0) throw new Error(`build failed:\n${result.stdout}${result.stderr}`);
    bundle = clientJs(dir);
  }, 240_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // Without these, a module left out of the bundle would pass the checks below.
  it("bundles hydration, control flow, persist and active links", () => {
    expect(bundle).toContain("data-fast-ev");
    expect(bundle).toContain("ErrorBoundary");
    expect(bundle).toContain("aria-current");
    expect(bundle).toContain("localStorage");
  });

  for (const [file, warning] of Object.entries(DEV_WARNINGS)) {
    // A boolean, so a failure names the warning instead of printing the bundle.
    it(`${file}: its dev warning is not shipped`, () => {
      expect({ warning, shipped: bundle.includes(warning) }).toEqual({ warning, shipped: false });
    });
  }

  it("leaves no process.env.NODE_ENV read for a browser to run", () => {
    expect(bundle).not.toContain("process.env.NODE_ENV");
  });
});

describe("fast dev: the browser transpile keeps dev code and reads no process", () => {
  it("query.ts keeps its dev warning", async () => {
    const js = await transpileForBrowser(readFileSync(QUERY_SRC, "utf8"), "ts");
    expect(js).toContain(QUERY_WARNING);
  });

  for (const [file, warning] of Object.entries(DEV_WARNINGS)) {
    it(`${file} keeps its dev warning`, async () => {
      const source = join(REPO, "packages", "core", "src", file);
      const js = await transpileForBrowser(readFileSync(source, "utf8"), "ts");
      expect(js).toContain(warning);
    });
  }

  // A browser has no `process`: the dev build must not leave a read of it behind.
  it("query.ts, env.ts and the dev-warning files read no process.env in the browser", async () => {
    const devFiles = Object.keys(DEV_WARNINGS).map((f) => join(REPO, "packages", "core", "src", f));
    for (const file of [QUERY_SRC, ENV_SRC, ...devFiles]) {
      const js = await transpileForBrowser(readFileSync(file, "utf8"), "ts");
      expect(js).not.toContain("process.env");
    }
  });
});
