import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { CONFIG_KEYS } from "../../core/src/config/keys";
import { isInvalidConfig, resolvedConfigRows, validateFastConfig } from "../src/config";
import { loadFastConfig } from "../src/routes-dir";

// PRD-126: one validator for fast.config.ts, and `fast config`.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const PAGE = "export default function Home() {\n  return <p>home</p>;\n}\n";

let root: string;
beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-config-")));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeApp(name: string, config: string | null): string {
  const app = join(root, name);
  mkdirSync(join(app, "routes"), { recursive: true });
  writeFileSync(join(app, "routes", "index.tsx"), PAGE);
  if (config !== null) writeFileSync(join(app, "fast.config.ts"), config);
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

function runCli(args: string[], cwd: string): { code: number; stdout: string; output: string } {
  const result = Bun.spawnSync(["bun", CLI, ...args], { cwd, timeout: 60_000 });
  const stdout = result.stdout.toString();
  return { code: result.exitCode ?? -1, stdout, output: stdout + result.stderr.toString() };
}

function messageOf(config: unknown): string {
  try {
    validateFastConfig(config, root);
  } catch (e) {
    expect(isInvalidConfig(e)).toBe(true);
    return e instanceof Error ? e.message : String(e);
  }
  return "";
}

// ---------------------------------------------------------------------------
// Task 2: one validator
// ---------------------------------------------------------------------------

describe("validateFastConfig(): unknown keys", () => {
  it("refuses a misspelt top-level key, suggesting the known one", () => {
    expect(messageOf({ publicdir: "assets" })).toBe(
      'fast.config.ts: unknown key "publicdir". Did you mean "publicDir"?',
    );
    expect(messageOf({ titleTemplat: "%s | x" })).toBe(
      'fast.config.ts: unknown key "titleTemplat". Did you mean "titleTemplate"?',
    );
  });

  it("refuses an unknown nested key with its path", () => {
    expect(messageOf({ server: { orign: "https://example.com" } })).toBe(
      'fast.config.ts: unknown key "server.orign". Did you mean "server.origin"?',
    );
    expect(messageOf({ publicMaxMemoryBytes: { totl: 1 } })).toBe(
      'fast.config.ts: unknown key "publicMaxMemoryBytes.totl". Did you mean "publicMaxMemoryBytes.total"?',
    );
  });

  it("suggests the block a known field belongs in", () => {
    expect(messageOf({ templates: false })).toBe(
      'fast.config.ts: unknown key "templates". Did you mean "ssr.templates"?',
    );
  });

  it("lists the known keys when nothing is close", () => {
    expect(messageOf({ dev: { banana: true } })).toBe(
      'fast.config.ts: unknown key "dev.banana". Known keys: dev.warnSharedState, dev.fastUpdateNotice.',
    );
  });
});

describe("validateFastConfig(): wrong types", () => {
  it("names the key path and the expected type", () => {
    expect(messageOf({ lang: 42 })).toBe("fast.config.ts: lang must be a string or false, not 42.");
    expect(messageOf({ viewport: true })).toBe(
      "fast.config.ts: viewport must be a string or false, not true.",
    );
    expect(messageOf({ dev: { warnSharedState: "no" } })).toBe(
      'fast.config.ts: dev.warnSharedState must be true or false, not "no".',
    );
    expect(messageOf({ dev: true })).toBe("fast.config.ts: dev must be an object, not true.");
    expect(messageOf({ studio: "yes" })).toBe(
      'fast.config.ts: studio must be true, false or an object, not "yes".',
    );
    expect(messageOf({ studio: { path: 1 } })).toBe(
      "fast.config.ts: studio.path must be a string, not 1.",
    );
    expect(messageOf({ studio: { mini: "no" } })).toBe(
      'fast.config.ts: studio.mini must be true or false, not "no".',
    );
    expect(messageOf({ routes: [] })).toBe("fast.config.ts: routes must be an object, not [].");
  });

  it("refuses a default export that is not an object", () => {
    expect(messageOf(5)).toBe("fast.config.ts must export an object as its default, not 5.");
  });

  it("accepts every key at a valid value, and no file at all", () => {
    const config = {
      title: "My App",
      titleTemplate: "%s | My App",
      lang: "en",
      viewport: false,
      publicDir: "public",
      routesDir: "routes",
      publicMaxMemoryBytes: { file: 1024, total: 4096 },
      cache: { maxEntries: 10 },
      server: { origin: "https://example.com", constantState: true, constantRoutes: false },
      ssr: { templates: false },
      dev: { warnSharedState: false, fastUpdateNotice: false },
      routes: { warnUnknownExports: false },
      studio: { path: "/__panel", mini: false },
    };
    expect(validateFastConfig(config, root)).toBe(config);
    expect(validateFastConfig(undefined, root)).toBeUndefined();
    expect(validateFastConfig({ studio: false, publicMaxMemoryBytes: 1 }, root)).toBeDefined();
  });
});

