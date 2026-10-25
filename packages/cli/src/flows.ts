// PRD-149 FR4: `fast dev` and `fast start` import flows/**/*.flow.ts and run the flow
// runner, only when the app has at least one flow file. `flows: false` in fast.config.ts
// turns both off. The engine is imported here, never from the request path, so an app
// without flows loads none of it.

import { readdirSync } from "node:fs";
import { join } from "node:path";

import type { FlowRunner } from "../../core/src/flow";

const FLOWS_DIR = "flows";
const FLOW_FILE = /\.flow\.(ts|tsx|js|jsx)$/;
const SKIP = new Set(["node_modules", ".git", ".fast", "dist"]);

/** False only when fast.config.ts sets `flows: false`. */
export function flowsEnabled(config: Record<string, unknown> | undefined): boolean {
  return !Object.is(config?.flows, false);
}

/** Every `*.flow.ts` under the app's `flows/` folder, at any depth, sorted. */
export function findFlowFiles(projectPath: string): string[] {
  const found: string[] = [];
  function walk(dir: string): void {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // No flows/ folder is the common case: an app without flows.
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(full);
        continue;
      }
      if (FLOW_FILE.test(entry.name)) found.push(full);
    }
  }
  walk(join(projectPath, FLOWS_DIR));
  return found.sort();
}

export interface FlowsRuntime {
  readonly files: readonly string[];
  /** The names of the flows the files defined. */
  readonly flows: readonly string[];
  readonly runner: FlowRunner;
  /** Stops the runner and releases its leases. */
  stop(): Promise<void>;
}

export interface StartFlowsOptions {
  readonly projectPath: string;
  readonly config: Record<string, unknown> | undefined;
  /** A flow file that failed to import; the others still load. */
  readonly onImportError?: (file: string, error: unknown) => void;
}

/**
 * Imports the app's flow files and starts the runner on the app's flow store. Null, with
 * nothing imported and no database opened, when flows are off or the app has none.
 */
export async function startFlows(options: StartFlowsOptions): Promise<FlowsRuntime | null> {
  if (!flowsEnabled(options.config)) return null;
  const files = findFlowFiles(options.projectPath);
  if (files.length === 0) return null;

  const core = await import("../../core/src/flow");
  for (const file of files) {
    try {
      await import(file);
    } catch (error) {
      options.onImportError?.(file, error);
    }
  }
  const runner = core.createFlowRunner({
    store: async () => (await core.resolveFlowStore({ root: options.projectPath })).store,
  });
  // flow.start() and send() in routes now commit through the engine that wakes the runner.
  core._setFlowEngine(runner.engine);
  await runner.start();
  return {
    files,
    flows: core.listFlows().map((flow) => flow.name),
    runner,
    async stop() {
      await runner.stop();
      core._setFlowEngine(null);
      (await runner.engine.store()).close();
    },
  };
}
