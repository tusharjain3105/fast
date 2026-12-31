// PRD-61 task 1: the packed packages run outside the monorepo.
//
// Every other CLI test runs from inside the repo, where a lookup that assumes
// packages/core sits beside the app happens to succeed. This installs the real
// tarballs into a directory under the OS temp dir, so nothing of the repo layout
// is reachable, and builds an app there.

import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { envSource } from "../../create-fast/env-files";

const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
const PACKAGES = ["core", "cli", "compiler", "cache"] as const;

async function run(cmd: string[], cwd: string): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn(cmd, { cwd, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, output: `${out}${err}` };
}

function tarballName(pkg: string): string {
  const { version } = JSON.parse(
    readFileSync(join(REPO_ROOT, "packages", pkg, "package.json"), "utf8"),
  ) as { version: string };
  return `fast-${pkg}-${version}.tgz`;
}

describe("portable install: tarballs outside the monorepo", () => {
  let root: string;
  let releaseDir: string;
  let appDir: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "fast-portable-"));
    releaseDir = join(root, "release");
    appDir = join(root, "app");

    for (const pkg of PACKAGES) {
      const packed = await run(
        ["bun", "pm", "pack", "--destination", releaseDir],
        join(REPO_ROOT, "packages", pkg),
      );
      expect(packed.code).toBe(0);
    }

    // base plus db: the db overlay imports @fast/core/server, whose types have
    // to resolve without anything the monorepo root happens to provide.
    for (const overlay of ["base", "db"]) {
      cpSync(join(REPO_ROOT, "packages", "create-fast", "templates", overlay), appDir, {
        recursive: true,
      });
    }
    // create-fast writes env.ts in code, not from a template folder (PRD-129).
    writeFileSync(join(appDir, "env.ts"), envSource({ useDb: true, useAuth: false }));
    const layout = join(appDir, "routes", "_layout.tsx");
    writeFileSync(layout, readFileSync(layout, "utf8").replace(/^ *\{\/\* fast:nav \*\/\}\n/m, ""));
    const manifest = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    // Third-party dependencies (zod, for the db overlay's schemas) install from the registry.
    manifest.dependencies = {
      ...Object.fromEntries(
        Object.entries(manifest.dependencies).filter(([name]) => !name.startsWith("@fast/")),
      ),
      ...Object.fromEntries(
        PACKAGES.map((pkg) => [`@fast/${pkg}`, `file:${join(releaseDir, tarballName(pkg))}`]),
      ),
    };
    for (const name of Object.keys(manifest.devDependencies)) {
      if (name.startsWith("@fast/")) delete manifest.devDependencies[name];
    }
    // @fast/cli depends on its exact @fast/core version (PRD-159); as create-fast does for a
    // local release, overrides keep that dependency on the tarball, not the registry.
    const withOverrides = {
      ...manifest,
      overrides: Object.fromEntries(
        PACKAGES.map((pkg) => [`@fast/${pkg}`, `file:${join(releaseDir, tarballName(pkg))}`]),
      ),
    };
    writeFileSync(join(appDir, "package.json"), JSON.stringify(withOverrides, null, 2));

    const installed = await run(["bun", "install"], appDir);
    expect(installed.code).toBe(0);
  }, 120_000);

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("leaves tests out of the tarballs", async () => {
    for (const pkg of PACKAGES) {
      const listing = await run(["tar", "-tzf", join(releaseDir, tarballName(pkg))], root);
      expect(listing.output).not.toContain("package/tests/");
    }
  });

  it("type-checks with only its own dependencies installed", async () => {
    const checked = await run(["bun", "x", "tsc", "--noEmit", "-p", "."], appDir);
    const errors = checked.output.split("\n").filter((line) => line.includes("error TS"));
    expect(errors).toEqual([]);
  }, 120_000);

  it("builds an app whose @fast packages come from node_modules", async () => {
    const built = await run(["bun", join("node_modules", ".bin", "fast"), "build"], appDir);
    expect(built.output).not.toContain("ENOENT");
    expect(built.code).toBe(0);
    expect(existsSync(join(appDir, ".fast", "dist", "manifest.json"))).toBe(true);
  }, 120_000);

  // PRD-159: the server bundle loads Fast from node_modules, so a production install (no
  // devDependencies) must still carry @fast/cli beside @fast/core.
  it("the built server bundle starts after a production install", async () => {
    rmSync(join(appDir, "node_modules"), { recursive: true, force: true });
    const installed = await run(["bun", "install", "--production"], appDir);
    expect(installed.code, installed.output).toBe(0);
    expect(existsSync(join(appDir, "node_modules", "typescript"))).toBe(false);
    expect(existsSync(join(appDir, "node_modules", "@fast", "cli"))).toBe(true);
    // One @fast/core: the CLI's exact-version dependency is the app's own, not a nested copy.
    expect(existsSync(join(appDir, "node_modules", "@fast", "cli", "node_modules", "@fast"))).toBe(
      false,
    );

    const proc = Bun.spawn(["bun", join(appDir, ".fast", "dist", "server", "index.js")], {
      cwd: appDir,
      env: { ...process.env, PORT: "0", NODE_ENV: "production" },
      stdout: "pipe",
      stderr: "pipe",
    });
    let out = "";
    const decoder = new TextDecoder();
    const reading = Promise.all(
      [proc.stdout, proc.stderr].map(async (stream) => {
        for await (const chunk of stream) out += decoder.decode(chunk);
      }),
    );
    try {
      const deadline = Date.now() + 30_000;
      let origin: string | undefined;
      while (origin === undefined && Date.now() < deadline && proc.exitCode === null) {
        origin = /Server active at (http:\/\/localhost:\d+)/.exec(out)?.[1];
        if (origin === undefined) await Bun.sleep(50);
      }
      expect(origin, out.slice(-2000)).toBeDefined();
      const res = await fetch(`${origin}/about`);
      expect(res.status, out.slice(-2000)).toBe(200);
    } finally {
      proc.kill();
      await proc.exited;
      await reading;
    }
  }, 180_000);
});
