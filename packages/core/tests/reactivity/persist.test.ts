// PRD-140: the persist option on state() and store() in the browser: local and session
// storage, versions, failures, duplicate keys, and other tabs.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { compute } from "../../src/reactivity/compute";
import { withTracking } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { _resetPersisted, PERSIST_CHANNEL } from "../../src/reactivity/persist";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";
import { persistedElsewhere } from "../fixtures/persist/other-site";

// A Storage over a Map that counts calls and can be told to throw.
interface FakeStorage extends Storage {
  sets: [string, string][];
  gets: number;
  throwOn: "get" | "set" | null;
}

function fakeStorage(seed: Record<string, string> = {}): FakeStorage {
  const data = new Map(Object.entries(seed));
  const fake = {
    sets: [] as [string, string][],
    gets: 0,
    throwOn: null as "get" | "set" | null,
    get length(): number {
      return data.size;
    },
    clear: (): void => data.clear(),
    key: (index: number): string | null => [...data.keys()][index] ?? null,
    getItem(key: string): string | null {
      fake.gets++;
      if (fake.throwOn === "get") throw new Error("SecurityError");
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      if (fake.throwOn === "set") throw new Error("QuotaExceededError");
      fake.sets.push([key, value]);
      data.set(key, value);
    },
    removeItem(key: string): void {
      data.delete(key);
    },
  };
  return fake as unknown as FakeStorage;
}

let local: FakeStorage;
let session: FakeStorage;

function install(localSeed: Record<string, string> = {}, sessionSeed = {}): void {
  local = fakeStorage(localSeed);
  session = fakeStorage(sessionSeed);
  Object.defineProperty(globalThis, "localStorage", { value: local, configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: session, configurable: true });
}

