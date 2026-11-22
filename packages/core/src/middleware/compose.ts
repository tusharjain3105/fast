// Several middleware as the one a _middleware.ts default-exports (PRD-107).

import { MiddlewareError } from "./errors";
import { _markPure, isPureMiddleware } from "./pure";
import type { Middleware, MiddlewareContext, Next } from "./types";

function dropped(index: number): Promise<Response> {
  return Promise.reject(
    new MiddlewareError(
      `The middleware at position ${index + 1} of compose() returned no response and never ` +
        `called next(), so the request was dropped. Return a Response, or return next().`,
    ),
  );
}

function calledTwice(index: number): Promise<Response> {
  return Promise.reject(
    new MiddlewareError(
      `The middleware at position ${index + 1} of compose() called next() more than once. ` +
        `Everything below it would run again, so the second call is refused.`,
    ),
  );
}

/**
 * One middleware that runs `middlewares` as an onion, first to last on the way in.
 *
 * The next() rules are runChain's: a second call is refused, and returning nothing
 * without calling next() is refused. Every failure, a synchronous throw included, is a
 * rejected promise, which the chain around the _middleware.ts answers with a 500 and
 * passes to its onError.
 */
export function compose(...middlewares: Middleware[]): Middleware {
  const composedMiddleware = function composed(
    ctx: MiddlewareContext,
    next: Next,
  ): Promise<Response> {
    // Promises are passed through rather than awaited per layer: an await per layer
    // costs more than the middleware it wraps on a fast route.
    function dispatch(index: number): Promise<Response> {
      const middleware = middlewares[index];
      if (middleware === undefined) return next();

      let called = false;
      let downstream: Promise<Response> | undefined;
      const inner = (): Promise<Response> => {
        if (called) return calledTwice(index);
        // Set before dispatching, so a call after a synchronous throw below is still a second call.
        called = true;
        try {
          downstream = dispatch(index + 1);
        } catch (error: unknown) {
          downstream = Promise.reject(error);
        }
        return downstream;
      };

      let returned: ReturnType<Middleware>;
      try {
        returned = middleware(ctx, inner);
      } catch (error: unknown) {
        // The middleware called next() and then threw: nothing will ever await what it started.
        downstream?.catch(() => undefined);
        return Promise.reject(error);
      }
      if (returned instanceof Promise) {
        return returned.then((value) => value ?? downstream ?? dropped(index));
      }
      if (returned !== undefined) return Promise.resolve(returned);
      return downstream ?? dropped(index);
    }
    try {
      return dispatch(0);
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  };
  return middlewares.every(isPureMiddleware) ? _markPure(composedMiddleware) : composedMiddleware;
}
