import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

import { buildFastEntry, ENTRY_SOURCE } from "./build-entry";

export const JFB_REPO = "https://github.com/krausest/js-framework-benchmark.git";
/** master on 2026-10-04. Bumping it changes every competitor's version: rerun all of them. */
export const JFB_COMMIT = "bf894b681fb56433ccb6efb4a3c93e35eda2b20d";

/** Harness framework name to its keyed directory in js-framework-benchmark. */
export const JFB_FRAMEWORKS: Record<string, string> = {
  fast: "fast",
  solid: "solid",
  svelte: "svelte",
  react: "react-hooks",
  vue: "vue",
};

// npm 11 skips install scripts unless allowed; these keep the downloads off as well.
// The browser is the repository's Playwright Chromium, passed to the driver by path.
const NO_DOWNLOADS = {
  PUPPETEER_SKIP_DOWNLOAD: "1",
  PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1",
  CHROMEDRIVER_SKIP_DOWNLOAD: "true",
};

/** Marks a competitor built at the pinned commit, so later runs reuse its dist/. */
const BUILT_MARKER = ".fast-bench-built";

export function frameworksFor(only: string[]): string[] {
  const all = Object.keys(JFB_FRAMEWORKS);
  return only.length === 0 ? all : all.filter((name) => only.includes(name));
}

function withoutGitEnv(): Record<string, string | undefined> {
  // Under a git hook GIT_DIR would point at this repository, not the vendored one.
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
}

function git(cwd: string, ...args: string[]): { ok: boolean; out: string } {
  const proc = Bun.spawnSync(["git", ...args], { cwd, env: withoutGitEnv() });
  return {
    ok: proc.exitCode === 0,
    out: (proc.exitCode === 0 ? proc.stdout : proc.stderr).toString().trim(),
  };
}

/** HEAD of the vendored checkout, or null when there is none. */
export function checkoutCommit(dir: string): string | null {
  if (!existsSync(join(dir, ".git"))) return null;
  const head = git(dir, "rev-parse", "HEAD");
  return head.ok ? head.out : null;
}

