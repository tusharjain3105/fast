// Studio's Flows panel (PRD-151): the data behind it. Built by the dev server once
// the flow runtime is up, so an app without flows never gets one.

import type { AnyFlow, FlowEngine } from "../../../core/src/flow";
import {
  type ActionContext,
  type ActionResult,
  advanceRun,
  cancelRun,
  type FlowOverview,
  flowsOverview,
  retryRunEffect,
  type RunSummary,
  type RunTimeline,
  runTimeline,
  searchRuns,
  sendRunEvent,
} from "../flow-ops";

export interface StudioFlowsOptions {
  /** The engine whose commits wake the dev server's runner; null before it starts. */
  readonly engine: () => FlowEngine | null;
  /** The flows the app defines now; `fast dev` re-imports them on edit. */
  readonly flows: () => AnyFlow[];
}

export interface StudioRunQuery {
  readonly q?: string;
  readonly flow?: string;
  readonly state?: string;
}

export interface StudioFlowsProvider {
  /** False hides the panel: the app has no flows. */
  available(): boolean;
  overview(): Promise<{ readonly flows: FlowOverview[] }>;
  search(query: StudioRunQuery): Promise<RunSummary[]>;
  run(id: string): Promise<RunTimeline | null>;
  cancel(id: string): Promise<ActionResult>;
  retry(id: string, effect: string): Promise<ActionResult>;
  send(id: string, event: string, input: unknown): Promise<ActionResult>;
  /** Studio runs only under `fast dev`, so advancing a run's clock is always allowed here. */
  advance(id: string, by: string): Promise<ActionResult>;
}

const SEARCH_LIMIT = 100;

export function createStudioFlows(options: StudioFlowsOptions): StudioFlowsProvider {
  function engine(): FlowEngine {
    const current = options.engine();
    if (current === null) throw new Error("the flow runner is not running");
    return current;
  }

  function lookup(name: string): AnyFlow | null {
    return options.flows().find((flow) => Object.is(flow.name, name)) ?? null;
  }

  function context(): ActionContext {
    return { engine: engine(), lookup, actor: "studio" };
  }

  return {
    available: () => options.engine() !== null && options.flows().length > 0,
    async overview() {
      const { describeFlow } = await import("../../../core/src/flow/describe");
      const store = await engine().store();
      return { flows: flowsOverview(store, options.flows(), describeFlow) };
    },
    async search(query) {
      const store = await engine().store();
      const text = query.q?.trim();
      return searchRuns(
        store,
        {
          flow: query.flow || undefined,
          state: query.state || undefined,
          text: text === "" ? undefined : text,
          limit: SEARCH_LIMIT,
        },
        lookup,
      );
    },
    async run(id) {
      const store = await engine().store();
      const run = store.getRun(id);
      return runTimeline(store, id, run === null ? null : lookup(run.flow));
    },
    cancel: (id) => cancelRun(context(), id),
    retry: (id, effect) => retryRunEffect(context(), id, effect),
    send: (id, event, input) => sendRunEvent(context(), id, event, input),
    advance: (id, by) => advanceRun(context(), id, by),
  };
}
