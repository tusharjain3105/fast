import { onScopeDispose } from "./cleanup";
import { compute } from "./compute";
import { isSSR } from "./env";
import { state } from "./state";

type ConnectionState = "connecting" | "open" | "closed";

export interface ReconnectOptions {
  maxAttempts: number;
  initialDelay: number;
  maxDelay: number;
  jitter: boolean;
}

export interface LiveConnection {
  data: ReturnType<typeof state<unknown>>;
  state: ReturnType<typeof state<ConnectionState>>;
  connected: ReturnType<typeof compute<boolean>>;
  on(eventName: string, handler: (data: unknown) => void): () => void;
  close(): void;
  reconnect(): void;
}

interface LiveOptions {
  reconnect?: Partial<ReconnectOptions>;
}

const DEFAULT_RECONNECT: ReconnectOptions = {
  maxAttempts: 10,
  initialDelay: 1000,
  maxDelay: 30000,
  jitter: true,
};

// Compute next reconnection delay: initialDelay * 2^attempt, capped at maxDelay.
// Jitter adds a random ±20% to prevent thundering herd on mass reconnect.
// Exported for unit testing.
export function calcDelay(attempt: number, opts: ReconnectOptions): number {
  const base = Math.min(opts.initialDelay * 2 ** attempt, opts.maxDelay);
  if (!opts.jitter) return base;
  const factor = 0.8 + Math.random() * 0.4; // [0.8, 1.2)
  return Math.floor(base * factor);
}

// live(url, options?) — reactive SSE client.
//
// Establishes a persistent EventSource connection and exposes reactive state:
//   - data: last received unnamed message payload
//   - state: 'connecting' | 'open' | 'closed'
//   - connected: derived boolean (true when state === 'open')
//
// Named event channels (stream.on('event-name', handler)) are preserved across
// reconnections — listeners are re-attached when a new EventSource is created.
//
// Reliability: exponential backoff reconnection on error. Pass reconnect options
// to tune maxAttempts, initialDelay, maxDelay, and jitter.
export function live(url: string, options?: LiveOptions): LiveConnection {
  const reconnectOpts: ReconnectOptions = { ...DEFAULT_RECONNECT, ...options?.reconnect };

  const dataState = state<unknown>(null);
  const connectionState = state<ConnectionState>("connecting");
  const connected = compute(() => connectionState.value === "open");

  // Named listeners registered via on() — preserved across reconnects.
  const namedListeners = new Set<{ eventName: string; handler: (e: MessageEvent) => void }>();

  let eventSource: EventSource | null = null;
  let intentionallyClosed = false;
  let attempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  function createEventSource(): void {
    // No stream on the server: renderToString() must not dial out. The client
    // opens it during hydration.
    if (isSSR) return;
    // Cast needed because EventSource is a browser global not typed in Bun's env.
    const ES = (globalThis as unknown as { EventSource: typeof EventSource }).EventSource;
    const es = new ES(url);
    eventSource = es;

    // Re-attach any named listeners registered before this EventSource was created.
    for (const { eventName, handler } of namedListeners) {
      es.addEventListener(eventName, handler as EventListener);
    }

    es.onopen = () => {
      connectionState.value = "open";
      // Reset backoff counter on successful connection.
      attempt = 0;
    };

    es.onmessage = (event: MessageEvent) => {
      try {
        dataState.value = JSON.parse(event.data as string);
      } catch {
        dataState.value = event.data;
      }
    };

    es.onerror = () => {
      // Ignore errors fired after an intentional close().
      if (intentionallyClosed) return;
      // The browser would reconnect this one too, beside ours: each error would leave one more
      // open, past the six connections a browser allows per origin, stalling every request.
      es.close();
      if (Object.is(eventSource, es)) eventSource = null;

      connectionState.value = "connecting";

      if (attempt >= reconnectOpts.maxAttempts) {
        connectionState.value = "closed";
        return;
      }

      const delay = calcDelay(attempt, reconnectOpts);
      attempt++;

      reconnectTimer = setTimeout(() => {
        if (!intentionallyClosed) createEventSource();
      }, delay);
    };
  }

  createEventSource();

  const connection: LiveConnection = {
    data: dataState,
    state: connectionState,
    connected,

    on(eventName: string, handler: (data: unknown) => void): () => void {
      // Wrap handler to parse JSON, falling back to raw string.
      const wrappedHandler = (event: MessageEvent) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data as string);
        } catch {
          parsed = event.data;
        }
        handler(parsed);
      };

      const entry = { eventName, handler: wrappedHandler };
      namedListeners.add(entry);
      eventSource?.addEventListener(eventName, wrappedHandler as EventListener);

      return () => {
        namedListeners.delete(entry);
        eventSource?.removeEventListener(eventName, wrappedHandler as EventListener);
      };
    },

    close(): void {
      intentionallyClosed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      eventSource?.close();
      eventSource = null;
      connectionState.value = "closed";
    },

    reconnect(): void {
      intentionallyClosed = false;
      attempt = 0;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      eventSource?.close();
      connectionState.value = "connecting";
      createEventSource();
    },
  };
  // Made while a part of the page rendered: closes when that part goes (PRD-141).
  onScopeDispose(() => connection.close());
  return connection;
}