describe("validateFastConfig(): the existing per-key messages", () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ routesDir: "" }, "fast.config.ts routesDir must be a non-empty string."],
    [
      { routesDir: "../elsewhere" },
      'fast.config.ts routesDir must name a directory inside the app, not "../elsewhere".',
    ],
    [{ publicDir: 5 }, "fast.config.ts publicDir must be a folder name or false."],
    [
      { publicDir: "../out" },
      'fast.config.ts publicDir must name a folder inside the app, not "../out".',
    ],
    [
      { publicMaxMemoryBytes: -1 },
      "fast.config.ts publicMaxMemoryBytes must be a whole number of bytes, or { file, total } of them, not -1.",
    ],
    [{ cache: 5 }, "fast.config.ts cache must be an object, such as { maxEntries: 1000 }."],
    [
      { cache: { maxEntries: 0 } },
      "fast.config.ts cache.maxEntries must be a positive integer, not 0.",
    ],
    [
      { server: 5 },
      'fast.config.ts server must be an object, such as { origin: "https://example.com" }.',
    ],
    [
      { server: { origin: "ftp://example.com" } },
      'fast.config.ts server.origin must be an http or https URL, such as "https://example.com", not ftp://example.com.',
    ],
    [
      { server: { constantState: "yes" } },
      "fast.config.ts server.constantState must be true or false, not yes.",
    ],
    [
      { server: { constantRoutes: "yes" } },
      "fast.config.ts server.constantRoutes must be true or false, not yes.",
    ],
    [
      { ssr: { templates: "yes" } },
      "fast.config.ts: ssr.templates must be true or false, got string.",
    ],
    [{ title: 42 }, "fast.config.ts title must be a string, not 42."],
    [
      { titleTemplate: "no placeholder" },
      'fast.config.ts titleTemplate must be a string containing exactly one "%s", or false, not "no placeholder".',
    ],
  ];

  for (const [config, message] of cases) {
    it(`${JSON.stringify(config)}: keeps its message`, () => {
      expect(messageOf(config)).toBe(message);
    });
  }
});

describe("loadFastConfig(): validates what it loads", () => {
  it("throws an invalid-config error for an unknown key", async () => {
    const app = makeApp("load-unknown", 'export default { publicdir: "x" };\n');
    const failure = await loadFastConfig(app).catch((e: unknown) => e);
    expect(isInvalidConfig(failure)).toBe(true);
  });

  it("throws a plain error for a file that throws, so the caller can tell them apart", async () => {
    const app = makeApp("load-throws", 'throw new Error("boom");\nexport default {};\n');
    const failure = await loadFastConfig(app).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(Error);
    expect(isInvalidConfig(failure)).toBe(false);
  });

  it("loads a defineConfig file", async () => {
    const app = makeApp(
      "load-define",
      'import { defineConfig } from "@fast/core/config";\n\nexport default defineConfig({ lang: "fr" });\n',
    );
    expect(await loadFastConfig(app)).toEqual({ lang: "fr" });
  });
});

