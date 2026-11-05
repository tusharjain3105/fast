// PRD-144: preference(name), a writable state over a preference fast.config.ts declares.
// In the browser it starts from what the head script applied and writes through it; on the
// server it answers from the request's cookie, per request, and never from a cache fill.

import type { FastRegister } from "../index";
import { compute, type Computed } from "../reactivity/compute";
import { isSSR } from "../reactivity/env";
import { type State, state } from "../reactivity/state";
import {
  PREFERENCE_COOKIE_MAX_AGE,
  PREFERENCE_COOKIE_PREFIX,
  PREFERENCE_FALLBACK_ATTRIBUTE,
  type PreferenceFallback,
  type PreferenceValue,
} from "./spec";

type RegisteredPreferences = FastRegister extends { config: infer C }
  ? C extends { preferences?: infer P }
    ? NonNullable<P>
    : {}
  : never;

/** A preference name from fast.config.ts; any string before `.fast/routes.d.ts` exists. */
export type PreferenceName = [RegisteredPreferences] extends [never]
  ? string
  : Extract<keyof RegisteredPreferences, string>;

type ValueOf<S> =
  | (S extends { values: readonly (infer V)[] }
      ? V
      : S extends { type: "number" }
        ? number
        : string)
  | (S extends { system: object } ? "system" : never);

/** The values `preference(name)` holds: the declared list, a number or a string, and "system". */
export type PreferenceValueOf<N extends string> = [RegisteredPreferences] extends [never]
  ? PreferenceValue
  : N extends keyof RegisteredPreferences
    ? ValueOf<RegisteredPreferences[N]>
    : never;

/** A preference: read `.value` to track it, write it to apply, store and share a choice. */
export interface Preference<T> {
  /** The choice: a declared value, or "system" to follow the media query. */
  get value(): T;
  /**
   * What is applied to `<html>`: the value, with "system" resolved through the media query,
   * following the OS as it changes. On the server, "system" is the `else` value.
   */
  readonly applied: Exclude<T, "system">;
  /** Applies `next` to `<html>`, stores it in the cookie and tells the other open tabs. */
  set value(next: T);
  peek(): T;
  subscribe(cb: (value: T) => void): () => void;
}

/**
 * What the head script puts on window: the applied choices, a validating setter, and a
 * re-read of the cookie that falls back to the default as a page load does.
 */
interface HeadScriptApi {
  c: Record<string, PreferenceValue>;
  /** Each preference's script entry: q the query, m and e the value for each outcome. */
  p: Record<string, { q?: string; m?: PreferenceValue; e?: PreferenceValue }>;
  s(name: string, value: unknown): boolean;
  r(name: string): void;
}

const CHANNEL = "fast-preferences";

/** The error for a name fast.config.ts does not declare. */
export function _undeclaredPreference(name: string): Error {
  return new Error(
    `preference(${JSON.stringify(name)}): fast.config.ts declares no preference named ${JSON.stringify(name)}.`,
  );
}

type ServerPreference = (name: string) => Preference<PreferenceValue>;

// The server's side lives in ./server.ts, which the server installs, so a browser bundle
// never carries the cookie validator or the cache-fill check.
let serverPreference: ServerPreference = (name) => {
  throw _undeclaredPreference(name);
};

/** Installed by ./server.ts. */
export function _setServerPreference(next: ServerPreference): void {
  serverPreference = next;
}

// ---------------------------------------------------------------------------
// Browser: the head script's choice, written back through it
// ---------------------------------------------------------------------------

interface ClientEntry {
  choice: State<PreferenceValue>;
  applied: Computed<PreferenceValue>;
  handle: Preference<PreferenceValue>;
}

const clientEntries = new Map<string, ClientEntry>();
let channel: BroadcastChannel | null = null;

function headScript(): HeadScriptApi | undefined {
  return (window as { __fastPrefs?: HeadScriptApi }).__fastPrefs;
}

function appliedChoice(api: HeadScriptApi, name: string): PreferenceValue | undefined {
  return Object.hasOwn(api.c, name) ? api.c[name] : undefined;
}

function writeCookie(name: string, value: PreferenceValue): void {
  const secure = Object.is(globalThis.location?.protocol, "https:") ? "; Secure" : "";
  document.cookie =
    `${PREFERENCE_COOKIE_PREFIX}${name}=${encodeURIComponent(String(value))}` +
    `; Path=/; Max-Age=${PREFERENCE_COOKIE_MAX_AGE}; SameSite=Lax${secure}`;
}

