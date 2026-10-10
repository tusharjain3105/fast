import type { RouteHandler, RouteHandlerContext } from "../router/routes";
import { httpErrorJson, isHttpError } from "../server/http-error";

/**
 * Invokes a file-based route handler and normalizes its result into a Response:
 *
 *   - a native Response is passed through unchanged
 *   - any other value is JSON-serialized with status 200
 *   - a thrown error(status) answers with that status and { error: message }
 *   - any other thrown error becomes a 500 JSON response { error: message }
 *
 * Adapter-agnostic so every server adapter (Elysia today; Hono/Express later)
 * shares identical handler semantics.
 */
export async function invokeRouteHandler(
  handler: RouteHandler["handler"],
  context: RouteHandlerContext,
): Promise<Response> {
  try {
    const result = await handler(context);
    if (result instanceof Response) return result;
    return Response.json(result ?? null, { status: 200 });
  } catch (error: unknown) {
    if (isHttpError(error)) return httpErrorJson(error);
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 500 });
  }
}
