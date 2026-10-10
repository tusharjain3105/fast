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

/** The answer to a fetch (a handler call, a loader fetch): `{ error }` with the error's status. */
export function httpErrorJson(failure: HttpError): Response {
  return Response.json({ error: failure.message }, { status: failure.status });
}

/** The answer to a browser's full page load: a plain page carrying the status. */
export function httpErrorPage(failure: HttpError): Response {
  const text = `${failure.status} ${failure.message}`.replace(
    /[&<>"]/g,
    (c) => `&#${c.charCodeAt(0)};`,
  );
  return new Response(
    `<!doctype html><html><head><meta charset="utf-8"><title>${text}</title></head><body><h1>${text}</h1></body></html>`,
    { status: failure.status, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}
