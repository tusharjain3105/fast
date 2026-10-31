// PRD-140: the persist option of state() and store(). A persisted value is kept in
// localStorage, sessionStorage or a cookie as `{ v, data }` JSON, restored on load, saved
// once per tick after writes and synced across tabs.
//
// First paint: the server cannot read local or session storage, so it renders the initial
// value and the browser applies the stored one right after hydration, never before, so the
// DOM it adopts matches. A cookie the server reads per request (the same request cookies
// preference() uses), so it renders the stored value and the browser hydrates with it.

import { onScopeDispose } from "./cleanup";
import { _isDev, _readBootState, isHydrating, isSSR } from "./env";
import { currentRequestKey, insideRequest } from "./request-scope";

export type PersistStorage = "local" | "session" | "cookie";

export interface PersistOptions<T> {
  /** The storage key; stored as `fast:<key>`, or the cookie `fast-state-<key>`. */
  key: string;
  /** "local" (default), "session", or "cookie" for a value the server renders. */
  storage?: PersistStorage;
  /** The stored shape's version, 1 by default. Bump it when the shape changes. */
  version?: number;
  /** Turns a value stored by an older version into the current shape. */
  // oxlint-disable-next-line typescript/no-explicit-any -- a value stored by an older version has no type here
  migrate?: (old: any, fromVersion: number) => NoInfer<T>;
}

/** A storage key (local storage), or the full options. */
export type Persist<T> = string | PersistOptions<T>;

/** What a persisted primitive hands over: how to put a value in place, and read it back. */
interface PersistTarget<T> {
  /** Puts a restored value in place, notifying readers. */
  apply(value: T): void;
  /** The current value, to save. */
  current(): T;
}

export interface Persisted<T> {
  /** The value to start from: the stored one when it can be applied now, else the initial. */
  start: T;
  /**
   * Cookie storage on the server: the current request's stored value, or undefined
   * outside a request and in a cache fill. Null for every other case.
   */
  serverValue: (() => T | undefined) | null;
  /** Called after each accepted write. */
  written(): void;
  /** Wires the built primitive in: deferred restores and other tabs reach it through this. */
  connect(target: PersistTarget<T>): void;
}

/** The largest cookie (name and value) browsers keep. */
export const COOKIE_LIMIT = 4096;
/** The channel a cookie write is announced on, for the other open tabs. */
export const PERSIST_CHANNEL = "fast-persist";
/** The hydration state entry listing the cookies a server render read. */
export const PERSISTED_COOKIES_KEY = "__fastPersisted";

const STORAGE_PREFIX = "fast:";
// RFC 6265 cookie names are tokens, which cannot hold ":".
const COOKIE_PREFIX = "fast-state-";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
// The attribute fast puts on a root it is about to hydrate (HYDRATE_ROOT_ATTRIBUTE in the CLI).
const HYDRATE_ROOT_ATTRIBUTE = "data-fast-hydrate";

interface Spec<T> {
  key: string;
  storage: PersistStorage;
  version: number;
  migrate: PersistOptions<T>["migrate"];
}

function specOf<T>(option: Persist<T>): Spec<T> {
  const options = typeof option === "string" ? { key: option } : option;
  if (typeof options.key !== "string" || options.key === "") {
    throw new Error("[fast] persist: the key must be a non-empty string.");
  }
  return {
    key: options.key,
    storage: options.storage ?? "local",
    version: options.version ?? 1,
    migrate: options.migrate,
  };
}

function cookieName(key: string): string {
  return COOKIE_PREFIX + encodeURIComponent(key);
}

// ---------------------------------------------------------------------------
// Reading and writing the stored text
// ---------------------------------------------------------------------------

type Restored<T> = { value: T; migrated: boolean };

let warnedFailure = false;

// Quota, private mode, a blocked storage: logged once in dev, and the app keeps the value in memory.
function storageFailed(what: string, error: unknown): void {
  if (warnedFailure || !_isDev()) return;
  warnedFailure = true;
  console.warn(`[fast] persist: ${what} failed, the value is kept in memory only.`, error);
}

