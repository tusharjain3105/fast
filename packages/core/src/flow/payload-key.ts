// Shared by the server's use() and the browser's handle, so it imports nothing: the
// client build reaches this file and must not reach the engine.

/** What a page sees of a run on its first render, and what hydration adopts. */
export interface FlowPage<S extends string = string, V = unknown> {
  readonly state: S;
  /** What the flow's `view()` returns; null for a flow without one. */
  readonly view: V;
  /** Field errors from `fail()`; empty on a render, filled by the event that failed. */
  readonly errors: Readonly<Record<string, string>>;
  readonly rev: number;
  /** Null when there is no run yet: the first event creates it. */
  readonly id: string | null;
  /** Events of the current state still cooling down, with when each is allowed again (epoch ms). */
  readonly cooldowns: Readonly<Record<string, number>>;
  /** The current state's pending transition timers, soonest first. */
  readonly timers: readonly FlowPageTimer[];
  /** The server's clock (epoch ms) when this was read, so countdowns can correct for offset. */
  readonly now: number;
}

export interface FlowPageTimer {
  readonly to: string;
  /** Epoch ms on the server's clock. */
  readonly dueAt: number;
}

/** The HttpOnly cookie holding a `per: "visitor"` run's id. */
export function flowCookieName(flow: string): string {
  return `fast-flow-${flow}`;
}

// Object keys sorted at every depth, so `{ a, b }` and `{ b, a }` name the same entry.
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object" && !Object.is(value, null)) {
    const record = value as Record<string, unknown>;
    const fields = Object.keys(record)
      .sort()
      .filter((key) => !Object.is(record[key], undefined))
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`);
    return `{${fields.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * The hydration state key of one use() call. Built from what the page passed, which the
 * server and the browser both have; never from the visitor cookie, which the page cannot read.
 */
export function flowPayloadKey(flow: string, key?: unknown): string {
  return Object.is(key, undefined) ? `flow:${flow}` : `flow:${flow}:${stableJson(key)}`;
}
