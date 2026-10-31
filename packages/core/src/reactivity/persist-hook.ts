// PRD-140: what state(), store() and hydration need of persist on every page. The rest of
// persist (storage, saving, cookies, other tabs, migrations) is ./persist.ts, which an app
// that never persists does not ship: a build adds it to the client entry only when the app's
// source uses `persist:`, and otherwise it is fetched the first time a state asks for it.

import { _readBootState, isHydrating } from "./env";
import { currentRequestKey, insideRequest } from "./request-scope";
import type { Persist, Persisted } from "./persist";

/** Where the server lists the persisted cookies it rendered from, in the page's state. */
export const PERSISTED_COOKIES_KEY = "__fastPersisted";

// The attribute fast puts on a root it is about to hydrate (HYDRATE_ROOT_ATTRIBUTE in the CLI).
const HYDRATE_ROOT_ATTRIBUTE = "data-fast-hydrate";

// ---------------------------------------------------------------------------
// Server: the request's cookies (ssr/render.ts installs the probe, and lists what was read)
// ---------------------------------------------------------------------------

/** The request's cookie; undefined outside a request and in a cache fill. */
type CookieProbe = (name: string) => { value: string | undefined } | undefined;

let cookieProbe: CookieProbe = () => undefined;

/** Installed by ssr/render.ts, which owns the request scope. */
export function _setPersistCookieProbe(next: CookieProbe): void {
  cookieProbe = next;
}

export function _probePersistCookie(name: string): { value: string | undefined } | undefined {
  return cookieProbe(name);
}

const cookiesReadByRequest = new WeakMap<object, Set<string>>();

export function _notePersistedCookieRead(request: object, name: string): void {
  let read = cookiesReadByRequest.get(request);
  if (read === undefined) cookiesReadByRequest.set(request, (read = new Set()));
  read.add(name);
}

/** The persisted cookies the current request's render read, for the hydration state. */
export function _persistedCookiesRead(): readonly string[] {
  if (!insideRequest()) return [];
  return [...(cookiesReadByRequest.get(currentRequestKey()) ?? [])].sort();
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

/**
 * Whether the server rendered from cookie `name`. Before hydration (a module-level state) the
 * page's own state script says; during it, the state being hydrated.
 */
export function _serverReadCookie(name: string): boolean {
  const list = isHydrating ? hydrationCookies : _readBootState(PERSISTED_COOKIES_KEY);
  return Array.isArray(list) && list.includes(name);
}

let pendingRestores: (() => void)[] = [];
let appHydrated = false;

/** Whether a stored value has to wait: the page is being, or is about to be, hydrated. */
export function _hydrationPending(): boolean {
  if (isHydrating) return true;
  if (appHydrated || typeof document === "undefined") return false;
  return document.getElementById("root")?.hasAttribute(HYDRATE_ROOT_ATTRIBUTE) ?? false;
}

/** Runs `restore` once hydration has adopted the DOM. */
export function _queueRestore(restore: () => void): void {
  pendingRestores.push(restore);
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
// The rest of persist, installed when ./persist.ts is imported
// ---------------------------------------------------------------------------

type PersistFn = <T>(
  option: Persist<T>,
  initial: T,
  fits: (value: unknown) => boolean,
  copy: (value: T) => T,
) => Persisted<T>;

let runtime: PersistFn | null = null;
let loading: Promise<PersistFn> | null = null;

/** ./persist.ts registers itself here when it is first imported. */
export function _installPersistRuntime(persist: PersistFn): void {
  runtime = persist;
}

function loadRuntime(): Promise<PersistFn> {
  loading ??= import("./persist").then((code) => {
    runtime = code._persist;
    return runtime;
  });
  return loading;
}

/** Test-only: forget the installed code, as on a page that has not fetched it yet. */
export async function _setPersistRuntimeLoaded(loaded: boolean): Promise<void> {
  if (loaded) {
    await loadRuntime();
    return;
  }
  runtime = null;
  loading = null;
}

/**
 * The persisted half of a state or store. With ./persist.ts loaded (the server, `fast dev`, and a
 * build whose app uses `persist:`) it is set up now; otherwise the primitive starts from its
 * initial value and the stored one is applied when the code arrives, as after hydration.
 */
export function _persistHook<T>(
  option: Persist<T>,
  initial: T,
  fits: (value: unknown) => boolean,
  copy: (value: T) => T,
): Persisted<T> {
  if (runtime !== null) return runtime(option, initial, fits, copy);

  let real: Persisted<T> | null = null;
  let target: Parameters<Persisted<T>["connect"]>[0] | null = null;
  let writtenEarly = false;

  function wire(persisted: Persisted<T>, to: NonNullable<typeof target>): void {
    // A write made while the code loaded is kept and saved; otherwise the stored value applies.
    if (!writtenEarly && !Object.is(persisted.start, initial)) to.apply(persisted.start);
    persisted.connect(to);
    if (writtenEarly) persisted.written();
  }

  void loadRuntime().then((persist) => {
    real = persist(option, initial, fits, copy);
    if (target !== null) wire(real, target);
  });

  return {
    start: initial,
    serverValue: null,
    written(): void {
      if (real === null) writtenEarly = true;
      else real.written();
    },
    connect(next): void {
      target = next;
      if (real !== null) wire(real, next);
    },
  };
}

/** Forgets the hydration bookkeeping between tests (./persist.ts resets the rest). */
export function _resetPersistHook(): void {
  pendingRestores = [];
  hydrationCookies = undefined;
  appHydrated = false;
}
