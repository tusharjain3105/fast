import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describeDevCli, resolveDevCli } from "../src/studio/dev-cli";

const STUDIO = { entry: "/opt/studio/cli/src/index.ts", version: "9.9.9" };
const dirs: string[] = [];

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fast-dev-cli-")));
  dirs.push(dir);
  return dir;
}

function write(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

/** An installed @fast/cli under `at`/node_modules, as bun install lays it out. */
function installCli(at: string, pkg: Record<string, unknown>, files: string[] = []): string {
  const dir = join(at, "node_modules", "@fast", "cli");
  write(join(dir, "package.json"), JSON.stringify(pkg));
  for (const file of files) write(join(dir, file), "// cli\n");
  return dir;
}

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// PRD-154 step 4 review: the app's own fast dev, not Studio's
// ---------------------------------------------------------------------------

describe("dev-cli: resolveDevCli", () => {
  it("the app's installed @fast/cli: its fast bin and version", () => {
    const root = tempDir();
    const cli = installCli(
      root,
      { name: "@fast/cli", version: "0.2.3", bin: { fast: "src/index.ts" } },
      ["src/index.ts"],
    );
    expect(resolveDevCli(root, STUDIO)).toEqual({
      source: "app",
      entry: join(cli, "src", "index.ts"),
      version: "0.2.3",
    });
  });

  it("a bin given as a plain string", () => {
    const root = tempDir();
    const cli = installCli(root, { name: "@fast/cli", version: "0.3.0", bin: "bin/fast.ts" }, [
      "bin/fast.ts",
    ]);
    expect(resolveDevCli(root, STUDIO).entry).toBe(join(cli, "bin", "fast.ts"));
  });

  it("a workspace's hoisted install, in a folder above the app", () => {
    const workspace = tempDir();
    const root = join(workspace, "apps", "web");
    mkdirSync(root, { recursive: true });
    const cli = installCli(
      workspace,
      { name: "@fast/cli", version: "0.2.4", bin: { fast: "src/index.ts" } },
      ["src/index.ts"],
    );
    expect(resolveDevCli(root, STUDIO)).toEqual({
      source: "app",
      entry: join(cli, "src", "index.ts"),
      version: "0.2.4",
    });
  });

  it("no @fast/cli installed: Studio's own CLI, said so", () => {
    const root = tempDir();
    const cli = resolveDevCli(root, STUDIO);
    expect(cli).toEqual({ source: "studio", entry: STUDIO.entry, version: "9.9.9" });
    expect(describeDevCli(cli)).toContain("has no @fast/cli installed");
  });

  it("an install without a usable fast bin: Studio's own CLI", () => {
    for (const pkg of [
      { name: "@fast/cli", version: "0.2.3" },
      { name: "@fast/cli", version: "0.2.3", bin: { fast: "src/missing.ts" } },
      { name: "@fast/cli", version: "0.2.3", bin: { fast: "../../../../escape.ts" } },
    ]) {
      const root = tempDir();
      installCli(root, pkg);
      expect(resolveDevCli(root, STUDIO).source).toBe("studio");
    }
    const broken = tempDir();
    write(join(broken, "node_modules", "@fast", "cli", "package.json"), "{ not json");
    expect(resolveDevCli(broken, STUDIO).source).toBe("studio");
  });

  it("describeDevCli names the app's version", () => {
    expect(describeDevCli({ source: "app", entry: "/x", version: "0.2.3" })).toBe(
      "fast dev: the app's own @fast/cli 0.2.3",
    );
  });
});
