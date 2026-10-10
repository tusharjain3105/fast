export type WsPhase = "open" | "message" | "close" | "drain" | "pong";

/**
 * Runs a user's websocket handler without letting it take the server down.
 *
 * Bun's websocket callbacks are async, so a throw inside one becomes an
 * unhandled rejection rather than a caught error, and the process exits. A
 * connection whose handler is broken should drop; the server should not.
 */
export async function safeInvoke<T>(
  phase: WsPhase,
  run: () => T | Promise<T>,
  onError: (error: unknown, phase: WsPhase) => void = defaultOnError,
): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    onError(error, phase);
    return undefined;
  }
}

function defaultOnError(error: unknown, phase: WsPhase): void {
  console.error(`[ws] handler threw during ${phase}:`, error);
}
