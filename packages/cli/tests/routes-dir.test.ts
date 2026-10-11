import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  PAGES_IGNORED_HINT,
  PAGES_ONLY_MESSAGE,
  pagesIgnoredHint,
  resolveRoutesDir,
} from "../src/routes-dir";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

const PAGE = "export default function Home() {\n  return null;\n}\n";

/** A minimal app outside the repo that can still resolve the workspace packages. */
function makeApp(root: string, name: string, files: Record<string, string>): string {
  const app = join(root, name);
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(join(app, file, ".."), { recursive: true });
    writeFileSync(join(app, file), contents);
  }
  mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "cli", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(app, "node_modules", "@fast", pkg));
  }
  writeFileSync(
    join(app, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "@fast/core" } }),
  );
  writeFileSync(join(app, "package.json"), JSON.stringify({ name, private: true }));
  return app;
}

function runCli(args: string[], cwd: string): { code: number; output: string } {
  const result = Bun.spawnSync(["bun", CLI, ...args], { cwd, timeout: 60_000 });
  return {
    code: result.exitCode ?? -1,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

// ---------------------------------------------------------------------------
// PRD-97 Task 1: routes/ by default, routesDir changes it, pages/ alone fails
// ---------------------------------------------------------------------------
describe("resolveRoutesDir() - which directory holds the routes", () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "fast-routes-dir-"));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  function project(name: string, dirs: string[]): string {
    const path = join(root, name);
    for (const dir of dirs) mkdirSync(join(path, dir), { recursive: true });
    mkdirSync(path, { recursive: true });
    return path;
  }

  it("defaults to routes/", () => {
    const path = project("default", ["routes"]);
    expect(resolveRoutesDir(path, undefined)).toEqual({
      dir: join(path, "routes"),
      name: "routes",
    });
  });

  it("defaults to routes/ when the app has neither directory", () => {
    const path = project("empty", []);
    expect(resolveRoutesDir(path, undefined).name).toBe("routes");
  });

  it("uses routesDir when fast.config.ts sets it", () => {
    const path = project("custom", ["pages"]);
    expect(resolveRoutesDir(path, "pages")).toEqual({ dir: join(path, "pages"), name: "pages" });
    expect(resolveRoutesDir(path, "./src/app/").name).toBe("src/app");
  });

  it("pages/ without routes/ - refuses with the one-line fix", () => {
    const path = project("old", ["pages"]);
    expect(() => resolveRoutesDir(path, undefined)).toThrow(PAGES_ONLY_MESSAGE);
    expect(PAGES_ONLY_MESSAGE).toContain("git mv pages routes");
    expect(PAGES_ONLY_MESSAGE).toContain('routesDir: "pages"');
    expect(PAGES_ONLY_MESSAGE).not.toContain("\n");
  });

  it("pages/ beside routes/ - reads routes/", () => {
    const path = project("both", ["pages", "routes"]);
    expect(resolveRoutesDir(path, undefined).name).toBe("routes");
  });

  it("pages/ beside routes/ - hints that pages/ is ignored, only for the default", () => {
    const both = project("hint-both", ["pages", "routes"]);
    expect(pagesIgnoredHint(both, undefined)).toBe(PAGES_IGNORED_HINT);
    expect(PAGES_IGNORED_HINT).toBe(
      "pages/ is ignored; Fast reads routes/ (set routesDir to change it)",
    );
    expect(pagesIgnoredHint(both, "routes")).toBeNull();
    expect(pagesIgnoredHint(project("hint-routes", ["routes"]), undefined)).toBeNull();
  });

  it("refuses a routesDir that is not a directory inside the app", () => {
    const path = project("bad", []);
    expect(() => resolveRoutesDir(path, "")).toThrow("non-empty string");
    expect(() => resolveRoutesDir(path, 42)).toThrow("non-empty string");
    expect(() => resolveRoutesDir(path, "../elsewhere")).toThrow("inside the app");
    expect(() => resolveRoutesDir(path, ".")).toThrow("inside the app");
  });
});

