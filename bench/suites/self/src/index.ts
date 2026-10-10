import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Scenario, Suite } from "../../../harness/src/runner";
import { bundleScenario } from "./bundle";
import { coldStartScenario } from "./cold-start";
import type { Core } from "./core";
import { ensureDom } from "./dom";
import { hydrateScenario } from "./hydrate";
import { createPlan } from "./plan";
import { ssrScenario } from "./ssr";
import { updateScenario } from "./update";

const repoRoot = join(import.meta.dir, "..", "..", "..", "..");

export const BINDING_COUNTS = [100, 1000, 10000];
export const TREE_SIZES = [100, 1000];
export const SSR_ROWS = [10, 100, 1000];

export interface SelfSuiteOptions {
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
  const module = (await import(corePath === undefined ? "./core" : resolve(corePath))) as {
    core?: Core;
  };
  if (module.core === undefined) throw new Error(`${corePath} does not export core`);
  return module.core;
}

export function createSelfSuite(options: SelfSuiteOptions = {}): Suite {
  return {
    name: "self",
    scenarios: async (): Promise<Scenario[]> => {
      await ensureDom();
      const core = await loadCore(options.corePath);
      const quick = options.quick ?? false;
      const plan = createPlan({ name: "fast", version: coreVersion() }, quick);
      // Quick mode drops the largest size: the 10000-binding tree dominates a test run.
      const bindings = quick ? BINDING_COUNTS.slice(0, 2) : BINDING_COUNTS;
      return [
        ...bindings.map((count) => updateScenario(core, count, plan)),
        ...TREE_SIZES.map((rows) => hydrateScenario(core, rows, plan)),
        coldStartScenario(plan, repoRoot),
        bundleScenario(plan),
        ...SSR_ROWS.map((rows) => ssrScenario(core, rows, plan)),
      ];
    },
  };
}

export const selfSuite: Suite = createSelfSuite({
  quick: process.env.FAST_BENCH_SELF_QUICK === "1",
  corePath: process.env.FAST_BENCH_SELF_CORE,
});
