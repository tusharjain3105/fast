import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PRELOAD = resolve(import.meta.dir, "..", "..", "src", "autopatch", "overlay-preload.ts");

let root: string;
let installed: string;
let patch: string;

function write(file: string, source: string): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, source);
}

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "fast-overlay-")));
  installed = join(root, "app", "node_modules", "@fast", "core");
  patch = join(root, "patches", "0.2.4", "core");
  const manifest = JSON.stringify({
    name: "@fast/core",
    type: "module",
    exports: { ".": "./src/index.ts" },
  });
  write(join(installed, "package.json"), manifest);
  write(join(installed, "src", "index.ts"), 'export { version, bump, count } from "./state";\n');
  write(
    join(installed, "src", "state.ts"),
    'let n = 0;\nexport const version = "installed";\nexport const bump = (): number => ++n;\nexport const count = (): number => n;\n',
  );
  write(join(patch, "package.json"), manifest);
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
  // The app imports the package by name; a CLI-like module imports a file inside it by path.
  write(join(root, "app", "package.json"), JSON.stringify({ name: "app", type: "module" }));
  write(
    join(root, "app", "main.ts"),
    [
      'import * as core from "@fast/core";',
      'import { count } from "./node_modules/@fast/core/src/state.ts";',
      "core.bump();",
      "const viaExtra = (core as Record<string, unknown>).extra as (() => number) | undefined;",
      "viaExtra?.();",
      "console.log(JSON.stringify({ version: core.version, count: count(), extra: viaExtra !== undefined }));",
    ].join("\n"),
  );
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function run(overlay: string | undefined): { version: string; count: number; extra: boolean } {
  const env: Record<string, string | undefined> = { ...process.env };
  if (overlay !== undefined) env.FAST_PATCH_OVERLAY = overlay;
  const proc = Bun.spawnSync(["bun", "--preload", PRELOAD, join(root, "app", "main.ts")], {
    cwd: join(root, "app"),
    env,
  });
  const out = proc.stdout.toString().trim();
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  return JSON.parse(out.split("\n").at(-1) ?? "{}");
}

// ---------------------------------------------------------------------------
// Task 3: a patched worker loads the patch in place of the installed package
// ---------------------------------------------------------------------------

describe("overlay: the patch runs as the installed package", () => {
  it("without a mapping, the installed package runs", () => {
    expect(run(undefined)).toEqual({ version: "installed", count: 1, extra: false });
  });

  it("with a mapping, both the bare and the path import get the patch, as one module", () => {
    expect(run(JSON.stringify([{ installed, patch }]))).toEqual({
      version: "patched",
      count: 2,
      extra: true,
    });
  });
});
