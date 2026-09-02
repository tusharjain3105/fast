import type { Server, ServerWebSocket } from "bun";

/** The helpers a `ws.ts` handler gets on top of Bun's socket. */
export interface WsHelpers {
  join(room: string): void;
  leave(room: string): void;
  /** Everyone in the room except this socket. Use for chat and typing. */
  broadcast(room: string, data: string | ArrayBuffer | Bun.ArrayBufferView): void;
  /**
   * Everyone in the room, this socket included.
   *
   * Use when the message did not originate from this socket and it is only
   * carrying it: relaying a server-side event, say, through whichever
   * connection happens to be at hand.
   */
  broadcastAll(room: string, data: string | ArrayBuffer | Bun.ArrayBufferView): void;
}

export type AugmentedWs<T> = ServerWebSocket<T> & WsHelpers;

/**
 * Adds pub/sub helpers to a socket without hiding the socket.
 *
 * This used to be `{ ...ws, join, leave, broadcast }`. Object spread copies own
 * enumerable properties only, and a ServerWebSocket keeps everything a handler
 * would call on its prototype, so the spread produced an object with the three
 * helpers and nothing else: `ws.send` and `ws.close` were undefined, and
 * calling either threw inside Bun's websocket callback.
 *
 * A Proxy keeps the real socket underneath. Methods are bound to the socket
 * rather than the proxy so destructuring one off still works, and getters read
 * through to the socket rather than the proxy, which private fields require.
 */
export function augmentWs<T>(ws: ServerWebSocket<T>, server: Server<T>): AugmentedWs<T> {
  const helpers: WsHelpers = {
    join(room) {
      ws.subscribe(room);
    },
    leave(room) {
      ws.unsubscribe(room);
    },
    broadcast(room, data) {
      // ws.publish() excludes this socket; server.publish() does not. This used
      // to call server.publish while documenting the opposite, so a chat client
      // received its own messages back and rendered every line twice.
      ws.publish(room, data);
    },
    broadcastAll(room, data) {
      server.publish(room, data);
    },
  };

  return new Proxy(ws, {
    get(target, property, _receiver) {
      if (property in helpers) return helpers[property as keyof WsHelpers];
      // The receiver is the target, not the proxy: a getter backed by a private
      // field throws when `this` is the proxy.
      const value = Reflect.get(target, property, target);
      return typeof value === "function"
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
    has(target, property) {
      return property in helpers || Reflect.has(target, property);
    },
  }) as AugmentedWs<T>;
}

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
