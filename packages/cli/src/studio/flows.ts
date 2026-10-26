// Studio's Flows panel (PRD-151): the data behind it. Built by the dev server once
// the flow runtime is up, so an app without flows never gets one.

import type { AnyFlow, FlowEngine } from "../../../core/src/flow";
import { type FlowOverview, flowsOverview } from "../flow-ops";

export interface StudioFlowsOptions {
  /** The engine whose commits wake the dev server's runner; null before it starts. */
  readonly engine: () => FlowEngine | null;
  /** The flows the app defines now; `fast dev` re-imports them on edit. */
  readonly flows: () => AnyFlow[];
}

export interface StudioFlowsProvider {
  /** False hides the panel: the app has no flows. */
  available(): boolean;
  overview(): Promise<{ readonly flows: FlowOverview[] }>;
}

export function createStudioFlows(options: StudioFlowsOptions): StudioFlowsProvider {
  function engine(): FlowEngine {
    const current = options.engine();
    if (current === null) throw new Error("the flow runner is not running");
    return current;
  }

  return {
    available: () => options.engine() !== null && options.flows().length > 0,
    async overview() {
      const { describeFlow } = await import("../../../core/src/flow/describe");
      const store = await engine().store();
      return { flows: flowsOverview(store, options.flows(), describeFlow) };
    },
  };
}
