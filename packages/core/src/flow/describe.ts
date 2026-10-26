// What a definition can tell about itself without running code (PRD-151 FR1): its
// states, the events each accepts, its timers, and the moves between states that are
// known statically. A handler's to() is decided at run time, so it has no edge.

import type { AnyFlow, CompiledEvent, CompiledTimer, FlowSender } from "./types";

export interface FlowGraphEvent {
  readonly name: string;
  /** `target`: moves to `target`. `handler`: code decides. `ignore`: dropped. */
  readonly kind: "target" | "handler" | "ignore";
  readonly target: string | null;
  readonly from: FlowSender;
}

export interface FlowGraphTimer {
  readonly after: string;
  readonly ms: number;
  readonly target: { readonly state: string } | { readonly effect: string };
}

export interface FlowGraphState {
  readonly name: string;
  readonly title: string;
  readonly initial: boolean;
  readonly final: boolean;
  /** `expired` and `cancelled` when the flow did not declare them. */
  readonly builtIn: boolean;
  readonly events: readonly FlowGraphEvent[];
  readonly timers: readonly FlowGraphTimer[];
}

/** A statically known move. `any` comes from a flow-wide event, accepted in every state. */
export interface FlowGraphEdge {
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly kind: "event" | "timer" | "any";
}

export interface FlowGraph {
  readonly name: string;
  readonly initial: string;
  readonly states: readonly FlowGraphState[];
  /** Flow-wide events (`on` at the top level). */
  readonly events: readonly FlowGraphEvent[];
  readonly edges: readonly FlowGraphEdge[];
}

function graphEvent(event: CompiledEvent): FlowGraphEvent {
  return {
    name: event.name,
    kind: event.kind,
    target: Object.is(event.kind, "target") ? (event.target ?? null) : null,
    from: event.from,
  };
}

function graphTimer(timer: CompiledTimer): FlowGraphTimer {
  return { after: timer.after, ms: timer.ms, target: timer.target };
}

/** The flow's graph, states in declaration order and the built-in ones last. */
export function describeFlow(flow: AnyFlow): FlowGraph {
  const compiled = flow._compiled;
  const all = Object.values(compiled.states);
  const ordered = [...all.filter((state) => !state.builtIn), ...all.filter((s) => s.builtIn)];
  const states = ordered.map((state): FlowGraphState => ({
    name: state.name,
    title: state.title,
    initial: Object.is(state.name, compiled.initial),
    final: state.final,
    builtIn: state.builtIn,
    events: Object.values(state.on).map(graphEvent),
    timers: state.timers.map(graphTimer),
  }));
  const events = Object.values(compiled.on).map(graphEvent);

  const edges: FlowGraphEdge[] = [];
  for (const state of states) {
    for (const event of state.events) {
      if (event.target === null) continue;
      edges.push({ from: state.name, to: event.target, label: event.name, kind: "event" });
    }
    for (const timer of state.timers) {
      if (!("state" in timer.target)) continue;
      edges.push({
        from: state.name,
        to: timer.target.state,
        label: `after ${timer.after}`,
        kind: "timer",
      });
    }
    if (state.final) continue;
    for (const event of events) {
      // A state's own event of the same name wins over the flow-wide one.
      if (event.target === null || Object.is(event.target, state.name)) continue;
      if (state.events.some((own) => Object.is(own.name, event.name))) continue;
      edges.push({ from: state.name, to: event.target, label: event.name, kind: "any" });
    }
  }
  return { name: compiled.name, initial: compiled.initial, states, events, edges };
}
