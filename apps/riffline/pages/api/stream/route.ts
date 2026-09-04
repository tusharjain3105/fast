import { sse } from "@fast/core/server";

import { subscribeRiffEvents } from "../../../lib/events";

/**
 * GET /api/stream - the realtime feed as Server-Sent Events.
 *
 * SSE rather than a WebSocket for this direction because the traffic is
 * one-way: the server tells readers what changed. It survives proxies that
 * mangle upgrades, reconnects on its own, and costs one HTTP response.
 * The WebSocket at /live handles the two-way traffic (presence, typing).
 */
export const GET = sse(async (emit) => {
  // Tells the browser to wait 3s before reconnecting, rather than its default
  // of hammering immediately after a deploy restarts every connection at once.
  emit("ready", { ok: true }, { retry: 3000 });

  const unsubscribe = await subscribeRiffEvents((event) => {
    emit(event.type, event);
  });

  return () => unsubscribe();
});
