import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { linkFixturePackages } from "../../../tests/e2e/link-fixture-packages";

const REPO = resolve(import.meta.dir, "..", "..", "..");
const CLI = join(REPO, "packages", "cli", "src", "index.ts");
const FIXTURE = join(REPO, "tests", "e2e", "fixture-app");
// Where the page's boot script asks for it: /.fast/dist/client-entry.js, served
// from the client output directory.
const ENTRY = join(FIXTURE, ".fast", "dist", "client", ".fast", "dist", "client-entry.js");

// The fixture resolves @fast/* through links the e2e config normally makes.
linkFixturePackages(REPO);

function build(cwd: string): void {
  rmSync(join(FIXTURE, ".fast"), { recursive: true, force: true });
  const result = spawnSync("bun", [CLI, "build", FIXTURE], { cwd, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
}

// ---------------------------------------------------------------------------
// fast build <path> lays out its output the same wherever it is run from
// ---------------------------------------------------------------------------
describe("fast build — output layout", () => {
  it("puts the boot script where the page loads it, run from the app", () => {
    build(FIXTURE);
    expect(existsSync(ENTRY)).toBe(true);
  }, 120_000);

  it("puts it in the same place when run from a directory above the app", () => {
    // Bun roots its output at the entrypoints' common directory relative to the
    // working directory, so a build run from the repo root used to nest every
    // file under tests/e2e/fixture-app/, and a built app served no client code.
    build(REPO);
    expect(existsSync(ENTRY)).toBe(true);
    expect(existsSync(join(FIXTURE, ".fast", "dist", "client", "pages", "page.js"))).toBe(true);
  }, 120_000);
});
