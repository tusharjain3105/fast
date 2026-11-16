import { afterEach, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { SignedFeed } from "../../src/advisories/feed";
import { PLACEHOLDER_PRODUCTION_FEED_URL, PRODUCTION_KEY_SET } from "../../src/advisories/keys";
import {
  type AdvisoryLoaderOptions,
  createAdvisoryLoader,
  feedSourceFrom,
} from "../../src/advisories/loader";
import { feedOf, keySetOf, makeKey, signFeed, type TestKey } from "./test-keys";

let key: TestKey;
let dir: string;
let lines: string[];

beforeAll(async () => {
  key = await makeKey("test-key");
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fast-advisories-"));
  lines = [];
});

afterEach(() => {
  chmodSync(dir, 0o755);
  if (existsSync(join(dir, "cache"))) chmodSync(join(dir, "cache"), 0o755);
  rmSync(dir, { recursive: true, force: true });
});

function servedFrom(feeds: () => SignedFeed | Error): {
  fetch: NonNullable<AdvisoryLoaderOptions["fetch"]>;
  calls: { url: string; init: RequestInit }[];
} {
  const calls: { url: string; init: RequestInit }[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      const next = feeds();
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify(next), { status: 200 });
    },
  };
}

function loaderWith(
  overrides: Partial<AdvisoryLoaderOptions>,
): ReturnType<typeof createAdvisoryLoader> {
  return createAdvisoryLoader({
    source: { kind: "url", url: "https://mirror.test/feed.json" },
    keySet: keySetOf([key]),
    cacheFile: join(dir, "cache", "advisories.json"),
    log: (line) => lines.push(line),
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Task 2: FAST_ADVISORY_FEED
// ---------------------------------------------------------------------------

describe("feedSourceFrom(): FAST_ADVISORY_FEED", () => {
  it("unset is the production feed, off is none", () => {
    expect(feedSourceFrom(undefined, "/app")).toEqual({
      kind: "url",
      url: PLACEHOLDER_PRODUCTION_FEED_URL,
    });
    expect(feedSourceFrom("off", "/app")).toEqual({ kind: "off" });
    expect(feedSourceFrom(" OFF ", "/app")).toEqual({ kind: "off" });
  });

  it("a URL is a mirror, anything else a file path", () => {
    expect(feedSourceFrom("https://mirror.example/feed.json", "/app")).toEqual({
      kind: "url",
      url: "https://mirror.example/feed.json",
    });
    expect(feedSourceFrom("feeds/feed.json", "/app")).toEqual({
      kind: "file",
      path: "/app/feeds/feed.json",
    });
    expect(feedSourceFrom("/etc/fast/feed.json", "/app")).toEqual({
      kind: "file",
      path: "/etc/fast/feed.json",
    });
    expect(feedSourceFrom("file:///etc/fast/feed.json", "/app")).toEqual({
      kind: "file",
      path: "/etc/fast/feed.json",
    });
  });
});

// ---------------------------------------------------------------------------
// Task 2: the loader
// ---------------------------------------------------------------------------

describe("createAdvisoryLoader(): fetching", () => {
  it("takes a verified feed from a URL with a plain GET, and caches it", async () => {
    const signed = await signFeed(feedOf({ sequence: 3 }), [key]);
    const served = servedFrom(() => signed);
    const loader = loaderWith({ fetch: served.fetch });
    expect(await loader.refresh()).toEqual({ status: "updated", sequence: 3 });
    expect(loader.current()?.sequence).toBe(3);
    expect(served.calls[0]?.init.method).toBe("GET");
    expect(served.calls[0]?.init.body).toBeUndefined();
    const cached = JSON.parse(readFileSync(join(dir, "cache", "advisories.json"), "utf8"));
    expect(cached).toEqual(signed);
    expect(loader.status()).toMatchObject({ sequence: 3, lastError: null, cache: "file" });
  });

  it("the same feed again is unchanged, not a replay", async () => {
    const signed = await signFeed(feedOf({ sequence: 3 }), [key]);
    const loader = loaderWith({ fetch: servedFrom(() => signed).fetch });
    await loader.refresh();
    expect(await loader.refresh()).toEqual({ status: "unchanged", sequence: 3 });
    expect(lines).toEqual([]);
  });

  it("FAST_ADVISORY_FEED as a file: reads it from disk", async () => {
    const file = join(dir, "mirror.json");
    writeFileSync(file, JSON.stringify(await signFeed(feedOf({ sequence: 9 }), [key])));
    const loader = loaderWith({ source: { kind: "file", path: file } });
    expect(await loader.refresh()).toEqual({ status: "updated", sequence: 9 });
  });

  it("off: never fetches and holds no feed", async () => {
    const served = servedFrom(() => new Error("must not fetch"));
    const loader = loaderWith({ source: { kind: "off" }, fetch: served.fetch });
    loader.start();
    await loader.settled();
    expect(await loader.refresh()).toEqual({ status: "off" });
    expect(served.calls).toEqual([]);
    expect(loader.current()).toBeNull();
    loader.stop();
  });

  it("no pinned keys: never fetches", async () => {
    const served = servedFrom(() => new Error("must not fetch"));
    const loader = loaderWith({ keySet: PRODUCTION_KEY_SET, fetch: served.fetch });
    loader.start();
    await loader.settled();
    expect(served.calls).toEqual([]);
    expect(loader.status().lastError).toBe("no advisory keys pinned");
    loader.stop();
  });
});

describe("createAdvisoryLoader(): the last good feed stays in force", () => {
  it("on a fetch failure, a tampered, replayed or expired feed", async () => {
    const good = await signFeed(feedOf({ sequence: 5 }), [key]);
    const tampered = { ...good, payload: good.payload.replace('"sequence":5', '"sequence":6') };
    const replayed = await signFeed(feedOf({ sequence: 4 }), [key]);
    const expired = await signFeed(
      feedOf({ sequence: 7, expiresAt: new Date(Date.now() - 1).toISOString() }),
      [key],
    );
    const queue: (SignedFeed | Error)[] = [good, new Error("offline"), tampered, replayed, expired];
    const loader = loaderWith({ fetch: servedFrom(() => queue.shift() as SignedFeed).fetch });
    expect((await loader.refresh()).status).toBe("updated");
    expect(await loader.refresh()).toMatchObject({ status: "failed" });
    expect(await loader.refresh()).toMatchObject({ status: "rejected", reason: "bad-signature" });
    expect(await loader.refresh()).toMatchObject({ status: "rejected", reason: "replayed" });
    expect(await loader.refresh()).toMatchObject({ status: "rejected", reason: "expired" });
    expect(loader.current()?.sequence).toBe(5);
    expect(loader.status().lastError).toBe("rejected: expired");
    expect(lines.length).toBe(4);
  });

  it("a source that stays down logs once", async () => {
    const loader = loaderWith({ fetch: servedFrom(() => new Error("offline")).fetch });
    await loader.refresh();
    await loader.refresh();
    expect(lines.length).toBe(1);
  });

  it("a non-200 answer is a failure", async () => {
    const loader = loaderWith({ fetch: async () => new Response("nope", { status: 503 }) });
    expect(await loader.refresh()).toMatchObject({ status: "failed", detail: "HTTP 503" });
  });
});

describe("createAdvisoryLoader(): the cache", () => {
  it("a restart starts from the cached feed, which also guards against replay", async () => {
    const signed = await signFeed(feedOf({ sequence: 8 }), [key]);
    await loaderWith({ fetch: servedFrom(() => signed).fetch }).refresh();

    const older = await signFeed(feedOf({ sequence: 2 }), [key]);
    const restarted = loaderWith({ fetch: servedFrom(() => older).fetch });
    restarted.start();
    await restarted.settled();
    restarted.stop();
    expect(restarted.current()?.sequence).toBe(8);
    expect(restarted.status().lastError).toBe("rejected: replayed");
  });

  it("a tampered cache file is ignored", async () => {
    mkdirSync(join(dir, "cache"), { recursive: true });
    const signed = await signFeed(feedOf({ sequence: 8 }), [key]);
    writeFileSync(
      join(dir, "cache", "advisories.json"),
      JSON.stringify({ ...signed, payload: signed.payload.replace("critical", "low") }),
    );
    const loader = loaderWith({ fetch: servedFrom(() => new Error("offline")).fetch });
    loader.start();
    await loader.settled();
    loader.stop();
    expect(loader.current()).toBeNull();
    expect(lines.some((line) => line.includes("ignoring the cached feed"))).toBe(true);
  });

  it("an expired cached feed stays in force, marked stale", async () => {
    const now = Date.now();
    const feed = feedOf({ sequence: 4, expiresAt: new Date(now + 1000).toISOString() }, now);
    mkdirSync(join(dir, "cache"), { recursive: true });
    writeFileSync(
      join(dir, "cache", "advisories.json"),
      JSON.stringify(await signFeed(feed, [key])),
    );
    const loader = loaderWith({
      now: () => now + 5000,
      fetch: servedFrom(() => new Error("offline")).fetch,
    });
    loader.start();
    await loader.settled();
    loader.stop();
    expect(loader.current()?.sequence).toBe(4);
    expect(loader.status().stale).toBe(true);
  });

  it("read-only filesystem: keeps the feed in memory", async () => {
    mkdirSync(join(dir, "cache"), { recursive: true });
    chmodSync(join(dir, "cache"), 0o555);
    const signed = await signFeed(feedOf({ sequence: 2 }), [key]);
    const loader = loaderWith({ fetch: servedFrom(() => signed).fetch });
    expect((await loader.refresh()).status).toBe("updated");
    expect(loader.current()?.sequence).toBe(2);
    expect(loader.status().cache).toBe("memory");
    expect(lines.filter((line) => line.includes("cache not writable")).length).toBe(1);
  });
});

describe("createAdvisoryLoader(): never blocks", () => {
  it("start() returns before a slow fetch settles", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const signed = await signFeed(feedOf({ sequence: 1 }), [key]);
    const loader = loaderWith({
      fetch: async () => {
        await gate;
        return new Response(JSON.stringify(signed));
      },
    });
    const before = performance.now();
    loader.start();
    expect(performance.now() - before).toBeLessThan(50);
    expect(loader.current()).toBeNull();
    release();
    await loader.settled();
    loader.stop();
    expect(loader.current()?.sequence).toBe(1);
  });

  it("checks again on the interval", async () => {
    let sequence = 1;
    const loader = loaderWith({
      intervalMs: 20,
      fetch: async () =>
        new Response(JSON.stringify(await signFeed(feedOf({ sequence: sequence++ }), [key]))),
    });
    loader.start();
    await loader.settled();
    await Bun.sleep(120);
    loader.stop();
    expect(loader.current()?.sequence ?? 0).toBeGreaterThan(1);
  });
});