describe("fast dev, fast start and fast build: an invalid config stops them", () => {
  it("fast build exits 1 naming the unknown key", () => {
    const app = makeApp("build-unknown", 'export default { publicdir: "x" };\n');
    const result = runCli(["build"], app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('unknown key "publicdir". Did you mean "publicDir"?');
  }, 60_000);

  it("fast dev exits 1 naming the wrong type", () => {
    const app = makeApp("dev-wrong-type", "export default { lang: 42 };\n");
    const result = runCli(["dev", "--port", "0"], app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain("lang must be a string or false, not 42.");
  }, 60_000);

  it("fast start exits 1 on a nested unknown key", () => {
    const app = makeApp("start-nested", "export default { dev: { warnSharedStat: false } };\n");
    const result = runCli(["start", "--port", "0"], app);
    expect(result.code, result.output).toBe(1);
    expect(result.output).toContain('Did you mean "dev.warnSharedState"?');
  }, 60_000);
});

// ---------------------------------------------------------------------------
// Task 4: fast config
// ---------------------------------------------------------------------------

describe("resolvedConfigRows(): each key's value and source", () => {
  it("marks file values and defaults", () => {
    const rows = resolvedConfigRows({ title: "My App", server: { origin: "https://a.b" } });
    const byKey = new Map(rows.map((row) => [row.key, row]));
    expect(byKey.get("title")).toEqual({ key: "title", value: "My App", source: "file" });
    expect(byKey.get("lang")).toEqual({ key: "lang", value: "en", source: "default" });
    expect(byKey.get("server.origin")?.source).toBe("file");
    expect(byKey.get("server.constantState")).toEqual({
      key: "server.constantState",
      value: true,
      source: "default",
    });
    expect(byKey.has("server")).toBe(false);
  });

  it("shows a block set to a single value as one row", () => {
    const rows = resolvedConfigRows({ studio: false, publicMaxMemoryBytes: 1024 });
    const keys = rows.map((row) => row.key);
    expect(keys).toContain("studio");
    expect(keys).not.toContain("studio.path");
    expect(rows.find((row) => row.key === "publicMaxMemoryBytes")?.value).toBe(1024);
  });

  it("has a row for every leaf key with no file", () => {
    const leaves = CONFIG_KEYS.filter(
      (entry) => !CONFIG_KEYS.some((other) => other.path.startsWith(`${entry.path}.`)),
    ).map((entry) => entry.path);
    expect(resolvedConfigRows(undefined).map((row) => row.key)).toEqual(leaves);
  });
});

describe("fast config: the command", () => {
  it("prints each key, its value and where it came from", () => {
    const app = makeApp(
      "cmd-text",
      'import { defineConfig } from "@fast/core/config";\n\nexport default defineConfig({ title: "My App", publicDir: "public" });\n',
    );
    const result = runCli(["config"], app);
    expect(result.code, result.output).toBe(0);
    const lines = result.stdout.trim().split("\n");
    expect(lines).toContainEqual(expect.stringMatching(/^title +"My App" +fast\.config\.ts$/));
    expect(lines).toContainEqual(expect.stringMatching(/^lang +"en" +default$/));
    expect(lines).toContainEqual(
      expect.stringMatching(/^viewport +"width=device-width, initial-scale=1" +default$/),
    );
    expect(lines).toContainEqual(
      expect.stringMatching(/^titleTemplate +none, titles are not wrapped +default$/),
    );
  }, 60_000);

  it("--json prints the resolved object", () => {
    const app = makeApp(
      "cmd-json",
      'export default { lang: "fr", dev: { fastUpdateNotice: false } };\n',
    );
    const result = runCli(["config", "--json"], app);
    expect(result.code, result.output).toBe(0);
    const resolved = JSON.parse(result.stdout) as Record<string, unknown>;
    expect(resolved.lang).toBe("fr");
    expect(resolved.viewport).toBe("width=device-width, initial-scale=1");
    expect(resolved.title).toBe("Fast App");
    expect(resolved.titleTemplate).toBeUndefined();
    expect(resolved.dev).toEqual({ warnSharedState: true, fastUpdateNotice: false });
    expect(resolved.publicMaxMemoryBytes).toEqual({ file: 262144, total: 33554432 });
  }, 60_000);

  it("works with no fast.config.ts", () => {
    const app = makeApp("cmd-none", null);
    const result = runCli(["config", "--json"], app);
    expect(result.code, result.output).toBe(0);
    expect((JSON.parse(result.stdout) as Record<string, unknown>).routesDir).toBe("routes");
  }, 60_000);

  it("exits 1 with the validator's message for an invalid file", () => {
    const app = makeApp("cmd-invalid", 'export default { publicdir: "x" };\n');
    const result = runCli(["config"], app);
    expect(result.code).toBe(1);
    expect(result.output).toContain(
      'fast.config.ts: unknown key "publicdir". Did you mean "publicDir"?',
    );
    expect(runCli(["config", "--json"], app).code).toBe(1);
  }, 60_000);

  it("exits 1 for a file that throws", () => {
    const app = makeApp("cmd-throws", 'throw new Error("config exploded");\nexport default {};\n');
    const result = runCli(["config"], app);
    expect(result.code).toBe(1);
    expect(result.output).toContain("config exploded");
  }, 60_000);
});
