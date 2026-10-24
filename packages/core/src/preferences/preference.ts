// PRD-144: preference(name), a writable state over a preference fast.config.ts declares.
// In the browser it starts from what the head script applied and writes through it; on the
// server it answers from the request's cookie, per request, and never from a cache fill.

import type { FastRegister } from "../index";
import { isSSR } from "../reactivity/env";
import { type State, state } from "../reactivity/state";
import { serverStorage } from "../server/context";
import { isTrackedFill } from "../ssr/request-reads";
import {
  PREFERENCE_COOKIE_MAX_AGE,
  PREFERENCE_COOKIE_PREFIX,
  type PreferenceSpec,
  type PreferenceValue,
  validPreference,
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
  get value(): T;
  /** Applies `next` to `<html>`, stores it in the cookie and tells the other open tabs. */
  set value(next: T);
  peek(): T;
  subscribe(cb: (value: T) => void): () => void;
}

/** What the head script puts on window: the applied choices, and a validating setter. */
interface HeadScriptApi {
  c: Record<string, PreferenceValue>;
  s(name: string, value: unknown): boolean;
}

const CHANNEL = "fast-preferences";

const specs = new Map<string, PreferenceSpec>();

/** The server's copy of the declared preferences, set once from fast.config.ts. */
export function _setPreferenceSpecs(list: readonly PreferenceSpec[]): void {
  specs.clear();
  for (const spec of list) specs.set(spec.name, spec);
}

function undeclared(name: string): Error {
  return new Error(
    `preference(${JSON.stringify(name)}): fast.config.ts declares no preference named ${JSON.stringify(name)}.`,
  );
}

// ---------------------------------------------------------------------------
// Server: the request's cookie, or the default
// ---------------------------------------------------------------------------

function serverChoice(spec: PreferenceSpec): PreferenceValue {
  const context = serverStorage.getStore();
  // A cache fill is served to every visitor: it renders the default, and the head script
  // applies each visitor's own choice. Checked first, so the fill records no cookie read.
  if (context === undefined || isTrackedFill(context)) return spec.default;
  return validPreference(spec, context.cookies.get(spec.cookie)) ?? spec.default;
}

function serverPreference(name: string): Preference<PreferenceValue> {
  const spec = specs.get(name);
  if (spec === undefined) throw undeclared(name);
  return {
    get value(): PreferenceValue {
      return serverChoice(spec);
    },
    set value(_next: PreferenceValue) {
      throw new Error(
        `preference(${JSON.stringify(name)}): a preference is written in the browser, where the visitor chooses it.`,
      );
    },
    peek: () => serverChoice(spec),
    subscribe: () => () => {},
  };
}

// ---------------------------------------------------------------------------
// Browser: the head script's choice, written back through it
// ---------------------------------------------------------------------------

interface ClientEntry {
  choice: State<PreferenceValue>;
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

function cookieValue(name: string): string | undefined {
  const raw = `; ${document.cookie}`.split(`; ${PREFERENCE_COOKIE_PREFIX}${name}=`)[1];
  if (raw === undefined) return undefined;
  try {
    return decodeURIComponent(raw.split(";")[0] ?? "");
  } catch {
    return undefined;
  }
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
    if (typeof name !== "string" || api === undefined) return;
    // The head script validates it: a value the config does not allow changes nothing.
    if (!api.s(name, cookieValue(name))) return;
    const entry = clientEntries.get(name);
    const value = appliedChoice(api, name);
    if (entry !== undefined && value !== undefined) entry.choice.value = value;
  };
}

function clientPreference(name: string): Preference<PreferenceValue> {
  const existing = clientEntries.get(name);
  if (existing !== undefined) return existing.handle;
  const api = headScript();
  // What the head script applied before the body painted: starting from it, hydration
  // leaves <html> as it is.
  const applied = api === undefined ? undefined : appliedChoice(api, name);
  if (api === undefined || applied === undefined) throw undeclared(name);
  const choice = state<PreferenceValue>(applied);
  const handle: Preference<PreferenceValue> = {
    get value(): PreferenceValue {
      return choice.value;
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
  clientEntries.set(name, { choice, handle });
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
