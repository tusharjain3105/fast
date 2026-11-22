export type FlowErrorCode =
  | "FLOW_DEFINITION"
  | "FLOW_DATA"
  | "FLOW_KEY"
  | "FLOW_HANDLER"
  | "FLOW_EFFECT"
  | "FLOW_QUERY"
  | "FLOW_OPERATION"
  | "FLOW_PAGE"
  | "FLOW_PREBUILT"
  | "FLOW_LINK";

export interface FlowError extends Error {
  readonly code: FlowErrorCode;
  readonly flow: string;
}

export function flowError(code: FlowErrorCode, flowName: string, message: string): FlowError {
  const failure = new Error(message);
  failure.name = "FlowError";
  return Object.assign(failure, { code, flow: flowName });
}

export function isFlowError(value: unknown): value is FlowError {
  return (
    value instanceof Error &&
    Object.is(value.name, "FlowError") &&
    typeof (value as { code?: unknown }).code === "string"
  );
}

/** Where a step failed: what the endpoint, the terminal and the dev overlay name. */
export interface FlowStepWhere {
  readonly flow: string;
  readonly state: string;
  readonly event: string;
}

// Keyed by the thrown value, so an app's own error is never changed or wrapped.
const failedSteps = new WeakMap<object, FlowStepWhere>();

export function markFailedStep(error: unknown, where: FlowStepWhere): void {
  if (typeof error !== "object" || Object.is(error, null)) return;
  if (!failedSteps.has(error as object)) failedSteps.set(error as object, where);
}

export function failedStepOf(error: unknown): FlowStepWhere | null {
  if (typeof error !== "object" || Object.is(error, null)) return null;
  return failedSteps.get(error as object) ?? null;
}

// SQLite answers these while another writer holds the lock; the same step can then pass.
const BUSY_CODES: ReadonlySet<string> = new Set(["SQLITE_BUSY", "SQLITE_LOCKED"]);

function isBusyDatabase(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && BUSY_CODES.has(code.split("_").slice(0, 2).join("_"));
}

/**
 * Whether a step's throw will throw again on a resend of the same event. Every
 * FlowError is: a bad patch, decision, effect or key depends only on the code and the
 * input. A busy database never is. Anything else the app threw is final while
 * developing, where a resend only delays the stack trace, and transient in production,
 * where it is most often an outside service's blip and the event id makes a resend safe.
 */
export function isFinalStepError(error: unknown, development: boolean): boolean {
  if (isBusyDatabase(error)) return false;
  if (isFlowError(error)) return true;
  return development;
}
