// ---------------------------------------------------------------------------
// router/search-param.ts - searchParam(): one query key as writable state (PRD-132).
//
// The URL is the only store: a read parses url.href, a write moves it with
// _writeShallowHref(), which updates every url and searchParam() reader without a
// navigation and writes one history entry per tick. On the server a read sees the
// request's URL and a write is ignored, as for state() (PRD-117).
// ---------------------------------------------------------------------------

import { BIND_WRITE, type BoundWriter } from "../dom/binding";
import { compute } from "../reactivity/compute";
import { markSignal, noteReactiveRead, withTracking } from "../reactivity/context";
import { isSSR } from "../reactivity/env";
import { ignoredServerWrite } from "../reactivity/server-writes";
import type { State } from "../reactivity/state";
import { _navigationCount, _writeShallowHref, url } from "./url";

const DEFAULT_BIND_DEBOUNCE_MS = 300;

/** How a write reaches the URL. */
export interface SearchParamWriteOptions {
  /** "replace" (default) rewrites the current history entry; "push" adds one, so Back undoes the write. */
  history?: "replace" | "push";
  /** Re-run the current route's loader with the new query. Off by default: a write never navigates. */
  reload?: boolean;
  /** Milliseconds a `bind:` text or number input waits for typing to stop; 0 writes at once. Other writes never wait. */
  debounce?: number;
}

export interface SearchParamOptions<T> extends SearchParamWriteOptions {
  /** The value when the key is absent or does not parse; a value equal to it is left out of the URL. */
  default?: T;
  /** Turns the query text into a value. Inferred for a string, number or boolean default. */
  parse?: (raw: string) => T;
  /** Turns a value into query text. `String(value)` when omitted. */
  serialize?: (value: T) => string;
}

export interface SearchParamArrayOptions<T> extends SearchParamWriteOptions {
  default?: readonly T[];
  parse?: (raw: string) => T;
  serialize?: (value: T) => string;
}

/** A query key as state: `.value` reads and writes it, `.peek()` and `.subscribe()` as for state(). */
export interface SearchParam<T> extends State<T> {}

interface Codec<T> {
  read(raw: readonly string[]): T;
  write(value: T): string[];
}

// The text a default of this type is written as decides how text reads back.
function inferredParse(name: string, fallback: unknown): (raw: string) => unknown {
  switch (typeof fallback) {
    case "string":
      return (raw) => raw;
    case "number":
      return (raw) => {
        const parsed = raw.trim() === "" ? Number.NaN : Number(raw);
        if (Number.isNaN(parsed)) throw new Error("not a number");
        return parsed;
      };
    case "boolean":
      return (raw) => {
        if (raw === "true") return true;
        if (raw === "false") return false;
        throw new Error("not a boolean");
      };
    default:
      throw new Error(
        `[fast] searchParam("${name}") has a ${fallback === null ? "null" : typeof fallback} default ` +
          "and no parse. Pass parse and serialize to read and write that type.",
      );
  }
}

