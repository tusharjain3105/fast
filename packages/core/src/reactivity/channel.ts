import { onScopeDispose } from "./cleanup";
import { compute } from "./compute";
import { isSSR } from "./env";
import { calcDelay, type ReconnectOptions } from "./live";
import { state } from "./state";

type ConnectionState = "connecting" | "open" | "closed";

export interface ChannelOptions {
  reconnect?: Partial<ReconnectOptions>;
  queue?: {
    enabled?: boolean;
    maxSize?: number;
    strategy?: "drop-oldest" | "drop-newest" | "error";
  };
  heartbeat?: {
    interval?: number;
    timeout?: number;
  };
}

export interface ChannelConnection<
  T extends { send: Record<string, unknown>; receive: Record<string, unknown> },
> {
  state: ReturnType<typeof state<ConnectionState>>;
  connected: ReturnType<typeof compute<boolean>>;
  send<K extends keyof T["send"]>(event: K, data: T["send"][K]): void;
  on<K extends keyof T["receive"]>(event: K, handler: (data: T["receive"][K]) => void): () => void;
  close(): void;
  reconnect(): void;
}

const DEFAULT_RECONNECT: ReconnectOptions = {
  maxAttempts: 10,
  initialDelay: 500,
  maxDelay: 30000,
  jitter: true,
};

const DEFAULT_QUEUE_OPTIONS = {
  enabled: true,
  maxSize: 100,
  strategy: "drop-oldest" as const,
};

/**
 * Resolve a channel URL against an origin.
 *
 * Callers may pass a relative path ("/ws"), the way live() already allows for
 * SSE. Requiring an absolute ws:// URL forces the author to read `location` in
 * the component body, and components run during SSR where there is no
 * location — which is how apps/website/routes/ws made the whole page 500.
 *
 * Takes the origin as an argument rather than reading the global so it can be
 * tested without mutating globalThis.location.
 */
export function _resolveChannelUrl(raw: string, loc?: { protocol: string; host: string }): string {
  if (!raw.startsWith("/")) return raw;
  if (!loc) return raw;
  return `${loc.protocol === "https:" ? "wss:" : "ws:"}//${loc.host}${raw}`;
}

// channel(url, options?) — reactive WebSocket client with typed events.
export function channel<
  T extends { send: Record<string, unknown>; receive: Record<string, unknown> } = {
    send: Record<string, unknown>;
    receive: Record<string, unknown>;
  },
>(url: string, options?: ChannelOptions): ChannelConnection<T> {
  const reconnectOpts: ReconnectOptions = { ...DEFAULT_RECONNECT, ...options?.reconnect };
  const queueOpts = { ...DEFAULT_QUEUE_OPTIONS, ...options?.queue };

  const connectionState = state<ConnectionState>("connecting");
  const connected = compute(() => connectionState.value === "open");

  const listeners = new Map<string, Set<(data: unknown) => void>>();
  let ws: WebSocket | null = null;
  let intentionallyClosed = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const messageQueue: { event: string; data: unknown }[] = [];

  function createWebSocket(): void {
    // A WebSocket cannot be opened while rendering on the server. Stay in
    // "connecting" until the client picks it up during hydration.
    if (isSSR) return;
    const WS = (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket;
    const socket = new WS(
      _resolveChannelUrl(url, (globalThis as { location?: Location }).location),
    );
    ws = socket;

    socket.onopen = () => {
      connectionState.value = "open";
      attempt = 0;
      flushQueue();
    };

    socket.onmessage = (event: MessageEvent) => {
      try {
        const { event: eventName, data } = JSON.parse(event.data as string);
        const handlers = listeners.get(eventName);
        if (handlers) {
          for (const handler of handlers) {
            handler(data);
          }
        }
      } catch (err) {
        console.error("[channel] Failed to parse message:", err);
      }
    };

    socket.onclose = () => {
      if (intentionallyClosed) return;
      handleRetry();
    };

    socket.onerror = () => {
      if (intentionallyClosed) return;
      // onclose will follow onerror in most browsers
    };
  }

  function handleRetry() {
    connectionState.value = "connecting";

    if (attempt >= reconnectOpts.maxAttempts) {
      connectionState.value = "closed";
      return;
    }

    const delay = calcDelay(attempt, reconnectOpts);
    attempt++;

    reconnectTimer = setTimeout(() => {
      if (!intentionallyClosed) createWebSocket();
    }, delay);
  }

  function flushQueue() {
    if (!ws || ws.readyState !== 1) return;
    while (messageQueue.length > 0) {
      const msg = messageQueue.shift();
      if (msg) {
        ws.send(JSON.stringify(msg));
      }
    }
  }

  createWebSocket();

  const connection: ChannelConnection<T> = {
    state: connectionState,
    connected,

    send(event, data) {
      const msg = { event: event as string, data };
      if (connectionState.value === "open" && ws && ws.readyState === 1) {
        ws.send(JSON.stringify(msg));
      } else if (queueOpts.enabled) {
        if (messageQueue.length >= queueOpts.maxSize) {
          if (queueOpts.strategy === "drop-oldest") {
            messageQueue.shift();
          } else if (queueOpts.strategy === "drop-newest") {
            return;
          } else if (queueOpts.strategy === "error") {
            throw new Error(`[channel] Message queue full for ${url}`);
          }
        }
        messageQueue.push(msg);
      }
    },

    on(event, handler) {
      const eventName = event as string;
      if (!listeners.has(eventName)) {
        listeners.set(eventName, new Set());
      }
      listeners.get(eventName)?.add(handler as (data: unknown) => void);

      return () => {
        const handlers = listeners.get(eventName);
        if (handlers) {
          handlers.delete(handler as (data: unknown) => void);
          if (handlers.size === 0) {
            listeners.delete(eventName);
          }
        }
      };
    },

    close() {
      intentionallyClosed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      ws?.close();
      ws = null;
      connectionState.value = "closed";
    },

    reconnect() {
      intentionallyClosed = false;
      attempt = 0;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      ws?.close();
      connectionState.value = "connecting";
      createWebSocket();
    },
  };
  // Made while a part of the page rendered: closes when that part goes (PRD-141).
  onScopeDispose(() => connection.close());
  return connection;
}