function storageArea(storage: "local" | "session"): Storage | undefined {
  const area = storage === "local" ? globalThis.localStorage : globalThis.sessionStorage;
  return area ?? undefined;
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split("; ")) {
    const at = part.indexOf("=");
    if (at === -1 || part.slice(0, at) !== name) continue;
    try {
      return decodeURIComponent(part.slice(at + 1));
    } catch {
      return null;
    }
  }
  return null;
}

function readText<T>(spec: Spec<T>): string | null {
  try {
    if (spec.storage === "cookie") return readCookie(cookieName(spec.key));
    return storageArea(spec.storage)?.getItem(STORAGE_PREFIX + spec.key) ?? null;
  } catch (error) {
    storageFailed("reading storage", error);
    return null;
  }
}

/** The value in `text`: the current version's data, or an older one migrated. */
function parse<T>(
  spec: Spec<T>,
  text: string | null,
  fits: (value: unknown) => boolean,
): Restored<T> | undefined {
  if (text === null) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== "object" || !Object.hasOwn(parsed, "data")) {
    return undefined;
  }
  const { v, data } = parsed as { v: unknown; data: unknown };
  if (typeof v !== "number") return undefined;
  if (Object.is(v, spec.version))
    return fits(data) ? { value: data as T, migrated: false } : undefined;
  if (spec.migrate === undefined) return undefined;
  try {
    const value = spec.migrate(data, v);
    return fits(value) ? { value, migrated: true } : undefined;
  } catch (error) {
    if (_isDev())
      console.error(`[fast] persist "${spec.key}": migrate threw; using the initial value.`, error);
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Duplicate keys (dev)
// ---------------------------------------------------------------------------

const sitesByKey = new Map<string, string>();

// The file that made the state: the first frame outside the reactivity primitives. By file,
// not line: a component makes it again from the same place, and a module `fast dev` reloads
// after an edit makes it again from a line that may have moved.
function creationSite(): string {
  const frames = (new Error().stack ?? "").split("\n").slice(1);
  const frame =
    frames.find((line) => !/\/reactivity\/(?:persist|state|store)\.[jt]s/.test(line)) ?? "";
  const location = frame
    .trim()
    .replace(/^at\s+/, "")
    .replace(/^[^(]*\(/, "")
    .replace(/^[^@]*@/, "")
    .replace(/\)$/, "");
  return location.replace(/(?::\d+){1,2}$/, "").replace(/\?.*$/, "");
}

function checkDuplicate(spec: Spec<unknown>): void {
  if (!_isDev()) return;
  // Local and cookie values share no storage, nor do local and session ones.
  const id = `${spec.storage}:${spec.key}`;
  const site = creationSite();
  const known = sitesByKey.get(id);
  if (known === undefined) {
    sitesByKey.set(id, site);
    return;
  }
  if (known === site) return;
  console.error(
    `[fast] persist: two persisted states use the ${spec.storage} key "${spec.key}".\n` +
      `  first made ${known}\n  then made ${site}\n` +
      `  They would overwrite each other's saved value: give each its own key.`,
  );
}

// ---------------------------------------------------------------------------
// Server: cookie storage reads the request's cookie
// ---------------------------------------------------------------------------

/** The request's cookie; undefined outside a request and in a cache fill. */
type CookieProbe = (name: string) => { value: string | undefined } | undefined;

let cookieProbe: CookieProbe = () => undefined;

/** Installed by ssr/render.ts, which owns the request scope. */
export function _setPersistCookieProbe(next: CookieProbe): void {
  cookieProbe = next;
}

const cookiesReadByRequest = new WeakMap<object, Set<string>>();

/** The persisted cookies the current request's render read, for the hydration state. */
export function _persistedCookiesRead(): readonly string[] {
  if (!insideRequest()) return [];
  return [...(cookiesReadByRequest.get(currentRequestKey()) ?? [])].sort();
}

function serverReader<T>(
  spec: Spec<T>,
  initial: T,
  fits: (value: unknown) => boolean,
): () => T | undefined {
  const name = cookieName(spec.key);
  // One parse per request, so a store's nested members keep their identity within it.
  const byRequest = new WeakMap<object, T>();
  return () => {
    const cookie = cookieProbe(name);
    if (cookie === undefined) return undefined;
    const request = currentRequestKey();
    if (byRequest.has(request)) return byRequest.get(request);
    // Listed only when sent: with none the render shows the initial value, and the browser
    // applies whatever it holds after hydration, as for local storage.
    if (cookie.value !== undefined) {
      let read = cookiesReadByRequest.get(request);
      if (read === undefined) cookiesReadByRequest.set(request, (read = new Set()));
      read.add(name);
    }
    const value = parse(spec, cookie.value ?? null, fits)?.value ?? initial;
    byRequest.set(request, value);
    return value;
  };
}

// ---------------------------------------------------------------------------
// Browser: restore after hydration
// ---------------------------------------------------------------------------

// The cookies the hydration running now was rendered from: a navigation partial has its own.
let hydrationCookies: unknown;

/** Called by hydration with the state it adopts, before the components run. */
export function _beginPersistedHydration(data: Record<string, unknown>): void {
  hydrationCookies = Object.hasOwn(data, PERSISTED_COOKIES_KEY) ? data[PERSISTED_COOKIES_KEY] : [];
}

// Before hydration (a module-level state) the page's own state script says; during it, the
// state being hydrated.
function serverReadCookie(name: string): boolean {
  const list = isHydrating ? hydrationCookies : _readBootState(PERSISTED_COOKIES_KEY);
  return Array.isArray(list) && list.includes(name);
}

let pendingRestores: (() => void)[] = [];
let appHydrated = false;

function hydrationPending(): boolean {
  if (isHydrating) return true;
  if (appHydrated || typeof document === "undefined") return false;
  return document.getElementById("root")?.hasAttribute(HYDRATE_ROOT_ATTRIBUTE) ?? false;
}

/**
 * Called by hydrateApp() and a navigation's partial hydration once the DOM is adopted:
 * applies the stored values that waited for it.
 */
export function _restorePersistedAfterHydration(app: boolean): void {
  if (app) appHydrated = true;
  const restores = pendingRestores;
  pendingRestores = [];
  for (const restore of restores) restore();
}

// ---------------------------------------------------------------------------
// Browser: other tabs
// ---------------------------------------------------------------------------

type Listener = () => void;
const listenersByKey = new Map<string, Set<Listener>>();
let channel: BroadcastChannel | null = null;
let listeningToStorage = false;

function onStorage(event: StorageEvent): void {
  const key = event.key;
  if (typeof key !== "string" || !key.startsWith(STORAGE_PREFIX)) return;
  if (event.storageArea && event.storageArea !== globalThis.localStorage) return;
  for (const listener of listenersByKey.get(`local:${key.slice(STORAGE_PREFIX.length)}`) ?? []) {
    listener();
  }
}

function onChannelMessage(event: MessageEvent<unknown>): void {
  if (typeof event.data !== "string") return;
  for (const listener of listenersByKey.get(`cookie:${event.data}`) ?? []) listener();
}

function listen(spec: Spec<unknown>, listener: Listener): void {
  if (spec.storage === "session") return;
  if (spec.storage === "local") {
    if (!listeningToStorage && typeof window !== "undefined") {
      listeningToStorage = true;
      window.addEventListener("storage", onStorage as EventListener);
    }
  } else if (channel === null && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(PERSIST_CHANNEL);
    channel.onmessage = onChannelMessage;
  }
  const id = `${spec.storage}:${spec.key}`;
  let listeners = listenersByKey.get(id);
  if (listeners === undefined) listenersByKey.set(id, (listeners = new Set()));
  listeners.add(listener);
  // A persisted state made inside a part of the page stops listening when the part goes.
  onScopeDispose(() => listeners.delete(listener));
}

// ---------------------------------------------------------------------------
// The persistence of one state() or store()
// ---------------------------------------------------------------------------

/**
 * Sets up `option` for a primitive starting at `initial`. `fits` says whether a stored
 * value can stand for this primitive (a store needs an object of the same kind).
 */
export function _persist<T>(
  option: Persist<T>,
  initial: T,
  fits: (value: unknown) => boolean,
  copy: (value: T) => T,
): Persisted<T> {
  const spec = specOf(option);
  checkDuplicate(spec as Spec<unknown>);
  if (isSSR) {
    return {
      start: initial,
      serverValue: spec.storage === "cookie" ? serverReader(spec, initial, fits) : null,
      written: () => {},
      connect: () => {},
    };
  }

  // Another tab clearing the key brings back the initial value, which a store has since edited.
  const pristine = copy(initial);
  let target: PersistTarget<T> | null = null;
  let restoring = false;
  let saveScheduled = false;

  function save(): void {
    saveScheduled = false;
    if (target === null) return;
    let text: string;
    try {
      text = JSON.stringify({ v: spec.version, data: target.current() });
    } catch (error) {
      storageFailed("serializing the value", error);
      return;
    }
    if (spec.storage === "cookie") {
      saveCookie(text);
      return;
    }
    try {
      storageArea(spec.storage)?.setItem(STORAGE_PREFIX + spec.key, text);
    } catch (error) {
      storageFailed("writing storage", error);
    }
  }

  function saveCookie(text: string): void {
    const name = cookieName(spec.key);
    const value = encodeURIComponent(text);
    if (name.length + 1 + value.length > COOKIE_LIMIT) {
      if (_isDev()) {
        console.error(
          `[fast] persist "${spec.key}": the cookie would be ${name.length + 1 + value.length} bytes, over the 4 KB browsers keep. ` +
            `The value is kept in memory only; use storage: "local" for large values.`,
        );
      }
      return;
    }
    const secure = Object.is(globalThis.location?.protocol, "https:") ? "; Secure" : "";
    document.cookie = `${name}=${value}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
    channel?.postMessage(spec.key);
  }

  function scheduleSave(): void {
    if (saveScheduled) return;
    saveScheduled = true;
    queueMicrotask(save);
  }

  function apply(restored: Restored<T> | undefined): void {
    if (restored === undefined || target === null) return;
    restoring = true;
    try {
      target.apply(restored.value);
    } finally {
      restoring = false;
    }
    if (restored.migrated) scheduleSave();
  }

  function fromOtherTab(): void {
    if (target === null) return;
    const text = readText(spec);
    if (text === null) {
      restoring = true;
      try {
        target.apply(copy(pristine));
      } finally {
        restoring = false;
      }
      return;
    }
    // Another tab's write is already stored: apply it without saving it back.
    const restored = parse(spec, text, fits);
    if (restored !== undefined) apply({ value: restored.value, migrated: false });
  }

  // A cookie the server rendered from is read now, so hydration matches the server.
  const serverRendered = spec.storage === "cookie" && serverReadCookie(cookieName(spec.key));
  const defer = !serverRendered && hydrationPending();
  let start = initial;
  let migratedAtStart = false;
  if (defer) {
    pendingRestores.push(() => apply(parse(spec, readText(spec), fits)));
  } else {
    const restored = parse(spec, readText(spec), fits);
    if (restored !== undefined) {
      start = restored.value;
      migratedAtStart = restored.migrated;
    }
  }

  return {
    start,
    serverValue: null,
    written(): void {
      if (!restoring) scheduleSave();
    },
    connect(next: PersistTarget<T>): void {
      target = next;
      listen(spec as Spec<unknown>, fromOtherTab);
      if (migratedAtStart) scheduleSave();
    },
  };
}

/** Forgets keys, waiting restores and listeners, between tests. */
export function _resetPersisted(): void {
  sitesByKey.clear();
  pendingRestores = [];
  hydrationCookies = undefined;
  appHydrated = false;
  warnedFailure = false;
  listenersByKey.clear();
  channel?.close();
  channel = null;
  if (listeningToStorage && typeof window !== "undefined") {
    window.removeEventListener("storage", onStorage as EventListener);
  }
  listeningToStorage = false;
}
