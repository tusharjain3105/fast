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
  /**
   * When the run began (epoch ms), 0 with no run: a run that replaced another orders after
   * it, so pushes compare `[started, rev]`, not `rev` alone.
   */
  readonly started: number;
  /** Null when there is no run yet: the first event creates it. */
  readonly id: string | null;
  /** Events of the current state still cooling down, with when each is allowed again (epoch ms). */
  readonly cooldowns: Readonly<Record<string, number>>;
  /** The current state's pending transition timers, soonest first. */
  readonly timers: readonly FlowPageTimer[];
  /** The server's clock (epoch ms) when this was read, so countdowns can correct for offset. */
  readonly now: number;
  /** The events the current state accepts from a page; empty once the run has ended. */
  readonly events: readonly string[];
  /** Only on the render after a native form post (11a): its stale-tab notice. */
  readonly notice?: string | null;
  /** Only on the render after a native form post (11a): why it was not applied. */
  readonly error?: "unauthorized" | "refused" | "server-error" | null;
  /** The state's own title, null when the flow set none: the page title and the announcement. */
  readonly title?: string | null;
  /** A final state's `redirect`: where the page goes when the run reaches it. */
  readonly redirect?: string | null;
  /** With `urls: true`, in a render only: the page's path, under which each step has its own. */
  readonly urlBase?: string | null;
}

/** What the event endpoint answers with a 200, 409 or 429: the run as the page should show it. */
export interface FlowEventAnswer extends FlowPage {
  readonly applied: boolean;
  /** The event id was applied before: this is that first answer again. */
  readonly duplicate?: true;
}

export interface FlowPageTimer {
  readonly to: string;
  /** Epoch ms on the server's clock. */
  readonly dueAt: number;
}

/**
 * What a live update pushes: the run as a page shows it, without errors, which are the
 * sender's. `notice` only when a link finished the run on another device.
 */
export type FlowPush = Omit<FlowPage, "errors" | "error">;

/** What the starting tab shows once a link finished its run on another device. */
export const FINISHED_ELSEWHERE_NOTICE = "Finished on another device";

/** The header the handle names its page in, so a link made by the event lands there. */
export const FLOW_PAGE_HEADER = "x-fast-page";

/** The SSE event names of a live stream (`GET /_fast/flow/<flow>`). */
export const FLOW_PUSH_EVENT = "flow";
/** No run to follow yet (a visitor before the first event, a signed-out user): the stream ends. */
export const FLOW_IDLE_EVENT = "idle";
/** Another tab started a new run in place of the one followed: reconnect to follow it. */
export const FLOW_MOVED_EVENT = "moved";

/** Where a page posts its events: `/_fast/flow/<flow>/<event>`. */
export const FLOW_EVENT_PATH = "/_fast/flow";

/** Form fields the endpoint reads besides the input: the event id and the state shown. */
export const FLOW_EVENT_ID_FIELD = "_event";
export const FLOW_STATE_FIELD = "_state";
/** The page a native form post answers 303 to (FR4). */
export const FLOW_RETURN_FIELD = "_return";

/**
 * The URL an event is posted to. A keyed run's carries its id, which `access()` still
 * checks; a visitor's or a user's run is found from the cookie or the session instead.
 */
export function flowEventUrl(flow: string, event: string, runId: string | null = null): string {
  const path = `${FLOW_EVENT_PATH}/${encodeURIComponent(flow)}/${encodeURIComponent(event)}`;
  return Object.is(runId, null) ? path : `${path}?run=${encodeURIComponent(runId as string)}`;
}

/** The live stream of a page's run: a keyed run's carries its id, which `access()` checks. */
export function flowLiveUrl(flow: string, runId: string | null = null): string {
  const path = `${FLOW_EVENT_PATH}/${encodeURIComponent(flow)}`;
  return Object.is(runId, null) ? path : `${path}?run=${encodeURIComponent(runId as string)}`;
}

/** The flow a live stream's pathname names, or null for any other path. */
export function parseFlowLivePath(pathname: string): string | null {
  if (!pathname.startsWith(`${FLOW_EVENT_PATH}/`)) return null;
  const rest = pathname.slice(FLOW_EVENT_PATH.length + 1);
  if (Object.is(rest, "") || rest.includes("/")) return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

/** The flow and event a pathname names, or null for any other path. */
export function parseFlowEventPath(
  pathname: string,
): { readonly flow: string; readonly event: string } | null {
  if (!pathname.startsWith(`${FLOW_EVENT_PATH}/`)) return null;
  const parts = pathname.slice(FLOW_EVENT_PATH.length + 1).split("/");
  if (!Object.is(parts.length, 2) || parts.some((part) => Object.is(part, ""))) return null;
  try {
    return { flow: decodeURIComponent(parts[0]), event: decodeURIComponent(parts[1]) };
  } catch {
    return null;
  }
}

/** The HttpOnly cookie holding a `per: "visitor"` run's id. */
export function flowCookieName(flow: string): string {
  return `fast-flow-${flow}`;
}

/** The one-time HttpOnly cookie a native form post leaves its errors in for the next render (11a). */
export function flowMessageCookieName(flow: string): string {
  return `fast-flow-msg-${flow}`;
}

// Object keys sorted at every depth, so `{ a, b }` and `{ b, a }` name the same entry.
export function stableJson(value: unknown): string {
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

/** `urls: true`: `/login` and `otp` give `/login/otp`; a page at `/` gives `/otp`. */
export function flowStepPath(base: string, state: string): string {
  return `${base.replace(/\/+$/, "")}/${encodeURIComponent(state)}`;
}