// A value that fails to parse reads as the default, as a hand-edited URL must not break the page.
function safeParse<T>(
  parse: (raw: string) => T,
  raw: string,
): { ok: true; value: T } | { ok: false } {
  try {
    const value = parse(raw);
    if (typeof value === "number" && Number.isNaN(value)) return { ok: false };
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
}

function singleCodec<T>(name: string, options: SearchParamOptions<T>): Codec<T | null> {
  const hasDefault = options.default !== undefined;
  const fallback = hasDefault ? (options.default as T) : null;
  const parse =
    options.parse ?? (hasDefault ? (inferredParse(name, fallback) as (raw: string) => T) : null);
  const serialize = options.serialize ?? ((value: T) => String(value));
  const defaultText = hasDefault ? serialize(options.default as T) : null;
  return {
    read(raw) {
      // The last of repeated keys, as url.query reads it.
      const text = raw.at(-1);
      if (text === undefined) return fallback;
      if (parse === null) return text as T;
      const parsed = safeParse(parse, text);
      return parsed.ok ? parsed.value : fallback;
    },
    write(value) {
      // NaN has no text that reads back as a number: it is the default.
      if (value === null || value === undefined || isNaNValue(value)) return [];
      const text = serialize(value);
      return text === defaultText ? [] : [text];
    },
  };
}

// `?tag=`: an empty array where the default is not, since an absent key reads as the default.
const EMPTY_ARRAY_TEXT = "";

function arrayCodec<T>(options: SearchParamArrayOptions<T>): Codec<readonly T[]> {
  const fallback: readonly T[] = options.default ?? [];
  const parse = options.parse ?? ((raw: string) => raw as T);
  const serialize = options.serialize ?? ((value: T) => String(value));
  const defaultTexts = fallback.map(serialize);
  return {
    read(raw) {
      if (raw.length === 0) return fallback;
      if (raw.length === 1 && raw[0] === EMPTY_ARRAY_TEXT) return [];
      const values: T[] = [];
      for (const text of raw) {
        const parsed = safeParse(parse, text);
        if (parsed.ok) values.push(parsed.value);
      }
      return values;
    },
    write(value) {
      const texts = (value ?? []).filter((item) => !isNaNValue(item)).map(serialize);
      if (texts.length === 0) return defaultTexts.length === 0 ? [] : [EMPTY_ARRAY_TEXT];
      return sameTexts(texts, defaultTexts) ? [] : texts;
    },
  };
}

function isNaNValue(value: unknown): boolean {
  return typeof value === "number" && Number.isNaN(value);
}

function sameTexts(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((text, i) => text === b[i]);
}

function rawValues(href: string, name: string): string[] {
  try {
    return new URL(href, "http://localhost").searchParams.getAll(name);
  } catch {
    return [];
  }
}

// Writes `texts` as the key's values, keeping the position of the key and every
// other key and the hash. Null when the URL already says exactly that.
function hrefWith(href: string, name: string, texts: readonly string[]): string | null {
  const target = new URL(href, "http://localhost");
  const params = target.searchParams;
  if (sameTexts(params.getAll(name), texts)) return null;
  const entries = [...params.entries()];
  const first = entries.findIndex(([key]) => key === name);
  const others = entries.filter(([key]) => key !== name);
  const at = first === -1 ? others.length : first;
  const next = [...others.slice(0, at), ...texts.map((t) => [name, t]), ...others.slice(at)];
  target.search = new URLSearchParams(next).toString();
  return target.href;
}

function createSearchParam<T>(
  name: string,
  codec: Codec<T>,
  options: SearchParamWriteOptions,
): SearchParam<T> {
  const push = options.history === "push";
  const reload = options.reload === true;
  const debounceMs = options.debounce ?? DEFAULT_BIND_DEBOUNCE_MS;
  // Parsed once per distinct query text, so a reader gets the same array or
  // object back until the key changes.
  let lastKey: string | null = null;
  let lastValue = undefined as T;
  // Bound elements with a write waiting for typing to stop.
  const waiting = new Set<BoundWriter>();

  function read(href: string): T {
    const raw = rawValues(href, name);
    const key = JSON.stringify(raw);
    if (key !== lastKey) {
      lastKey = key;
      lastValue = codec.read(raw);
    }
    return lastValue;
  }

  function write(next: T): void {
    if (isSSR) {
      ignoredServerWrite("searchParam");
      return;
    }
    // A write now is newer than any typing still waiting.
    for (const writer of [...waiting]) writer.cancel();
    const href = hrefWith(url.href, name, codec.write(next));
    if (href === null) return;
    _writeShallowHref(href, { push, reload });
  }

  // One per bound element: bind: types a character per event, and the URL and
  // history follow once typing stops, on blur or on Enter.
  function makeBoundWriter(): BoundWriter {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendingValue = undefined as T;
    let typedDuring = 0;
    const writer: BoundWriter = {
      write(next, typing) {
        if (!typing || debounceMs <= 0 || isSSR) {
          write(next as T);
          return;
        }
        if (timer !== null) clearTimeout(timer);
        pendingValue = next as T;
        typedDuring = _navigationCount();
        waiting.add(writer);
        timer = setTimeout(() => writer.flush(), debounceMs);
      },
      flush() {
        if (timer === null) return;
        writer.cancel();
        // Typed on a page a navigation has since replaced: the write belongs to that page.
        if (_navigationCount() !== typedDuring) return;
        write(pendingValue);
      },
      cancel() {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        waiting.delete(writer);
      },
    };
    return writer;
  }

  const signal = {
    get value(): T {
      noteReactiveRead();
      return read(url.href);
    },
    set value(next: T) {
      write(next);
    },
    peek(): T {
      return read(withTracking(null, () => url.href));
    },
    subscribe(cb: (value: T) => void): () => void {
      return compute(() => signal.value).subscribe(cb);
    },
    [BIND_WRITE]: makeBoundWriter,
  };
  return markSignal(signal) as unknown as SearchParam<T>;
}

type ParamWithDefault<T> = SearchParamWriteOptions & {
  default: T;
  parse?: (raw: string) => T;
  serialize?: (value: T) => string;
};
type ParamWithParse<T> = SearchParamWriteOptions & {
  parse: (raw: string) => T;
  serialize?: (value: T) => string;
};

/**
 * One query key as state. `searchParam("q")` is `string | null`; with a
 * `default` it takes the default's type; `parse`/`serialize` convert other types.
 * A write updates the URL and every reader without a navigation.
 */
function searchParamImpl<T>(name: string, options: ParamWithDefault<T>): SearchParam<T>;
function searchParamImpl<T>(name: string, options: ParamWithParse<T>): SearchParam<T | null>;
function searchParamImpl(
  name: string,
  options?: SearchParamWriteOptions,
): SearchParam<string | null>;
function searchParamImpl<T>(
  name: string,
  options: SearchParamOptions<T> = {},
): SearchParam<T | null> {
  return createSearchParam(name, singleCodec(name, options), options);
}

/** A repeated query key (`?tag=a&tag=b`) as a read-only array state. */
function searchParamArray<T = string>(
  name: string,
  options: SearchParamArrayOptions<T> = {},
): SearchParam<readonly T[]> {
  return createSearchParam(name, arrayCodec(options), options);
}

export const searchParam: typeof searchParamImpl & { array: typeof searchParamArray } =
  Object.assign(searchParamImpl, { array: searchParamArray });
