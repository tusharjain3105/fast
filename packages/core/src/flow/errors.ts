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
