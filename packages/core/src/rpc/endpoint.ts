// The one endpoint a browser can reach server code through (PRD-47).
//
// One URL rather than a URL per function, so there is exactly one place to
// apply authentication, logging and, when PRD-48 lands, middleware. Two
// different entry points would mean two security models, and the second one is
// always the one nobody checks.
//
// Most of what follows is about what this refuses to say. An unknown id and a
// malformed body answer identically, or the difference tells a caller which
// ids exist. A thrown error gives up its message and nothing else, because a
// stack trace describes the shape of the server: its paths, its dependencies,
// and which line is reachable from outside.

import { resolveModuleChain } from "../middleware/rpc-chain";
import { runChain } from "../middleware/run";
import type { MiddlewareEntry } from "../middleware/types";
import { serverStorage } from "../server/context";
import { GENERIC_ERROR_MESSAGE, hideErrorsByDefault, newRequestId } from "../server/hidden-error";
import { isHttpError } from "../server/http-error";
import { annotateTrace, span } from "../server/trace";
import { checkStandard, type StandardSchemaV1 } from "../socket/standard-schema";
import { parseRpcPayload } from "../validation/body-guard";
import { validationProblem } from "../validation/error";
import { inputSchemasEnabled, responseSchemasEnabled } from "../validation/mode";
import {
  checkResponse,
  isOwnResponseFailure,
  ownResponseFailure,
  settleHiddenFailure,
} from "../validation/response";
import { decode, encode } from "./codec";
import { withRequestContext } from "./context";
import { lookupRpc } from "./registry";

/** Where the client posts. One path, for the whole application. */
export const RPC_PATH = "/__fast/rpc";

export interface RpcHandlerOptions {
  /**
   * Runs `fn` inside the request context an SSR render would get.
   *
   * Supplied by the caller rather than built here, so RPC and SSR share one
   * mechanism and `Fast.server` means the same thing in both.
   */
  withContext?: <T>(request: Request, fn: () => Promise<T>) => Promise<T>;
  /**
   * Called when a function throws, so a server can log what a client cannot see. A hidden
   * error comes with the request id its answer names.
   */
  onError?: (describe: string, error: unknown, requestId?: string) => void;
  /**
   * Answer an unexpected throw with a generic message and a request id. `error(status,
   * message)` keeps its message. Defaults to true when NODE_ENV is "production".
   */
  hideErrors?: boolean;
  /**
   * The middleware to apply, and the routes directory chains are keyed against.
   *
   * The chain is chosen from the registry's record of where the function was
   * defined, so a caller cannot choose its own (PRD-48). `routesDir` must be in
   * the same form as the registered module paths, absolute or project-relative.
   */
  middleware?: {
    entries: readonly MiddlewareEntry[];
    routesDir: string;
  };
}

/**
 * The single answer to every request this endpoint will not serve.
 *
 * Deliberately uniform: a wrong id, an unwrapped export, an unparseable body
 * and a missing field all produce this, byte for byte.
 */
function badRequest(): Response {
  return Response.json({ ok: false, error: "Bad request" }, { status: 400 });
}

/** True for the content type a cross-origin form cannot send without a preflight. */
function isJsonRequest(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";
  return type.split(";")[0]?.trim().toLowerCase() === "application/json";
}

