import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..", "..");
const CORE_SRC = join(REPO, "packages", "core", "src");

/** A scratch project at the repo root, so @types/bun resolves from the root node_modules. */
export function fixtureDir(name: string): string {
  return join(REPO, `temp-${name}`);
}

export function writeFixture(dir: string, files: Record<string, string>): void {
  rmSync(dir, { recursive: true, force: true });
  for (const [rel, body] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  const tsconfig = {
    compilerOptions: {
      target: "ESNext",
      module: "ESNext",
      moduleResolution: "bundler",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      jsx: "react-jsx",
      jsxImportSource: "@fast/core",
      types: ["bun"],
      rootDirs: [".", ".fast/types"],
      paths: {
        "@fast/core": [join(CORE_SRC, "index.ts")],
        "@fast/core/*": [join(CORE_SRC, "*")],
      },
    },
    include: ["routes/**/*", "client/**/*", ".fast/routes.d.ts", ".fast/icons.d.ts"],
  };
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify(tsconfig, null, 2));
}

export function typecheck(dir: string): { exitCode: number; output: string } {
  const result = Bun.spawnSync(
    [join(REPO, "node_modules", ".bin", "tsc"), "-p", join(dir, "tsconfig.json")],
    {
      cwd: dir,
    },
  );
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}
