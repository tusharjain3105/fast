/**
 * The contract every cache backend implements.
 *
 * Values are strings, not objects: Redis stores bytes, and keeping the adapter
 * layer string-only means the memory adapter cannot accidentally hand back a
 * live object reference that a caller then mutates in place. Serialization is
 * the facade's job (see ../cache.ts).
 *
 * `undefined` means "no such key". A stored value is never `undefined`, so the
 * distinction between a miss and a stored empty string survives the boundary.
 */
export type CacheSubscriber = (message: string) => void;

export interface CacheAdapter {
  get(key: string): Promise<string | undefined>;
  /** `ttlSeconds` omitted means no expiry; non-positive means do not store. */
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  del(...keys: string[]): Promise<number>;
  mget(keys: string[]): Promise<(string | undefined)[]>;
  incrBy(key: string, by: number): Promise<number>;
  expire(key: string, ttlSeconds: number): Promise<boolean>;
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string, handler: CacheSubscriber): Promise<() => Promise<void>>;
  close(): Promise<void>;
}