// Another tab wrote a preference: its cookie is already ours, so apply it and update the state.
function listen(): void {
  if (channel !== null || typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>): void => {
    const name = event.data;
    const api = headScript();
    // Own names only: "__proto__" or "constructor" names no preference.
    if (typeof name !== "string" || api === undefined || !Object.hasOwn(api.c, name)) return;
    // Read as a page load reads it: a deleted or tampered cookie means the default.
    api.r(name);
    const entry = clientEntries.get(name);
    const value = appliedChoice(api, name);
    if (entry !== undefined && value !== undefined) entry.choice.value = value;
  };
}

// The choice with "system" resolved, following the OS through the same media query the
// head script listens to.
function resolvedState(
  api: HeadScriptApi,
  name: string,
  choice: State<PreferenceValue>,
): Computed<PreferenceValue> {
  const entry = Object.hasOwn(api.p, name) ? api.p[name] : undefined;
  const query = entry?.q;
  if (entry === undefined || query === undefined) return compute(() => choice.value);
  const list = matchMedia(query);
  const matches = state(list.matches);
  list.addEventListener("change", () => {
    matches.value = list.matches;
  });
  return compute(() =>
    Object.is(choice.value, "system")
      ? ((matches.value ? entry.m : entry.e) ?? choice.value)
      : choice.value,
  );
}

function fallbackEntry(name: string): PreferenceFallback | undefined {
  const text = document
    .querySelector(`script[${PREFERENCE_FALLBACK_ATTRIBUTE}]`)
    ?.getAttribute(PREFERENCE_FALLBACK_ATTRIBUTE);
  if (text === null || text === undefined) return undefined;
  try {
    const entries = JSON.parse(text) as Record<string, PreferenceFallback>;
    return Object.hasOwn(entries, name) ? entries[name] : undefined;
  } catch {
    return undefined;
  }
}

// The head script did not run (a policy or an extension blocked it): the configured
// default, a write stored in the cookie for the next page load, which validates it.
function fallbackPreference(name: string): Preference<PreferenceValue> {
  const entry = fallbackEntry(name);
  if (entry === undefined) throw _undeclaredPreference(name);
  const choice = state<PreferenceValue>(entry.d);
  const query = entry.q;
  const list = query === undefined ? undefined : matchMedia(query);
  const matches = state(list?.matches ?? false);
  list?.addEventListener("change", () => {
    matches.value = list.matches;
  });
  const resolved = compute(() =>
    Object.is(choice.value, "system") && query !== undefined
      ? ((matches.value ? entry.m : entry.e) ?? choice.value)
      : choice.value,
  );
  const handle: Preference<PreferenceValue> = {
    get value(): PreferenceValue {
      return choice.value;
    },
    get applied(): PreferenceValue {
      return resolved.value;
    },
    set value(next: PreferenceValue) {
      writeCookie(name, next);
      choice.value = next;
    },
    peek: () => choice.peek(),
    subscribe: (cb) => choice.subscribe(cb),
  };
  clientEntries.set(name, { choice, applied: resolved, handle });
  return handle;
}

function clientPreference(name: string): Preference<PreferenceValue> {
  const existing = clientEntries.get(name);
  if (existing !== undefined) return existing.handle;
  const api = headScript();
  if (api === undefined) return fallbackPreference(name);
  // What the head script applied before the body painted: starting from it, hydration
  // leaves <html> as it is.
  const applied = appliedChoice(api, name);
  if (applied === undefined) throw _undeclaredPreference(name);
  const choice = state<PreferenceValue>(applied);
  const resolved = resolvedState(api, name, choice);
  const handle: Preference<PreferenceValue> = {
    get value(): PreferenceValue {
      return choice.value;
    },
    get applied(): PreferenceValue {
      return resolved.value;
    },
    set value(next: PreferenceValue) {
      if (!(typeof next === "string" || typeof next === "number") || !api.s(name, next)) {
        throw new Error(
          `preference(${JSON.stringify(name)}): ${JSON.stringify(next)} is not a value fast.config.ts allows.`,
        );
      }
      writeCookie(name, next);
      choice.value = appliedChoice(api, name) ?? next;
      channel?.postMessage(name);
    },
    peek: () => choice.peek(),
    subscribe: (cb) => choice.subscribe(cb),
  };
  clientEntries.set(name, { choice, applied: resolved, handle });
  listen();
  return handle;
}

/**
 * A preference from fast.config.ts as a writable state, typed from the config:
 * `preference("theme").value = "dark"` applies it to `<html>`, stores it in the
 * `fast-pref-theme` cookie and updates the other open tabs. On the server it reads the
 * request's cookie on an ssr page, and the default on a cached one.
 */
export function preference<N extends PreferenceName>(name: N): Preference<PreferenceValueOf<N>> {
  const handle = isSSR ? serverPreference(name) : clientPreference(name);
  return handle as Preference<PreferenceValueOf<N>>;
}

/** Forgets the browser's preference states and closes the channel, between tests. */
export function _resetPreferences(): void {
  clientEntries.clear();
  channel?.close();
  channel = null;
}
