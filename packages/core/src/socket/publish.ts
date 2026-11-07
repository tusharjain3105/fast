import type { TopicMap } from "../index";

type Publisher = (topic: string, frame: string) => void;
type Encoder = (message: unknown) => string;

let publisher: Publisher | null = null;
let subscribers: ((topic: string) => number) | null = null;

// Per topic, the send encoder of each socket module that joined it, keyed by module so a dev
// reload replaces its entry.
const encoders = new Map<string, Map<string, Encoder>>();

// Past this many topics, a join first forgets the topics nobody is in, so per-visitor
// rooms (`room:${id}`) do not pile up for the life of the server. The next prune waits for
// twice what the last one kept, so the scans cost a constant per join on average.
const PRUNE_AT = 1024;
let nextPruneAt = PRUNE_AT;

/** Installed by the server once it listens; `count` is its subscriber count per topic. */
export function _setPublisher(
  next: Publisher | null,
  count: ((topic: string) => number) | null = null,
): void {
  publisher = next;
  subscribers = count;
  if (next === null) {
    encoders.clear();
    nextPruneAt = PRUNE_AT;
  }
}

function pruneEmptyTopics(): void {
  const count = subscribers;
  if (count === null) return;
  for (const topic of encoders.keys()) if (Object.is(count(topic), 0)) encoders.delete(topic);
  nextPruneAt = Math.max(PRUNE_AT, encoders.size * 2);
}

/** Called as a socket joins `topic`, so `publish(topic)` encodes as that socket's `send` does. */
export function _joinTopic(topic: string, socketFile: string, encode: Encoder): void {
  let byFile = encoders.get(topic);
  if (byFile === undefined) {
    if (encoders.size >= nextPruneAt) pruneEmptyTopics();
    byFile = new Map();
    encoders.set(topic, byFile);
  }
  byFile.set(socketFile, encode);
}

// A topic two sockets join takes either one's message, so the first send schema that
// accepts it encodes it; when none does, the first one's error is thrown, as ws.broadcast throws.
function encodeFor(topic: string, message: unknown): string {
  const byFile = encoders.get(topic);
  if (byFile === undefined || byFile.size === 0) return JSON.stringify(message);
  let first: unknown;
  for (const encode of byFile.values()) {
    try {
      return encode(message);
    } catch (error) {
      first ??= error;
    }
  }
  throw first;
}

type KnownTopic = Extract<keyof TopicMap, string>;

// A name with no literal part known (`string`, `room:${string}`) is a dynamic room.
type IsLiteral<S extends string> = {} extends Record<S, 1> ? false : true;

type DynamicTopic<S extends string> = [KnownTopic] extends [never]
  ? S
  : IsLiteral<S> extends true
    ? never
    : S;

/**
 * Sends `message` as JSON to every socket joined to `topic`, from any handler, loader or rpc,
 * with no socket in hand. A topic a socket joins by a literal name is typed with that socket's
 * `send` messages; a name built at run time takes any message. The message passes the joined
 * sockets' `send` schema, as `ws.broadcast` does. False when no server is listening (tests,
 * builds, the browser).
 */
export function publish<T extends KnownTopic>(topic: T, message: TopicMap[T]): boolean;
export function publish<S extends string>(topic: S & DynamicTopic<S>, message: unknown): boolean;
export function publish(topic: string, message: unknown): boolean {
  if (publisher === null) return false;
  publisher(topic, encodeFor(topic, message));
  return true;
}
