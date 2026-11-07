import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

// PRD-88 review 1: `fast types` writes what tsc needs (.fast/routes.d.ts, ./$types) without a
// dev server or a build, so a fresh app type-checks.

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");

let dir = "";

function write(rel: string, body: string): void {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
}

function run(): { exitCode: number; output: string } {
  const result = Bun.spawnSync(["bun", CLI, "types"], { cwd: dir });
  return {
    exitCode: result.exitCode,
    output: `${result.stdout.toString()}${result.stderr.toString()}`,
  };
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-types-")));
  mkdirSync(join(dir, "node_modules", "@fast"), { recursive: true });
  for (const pkg of ["core", "compiler"]) {
    symlinkSync(join(REPO, "packages", pkg), join(dir, "node_modules", "@fast", pkg));
  }
  write("package.json", JSON.stringify({ name: "types-app", type: "module" }));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("fast types: route types without a dev server", () => {
  it("writes .fast/routes.d.ts and ./$types, then exits", () => {
    write(
      "routes/users/[id].tsx",
      "export default function User() { return null; }\nexport function GET() { return 1; }\n",
    );
    const result = run();
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain("1 route");
    expect(readFileSync(join(dir, ".fast", "routes.d.ts"), "utf8")).toContain('"/users/[id]"');
    expect(existsSync(join(dir, ".fast", "types", "routes", "users", "$types.d.ts"))).toBe(true);
  }, 30_000);

  it("fails naming the file when the routes do not scan", () => {
    write("routes/old.tsx", 'export const path = "/u/:id";\nexport default function P() {}\n');
    const result = run();
    expect(result.exitCode).toBe(1);
    expect(result.output).toContain("old.tsx");
    expect(result.output).toContain('"/u/[id]"');
  }, 30_000);
});
