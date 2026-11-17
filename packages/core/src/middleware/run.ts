// Applying a chain as an onion (PRD-48).
//
// The three rules worth stating, because each of them is a decision and not an
// accident:
//
// Returning nothing after calling next() is accepted, because failing to
// return a value you did not modify is harmless and insisting on it would make
// the common middleware noisier for nothing.
//
// Returning nothing WITHOUT calling next() is refused, because the request was
// dropped. A hung or blank response is the hardest kind of bug to trace back
// to its cause, so it is answered loudly and the file is named.
//
// A second next() is refused, because downstream would run — and mutate —
// twice, and the first symptom would be a duplicate row rather than an error.

import { GENERIC_ERROR_MESSAGE, hideErrorsByDefault, newRequestId } from "../server/hidden-error";
import { isHttpError } from "../server/http-error";
import { span } from "../server/trace";
import { MiddlewareError } from "./errors";
import type { MiddlewareContext, MiddlewareEntry } from "./types";

export interface RunChainOptions {
  /**
   * Called with the file and the error, so a server can log what a client cannot see. A
   * hidden error comes with the request id its answer names.
   */
  onError?: (describe: string, error: unknown, requestId?: string) => void;
  /**
   * Answer a middleware's own throw with a generic message and a request id. `error(status,
   * message)` keeps its message. Defaults to true when NODE_ENV is "production".
   */
  hideErrors?: boolean;
}

/**
 * The single answer to every failure inside a chain.
 *
 * A MiddlewareError is the framework complaining about how a middleware was
 * written, and its message names the file. That is exactly what the spec says
 * a client must never receive, so it is answered generically and the detail
 * goes to `onError` — which is where a developer reads it anyway.
 *
 * Any other throw is the middleware's own error, and keeps PRD-47's
 * message-only discipline. A thrown string or object was not written as
 * something a user should read and may be carrying whatever it held at the time.
 *
 * With errors hidden (PRD-78, production by default) it does not: the client gets a
 * generic message and the request id the log line carries.
 */
function serverError(error: unknown): Response {
  if (error instanceof MiddlewareError) {
    return Response.json({ ok: false, error: GENERIC_ERROR_MESSAGE }, { status: 500 });
  }
  const message = error instanceof Error ? error.message : "Server error";
  return Response.json({ ok: false, error: message }, { status: 500 });
}

function answerFailure(error: unknown, options: RunChainOptions): Response {
  const describe = error instanceof Error ? error.message : String(error);
  if (!isHttpError(error) && (options.hideErrors ?? hideErrorsByDefault())) {
    const requestId = newRequestId();
    options.onError?.(describe, error, requestId);
    return Response.json({ ok: false, error: GENERIC_ERROR_MESSAGE, requestId }, { status: 500 });
  }
  options.onError?.(describe, error);
  return serverError(error);
}

function dropped(entry: MiddlewareEntry): MiddlewareError {
  return new MiddlewareError(
    `${entry.filePath} returned no response and never called next(), so the request ` +
      `was dropped. Return a Response to refuse it, or return next() to continue.`,
  );
}

/**
 * Promises are passed through rather than awaited per layer (PRD-153), as compose() does:
 * an await per layer cost more than the middleware it wraps on a fast route. What a
 * middleware returning nothing is answered with is unchanged: the downstream response
 * once next() has resolved, otherwise a dropped request.
 */
export function runChain(
  chain: readonly MiddlewareEntry[],
  ctx: MiddlewareContext,
  handler: () => Promise<Response>,
  options: RunChainOptions = {},
): Promise<Response> {
  function dispatch(index: number): Promise<Response> {
    const entry = chain[index];
    if (entry === undefined) return handler();

    let nextCalls = 0;
    let downstream: Response | undefined;

    const next = (): Promise<Response> => {
      nextCalls += 1;
      if (nextCalls > 1) {
        return Promise.reject(
          new MiddlewareError(
            `${entry.filePath} called next() more than once. Everything below it would ` +
              `run again, so the second call is refused rather than duplicated.`,
          ),
        );
      }
      let below: Promise<Response>;
      try {
        below = dispatch(index + 1);
      } catch (error: unknown) {
        return Promise.reject(error);
      }
      return below.then((response) => {
        downstream = response;
        return response;
      });
    };

    return span(entry.filePath, "middleware", () => entry.middleware(ctx, next)).then(
      (returned) => {
        if (returned !== undefined) return returned;
        if (downstream !== undefined) return downstream;
        throw dropped(entry);
      },
    );
  }

  let answered: Promise<Response>;
  try {
    answered = dispatch(0);
  } catch (error: unknown) {
    return Promise.resolve(answerFailure(error, options));
  }
  return answered.then(undefined, (error: unknown) => answerFailure(error, options));
}
