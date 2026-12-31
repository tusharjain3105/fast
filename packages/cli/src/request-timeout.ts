import { AsyncLocalStorage } from "node:async_hooks";

import { requestSignals } from "../../core/src/rpc/context";
import { newRequestId } from "../../core/src/server/hidden-error";

export function readServerTimeout(server: unknown, dev: boolean) {
  return readTimeout((server as { timeout?: unknown } | undefined)?.timeout, dev);
}

export function readTimeout(value: unknown, dev: boolean): number | false {
  if (value === undefined) return dev ? false : 30_000;
  if (value === false) return false;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > 2_147_483_647
  )
    throw new RangeError("server.timeout must be false or a positive integer up to 2147483647 ms");
  return value;
}

const deadlines = new AsyncLocalStorage<(ms: number | false) => void>();

export function routeTimeout(value: unknown): void {
  if (value !== undefined) deadlines.getStore()?.(readTimeout(value, false));
}

export function requestSignal(req: Request): AbortSignal {
  return requestSignals.getStore() ?? req.signal;
}

type Answer = Response | undefined;

// Keep Bun's original Request for upgrades, params, peer lookup and body limits.
// The application deadline ends when the response becomes available, before body consumption.
export function withDeadline<S extends { timeout(req: Request, seconds: number): void }>(
  limit: number | false,
  answer: (req: Request, server: S) => Answer | Promise<Answer>,
  secure: (response: Response) => Response,
) {
  return (req: Request, server: S): Answer | Promise<Answer> => {
    const started = performance.now();
    const controller = new AbortController();
    const signal = AbortSignal.any([req.signal, controller.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    let finished = false;
    let resolveTimeout!: (response: Response) => void;
    const timeout = new Promise<Response>((resolve) => {
      resolveTimeout = resolve;
    });
    function arm(ms: number | false): void {
      if (finished || expired) return;
      clearTimeout(timer);
      // Bun's socket idle timer can otherwise close a quiet connection before the 503.
      if (ms !== false && ms >= 9000)
        server.timeout(req, ms > 253000 ? 0 : Math.ceil(ms / 1000) + 2);
      if (ms === false) return;
      timer = setTimeout(
        () => {
          expired = true;
          const requestId = newRequestId();
          resolveTimeout(
            secure(
              Response.json(
                { type: "about:blank", title: "Service Unavailable", status: 503, requestId },
                {
                  status: 503,
                  headers: {
                    "Content-Type": "application/problem+json",
                    "Cache-Control": "no-store",
                    "X-Request-Id": requestId,
                  },
                },
              ),
            ),
          );
          controller.abort(new DOMException("Request deadline exceeded", "TimeoutError"));
        },
        Math.max(0, ms - (performance.now() - started)),
      );
    }
    function finish() {
      finished = true;
      clearTimeout(timer);
    }
    try {
      if (limit !== false) arm(limit);
      const response = deadlines.run(arm, () =>
        requestSignals.run(signal, () => answer(req, server)),
      );
      if (response instanceof Promise) return Promise.race([response, timeout]).finally(finish);
      finish();
      return response;
    } catch (e) {
      finish();
      throw e;
    }
  };
}
