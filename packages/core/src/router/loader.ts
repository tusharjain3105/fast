import { _readBootState } from "../reactivity/env";
import type { RouteParams } from "./match-path";

/** Where a page's loader data rides in `#fast-state`. */
export const LOADER_STATE_KEY = "fast:loader";

export interface LoaderState {
  /** Path and query the data was loaded for. */
  href: string;
  data: unknown;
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

let bootConsumed = false;

/** The server-rendered data for `href`, once: a later visit to the same URL loads fresh data. */
export function takeBootLoaderData(
  href: string,
): { found: true; data: unknown } | { found: false } {
  if (bootConsumed) return { found: false };
  const boot = _readBootState(LOADER_STATE_KEY) as LoaderState | undefined;
  if (boot === undefined || !Object.is(boot.href, href)) return { found: false };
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
): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const res = await fetch(href, { headers: { "X-Fast-Nav": "1", "X-Fast-Loader": "1" } });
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

/** What a loader resolves to, minus a Response it may return instead of data. */
export type LoaderData<L> = L extends (...args: never[]) => infer R
  ? Exclude<Awaited<R>, Response>
  : undefined;

export interface PageProps<L = undefined> {
  data: LoaderData<L>;
  params: RouteParams;
}
