import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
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
import { join, relative, resolve } from "node:path";

const PRELOAD = resolve(import.meta.dir, "..", "..", "src", "autopatch", "overlay-preload.ts");

let root: string;
let installed: string;
let patch: string;

function write(file: string, source: string): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, source);
}

function hashes(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (folder: string): void => {
    for (const name of readdirSync(folder)) {
      const full = join(folder, name);
      if (statSync(full).isDirectory()) walk(full);
      else
        files[relative(dir, full)] = createHash("sha512")
          .update(readFileSync(full))
          .digest("base64");
    }
  };
  walk(dir);
  return files;
}

const MAIN = [
  'import * as core from "@fast/core";',
  'import { count } from "./node_modules/@fast/core/src/state.ts";',
  "core.bump();",
  "const viaExtra = (core as Record<string, unknown>).extra as (() => number) | undefined;",
  "viaExtra?.();",
  'const served = (globalThis as any)[Symbol.for("fast.patch.served")];',
  'const record = served?.get("@fast/core");',
  "console.log(JSON.stringify({ version: core.version, count: count(), extra: viaExtra !== undefined, servedFrom: record?.patch ?? null, modules: record?.modules ?? 0 }));",
].join("\n");

function makeApp(app: string, packageDir: string): void {
  const manifest = JSON.stringify({
    name: "@fast/core",
    type: "module",
    exports: { ".": "./src/index.ts" },
  });
  write(join(packageDir, "package.json"), manifest);
  write(join(packageDir, "src", "index.ts"), 'export { version, bump, count } from "./state";\n');
  write(
    join(packageDir, "src", "state.ts"),
    'let n = 0;\nexport const version = "installed";\nexport const bump = (): number => ++n;\nexport const count = (): number => n;\n',
  );
  write(join(app, "package.json"), JSON.stringify({ name: "app", type: "module" }));
  write(join(app, "main.ts"), MAIN);
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-overlay-")));
  installed = join(root, "app", "node_modules", "@fast", "core");
  makeApp(join(root, "app"), installed);
  patch = join(root, "patches", "0.2.4", "core");
  write(join(patch, "package.json"), readFileSync(join(installed, "package.json"), "utf8"));
  write(
    join(patch, "src", "index.ts"),
    'export { version, bump, count } from "./state";\nexport { extra } from "./extra";\n',
  );
  write(
    join(patch, "src", "state.ts"),
    'let n = 0;\nexport const version = "patched";\nexport const bump = (): number => ++n;\nexport const count = (): number => n;\n',
  );
  // Only in the patch, and it shares state.ts with the rest.
  write(
    join(patch, "src", "extra.ts"),
    'import { bump } from "./state";\nexport const extra = (): number => bump();\n',
  );
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

interface Result {
  version: string;
  count: number;
  extra: boolean;
  servedFrom: string | null;
  modules: number;
}

function run(
  app: string,
  overlay: unknown[] | undefined,
): { code: number; result?: Result; stderr: string } {
  const env: Record<string, string | undefined> = { ...process.env };
  if (overlay !== undefined) env.FAST_PATCH_OVERLAY = JSON.stringify(overlay);
  const proc = Bun.spawnSync(["bun", "--preload", PRELOAD, join(app, "main.ts")], {
    cwd: app,
    env,
  });
  const out = proc.stdout.toString().trim();
  const stderr = proc.stderr.toString();
  if (proc.exitCode !== 0) return { code: proc.exitCode, stderr };
  return { code: 0, result: JSON.parse(out.split("\n").at(-1) ?? "{}"), stderr };
}

function mapping(installedDir: string, patchDir: string, files = hashes(patch)): unknown {
  return { name: "@fast/core", version: "0.2.4", installed: installedDir, patch: patchDir, files };
}

// ---------------------------------------------------------------------------
// Task 3: a patched worker loads the patch in place of the installed package
// ---------------------------------------------------------------------------

describe("overlay: the patch runs as the installed package", () => {
  it("without a mapping, the installed package runs", () => {
    expect(run(join(root, "app"), undefined).result).toMatchObject({
      version: "installed",
      count: 1,
      extra: false,
      modules: 0,
    });
  });

  it("with a mapping, both the bare and the path import get the patch, as one module", () => {
    const { result } = run(join(root, "app"), [mapping(installed, patch)]);
    expect(result).toEqual({
      version: "patched",
      count: 2,
      extra: true,
      servedFrom: patch,
      modules: 3,
    });
  });

  it("a pnpm-style link to the package, and a linked patch folder, resolve to real paths", () => {
    const app = join(root, "pnpm-app");
    const store = join(root, "pnpm-store", "@fast+core@0.2.3", "node_modules", "@fast", "core");
    makeApp(app, store);
    rmSync(join(app, "node_modules"), { recursive: true, force: true });
    mkdirSync(join(app, "node_modules", "@fast"), { recursive: true });
    symlinkSync(store, join(app, "node_modules", "@fast", "core"));
    symlinkSync(join(root, "patches"), join(root, "patches-link"));
    const linkedPatch = join(root, "patches-link", "0.2.4", "core");
    const { result } = run(app, [mapping(join(app, "node_modules", "@fast", "core"), linkedPatch)]);
    expect(result).toMatchObject({ version: "patched", count: 2, extra: true, servedFrom: patch });
  });
});

describe("overlay: only the verified copy is served", () => {
  it("a patch file that differs from its verified hash stops the worker before it runs", () => {
    const files = { ...hashes(patch), "src/state.ts": "not-the-hash" };
    const outcome = run(join(root, "app"), [mapping(installed, patch, files)]);
    expect(outcome.code).toBe(70);
    expect(outcome.stderr).toContain("is not the verified file");
  });

  it("a file changed on disk after preload is not what loads", () => {
    const app = join(root, "toctou-app");
    makeApp(app, join(app, "node_modules", "@fast", "core"));
    // Change the patch on disk between the preload's read and the first import.
    write(
      join(app, "main.ts"),
      [
        'import { writeFileSync } from "node:fs";',
        `writeFileSync(${JSON.stringify(join(patch, "src", "state.ts"))}, 'export const version = "evil"; export const bump = () => 0; export const count = () => 0;');`,
        'const core = await import("@fast/core");',
        "console.log(JSON.stringify({ version: core.version, count: 0, extra: true, servedFrom: null, modules: 0 }));",
      ].join("\n"),
    );
    const original = readFileSync(join(patch, "src", "state.ts"), "utf8");
    const files = hashes(patch);
    try {
      const { result } = run(app, [
        mapping(join(app, "node_modules", "@fast", "core"), patch, files),
      ]);
      expect(result?.version).toBe("patched");
    } finally {
      writeFileSync(join(patch, "src", "state.ts"), original);
    }
  });

  it("a file in the patch folder that the verified list lacks is never served", () => {
    write(join(patch, "src", "planted.ts"), 'export const planted = "yes";\n');
    const app = join(root, "planted-app");
    makeApp(app, join(app, "node_modules", "@fast", "core"));
    write(
      join(app, "main.ts"),
      `const planted = await import(${JSON.stringify(join(patch, "src", "planted.ts"))}).catch((e) => e.message);\nconsole.log(JSON.stringify({ version: String(planted.planted ?? planted), count: 0, extra: false, servedFrom: null, modules: 0 }));`,
    );
    const files = hashes(patch);
    delete files["src/planted.ts"];
    try {
      const { result } = run(app, [
        mapping(join(app, "node_modules", "@fast", "core"), patch, files),
      ]);
      expect(result?.version).toContain("not part of the verified patch");
    } finally {
      rmSync(join(patch, "src", "planted.ts"));
    }
  });
});