function stored(value: unknown, version = 1): string {
  return JSON.stringify({ v: version, data: value });
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function clearCookies(): void {
  for (const cookie of document.cookie.split("; ")) {
    const name = cookie.split("=")[0];
    if (name) document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

function setup(): void {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    "http://localhost:3000/",
  );
  _setSSR(false);
  _resetPersisted();
  install();
  clearCookies();
  document.body.innerHTML = "";
}

function teardown(): void {
  _resetPersisted();
  _setSSR(true);
}

// ---------------------------------------------------------------------------
// Task 1: restore and save, local and session
// ---------------------------------------------------------------------------

describe("state(): persist, restore and save", () => {
  beforeEach(setup);
  afterEach(teardown);

  it("restores the stored value on load", () => {
    install({ "fast:count": stored(5) });
    const count = state(0, { persist: "count" });
    expect(count.value).toBe(5);
  });

  it("no stored value: holds the initial value", () => {
    const count = state(3, { persist: "count" });
    expect(count.value).toBe(3);
  });

  it("no localStorage at all: holds the initial value and keeps working in memory", async () => {
    Object.defineProperty(globalThis, "localStorage", { value: undefined, configurable: true });
    const count = state(3, { persist: "count" });
    count.value = 4;
    await tick();
    expect(count.value).toBe(4);
  });

  it("saves after a write, one save per tick for several writes", async () => {
    const count = state(0, { persist: "count" });
    count.value = 1;
    count.value = 2;
    count.value = 3;
    expect(local.sets).toEqual([]);
    await tick();
    expect(local.sets).toEqual([["fast:count", stored(3)]]);
    count.value = 4;
    await tick();
    expect(local.sets).toHaveLength(2);
  });

  it("restoring does not write the value back", async () => {
    install({ "fast:count": stored(5) });
    state(0, { persist: "count" });
    await tick();
    expect(local.sets).toEqual([]);
  });

  it('storage: "session" uses sessionStorage', async () => {
    install({}, { "fast:tab": stored("b") });
    const tab = state("a", { persist: { key: "tab", storage: "session" } });
    expect(tab.value).toBe("b");
    tab.value = "c";
    await tick();
    expect(session.sets).toEqual([["fast:tab", stored("c")]]);
    expect(local.sets).toEqual([]);
  });

  it("a restored value notifies nothing and is read like any other", () => {
    install({ "fast:count": stored(5) });
    const count = state(0, { persist: "count" });
    const doubled = compute(() => count.value * 2);
    expect(doubled.value).toBe(10);
    let runs = 0;
    withTracking(
      () => runs++,
      () => count.value,
    );
    count.value = 6;
    expect(runs).toBe(1);
  });

  it("without persist: storage is never touched", async () => {
    const count = state(0);
    count.value = 1;
    const user = store({ name: "a" });
    user.name = "b";
    await tick();
    expect(local.gets).toBe(0);
    expect(local.sets).toEqual([]);
  });
});

describe("store(): persist, the whole store as one value", () => {
  beforeEach(setup);
  afterEach(teardown);

  it("restores the stored object", () => {
    install({ "fast:post-draft": stored({ title: "Hi", body: "there" }) });
    const draft = store({ title: "", body: "" }, { persist: "post-draft" });
    expect(draft.title).toBe("Hi");
    expect(draft.body).toBe("there");
  });

  it("writes to any path save the whole store once per tick", async () => {
    const draft = store({ title: "", body: "", tags: [] as string[] }, { persist: "post-draft" });
    draft.title = "a";
    draft.body = "b";
    draft.tags.push("x");
    await tick();
    expect(local.sets).toEqual([
      ["fast:post-draft", stored({ title: "a", body: "b", tags: ["x"] })],
    ]);
  });

  it("a delete saves too", async () => {
    const bag = store<Record<string, number>>({ a: 1, b: 2 }, { persist: "bag" });
    delete bag.a;
    await tick();
    expect(local.sets).toEqual([["fast:bag", stored({ b: 2 })]]);
  });

  it("a stored value of another shape (not an object) reads as the initial value", () => {
    install({ "fast:post-draft": stored("text") });
    const draft = store({ title: "" }, { persist: "post-draft" });
    expect(draft.title).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Task 1: versions, bad data, failing storage, duplicate keys
// ---------------------------------------------------------------------------

describe("persist: version and migrate", () => {
  beforeEach(setup);
  afterEach(teardown);

  it("migrates an older version once and saves it", async () => {
    install({ "fast:prefs": stored({ compact: true }, 1) });
    const calls: number[] = [];
    const prefs = store(
      { density: "comfortable" as "comfortable" | "compact" },
      {
        persist: {
          key: "prefs",
          version: 2,
          migrate: (old, from) => {
            calls.push(from);
            return from === 1 ? { density: old.compact ? "compact" : "comfortable" } : old;
          },
        },
      },
    );
    expect(prefs.density).toBe("compact");
    expect(calls).toEqual([1]);
    await tick();
    expect(local.sets).toEqual([["fast:prefs", stored({ density: "compact" }, 2)]]);
  });

  it("an older version with no migrate reads as the initial value, overwritten on the next write", async () => {
    install({ "fast:count": stored(5, 1) });
    const count = state(0, { persist: { key: "count", version: 2 } });
    expect(count.value).toBe(0);
    count.value = 1;
    await tick();
    expect(local.sets).toEqual([["fast:count", stored(1, 2)]]);
  });

  it("a migrate that throws reads as the initial value", () => {
    install({ "fast:count": stored(5, 1) });
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      const count = state(0, {
        persist: {
          key: "count",
          version: 2,
          migrate: () => {
            throw new Error("bad");
          },
        },
      });
      expect(count.value).toBe(0);
    } finally {
      error.mockRestore();
    }
  });

  it("bad JSON or an unwrapped value reads as the initial value", () => {
    install({ "fast:a": "{not json", "fast:b": "5", "fast:c": JSON.stringify({ data: 1 }) });
    expect(state(0, { persist: "a" }).value).toBe(0);
    expect(state(0, { persist: "b" }).value).toBe(0);
    expect(state(0, { persist: "c" }).value).toBe(0);
  });
});

describe("persist: failures never break the app", () => {
  let warn: ReturnType<typeof spyOn>;
  beforeEach(() => {
    setup();
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    teardown();
  });

  it("a storage that throws on read: the initial value", () => {
    local.throwOn = "get";
    expect(state(7, { persist: "count" }).value).toBe(7);
  });

  it("a storage that throws on write: works in memory and warns once", async () => {
    local.throwOn = "set";
    const count = state(0, { persist: "count" });
    count.value = 1;
    await tick();
    count.value = 2;
    await tick();
    expect(count.value).toBe(2);
    const persistWarnings = warn.mock.calls.filter((call: unknown[]) =>
      String(call[0]).includes("persist"),
    );
    expect(persistWarnings).toHaveLength(1);
  });

  it("a value JSON cannot hold: works in memory", async () => {
    const holder = state<{ self?: unknown }>({}, { persist: "cyclic" });
    const cyclic: { self?: unknown } = {};
    cyclic.self = cyclic;
    holder.value = cyclic;
    await tick();
    expect(holder.value).toBe(cyclic);
    expect(local.sets).toEqual([]);
  });
});

describe("persist: duplicate keys", () => {
  let error: ReturnType<typeof spyOn>;
  beforeEach(() => {
    setup();
    error = spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    error.mockRestore();
    teardown();
  });

  it("two persisted states in different files with one key: a dev error", () => {
    state(0, { persist: "same" });
    persistedElsewhere("same");
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain('"same"');
  });

  it("one file making the state again (a component, a reloaded module): no error", () => {
    for (let i = 0; i < 3; i++) state(0, { persist: "again" });
    state(0, { persist: "again" });
    expect(error).not.toHaveBeenCalled();
  });

  it("the same key in local and session storage: no error", () => {
    state(0, { persist: { key: "both", storage: "local" } });
    state(0, { persist: { key: "both", storage: "session" } });
    expect(error).not.toHaveBeenCalled();
  });
});

describe("persist: SSR", () => {
  it("SSR mode: a local persisted state holds its initial value, ignores writes, and reads no storage", () => {
    _setSSR(true);
    _resetPersisted();
    install({ "fast:count": stored(5) });
    const count = state(0, { persist: "count" });
    expect(count.value).toBe(0);
    count.value = 9;
    expect(count.value).toBe(0);
    const draft = store({ title: "" }, { persist: "draft" });
    draft.title = "x";
    expect(draft.title).toBe("");
    expect(local.gets).toBe(0);
    _resetPersisted();
    _setSSR(false);
  });
});

// ---------------------------------------------------------------------------
// Task 3: other tabs
// ---------------------------------------------------------------------------

// Another tab wrote `key`: the shared storage holds it, and this tab gets the event.
function storageEvent(key: string, newValue: string | null): void {
  if (newValue === null) local.removeItem(key);
  else {
    local.setItem(key, newValue);
    local.sets.length = 0;
  }
  const event = new Event("storage") as Event & { key: string; newValue: string | null };
  Object.defineProperty(event, "key", { value: key });
  Object.defineProperty(event, "newValue", { value: newValue });
  window.dispatchEvent(event);
}

describe("persist: other tabs", () => {
  beforeEach(setup);
  afterEach(teardown);

  it("local: another tab's write updates the state and is not saved back", async () => {
    const count = state(0, { persist: "count" });
    const seen: number[] = [];
    count.subscribe((value) => seen.push(value));
    storageEvent("fast:count", stored(8));
    await tick();
    expect(count.value).toBe(8);
    expect(seen).toEqual([8]);
    expect(local.sets).toEqual([]);
  });

  it("local: another tab's store write replaces the store's members", () => {
    const draft = store<{ title: string; body?: string }>(
      { title: "", body: "x" },
      { persist: "draft" },
    );
    let titles = 0;
    withTracking(
      () => titles++,
      () => draft.title,
    );
    storageEvent("fast:draft", stored({ title: "From tab" }));
    expect(draft.title).toBe("From tab");
    expect("body" in draft).toBe(false);
    expect(titles).toBe(1);
  });

  it("local: another tab cleared the key: back to the initial value", () => {
    install({ "fast:count": stored(5) });
    const count = state(0, { persist: "count" });
    storageEvent("fast:count", null);
    expect(count.value).toBe(0);
  });

  it("local: other keys and bad data are ignored", () => {
    const count = state(1, { persist: "count" });
    storageEvent("fast:other", stored(5));
    storageEvent("fast:count", "{nope");
    expect(count.value).toBe(1);
  });

  it("session: no sync, a tab's session is its own", () => {
    const tab = state("a", { persist: { key: "tab", storage: "session" } });
    storageEvent("fast:tab", stored("b"));
    expect(tab.value).toBe("a");
  });

  it("cookie: a write tells the other tabs, which read the cookie", async () => {
    const theme = state<"light" | "dark">("light", {
      persist: { key: "theme", storage: "cookie" },
    });
    const other = new BroadcastChannel(PERSIST_CHANNEL);
    const received = new Promise<unknown>((resolve) => {
      other.onmessage = (event: MessageEvent<unknown>): void => resolve(event.data);
    });
    theme.value = "dark";
    expect(await received).toBe("theme");
    other.close();
  });

  it("cookie: another tab's message applies the shared cookie", async () => {
    const theme = state<"light" | "dark">("light", {
      persist: { key: "theme", storage: "cookie" },
    });
    document.cookie = `fast-state-theme=${encodeURIComponent(stored("dark"))}; Path=/`;
    const other = new BroadcastChannel(PERSIST_CHANNEL);
    other.postMessage("theme");
    other.close();
    for (let i = 0; i < 20 && theme.value !== "dark"; i++) await tick();
    expect(theme.value).toBe("dark");
  });
});