export async function handleRpcRequest(
  request: Request,
  options: RpcHandlerOptions = {},
): Promise<Response> {
  // A GET is the shape a CSRF attempt takes: an <img> or a link can issue one
  // with the user's cookies attached and no script involved.
  if (request.method !== "POST") {
    return Response.json({ ok: false, error: "Method not allowed" }, { status: 405 });
  }

  // A cross-origin form can POST form-encoded or text/plain with no CORS check.
  // It cannot send application/json without a preflight, so insisting on it is
  // the cheap half of CSRF defence and costs a legitimate caller nothing.
  if (!isJsonRequest(request)) return badRequest();

  let text: string;
  try {
    text = await request.text();
  } catch {
    return badRequest();
  }
  // The body guard (PRD-145 FR4) answers like any other unreadable payload: uniform.
  const read = parseRpcPayload(text);
  if (!read.ok) return badRequest();
  const payload = read.value;

  if (payload === null || typeof payload !== "object") return badRequest();
  const { id, args } = payload as { id?: unknown; args?: unknown };
  if (typeof id !== "string" || !Array.isArray(args)) return badRequest();

  const entry = lookupRpc(id);
  // Not registered: either no such function, or one that was never wrapped in
  // rpc(). Both are "not an endpoint", and both answer like a malformed body.
  if (entry === undefined) return badRequest();

  let decoded: unknown[];
  try {
    decoded = args.map(decode);
  } catch {
    return badRequest();
  }

  annotateTrace({ kind: "rpc", attrs: { fn: entry.describe } });
  const exportName = entry.describe.slice(entry.describe.lastIndexOf("#") + 1);

  const invoke = async (): Promise<Response> => {
    // This invocation's own response check; a nested call's failure carries another owner.
    const owner = {};
    try {
      // Inside invoke, so the check runs after the middleware chain, as a route's does,
      // and inside the try, so a validator that throws is hidden like the function.
      let target = entry.fn as (...args: unknown[]) => unknown;
      let input = decoded;
      let response: StandardSchemaV1 | undefined;
      if (entry.checked !== undefined) {
        target = entry.checked.fn;
        if (entry.checked.args !== undefined && inputSchemasEnabled()) {
          const checked = await checkStandard(entry.checked.args, decoded);
          if (!checked.ok) return validationProblem(422, checked.issues);
          input = checked.value as unknown[];
        }
        if (responseSchemasEnabled()) response = entry.checked.response;
      }
      const run = async (): Promise<unknown> => {
        const value = await target(...input);
        if (response === undefined) return value;
        try {
          return await checkResponse(response, value);
        } catch (error) {
          throw ownResponseFailure(error, owner);
        }
      };
      const value = encode(await span(exportName, "rpc", run));
      return Response.json({ ok: true, value }, { status: 200 });
    } catch (error: unknown) {
      if (!isHttpError(error) && (options.hideErrors ?? hideErrorsByDefault())) {
        const requestId = newRequestId();
        // PRD-145: a return value that failed its schema is sent with only its declared fields.
        if (isOwnResponseFailure(error, owner)) {
          const settled = settleHiddenFailure(error);
          options.onError?.(entry.describe, settled.logged, requestId);
          if (settled.sent) {
            return Response.json({ ok: true, value: encode(settled.value) }, { status: 200 });
          }
          return Response.json(
            { ok: false, error: GENERIC_ERROR_MESSAGE, requestId },
            { status: 500 },
          );
        }
        options.onError?.(entry.describe, error, requestId);
        return Response.json(
          { ok: false, error: GENERIC_ERROR_MESSAGE, requestId },
          { status: 500 },
        );
      }
      options.onError?.(entry.describe, error);
      // Only the message, and only when it is an Error. A thrown string, object
      // or rejected value was not written as something a user should read, and
      // may be carrying whatever it was holding at the time.
      const message = error instanceof Error ? error.message : "Server error";
      return Response.json({ ok: false, error: message }, { status: 500 });
    }
  };

  // After lookup, so an id that was never registered is refused above without
  // any user code running, and before invoke, so a refusal stops the call.
  const chain =
    options.middleware === undefined
      ? []
      : resolveModuleChain(
          options.middleware.entries,
          entry.modulePath,
          options.middleware.routesDir,
        );

  if (chain.length === 0) {
    return options.withContext === undefined ? invoke() : options.withContext(request, invoke);
  }

  // One scope for the chain and the function, so a session a middleware
  // assigns is the one the function reads. Wrapping invoke in a second scope
  // would hand the function a fresh context with the write lost.
  const establish = options.withContext ?? withRequestContext;
  const url = new URL(request.url);
  return establish(request, async () => {
    const ctx = serverStorage.getStore();
    if (ctx === undefined) return invoke();
    return runChain(chain, Object.assign(ctx, { url }), invoke, {
      onError: options.onError,
      hideErrors: options.hideErrors,
    });
  });
}
