// ---------------------------------------------------------------------------
// router/search-param.ts - searchParam(): one query key as writable state (PRD-132).
//
// The URL is the only store: a read parses url.href, a write moves it with
// _writeShallowHref(), which updates every url and searchParam() reader at once
// without a navigation; the history call is throttled. On the server a read sees the
// request's URL and a write is ignored, as for state() (PRD-117).
// ---------------------------------------------------------------------------

import { BIND_WRITE, type BoundWriter } from "../dom/binding";
import { compute } from "../reactivity/compute";
import { markSignal, noteReactiveRead, withTracking } from "../reactivity/context";
import { isSSR } from "../reactivity/env";
import { ignoredServerWrite } from "../reactivity/server-writes";
import type { DeepReadonly, State } from "../reactivity/state";
import type { StandardSchemaV1 } from "../socket/standard-schema";
import { _flushShallowHistory, _writeShallowHref, url } from "./url";

const DEFAULT_BIND_DEBOUNCE_MS = 300;
const DEFAULT_THROTTLE_MS = 50;

/** How a write reaches the URL. */
export interface SearchParamWriteOptions {
  /** "replace" (default) rewrites the current history entry; "push" adds one, so Back undoes the write. */
  history?: "replace" | "push";
  /** Re-run the current route's loader with the new query. Off by default: a write never navigates. */
  reload?: boolean;
  /** Milliseconds the history call waits for typing into a `bind:` text or number input to stop; 0 uses `throttle`. The value updates on each keystroke either way. */
  debounce?: number;
  /** At most one history call per this many milliseconds, trailing; 0 writes it once per tick. The value updates at once either way. */
  throttle?: number;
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
export interface SearchParam<T> extends State<T> {
  /**
   * The current path and query with this key set to `value` (removed at the default), other keys
   * and the hash kept: a link that works before the script loads. Reactive, as a read of `.value` is.
   */
  href(value: T | DeepReadonly<T>): string;
}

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
// An async validator is a programming error, not a bad URL, so it is not swallowed.
function safeParse<T>(
  label: string,
  parse: (raw: string) => T,
  raw: string,
): { ok: true; value: T } | { ok: false } {
  try {
    const value = parse(raw);
    if (typeof value === "number" && Number.isNaN(value)) return { ok: false };
    return { ok: true, value };
  } catch (error) {
    if (error === ASYNC_SCHEMA) throw asyncSchemaError(label);
    return { ok: false };
  }
}

function asyncSchemaError(label: string): Error {
  return new Error(
    `[fast] ${label} uses a schema whose validate() returns a Promise. ` +
      "A search param is read synchronously: pass a synchronous schema to searchParam.json().",
  );
}

function singleCodec<T>(name: string, options: SearchParamOptions<T>): Codec<T | null> {
  const label = `searchParam("${name}")`;
  const hasDefault = options.default !== undefined;
  const fallback = hasDefault ? (options.default as T) : null;
  const parse =
    options.parse ?? (hasDefault ? (inferredParse(name, fallback) as (raw: string) => T) : null);
  const serialize = options.serialize ?? ((value: T) => String(value));
  const defaultText = hasDefault ? textOf(serialize, options.default as T) : null;
  return {
    read(raw) {
      // The last of repeated keys, as url.query reads it.
      const text = raw.at(-1);
      if (text === undefined) return fallback;
      if (parse === null) return text as T;
      const parsed = safeParse(label, parse, text);
      return parsed.ok ? parsed.value : fallback;
    },
    write(value) {
      if (value === null || value === undefined) return [];
      const text = textOf(serialize, value);
      return text === null || text === defaultText ? [] : [text];
    },
  };
}

// `?tag=`: an empty array where the default is not, since an absent key reads as the default.
const EMPTY_ARRAY_TEXT = "";

function arrayCodec<T>(name: string, options: SearchParamArrayOptions<T>): Codec<readonly T[]> {
  const label = `searchParam.array("${name}")`;
  const fallback: readonly T[] = options.default ?? [];
  const parse = options.parse ?? ((raw: string) => raw as T);
  const serialize = options.serialize ?? ((value: T) => String(value));
  const defaultTexts = writableTexts(serialize, fallback);
  return {
    read(raw) {
      if (raw.length === 0) return fallback;
      if (raw.length === 1 && raw[0] === EMPTY_ARRAY_TEXT) return [];
      const values: T[] = [];
      for (const text of raw) {
        const parsed = safeParse(label, parse, text);
        if (parsed.ok) values.push(parsed.value);
      }
      return values;
    },
    write(value) {
      const texts = writableTexts(serialize, value ?? []);
      if (texts.length === 0) return defaultTexts.length === 0 ? [] : [EMPTY_ARRAY_TEXT];
      return sameTexts(texts, defaultTexts) ? [] : texts;
    },
  };
}

// NaN and an invalid Date have no text that reads back: written, they are the default
// (an array drops them). A serializer throws UNWRITABLE for other such values.
function textOf<T>(serialize: (value: T) => string, value: T): string | null {
  if (typeof value === "number" && Number.isNaN(value)) return null;
  if (value instanceof Date && Number.isNaN(value.getTime())) return null;
  try {
    return serialize(value);
  } catch (error) {
    if (error === UNWRITABLE) return null;
    throw error;
  }
}

function writableTexts<T>(serialize: (value: T) => string, values: readonly T[]): string[] {
  const texts: string[] = [];
  for (const value of values) {
    const text = textOf(serialize, value);
    if (text !== null) texts.push(text);
  }
  return texts;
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

// The path-relative form a link needs: hrefWith() answers on a placeholder origin.
function linkOf(href: string): string {
  const target = new URL(href, "http://localhost");
  return target.pathname + target.search + target.hash;
}

// What searchParam.href() needs of each param: its key and the texts a value writes.
const linkParts = new WeakMap<object, { name: string; texts: (value: unknown) => string[] }>();

function createSearchParam<T>(
  name: string,
  codec: Codec<T>,
  options: SearchParamWriteOptions,
): SearchParam<T> {
  const push = options.history === "push";
  const reload = options.reload === true;
  const debounceMs = options.debounce ?? DEFAULT_BIND_DEBOUNCE_MS;
  const throttle = options.throttle ?? DEFAULT_THROTTLE_MS;
  // Parsed once per distinct query text, so a reader gets the same array or
  // object back until the key changes.
  let lastKey: string | null = null;
  let lastValue = undefined as T;

  function read(href: string): T {
    const raw = rawValues(href, name);
    const key = JSON.stringify(raw);
    if (key !== lastKey) {
      lastKey = key;
      lastValue = codec.read(raw);
    }
    return lastValue;
  }

  function write(next: T, typing = false): void {
    if (isSSR) {
      ignoredServerWrite("searchParam");
      return;
    }
    const href = hrefWith(url.href, name, codec.write(next));
    if (href === null) return;
    const wait = typing && debounceMs > 0 ? debounceMs : undefined;
    _writeShallowHref(href, { push, reload, throttle, typing: wait });
  }

  // One per bound element: each keystroke updates the value, and the history
  // call follows once typing stops, on blur or on Enter.
  function makeBoundWriter(): BoundWriter {
    let typed = false;
    return {
      write(next, typing) {
        typed ||= typing;
        write(next as T, typing);
      },
      flush() {
        if (!typed) return;
        typed = false;
        _flushShallowHistory();
      },
      // The value is already written; the history call it owes still follows.
      cancel() {
        typed = false;
      },
    };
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
    href(value: T): string {
      noteReactiveRead();
      const current = url.href;
      return linkOf(hrefWith(current, name, codec.write(value)) ?? current);
    },
    [BIND_WRITE]: makeBoundWriter,
  };
  linkParts.set(signal, { name, texts: (value) => codec.write(value as T) });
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
  checkSchema(`searchParam("${name}")`, name, options.parse, options.serialize, [options.default]);
  return createSearchParam(name, singleCodec(name, options), options);
}

/** A repeated query key (`?tag=a&tag=b`) as a read-only array state. */
function searchParamArray<T = string>(
  name: string,
  options: SearchParamArrayOptions<T> = {},
): SearchParam<readonly T[]> {
  checkSchema(
    `searchParam.array("${name}")`,
    name,
    options.parse,
    options.serialize,
    options.default ?? [],
  );
  return createSearchParam(name, arrayCodec(name, options), options);
}

// ---------------------------------------------------------------------------
// Built-in parsers (PRD-135): `{ parse, serialize }` pairs spread into the options.
// ---------------------------------------------------------------------------

/** A `parse`/`serialize` pair: `searchParam("page", { ...searchParam.int, default: 1 })`. */
export interface SearchParamParser<T> {
  parse: (raw: string) => T;
  serialize: (value: T) => string;
}

type SchemaOutput<S extends StandardSchemaV1> = NonNullable<S["~standard"]["types"]>["output"];

const INT_TEXT = /^[+-]?\d+$/;
const FLOAT_TEXT = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;

// Thrown by a json() parse whose validator answered with a Promise; the codec renames it.
const ASYNC_SCHEMA = new Error("async schema");
// Thrown by a built-in serialize for a value with no text that reads back.
const UNWRITABLE = new Error("unwritable value");
// The schema behind each parse function json() made, so a param can check it when it is made.
const schemaParsers = new WeakMap<(raw: string) => unknown, StandardSchemaV1>();

function parseInt10(raw: string): number {
  const value = Number(raw);
  if (!INT_TEXT.test(raw) || !Number.isSafeInteger(value)) throw new Error("not an integer");
  // "-0" is 0: -0 would write back as "0" and compare unequal under Object.is.
  return value === 0 ? 0 : value;
}

function parseFloatText(raw: string): number {
  const value = Number(raw);
  if (!FLOAT_TEXT.test(raw) || !Number.isFinite(value)) throw new Error("not a finite number");
  return value;
}

function parseBooleanText(raw: string): boolean {
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new Error("not a boolean");
}

function parseDateText(raw: string): Date {
  if (!DATE_TEXT.test(raw)) throw new Error("not a YYYY-MM-DD date");
  const date = new Date(`${raw}T00:00:00.000Z`);
  // Date accepts 2026-02-30 as March 2: a day that does not exist is not a date.
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== raw) {
    throw new Error("not a calendar date");
  }
  return date;
}

function serializeDate(value: Date): string {
  // Outside 0000-9999 toISOString() writes a six-digit signed year that does not read back.
  const year = value.getUTCFullYear();
  if (year < 0 || year > 9999) throw UNWRITABLE;
  return value.toISOString().slice(0, 10);
}

function serializeInt(value: number): string {
  // A computed page number such as total / size must not write text that reads back as the default.
  const rounded = Math.round(value);
  // Past 2^53 String() writes "1e+21", which does not read back as an integer.
  if (!Number.isSafeInteger(rounded)) throw UNWRITABLE;
  return String(rounded);
}

function serializeFloat(value: number): string {
  if (!Number.isFinite(value)) throw UNWRITABLE;
  return String(value);
}

const intParser: SearchParamParser<number> = { parse: parseInt10, serialize: serializeInt };
const floatParser: SearchParamParser<number> = { parse: parseFloatText, serialize: serializeFloat };
const booleanParser: SearchParamParser<boolean> = { parse: parseBooleanText, serialize: String };
const dateParser: SearchParamParser<Date> = { parse: parseDateText, serialize: serializeDate };

/** One of a fixed list of strings, typed as their union. */
function oneOf<const V extends readonly string[]>(values: V): SearchParamParser<V[number]> {
  return {
    parse(raw) {
      const found = values.find((value) => value === raw);
      if (found === undefined) throw new Error("not one of the listed values");
      return found;
    },
    serialize: String,
  };
}

/** JSON text validated by a Standard Schema v1 validator, typed as the schema's output. */
function json<S extends StandardSchemaV1>(schema: S): SearchParamParser<SchemaOutput<S>> {
  function parse(raw: string): SchemaOutput<S> {
    const result = schema["~standard"].validate(JSON.parse(raw));
    if (result instanceof Promise) {
      // A rejected validation must not surface as an unhandled rejection.
      result.catch(() => {});
      throw ASYNC_SCHEMA;
    }
    if (result.issues !== undefined) throw new Error("rejected by the schema");
    return result.value as SchemaOutput<S>;
  }
  schemaParsers.set(parse, schema);
  return { parse, serialize: (value) => JSON.stringify(value) };
}

// ---------------------------------------------------------------------------
// Links over several params (PRD-135)
// ---------------------------------------------------------------------------

/** One `[param, value]` pair of searchParam.href(), the value typed by its param. */
export type SearchParamHrefPair<T> = readonly [
  SearchParam<T>,
  NoInfer<T> | DeepReadonly<NoInfer<T>>,
];

/**
 * The current path and query with every pair's key set, in order, as one link:
 * `searchParam.href([q, "shoes"], [page, 1])`. Reactive, as `q.href()` is.
 */
function hrefOf<const V extends readonly unknown[]>(
  ...pairs: { [K in keyof V]: SearchParamHrefPair<V[K]> }
): string {
  noteReactiveRead();
  let href = url.href;
  for (const [param, value] of pairs as readonly (readonly [object, unknown])[]) {
    const parts = linkParts.get(param);
    if (parts === undefined) {
      throw new TypeError(
        "[fast] searchParam.href() takes [param, value] pairs of searchParam()s.",
      );
    }
    href = hrefWith(href, parts.name, parts.texts(value)) ?? href;
  }
  return linkOf(href);
}

// A validator is only known to be async once it answers, so a json() param asks it
// at once, about undefined and its default and the current URL, rather than throwing
// on a later read. Some validators (zod's async refine) answer synchronously for a
// value their type check rejects, hence the real values too.
function checkSchema<T>(
  label: string,
  name: string,
  parse: ((raw: string) => T) | undefined,
  serialize: ((value: T) => string) | undefined,
  defaults: readonly (T | undefined)[],
): void {
  const schema = parse === undefined ? undefined : schemaParsers.get(parse);
  if (parse === undefined || serialize === undefined || schema === undefined) return;
  if (answersAsync(schema)) throw asyncSchemaError(label);
  const href = withTracking(null, () => url.href);
  const texts = [
    ...defaults.filter((value) => value !== undefined).map((value) => serialize(value as T)),
    ...rawValues(href, name),
  ];
  for (const text of texts) safeParse(label, parse, text);
}

// Only a Promise matters here: a validator that throws on undefined is a sync one,
// and a param must not fail to be made over it.
function answersAsync(schema: StandardSchemaV1): boolean {
  try {
    const probe = schema["~standard"].validate(undefined);
    if (!(probe instanceof Promise)) return false;
    probe.catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export const searchParam: typeof searchParamImpl & {
  array: typeof searchParamArray;
  int: SearchParamParser<number>;
  float: SearchParamParser<number>;
  boolean: SearchParamParser<boolean>;
  date: SearchParamParser<Date>;
  oneOf: typeof oneOf;
  json: typeof json;
  href: typeof hrefOf;
} = Object.assign(searchParamImpl, {
  array: searchParamArray,
  int: intParser,
  float: floatParser,
  boolean: booleanParser,
  date: dateParser,
  oneOf,
  json,
  href: hrefOf,
});
