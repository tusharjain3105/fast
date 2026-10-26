import type { RouteHandler, RouteHandlerContext } from "../router/routes";
import {
  errorDetail,
  GENERIC_ERROR_MESSAGE,
  hideErrorsByDefault,
  newRequestId,
} from "../server/hidden-error";
import { httpErrorJson, isHttpError } from "../server/http-error";
import { hiddenResponseFailure, isResponseValidationError } from "../validation/response";

export interface InvokeRouteHandlerOptions {
  /**
   * Answer an unexpected throw with a generic body and a request id rather than its
   * message. Defaults to true when NODE_ENV is "production".
   */
  hideErrors?: boolean;
  /** Called with an unexpected throw, and its request id when hidden. Defaults to the console. */
  onError?: (error: unknown, requestId: string | undefined) => void;
}

function logError(error: unknown, requestId: string | undefined): void {
  const label = requestId === undefined ? "[route]" : `[route] request ${requestId}:`;
  console.error(label, errorDetail(error));
}

/**
 * Invokes a file-based route handler and normalizes its result into a Response:
 *
 *   - a native Response is passed through unchanged
 *   - any other value is JSON-serialized with status 200
 *   - a thrown error(status) answers with that status and { error: message }
 *   - any other thrown error becomes a 500 JSON response: { error: message }, or with
 *     errors hidden { error: "Internal Server Error", requestId }
 *   - a response that failed its schema (PRD-145) is the same 500 while errors show;
 *     hidden, it is logged and sent reduced to the fields the schema declares
 *
 * Adapter-agnostic so every server adapter (Elysia today; Hono/Express later)
 * shares identical handler semantics.
 */
export async function invokeRouteHandler(
  handler: RouteHandler["handler"],
  context: RouteHandlerContext,
  options: InvokeRouteHandlerOptions = {},
): Promise<Response> {
  try {
    const result = await handler(context);
    if (result instanceof Response) return result;
    return Response.json(result ?? null, { status: 200 });
  } catch (error: unknown) {
    if (isHttpError(error)) return httpErrorJson(error);
    const onError = options.onError ?? logError;
    if (options.hideErrors ?? hideErrorsByDefault()) {
      const requestId = newRequestId();
      if (isResponseValidationError(error)) {
        const { response, logged } = hiddenResponseFailure(error, requestId);
        onError(logged, requestId);
        return response;
      }
      onError(error, requestId);
      return Response.json({ error: GENERIC_ERROR_MESSAGE, requestId }, { status: 500 });
    }
    if (options.onError !== undefined) options.onError(error, undefined);
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ error: message }, { status: 500 });
  }
}
