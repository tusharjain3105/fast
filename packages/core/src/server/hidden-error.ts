// PRD-78 FR2: what a client is told about an unexpected throw when errors are hidden.
// A message can carry a password, a path or a host; the request id ties the generic
// answer to the server log line that has all of it.

export const GENERIC_ERROR_MESSAGE = "Internal Server Error";

/** Hidden by default in a production process; `fast start` passes its own setting. */
export function hideErrorsByDefault(): boolean {
  return Object.is(Bun.env.NODE_ENV, "production");
}

/** A fresh id for one hidden failure, sent to the client and written to the log. */
export function newRequestId(): string {
  return crypto.randomUUID();
}

function describeOne(error: unknown): string {
  if (error instanceof Error) return error.stack ?? `${error.name}: ${error.message}`;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/** The stack of an error and of each cause beneath it, for the server log. */
export function errorDetail(error: unknown): string {
  const parts = [describeOne(error)];
  const seen = new Set<unknown>([error]);
  let cause = error instanceof Error ? error.cause : undefined;
  while (cause !== undefined && !seen.has(cause)) {
    seen.add(cause);
    parts.push(`Caused by: ${describeOne(cause)}`);
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return parts.join("\n");
}