function run(command: string[], cwd: string, what: string, env: Record<string, string> = {}): void {
  const proc = Bun.spawnSync(command, {
    cwd,
    env: { ...process.env, ...NO_DOWNLOADS, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    const output = (proc.stdout.toString() + proc.stderr.toString()).trim().split("\n");
    throw new Error(
      `client: ${what} failed (${command.join(" ")}):\n${output.slice(-30).join("\n")}`,
    );
  }
}

/** A shallow fetch of exactly the pinned commit into bench/vendor/ (gitignored). */
export function ensureCheckout(dir: string, log: (line: string) => void): void {
  const current = checkoutCommit(dir);
  if (current === JFB_COMMIT) return;
  if (current !== null || existsSync(dir)) {
    throw new Error(
      `client: ${dir} is at ${current ?? "an unknown state"}, not the pinned ${JFB_COMMIT}. Delete it and rerun.`,
    );
  }
  log(`  cloning js-framework-benchmark at ${JFB_COMMIT.slice(0, 12)} into ${dir}`);
  mkdirSync(dir, { recursive: true });
  for (const args of [
    ["init", "-q"],
    ["remote", "add", "origin", JFB_REPO],
    ["fetch", "-q", "--depth", "1", "origin", JFB_COMMIT],
    ["checkout", "-q", "FETCH_HEAD"],
  ]) {
    const result = git(dir, ...args);
    if (!result.ok) throw new Error(`client: git ${args.join(" ")} failed: ${result.out}`);
  }
}

/** The jfb web server and the webdriver-ts driver, each from its own lockfile. */
export function ensureTooling(dir: string, log: (line: string) => void): void {
  const server = join(dir, "server");
  const driver = join(dir, "webdriver-ts");
  if (!existsSync(join(server, "node_modules"))) {
    log("  installing the jfb server (npm ci)");
    run(["npm", "ci", "--no-audit", "--no-fund"], server, "jfb server install");
  }
  if (!existsSync(join(driver, "node_modules"))) {
    log("  installing the jfb driver (npm ci)");
    run(["npm", "ci", "--no-audit", "--no-fund"], driver, "jfb driver install");
  }
  if (!existsSync(join(driver, "dist", "benchmarkRunner.js"))) {
    run(["npm", "run", "compile"], driver, "jfb driver compile");
  }
}

/** A competitor entry as jfb ships it: npm ci from its lockfile, then its build-prod. */
export function ensureCompetitorBuilt(
  dir: string,
  directory: string,
  log: (line: string) => void,
): void {
  const entry = join(dir, "frameworks", "keyed", directory);
  const marker = join(entry, BUILT_MARKER);
  if (existsSync(marker) && readFileSync(marker, "utf8") === JFB_COMMIT) return;
  log(`  building keyed/${directory} (npm ci, npm run build-prod)`);
  run(["npm", "ci", "--no-audit", "--no-fund"], entry, `keyed/${directory} install`);
  run(["npm", "run", "build-prod"], entry, `keyed/${directory} build`);
  writeFileSync(marker, JFB_COMMIT);
}

/** Copies the committed entry into the checkout with Fast's version, and bundles it. */
export async function prepareFastEntry(
  dir: string,
  repoRoot: string,
  version: string,
): Promise<void> {
  const target = join(dir, "frameworks", "keyed", JFB_FRAMEWORKS.fast ?? "fast");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const file of ["index.html", "package-lock.json"]) {
    cpSync(join(ENTRY_SOURCE, file), join(target, file));
  }
  const manifest = JSON.parse(readFileSync(join(ENTRY_SOURCE, "package.json"), "utf8")) as {
    "js-framework-benchmark": { frameworkVersion: string };
  };
  manifest["js-framework-benchmark"].frameworkVersion = version;
  writeFileSync(join(target, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await buildFastEntry(repoRoot, join(target, "dist"));
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServer(url: string, server: Bun.Subprocess): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error("client: the jfb server exited before listening");
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    await Bun.sleep(200);
  }
  throw new Error(`client: the jfb server did not answer ${url} within 30s`);
}

export interface JfbServer {
  port: number;
  stop: () => Promise<void>;
}

/** jfb's static server on a free port, shared by every framework's driver run. */
export async function startJfbServer(dir: string): Promise<JfbServer> {
  const port = await freePort();
  const server = Bun.spawn([join(dir, "server", "node_modules", ".bin", "tsx"), "index.ts"], {
    cwd: join(dir, "server"),
    env: { ...process.env, PORT: String(port) },
    stdout: "ignore",
    stderr: "inherit",
  });
  const stop = async (): Promise<void> => {
    server.kill();
    await server.exited;
  };
  try {
    await waitForServer(`http://localhost:${port}/ls`, server);
  } catch (error) {
    await stop();
    throw error;
  }
  return { port, stop };
}

export function driverPaths(dir: string): { resultsDir: string; logDir: string } {
  const driver = join(dir, "webdriver-ts");
  return { resultsDir: join(driver, "results"), logDir: driver };
}

/** Empties webdriver-ts/results, so an import reads only this run's files. */
export function clearDriverResults(dir: string): void {
  const { resultsDir } = driverPaths(dir);
  rmSync(resultsDir, { recursive: true, force: true });
  mkdirSync(resultsDir, { recursive: true });
}

/**
 * jfb's driver for one keyed entry: Playwright runner, headless, the given
 * Chromium, every standard benchmark. Returns the driver's "... failed" lines.
 */
export async function runDriverFor(
  dir: string,
  port: number,
  directory: string,
  chromiumPath: string,
  count: number | null,
): Promise<{ failures: string[]; logPath: string }> {
  const { logDir } = driverPaths(dir);
  const logPath = join(logDir, `fast-bench-${directory}.log`);
  const args = [
    "node",
    "dist/benchmarkRunner.js",
    "--runner",
    "playwright",
    "--headless",
    "--chromeBinary",
    chromiumPath,
    ...(count === null ? [] : ["--count", String(count)]),
    "--framework",
    `keyed/${directory}`,
  ];
  const proc = Bun.spawn(args, {
    cwd: join(dir, "webdriver-ts"),
    env: { ...process.env, PORT: String(port), LANG: "en_US.UTF-8" },
    stdout: Bun.file(logPath),
    stderr: Bun.file(`${logPath}.stderr`),
  });
  await proc.exited;
  const output = readFileSync(logPath, "utf8");
  const failures = [
    ...new Set(output.split("\n").filter((line) => /^Executing .* failed/.test(line))),
  ];
  return { failures, logPath };
}
