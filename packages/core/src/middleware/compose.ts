// Several middleware as the one a _middleware.ts default-exports (PRD-107).

import { MiddlewareError } from "./errors";
import type { Middleware, MiddlewareContext, Next } from "./types";

function dropped(index: number): Promise<Response> {
  return Promise.reject(
    new MiddlewareError(
      `compose() middleware #${index + 1} returned no response and never called next().`,
    ),
  );
}

/**
 * One middleware that runs `middlewares` as an onion, first to last on the way in.
 *
 * The next() rules are runChain's: a second call is refused, and returning nothing
 * without calling next() is refused. Errors are thrown rather than answered, so the
 * chain around the file answers them and its onError names the file.
 */
export function compose(...middlewares: Middleware[]): Middleware {
  return function composed(ctx: MiddlewareContext, next: Next): Promise<Response> {
    // Promises are passed through rather than awaited per layer: an await per layer
    // costs more than the middleware it wraps on a fast route.
    function dispatch(index: number): Promise<Response> {
      const middleware = middlewares[index];
      if (middleware === undefined) return next();

      let downstream: Promise<Response> | undefined;
      const inner = (): Promise<Response> => {
        if (downstream !== undefined) {
          return Promise.reject(
            new MiddlewareError(`compose() middleware #${index + 1} called next() more than once.`),
          );
        }
        downstream = dispatch(index + 1);
        return downstream;
      };

      const returned = middleware(ctx, inner);
      if (returned instanceof Promise) {
        return returned.then((value) => value ?? downstream ?? dropped(index));
      }
      if (returned !== undefined) return Promise.resolve(returned);
      return downstream ?? dropped(index);
    }
    return dispatch(0);
  };
}
