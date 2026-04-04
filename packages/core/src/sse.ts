// sse() — server-side SSE route handler factory.
//
// Usage (Elysia-compatible route):
//
//   export const GET = sse(async (emit, { lastEventId, request }) => {
//     if (lastEventId) {
//       const missed = await getMissedEvents(lastEventId)
//       for (const event of missed) {
//         emit(event.type, event.data, { id: event.id })
//       }
//     }
//     const unsub = eventBus.on('*', (event) => emit(event.type, event.data, { id: event.id }))
//     return () => unsub()
//   })

const DEFAULT_HEARTBEAT_MS = 25_000;

export interface SseOptions {
  /** Override the heartbeat interval in ms (default: 25000). Useful for testing. */
  heartbeatMs?: number;
}

export type EmitOptions = { id?: string; retry?: number };

export type EmitFunction = (event: string, data: unknown, options?: EmitOptions) => void;

export interface SseContext {
  lastEventId: string | null;
  request: Request;
  close: () => void;
}

type Cleanup = () => void | Promise<void>;

export type SseHandler = (emit: EmitFunction, context: SseContext) => Cleanup | Promise<Cleanup>;

// sse(handler, options?) returns an Elysia-compatible route handler function.
// The returned handler sets correct SSE response headers, exposes an emit()
// function to the user handler, sends a ':heartbeat' comment every 25 seconds
// to prevent proxy timeouts, and calls the user's cleanup function on disconnect.
export function sse(
  handler: SseHandler,
  options?: SseOptions,
): (context: { request: Request }) => Promise<Response> {
  const heartbeatMs = options?.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;

  return async (context: { request: Request }): Promise<Response> => {
    const { request } = context;
    const lastEventId = request.headers.get("Last-Event-ID");

    const encoder = new TextEncoder();
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
    let cleanup: Cleanup | null = null;

    function write(text: string): void {
      if (streamController === null) return;
      try {
        streamController.enqueue(encoder.encode(text));
      } catch {
        // Stream already closed — client disconnected. Safe to ignore.
      }
    }

    function close(): void {
      if (streamController === null) return;
      try {
        streamController.close();
      } catch {
        // Already closed.
      }
      stopAll();
    }

    // emit(event, data, options?) — write a single SSE event to the stream.
    // Resets the heartbeat timer so that active connections don't send
    // unnecessary heartbeats between real events.
    function emit(event: string, data: unknown, options?: EmitOptions): void {
      if (streamController === null) return;

      let message = "";
      if (options?.id !== undefined) message += `id: ${options.id}\n`;
      if (options?.retry !== undefined) message += `retry: ${options.retry}\n`;
      message += `event: ${event}\n`;
      message += `data: ${JSON.stringify(data)}\n\n`;

      write(message);
      resetHeartbeat();
    }

    function startHeartbeat(): void {
      heartbeatTimer = setInterval(() => {
        write(": heartbeat\n\n");
      }, heartbeatMs);
    }

    function resetHeartbeat(): void {
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        startHeartbeat();
      }
    }

    function stopAll(): void {
      if (heartbeatTimer !== null) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      streamController = null;
    }

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        streamController = controller;
        startHeartbeat();

        // Run user handler — receives emit() and context, returns cleanup fn.
        cleanup = await handler(emit, { lastEventId, request, close });

        // Detect client disconnect via AbortSignal (supported by Bun and modern runtimes).
        request.signal.addEventListener("abort", async () => {
          stopAll();
          if (cleanup !== null) await cleanup();
        });
      },

      cancel() {
        // Called when the consumer cancels the stream (e.g. response.body.cancel()).
        stopAll();
        if (cleanup !== null) {
          const result = cleanup();
          if (result instanceof Promise) result.catch(() => {});
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  };
}
