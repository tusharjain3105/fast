import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createLoadGuard } from "../../../harness/src/load";
import type { LoadGuard } from "../../../harness/src/load";
import type { RunConditions, Scenario, Suite, SuiteContext } from "../../../harness/src/runner";
import type { Versioned } from "../../../harness/src/schema";
import { importResults } from "./import";
import {
  ensureCheckout,
  ensureCompetitorBuilt,
  ensureTooling,
  frameworksFor,
  JFB_COMMIT,
  JFB_FRAMEWORKS,
  clearDriverResults,
  driverPaths,
  prepareFastEntry,
  runDriverFor,
  startJfbServer,
} from "./jfb";

const benchRoot = join(import.meta.dir, "..", "..", "..");
const repoRoot = join(benchRoot, "..");

export const JFB_DIR = join(benchRoot, "vendor", "js-framework-benchmark");

export interface ClientSuiteOptions {
  /** jfb's --count: fewer samples per benchmark. Recorded as quick mode. */
  count?: number;
}

function coreVersion(): string {
  const manifest = join(repoRoot, "packages", "core", "package.json");
  return (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version;
}

// A variable specifier keeps tsc from resolving Playwright through the harness
// registry; it is a root devDependency, resolved from the repository root.
const PLAYWRIGHT = "@playwright/test";

/** The repository's Playwright Chromium: its path for the driver, its version for the results. */
async function repoChromium(): Promise<{ path: string; browser: Versioned }> {
  const resolved = Bun.resolveSync(PLAYWRIGHT, repoRoot);
  const { chromium } = (await import(resolved)) as { chromium: { executablePath: () => string } };
  const path = chromium.executablePath();
  const version = Bun.spawnSync([path, "--version"]).stdout.toString().trim();
  const number = /(\d+\.\d+\.\d+\.\d+)/.exec(version)?.[1];
  if (number === undefined) {
    throw new Error(
      `client: Playwright's Chromium at ${path} did not report a version (${version})`,
    );
  }
  return { path, browser: { name: "chromium", version: number } };
}

/** One driver run per framework, in turn, each between two load readings. */
export async function runEachGuarded(
  frameworks: string[],
  guard: LoadGuard,
  runOne: (name: string) => Promise<string[]>,
): Promise<string[]> {
  const failures: string[] = [];
  for (const name of frameworks) {
    failures.push(...(await guard.around(`${name} js-framework-benchmark`, () => runOne(name))));
  }
  return failures;
}

export function createClientSuite(options: ClientSuiteOptions = {}): Suite {
  let environment: Record<string, string> = {};
  let guard: LoadGuard | null = null;
  return {
    name: "client",
    scenarios: async (context: SuiteContext): Promise<Scenario[]> => {
      const frameworks = frameworksFor(context.only);
      if (frameworks.length === 0) return [];
      const { log } = context;
      ensureCheckout(JFB_DIR, log);
      ensureTooling(JFB_DIR, log);
      const { path, browser } = await repoChromium();
      for (const name of frameworks) {
        if (name === "fast") await prepareFastEntry(JFB_DIR, repoRoot, coreVersion());
        else ensureCompetitorBuilt(JFB_DIR, JFB_FRAMEWORKS[name] ?? name, log);
      }
      log(
        `  running js-framework-benchmark per framework (${frameworks.join(", ")}) in Chromium ${browser.version}, headless; this takes a while`,
      );
      const activeGuard = createLoadGuard({ log });
      guard = activeGuard;
      log(`  ${activeGuard.describe()}`);
      clearDriverResults(JFB_DIR);
      const server = await startJfbServer(JFB_DIR);
      let failures: string[];
      try {
        failures = await runEachGuarded(frameworks, activeGuard, async (name) => {
          const run = await runDriverFor(
            JFB_DIR,
            server.port,
            JFB_FRAMEWORKS[name] ?? name,
            path,
            options.count ?? null,
          );
          log(`  ${name}: driver log ${run.logPath}`);
          return run.failures;
        });
      } finally {
        await server.stop();
      }
      for (const failure of failures) log(`  jfb: ${failure}`);
      const { resultsDir } = driverPaths(JFB_DIR);
      const imported = importResults(resultsDir, { frameworks, browser });
      for (const name of imported.missing) {
        log(`  ${name}: no results, excluded from this run (see the driver log)`);
      }
      const node = Bun.spawnSync(["node", "--version"]).stdout.toString().trim();
      environment = {
        "js-framework-benchmark": JFB_COMMIT,
        "jfb-runner": "playwright, headless",
        chromium: browser.version,
        node,
      };
      return imported.scenarios;
    },
    conditions: (): Partial<RunConditions> => ({
      mode: options.count === undefined ? "standard" : "quick",
      environment,
      ...(guard === null
        ? {}
        : {
            load: { threshold: guard.threshold, records: guard.records() },
            invalid: guard.violations(),
          }),
    }),
  };
}

function countFromEnv(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`FAST_BENCH_CLIENT_COUNT must be a positive integer, got "${value}"`);
  }
  return count;
}

export const clientSuite: Suite = createClientSuite({
  count: countFromEnv(process.env.FAST_BENCH_CLIENT_COUNT),
});
