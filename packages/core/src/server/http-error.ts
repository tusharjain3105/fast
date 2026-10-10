export interface HttpError extends Error {
  readonly status: number;
}

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
};

/** `throw error(401)` anywhere in the request path to answer with that status. */
export function error(status: number, message?: string): HttpError {
  const failure = new Error(message ?? STATUS_TEXT[status] ?? `HTTP ${status}`);
  failure.name = "HttpError";
  return Object.assign(failure, { status });
}

export function isHttpError(value: unknown): value is HttpError {
  return (
    value instanceof Error &&
    Object.is(value.name, "HttpError") &&
    typeof (value as { status?: unknown }).status === "number"
  );
}
