import { _readBootState } from "../reactivity/env";
import type { RouteParams } from "./match-path";
import { navigationUrl } from "./nav-url";

/** Where a page's loader data rides in `#fast-state`. */
export const LOADER_STATE_KEY = "fast:loader";

export interface LoaderState {
  /** Path and query the data was loaded for. */
  href: string;
  data: unknown;
  /** A static page's data, loaded for the path alone: any query adopts it. */
  pathOnly?: boolean;
}

/**
 * Loader data reaches the browser as JSON, so the server renders the JSON form
 * too: a Date is the same ISO string on both sides of hydration.
 */
export function toWireData(value: unknown, routePath: string): unknown {
  if (value === undefined) return null;
  let text: string;
  try {
    text = JSON.stringify(value);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    throw new Error(
      `The loader for ${routePath} returned a value that is not JSON-serializable: ${detail}`,
    );
  }
  return JSON.parse(text) as unknown;
}

/** A page gets its params spread (as before), plus `params` and `data`. */
export function pageProps(params: RouteParams, data: unknown): Record<string, unknown> {
  return { ...params, params, data };
}

/**
 * The form a cached page's URL takes in its cache key and hydration state: the
 * hash dropped and the query's parameters sorted by name. A repeated key keeps
 * its values in order, since `?t=x&t=y` and `?t=y&t=x` can mean different things.
 */
export function normalizeLoaderHref(href: string): string {
  const withoutHash = href.split("#")[0] ?? "";
  const queryStart = withoutHash.indexOf("?");
  if (queryStart === -1) return withoutHash;
  const params = new URLSearchParams(withoutHash.slice(queryStart + 1));
  params.sort();
  const query = params.toString();
  const path = withoutHash.slice(0, queryStart);
  return query === "" ? path : `${path}?${query}`;
}

function pathOf(href: string): string {
  return href.split(/[?#]/)[0] ?? "";
}

let bootConsumed = false;

/** The server-rendered data for `href`, once: a later visit to the same URL loads fresh data. */
export function takeBootLoaderData(
  href: string,
): { found: true; data: unknown } | { found: false } {
  if (bootConsumed) return { found: false };
  const boot = _readBootState(LOADER_STATE_KEY) as LoaderState | undefined;
  if (boot === undefined) return { found: false };
  const form = boot.pathOnly === true ? pathOf : normalizeLoaderHref;
  if (!Object.is(form(boot.href), form(href))) return { found: false };
  bootConsumed = true;
  return { found: true, data: boot.data };
}

/** Test seam. */
export function _resetBootLoaderData(): void {
  bootConsumed = false;
}

/** Fetches a route's loader data for a client navigation. Any failure becomes a full load. */
export async function fetchLoaderData(
  href: string,
  hardNavigate: (href: string) => void,
  // A request already on its way, started while the route's modules loaded (PRD-69).
  started?: Promise<Response>,
): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const res = await (started ?? fetch(navigationUrl(href, "data")));
    if (!res.ok) {
      hardNavigate(href);
      return { ok: false };
    }
    const body = (await res.json()) as { data?: unknown; redirect?: string };
    if (typeof body.redirect === "string") {
      hardNavigate(body.redirect);
      return { ok: false };
    }
    return { ok: true, data: body.data ?? null };
  } catch {
    hardNavigate(href);
    return { ok: false };
  }
}

// What JSON.stringify leaves out of an object and turns into null inside an array.
type Unserialized = undefined | void | symbol | ((...args: never[]) => unknown);

type Simplify<T> = { [K in keyof T]: T[K] };

type DroppedKeys<T> = {
  [K in keyof T]-?: [Exclude<T[K], Unserialized>] extends [never] ? K : never;
}[keyof T];

type MaybeAbsentKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? K : never;
}[keyof T];

type JsonifyObject<T> = Simplify<
  {
    [K in Exclude<keyof T, DroppedKeys<T> | MaybeAbsentKeys<T> | symbol>]: Jsonify<T[K]>;
  } & {
    [K in Exclude<MaybeAbsentKeys<T>, DroppedKeys<T> | symbol>]?: Jsonify<
      Exclude<T[K], Unserialized>
    >;
  }
>;

type JsonifyOrNull<T> =
  Jsonify<Exclude<T, Unserialized>> | ([Extract<T, Unserialized>] extends [never] ? never : null);

/**
 * The type a value has after a JSON round trip, which is how loader data reaches
 * the page: a Date becomes a string, functions and undefined properties vanish.
 */
export type Jsonify<T> = 0 extends 1 & T
  ? T
  : unknown extends T
    ? unknown
    : T extends string | number | boolean | null
      ? T
      : T extends { toJSON(): infer J }
        ? Jsonify<J>
        : T extends Unserialized | bigint
          ? never
          : T extends readonly unknown[]
            ? { [I in keyof T]: JsonifyOrNull<T[I]> }
            : T extends object
              ? JsonifyObject<T>
              : never;

/** What a loader's data is in the page: its resolved value as JSON delivers it, minus a Response. */
export type LoaderData<L> = L extends (...args: never[]) => infer R
  ? JsonifyOrNull<Exclude<Awaited<R>, Response>>
  : undefined;

export interface PageProps<L = undefined> {
  data: LoaderData<L>;
  params: RouteParams;
}

/**
 * What a layout (`_layout.tsx`) is called with: the page or nested layout it wraps.
 *
 * @example
 * import type { LayoutProps } from "@fast/core";
 *
 * export default function Layout({ children }: LayoutProps) {
 *   return <main>{children}</main>;
 * }
 */
export interface LayoutProps {
  children: Node;
}
