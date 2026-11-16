// PRD-159: keeps the last good advisory feed. Fetches on start and every 6 hours, never on a
// request's path and never before the server listens. A plain GET of a static file: nothing
// about the app is sent. Any failure keeps the last good feed in force.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  type AdvisoryFeed,
  type AdvisoryKeySet,
  isExpired,
  MAX_FEED_BYTES,
  parseSignedFeed,
  type SignedFeed,
  verifyFeed,
} from "./feed";
import { PLACEHOLDER_PRODUCTION_FEED_URL } from "./keys";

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
  lastCheck: number | null;
  /** Why the last check did not take a new feed; null after a success. */
  lastError: string | null;
  /** `memory` once the cache file could not be written: a read-only filesystem. */
  cache: "file" | "memory";
  /** The feed in force is past its expiry; it stays in force until a newer one verifies. */
  stale: boolean;
}

export interface AdvisoryLoaderOptions {
  source: FeedSource;
  keySet: AdvisoryKeySet;
  /** Usually `<app>/.fast/cache/advisories.json`. */
  cacheFile: string;
  log?: (line: string) => void;
  now?: () => number;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  intervalMs?: number;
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
  /** The last good feed, or null. */
  current(): AdvisoryFeed | null;
  status(): AdvisoryStatus;
}

function sourceLabel(source: FeedSource): string {
  if (source.kind === "off") return "off";
  return source.kind === "url" ? source.url : source.path;
}

export function createAdvisoryLoader(options: AdvisoryLoaderOptions): AdvisoryLoader {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.warn(line));
  const fetchFeed = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const intervalMs = options.intervalMs ?? ADVISORY_INTERVAL_MS;
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const noKeys = Object.keys(options.keySet.keys).length === 0;

  let current: AdvisoryFeed | null = null;
  let currentPayload: string | null = null;
  let lastCheck: number | null = null;
  let lastError: string | null = null;
  let cacheMode: "file" | "memory" = "file";
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight: Promise<RefreshOutcome> | null = null;
  let startup: Promise<void> = Promise.resolve();
  let lastLogged: string | null = null;

  function note(line: string): void {
    // A source that stays down is one line, not one every six hours.
    if (Object.is(line, lastLogged)) return;
    lastLogged = line;
    log(`[advisories] ${line}`);
  }

  function writeCache(signed: SignedFeed): void {
    if (cacheMode === "memory") return;
    try {
      mkdirSync(dirname(options.cacheFile), { recursive: true });
      const temp = `${options.cacheFile}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(signed));
      renameSync(temp, options.cacheFile);
    } catch (e) {
      cacheMode = "memory";
      const reason = e instanceof Error ? e.message : String(e);
      note(`cache not writable (${reason}); keeping the feed in memory`);
    }
  }

  async function readCache(): Promise<void> {
    let text: string;
    try {
      text = readFileSync(options.cacheFile, "utf8");
    } catch {
      return;
    }
    const signed = parseSignedFeed(text);
    if (signed === null) return;
    // Re-verified: the cache sits in a writable folder. Its own expiry does not drop it, it
    // is this server's last good feed.
    const result = await verifyFeed(signed, {
      keySet: options.keySet,
      now: now(),
      allowExpired: true,
    });
    if (!result.ok) {
      note(`ignoring the cached feed: ${result.detail}`);
      return;
    }
    current = result.feed;
    currentPayload = signed.payload;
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
    const text = await response.text();
    if (text.length > MAX_FEED_BYTES) throw new Error("the feed is larger than 1 MiB");
    return text;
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
    if (current !== null && Object.is(signed.payload, currentPayload)) {
      lastError = null;
      return { status: "unchanged", sequence: current.sequence };
    }
    const result = await verifyFeed(signed, {
      keySet: options.keySet,
      now: now(),
      previous: current,
    });
    if (!result.ok) {
      lastError = `rejected: ${result.reason}`;
      note(`rejected the feed (${result.reason}): ${result.detail}; the last good feed stays`);
      return { status: "rejected", reason: result.reason, detail: result.detail };
    }
    current = result.feed;
    currentPayload = signed.payload;
    lastError = null;
    lastLogged = null;
    writeCache(signed);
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
      startup = readCache()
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
    current: () => current,
    status: (): AdvisoryStatus => ({
      source: sourceLabel(options.source),
      sequence: current?.sequence ?? null,
      lastCheck,
      lastError: noKeys && options.source.kind !== "off" ? "no advisory keys pinned" : lastError,
      cache: cacheMode,
      stale: current !== null && isExpired(current, now()),
    }),
  };
}