describe("fast dev, build and start - the route directory", () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "fast-routes-cli-"));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("build reads routes/ by default", () => {
    const app = makeApp(root, "default-app", { "routes/index.tsx": PAGE });
    const result = runCli(["build"], app);
    expect(result.code, result.output).toBe(0);
    expect(readFileSync(join(app, ".fast", "routes.d.ts"), "utf8")).toContain('"/"');
    expect(existsSync(join(app, ".fast", "dist", "client", "routes", "index.js"))).toBe(true);
  }, 90_000);

  it("build reads the directory fast.config.ts routesDir names", () => {
    const app = makeApp(root, "custom-app", {
      "app/about.tsx": PAGE,
      "fast.config.ts": 'export default { routesDir: "app" };\n',
    });
    const result = runCli(["build"], app);
    expect(result.code, result.output).toBe(0);
    expect(readFileSync(join(app, ".fast", "routes.d.ts"), "utf8")).toContain('"/about"');
    expect(existsSync(join(app, ".fast", "dist", "client", "app", "about.js"))).toBe(true);
  }, 90_000);

  it("routesDir keeps an app on pages/", () => {
    const app = makeApp(root, "kept-pages-app", {
      "pages/index.tsx": PAGE,
      "fast.config.ts": 'export default { routesDir: "pages" };\n',
    });
    const result = runCli(["build"], app);
    expect(result.code, result.output).toBe(0);
    expect(existsSync(join(app, ".fast", "dist", "client", "pages", "index.js"))).toBe(true);
  }, 90_000);

  it("build with a fast.config.ts that throws - warns and builds from routes/", () => {
    const app = makeApp(root, "broken-config-app", {
      "routes/index.tsx": PAGE,
      "fast.config.ts": 'throw new Error("config exploded");\nexport default {};\n',
    });
    const result = runCli(["build"], app);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain("Failed to load fast.config.ts");
    expect(result.output).toContain("config exploded");
    expect(existsSync(join(app, ".fast", "dist", "client", "routes", "index.js"))).toBe(true);
  }, 90_000);

  it("build with an invalid routesDir - stops before building", () => {
    const app = makeApp(root, "bad-routes-dir-app", {
      "routes/index.tsx": PAGE,
      "fast.config.ts": 'export default { routesDir: "../outside" };\n',
    });
    const result = runCli(["build"], app);
    expect(result.code).toBe(1);
    expect(result.output).toContain("inside the app");
    expect(existsSync(join(app, ".fast"))).toBe(false);
  }, 90_000);

  it("dev with pages/ beside routes/ - prints the ignored hint once at startup", async () => {
    const app = makeApp(root, "both-dirs-app", {
      "routes/index.tsx": PAGE,
      "pages/index.tsx": PAGE,
    });
    const child = Bun.spawn(["bun", CLI, "dev", "--port", "39798"], {
      cwd: app,
      stdout: "pipe",
      stderr: "pipe",
    });
    let output = "";
    try {
      const reader = child.stdout.getReader();
      const decoder = new TextDecoder();
      const deadline = Date.now() + 30_000;
      while (!output.includes("Starting Fast") && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        output += decoder.decode(value);
      }
    } finally {
      child.kill();
      await child.exited;
    }
    expect(output).toContain("Starting Fast");
    expect(output.split(PAGES_IGNORED_HINT).length - 1).toBe(1);
  }, 60_000);

  for (const command of ["dev", "build", "start"]) {
    it(`${command} on a pages/-only app - stops with the fix before serving or building`, () => {
      const app = makeApp(root, `pages-only-${command}`, { "pages/index.tsx": PAGE });
      // A port nothing should bind: if the check were missing, dev and start
      // would serve until the timeout instead of exiting.
      const result = runCli([command, "--port", "39797"], app);
      expect(result.code).toBe(1);
      expect(result.output).toContain(PAGES_ONLY_MESSAGE);
      expect(result.output).not.toContain("Starting Fast");
      expect(existsSync(join(app, ".fast"))).toBe(false);
    }, 90_000);
  }
});
