// PRD-151: what Studio's Flows panel and `fast flows` both read and do. One
// implementation, so the panel and the terminal never disagree about a run.
//
// Type-only imports from the engine: this module is loaded by Studio in every dev
// server, and an app without flows must not load the engine.

import type { AnyFlow, FlowGraph, FlowStore } from "../../core/src/flow";

export interface FlowOverview {
  readonly name: string;
  /** Null when the store has runs of a flow this process has no definition for. */
  readonly graph: FlowGraph | null;
  /** Live runs per state, summed over versions. */
  readonly counts: Readonly<Record<string, number>>;
  readonly live: number;
}

/**
 * Every defined flow, plus any flow the store has live runs of, with the number of
 * live runs in each state. `describe` is the engine's describeFlow, passed in so this
 * module stays free of runtime engine imports.
 */
export function flowsOverview(
  store: FlowStore,
  definitions: readonly AnyFlow[],
  describe: (flow: AnyFlow) => FlowGraph,
): FlowOverview[] {
  const counts = new Map<string, Record<string, number>>();
  for (const group of store.liveRunGroups()) {
    const byState = counts.get(group.flow) ?? {};
    byState[group.state] = (byState[group.state] ?? 0) + group.count;
    counts.set(group.flow, byState);
  }
  const names = new Set([...definitions.map((flow) => flow.name), ...counts.keys()]);
  return [...names].sort().map((name) => {
    const definition = definitions.find((flow) => Object.is(flow.name, name));
    const byState = counts.get(name) ?? {};
    return {
      name,
      graph: definition === undefined ? null : describe(definition),
      counts: byState,
      live: Object.values(byState).reduce((sum, count) => sum + count, 0),
    };
  });
}
