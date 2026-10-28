import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { RunConditions, Scenario, Suite } from "../../../harness/src/runner";
import { bundleScenario } from "./bundle";
import { coldStartScenario } from "./cold-start";
import type { Core } from "./core";
import { ensureDom, happyDomVersion } from "./dom";
import { hydrateScenario } from "./hydrate";
import { ssrScenario } from "./ssr";
import { updateScenario } from "./update";

const repoRoot = join(import.meta.dir, "..", "..", "..", "..");

export const BINDING_COUNTS = [100, 1000, 10000];
export const TREE_SIZES = [100, 1000];
export const SSR_ROWS = [10, 100, 1000];

export interface SelfSuiteOptions {
  /** Drops the largest size of each sweep. Sample counts stay, so comparisons stay sound. */
  quick?: boolean;
  /** A module exporting `core: Core`, in place of this repo's packages/core. */
  corePath?: string;
}

function coreVersion(): string {
  const manifest = JSON.parse(
    readFileSync(join(repoRoot, "packages", "core", "package.json"), "utf8"),
  ) as { version: string };
  return manifest.version;
}

async function loadCore(corePath: string | undefined): Promise<Core> {
  if (corePath === undefined) return (await import("./core")).core;
  const path = resolve(corePath);
  let module: { core?: Core };
  try {
    module = (await import(path)) as { core?: Core };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`FAST_BENCH_SELF_CORE=${path}: could not load it (${reason})`);
  }
  if (module.core === undefined) {
    throw new Error(`FAST_BENCH_SELF_CORE=${path}: the module does not export core`);
  }
  return module.core;
}

function withoutLargest(sizes: number[], quick: boolean): number[] {
  return quick ? sizes.slice(0, -1) : sizes;
}

export function createSelfSuite(options: SelfSuiteOptions = {}): Suite {
  const quick = options.quick ?? false;
  let environment: Record<string, string> = {};
  return {
    name: "self",
    scenarios: async (): Promise<Scenario[]> => {
      await ensureDom();
      environment = { "happy-dom": happyDomVersion() };
      const core = await loadCore(options.corePath);
      const framework = { name: "fast", version: coreVersion() };
      return [
        ...withoutLargest(BINDING_COUNTS, quick).map((count) =>
          updateScenario(core, count, framework),
        ),
        ...withoutLargest(TREE_SIZES, quick).map((rows) => hydrateScenario(core, rows, framework)),
        coldStartScenario(framework, repoRoot),
        bundleScenario(framework, repoRoot),
        ...withoutLargest(SSR_ROWS, quick).map((rows) => ssrScenario(core, rows, framework)),
      ];
    },
    conditions: (): RunConditions => ({
      mode: quick ? "quick" : "standard",
      overrides: options.corePath === undefined ? {} : { core: options.corePath },
      environment,
    }),
  };
}

export const selfSuite: Suite = createSelfSuite({
  quick: process.env.FAST_BENCH_SELF_QUICK === "1",
  corePath: process.env.FAST_BENCH_SELF_CORE,
});
