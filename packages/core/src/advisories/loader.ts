// PRD-159: keeps the last good advisory feed. Fetches on start and every 6 hours, never on a
// request's path and never before the server listens. A plain GET of a static file: nothing
// about the app is sent. Any failure keeps the last good feed in force.

import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  type AdvisoryFeed,
  type AdvisoryKeySet,
  type HighWater,
  isExpired,
  MAX_FEED_BYTES,
  parseSignedFeed,
  type SignedFeed,
  verifyFeed,
} from "./feed";
import { PINNED_SEQUENCE_FLOOR, PLACEHOLDER_PRODUCTION_FEED_URL } from "./keys";

export const ADVISORY_FEED_ENV = "FAST_ADVISORY_FEED";
export const ADVISORY_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

export type FeedSource =
  { kind: "off" } | { kind: "url"; url: string } | { kind: "file"; path: string };

/**
 * FAST_ADVISORY_FEED: unset for the production feed, `off` for none, an http(s) URL for a
 * mirror, or a file path (or file: URL) for an air-gapped host, relative to `cwd`.
 */
export function feedSourceFrom(value: string | undefined, cwd: string): FeedSource {
  const raw = value?.trim() ?? "";
  if (raw === "") return { kind: "url", url: PLACEHOLDER_PRODUCTION_FEED_URL };
  if (raw.toLowerCase() === "off") return { kind: "off" };
  if (/^https?:\/\//i.test(raw)) return { kind: "url", url: raw };
  if (/^file:/i.test(raw)) return { kind: "file", path: fileURLToPath(raw) };
  return { kind: "file", path: isAbsolute(raw) ? raw : resolve(cwd, raw) };
}

export type RefreshOutcome =
  | { status: "updated"; sequence: number }
  | { status: "unchanged"; sequence: number }
  | { status: "rejected"; reason: string; detail: string }
  | { status: "failed"; detail: string }
  | { status: "off" };

export interface AdvisoryStatus {
  source: string;
  /** The sequence of the feed in force, or null when there is none. */
  sequence: number | null;
  /** The high-water mark: the last accepted sequence, or the pinned floor. */
  highWater: number;
  /** Key ids revoked locally for good: pinned in code plus every accepted feed's. */
  revokedKeys: string[];
  lastCheck: number | null;
  /** Why the last check did not take a new feed; null after a success. */
  lastError: string | null;
  /** `memory` once the cache file could not be written: a read-only filesystem. */
  cache: "file" | "memory";
  /** When the feed in force was signed and when it expires, ISO 8601; null with no feed. */
  issuedAt: string | null;
  expiresAt: string | null;
  /**
   * The feed in force is past its signed expiry. It stays in force for shields until a newer
   * one verifies, and never starts a new code swap.
   */
  stale: boolean;
  /** Whether the feed in force may start a new code swap: there is one and it is not stale. */
  codeSwaps: boolean;
}

export interface AdvisoryLoaderOptions {
  source: FeedSource;
  keySet: AdvisoryKeySet;
  /** Usually `<app>/.fast/cache/advisories.json`. */
  cacheFile: string;
  /** Where a server with no cache starts. Default: PINNED_SEQUENCE_FLOOR. */
  sequenceFloor?: number;
  log?: (line: string) => void;
  now?: () => number;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  intervalMs?: number;
  /** Called with each newly accepted feed, after the cache is written. */
  onUpdate?: (feed: AdvisoryFeed) => void;
  timeoutMs?: number;
}

export interface AdvisoryLoader {
  /** Reads the cache and starts checking in the background; returns at once. */
  start(): void;
  stop(): void;
  /** One check of the source. Concurrent calls share one check. */
  refresh(): Promise<RefreshOutcome>;
  /** Settles once the start's cache read and first check have. */
  settled(): Promise<void>;
  /** Settles once the start's cache read has: no network involved. */
  cached(): Promise<void>;
  /** The last good feed, or null. */
  current(): AdvisoryFeed | null;
  status(): AdvisoryStatus;
}

/** The cache file: the last good feed as signed, and the high-water mark beside it. */
interface CacheFile {
  version: 1;
  feed: SignedFeed | null;
  highWater: HighWater;
}

function sourceLabel(source: FeedSource): string {
  if (source.kind === "off") return "off";
  return source.kind === "url" ? source.url : source.path;
}

/** A cached feed plus its high-water mark: the feed's cap and room for the mark. */
const MAX_CACHE_BYTES = 2 * MAX_FEED_BYTES;

function readCacheFile(file: string): CacheFile | null {
  let value: unknown;
  try {
    if (statSync(file).size > MAX_CACHE_BYTES) return null;
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const cache = value as Partial<CacheFile>;
  const highWater = cache.highWater as Partial<HighWater> | undefined;
  const sequence = highWater?.sequence;
  const revoked = highWater?.revoked;
  return {
    version: 1,
    feed:
      cache.feed === null || cache.feed === undefined
        ? null
        : parseSignedFeed(JSON.stringify(cache.feed)),
    highWater: {
      sequence: typeof sequence === "number" && Number.isSafeInteger(sequence) ? sequence : 0,
      revoked: Array.isArray(revoked)
        ? revoked.filter((id): id is string => typeof id === "string")
        : [],
    },
  };
}

// Counts bytes as they arrive, so a body with no or a false content-length stops at the cap.
async function readCapped(response: Response): Promise<string> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_FEED_BYTES) {
      await reader.cancel();
      throw new Error("the feed is larger than 1 MiB");
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export function createAdvisoryLoader(options: AdvisoryLoaderOptions): AdvisoryLoader {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.warn(line));
  const fetchFeed = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const intervalMs = options.intervalMs ?? ADVISORY_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const floor = options.sequenceFloor ?? PINNED_SEQUENCE_FLOOR;
  const noKeys = Object.keys(options.keySet.keys).length === 0;

  let current: AdvisoryFeed | null = null;
  let currentSigned: SignedFeed | null = null;
  // A missing cache starts from the floor in code, never from 0.
  let highWater: HighWater = { sequence: floor, revoked: [...(options.keySet.revoked ?? [])] };
  let lastCheck: number | null = null;
  let lastError: string | null = null;
  let cacheMode: "file" | "memory" = "file";
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight: Promise<RefreshOutcome> | null = null;
  let startup: Promise<void> = Promise.resolve();
  let cacheRead: Promise<void> = Promise.resolve();
  let lastLogged: string | null = null;
  let staleLogged: number | null = null;

  function note(line: string): void {
    // A source that stays down is one line, not one every six hours.
    if (Object.is(line, lastLogged)) return;
    lastLogged = line;
    log(`[advisories] ${line}`);
  }

  function isStale(): boolean {
    return current !== null && isExpired(current, now());
  }

  // One line per feed when it goes stale, for the log; /__fast/health reads status().
  function noteStale(): void {
    if (current === null || !isStale() || Object.is(staleLogged, current.sequence)) return;
    staleLogged = current.sequence;
    log(
      `[advisories] the feed in force (sequence ${current.sequence}) expired at ${current.expiresAt}; its shields stay on, it starts no code swap`,
    );
  }

  function raiseHighWater(feed: AdvisoryFeed): void {
    highWater = {
      sequence: Math.max(highWater.sequence, feed.sequence),
      revoked: [...new Set([...highWater.revoked, ...feed.revokedKeys])],
    };
  }

  function writeCache(): void {
    if (cacheMode === "memory") return;
    try {
      mkdirSync(dirname(options.cacheFile), { recursive: true });
      // Unguessable and created exclusively: nothing planted at the name is written through.
      const temp = `${options.cacheFile}.${randomUUID()}.tmp`;
      const cache: CacheFile = { version: 1, feed: currentSigned, highWater };
      writeFileSync(temp, JSON.stringify(cache), { flag: "wx", mode: 0o600 });
      renameSync(temp, options.cacheFile);
    } catch (e) {
      cacheMode = "memory";
      const reason = e instanceof Error ? e.message : String(e);
      note(`cache not writable (${reason}); keeping the feed in memory`);
    }
  }

  async function readCache(): Promise<void> {
    const cache = readCacheFile(options.cacheFile);
    if (cache === null) return;
    // The high-water mark only moves up: never below the floor in code, and revocations join
    // the pinned ones.
    highWater = {
      sequence: Math.max(highWater.sequence, cache.highWater.sequence),
      revoked: [...new Set([...highWater.revoked, ...cache.highWater.revoked])],
    };
    if (cache.feed === null) return;
    // Re-verified: the cache sits in a writable folder. Its own expiry does not drop it, it is
    // this server's last good feed; status() marks it stale.
    const result = await verifyFeed(cache.feed, {
      keySet: options.keySet,
      now: now(),
      highWater,
      allowExpired: true,
      allowSameSequence: true,
    });
    if (!result.ok) {
      note(`ignoring the cached feed: ${result.detail}`);
      return;
    }
    current = result.feed;
    currentSigned = cache.feed;
    raiseHighWater(result.feed);
    noteStale();
  }

  async function readSource(): Promise<string> {
    const source = options.source;
    if (source.kind === "file") {
      const file = Bun.file(source.path);
      if (file.size > MAX_FEED_BYTES) throw new Error("the feed is larger than 1 MiB");
      return await file.text();
    }
    if (source.kind === "off") throw new Error("off");
    const response = await fetchFeed(source.url, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const length = Number(response.headers.get("content-length") ?? "0");
    if (length > MAX_FEED_BYTES) throw new Error("the feed is larger than 1 MiB");
    return await readCapped(response);
  }

  async function check(): Promise<RefreshOutcome> {
    if (options.source.kind === "off" || noKeys) return { status: "off" };
    lastCheck = now();
    let text: string;
    try {
      text = await readSource();
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      lastError = `fetch failed: ${detail}`;
      note(`could not read ${sourceLabel(options.source)}: ${detail}; the last good feed stays`);
      return { status: "failed", detail };
    }
    const signed = parseSignedFeed(text);
    if (signed === null) {
      lastError = "rejected: malformed";
      note(`rejected the feed: not a signed feed; the last good feed stays`);
      return { status: "rejected", reason: "malformed", detail: "not a signed feed" };
    }
    if (current !== null && Object.is(signed.payload, currentSigned?.payload)) {
      lastError = null;
      noteStale();
      return { status: "unchanged", sequence: current.sequence };
    }
    const result = await verifyFeed(signed, { keySet: options.keySet, now: now(), highWater });
    if (!result.ok) {
      noteStale();
      lastError = `rejected: ${result.reason}`;
      note(`rejected the feed (${result.reason}): ${result.detail}; the last good feed stays`);
      return { status: "rejected", reason: result.reason, detail: result.detail };
    }
    current = result.feed;
    currentSigned = signed;
    raiseHighWater(result.feed);
    lastError = null;
    lastLogged = null;
    writeCache();
    options.onUpdate?.(result.feed);
    return { status: "updated", sequence: result.feed.sequence };
  }

  function refresh(): Promise<RefreshOutcome> {
    inFlight ??= check().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return {
    start(): void {
      if (options.source.kind === "off" || noKeys || timer !== null) return;
      cacheRead = readCache().catch(() => undefined);
      startup = cacheRead
        .then(() => refresh())
        .then(() => undefined)
        .catch((e: unknown) => note(`check failed: ${e instanceof Error ? e.message : e}`));
      timer = setInterval(() => void refresh(), intervalMs);
      // Never what keeps a server process alive.
      timer.unref?.();
    },
    stop(): void {
      if (timer !== null) clearInterval(timer);
      timer = null;
    },
    refresh,
    settled: () => startup,
    cached: () => cacheRead,
    current: () => current,
    status: (): AdvisoryStatus => {
      const stale = isStale();
      return {
        source: sourceLabel(options.source),
        sequence: current?.sequence ?? null,
        highWater: highWater.sequence,
        revokedKeys: [...highWater.revoked],
        lastCheck,
        lastError: noKeys && options.source.kind !== "off" ? "no advisory keys pinned" : lastError,
        cache: cacheMode,
        issuedAt: current?.issuedAt ?? null,
        expiresAt: current?.expiresAt ?? null,
        stale,
        codeSwaps: current !== null && !stale,
      };
    },
  };
}
