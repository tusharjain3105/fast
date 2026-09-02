import { cache } from "./cache";

/**
 * Realtime events, published to the cache's pub/sub channel.
 *
 * SSE readers subscribe to this; the WebSocket module fans the same events out
 * to its connected sockets. Going through the cache rather than a module-level
 * emitter means the fanout still works when REDIS_URL is set and more than one
 * process is serving.
 */
export const RIFF_CHANNEL = "riffline:riffs";

export type RiffEvent =
  | { type: "riff:new"; id: number; authorHandle: string; hashtags: string[] }
  | { type: "riff:deleted"; id: number }
  | { type: "riff:reaction"; id: number; counts: Record<string, number> }
  | { type: "riff:reply"; id: number; parentId: number };

/** Events that change which riffs a feed page contains, rather than their order. */
const INVALIDATES_FEED: ReadonlySet<RiffEvent["type"]> = new Set(["riff:new", "riff:deleted"]);

export async function publishRiffEvent(event: RiffEvent): Promise<void> {
  // Only membership changes retire the cached orderings. Bumping on every
  // reaction too would rebuild the feed on each tap and make the cache
  // decorative under any real load; the short TTL already picks those up.
  if (INVALIDATES_FEED.has(event.type)) await cache.bump("feed");
  await cache.publish(RIFF_CHANNEL, event);
}

export function subscribeRiffEvents(
  handler: (event: RiffEvent) => void,
): Promise<() => Promise<void>> {
  return cache.subscribe<RiffEvent>(RIFF_CHANNEL, handler);
}
