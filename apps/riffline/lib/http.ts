import { RiffError, statusFor } from "../domain/errors";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/**
 * Turns a thrown error into a response.
 *
 * A RiffError carries a code the domain chose and a message written for a
 * reader, so both are safe to send. Anything else is a bug: it becomes a plain
 * 500 with the detail kept server-side, because unexpected error text tends to
 * carry file paths and SQL.
 */
export function errorResponse(error: unknown): Response {
  if (error instanceof RiffError) {
    return json({ error: error.message, code: error.code }, statusFor(error));
  }
  console.error("[riffline] unhandled route error:", error);
  return json({ error: "Something went wrong on our end." }, 500);
}
