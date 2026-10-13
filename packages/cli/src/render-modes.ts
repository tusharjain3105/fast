// ---------------------------------------------------------------------------
// cli/render-modes.ts: render dispatch for the dev and production servers.
//
// renderForMode() selects the correct SSR path based on the page's declared
// renderMode and returns the HTML body content to embed in the page shell.
// The page's loader runs inside the cached unit: a cache hit runs neither the
// loader nor the render, and the cached HTML carries the loader data in its
// hydration state. A fill whose loader read the request (a cookie, a header,
// the session) is per-user, so it is served once as BYPASS and never cached.
//
//   "static": render once, cache the result; serve from cache on subsequent
//             requests. Keyed by path alone: the query string is ignored.
//
//   "ppr":    the shell is cached after the first render (keyed by path plus
//             sorted query), with the loader data the holes render from. Holes
//             are rendered fresh on every request, and an inline <script>
//             patches [data-dynamic-id] elements synchronously. The SPA is NOT
//             booted for PPR pages: it would wipe the shell.
//
//   "isr":    stale-while-revalidate through @fast/core's ISR cache.
//
//   "ssr":    call renderToString on every request; never cache.
// ---------------------------------------------------------------------------

// Core imports are handled dynamically in renderForMode to avoid relative path issues
// when the CLI is executed via node_modules symlinks.

export type DevRenderMode = "static" | "ppr" | "isr" | "ssr";

/**
 * What a page's loader produced: data to render with, or a Response that answers
 * instead. `reads` names what the loader read from the request during a cache fill.
 */
export type PageLoad =
  | { kind: "data"; data: unknown; reads?: readonly string[] }
  | { kind: "answer"; response: Response };

export interface CachedPage {
  html: string;
  /** The loader data the HTML was rendered with; PPR holes render from it on a hit. */
  data: unknown;
}

export interface PageCache {
  get(key: string): CachedPage | undefined;
  set(key: string, value: CachedPage): void;
}

/** Static pages and PPR shells are cached apart, each under its own bound. */
export interface PageCaches {
  pages: PageCache;
  shells: PageCache;
}

export type RequestReadPhase = "fill" | "regeneration";

export interface RenderModeOptions {
  caches: PageCaches;
  /** Static: the path. ISR and PPR: the path plus sorted query. SSR: unused. */
  cacheKey: string;
  styles?: Set<string>;
  patchDelay?: number;
  revalidate?: number;
  /**
   * Module-level query() results, keyed `q:<key>`, embedded in the page's
   * hydration state so the client adopts them at import time rather than
   * starting empty and rendering a different tree than the server did.
   */
  hydrationState?: Record<string, unknown>;
  /** Runs the page's loader. Called only when the page is actually rendered. */
  load?: () => Promise<PageLoad>;
  /** A cache fill read the request, so its result was not cached. */
  onRequestRead?: (reads: readonly string[], phase: RequestReadPhase) => void;
}

export interface RenderResult {
  content: string;
  fromCache: boolean;
  /** `X-Fast-Cache` and `Cache-Control` for the page response. */
  headers: Record<string, string>;
  /** Set when the loader answered for the page (a redirect, a 404): nothing was rendered or cached. */
  answer?: Response;
}

export const STATIC_CACHE_CONTROL = "public, max-age=0, must-revalidate";

const BYPASS_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "private, no-store",
  "X-Fast-Cache": "BYPASS",
};

type Loaded =
  | { kind: "data"; data: unknown; reads: readonly string[] }
  | { kind: "answer"; response: Response };

export async function renderForMode(
  factory: (data: unknown) => Node | Promise<Node>,
  mode: DevRenderMode,
  options: RenderModeOptions,
): Promise<RenderResult> {
  const { caches, cacheKey, styles, hydrationState, load, onRequestRead } = options;
  const { renderToString } = await import("../../core/src/ssr/render");

  async function runLoad(): Promise<Loaded> {
    if (load === undefined) return { kind: "data", data: undefined, reads: [] };
    const outcome = await load();
    if (outcome.kind === "answer") return outcome;
    return { kind: "data", data: outcome.data, reads: outcome.reads ?? [] };
  }

  function renderPage(data: unknown): Promise<string> {
    return renderToString(() => factory(data), { styles, state: hydrationState });
  }

  function answered(response: Response): RenderResult {
    return { content: "", fromCache: false, headers: {}, answer: response };
  }

  if (mode === "static") {
    const cached = caches.pages.get(cacheKey);
    if (cached !== undefined) {
      return { content: cached.html, fromCache: true, headers: staticHeaders("HIT") };
    }
    const loaded = await runLoad();
    if (loaded.kind === "answer") return answered(loaded.response);
    const html = await renderPage(loaded.data);
    if (loaded.reads.length > 0) {
      onRequestRead?.(loaded.reads, "fill");
      return { content: html, fromCache: false, headers: { ...BYPASS_HEADERS } };
    }
    caches.pages.set(cacheKey, { html, data: loaded.data });
    return { content: html, fromCache: false, headers: staticHeaders("MISS") };
  }

  if (mode === "ppr") {
    const { renderPPRHoles, renderPPRShell } = await import("../../core/src/ssr/ppr");
    let entry = caches.shells.get(cacheKey);
    let status: "MISS" | "HIT" | "BYPASS" = entry === undefined ? "MISS" : "HIT";
    if (entry === undefined) {
      const loaded = await runLoad();
      if (loaded.kind === "answer") return answered(loaded.response);
      const shell = await renderPPRShell(() => factory(loaded.data), {
        styles,
        state: hydrationState,
      });
      entry = { html: shell, data: loaded.data };
      // A per-user loader makes the whole page per-user: shell and holes are this request's alone.
      if (loaded.reads.length > 0) {
        onRequestRead?.(loaded.reads, "fill");
        status = "BYPASS";
      } else {
        caches.shells.set(cacheKey, entry);
      }
    }

    // Holes are always rendered fresh, from the data the shell was rendered with.
    // renderPPRHoles resets dynamic IDs, guaranteeing the same d0/d1/…
    // assignments as the shell pass.
    const shellData = entry.data;
    const holes = await renderPPRHoles(() => factory(shellData));
    const holesObj: Record<string, string> = {};
    for (const [id, html] of holes) {
      holesObj[id] = html;
    }

    // No shared Cache-Control: the holes make every response per-request.
    const headers = Object.is(status, "BYPASS")
      ? { ...BYPASS_HEADERS }
      : { "X-Fast-Cache": status };
    return {
      content: entry.html + buildPatchScript(holesObj, options.patchDelay ?? 0),
      fromCache: false,
      headers,
    };
  }

  if (mode === "isr") {
    const { _handleISRPage } = await import("../../core/src/ssr/isr");
    let answer: Response | undefined;
    const result = await _handleISRPage(cacheKey, options.revalidate ?? 60, async (phase) => {
      const loaded = await runLoad();
      if (loaded.kind === "answer") {
        answer = loaded.response;
        return { kind: "answer" };
      }
      const html = await renderPage(loaded.data);
      const cacheable = loaded.reads.length === 0;
      if (!cacheable) onRequestRead?.(loaded.reads, phase);
      return { kind: "page", html, data: loaded.data, cacheable };
    });
    if (result.kind === "answer") return answered(answer ?? new Response(null, { status: 500 }));
    // "MISS" is a fresh render. "HIT" and "STALE" both serve cached HTML.
    const fromCache = result.status === "HIT" || result.status === "STALE";
    return { content: result.html, fromCache, headers: result.headers };
  }

  // SSR: fresh render on every call.
  const loaded = await runLoad();
  if (loaded.kind === "answer") return answered(loaded.response);
  return { content: await renderPage(loaded.data), fromCache: false, headers: {} };
}

function staticHeaders(status: "HIT" | "MISS"): Record<string, string> {
  return { "Cache-Control": STATIC_CACHE_CONTROL, "X-Fast-Cache": status };
}

/**
 * A shareable response that sets a cookie becomes `private, no-store`, so a CDN
 * never hands one visitor's cookie to the next.
 */
export function privateIfCookie(response: Response): Response {
  if (!response.headers.has("set-cookie")) return response;
  const cacheControl = response.headers.get("cache-control");
  if (cacheControl === null || !/\bpublic\b/i.test(cacheControl)) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** The `cache` block of fast.config.ts. */
export interface CacheConfig {
  /** Entries each page cache (static, ISR, PPR shells) holds before evicting. */
  maxEntries: number;
}

/** Reads `cache` from fast.config.ts; an absent block or field takes the default. */
export function readCacheConfig(value: unknown, defaultMaxEntries: number): CacheConfig {
  if (value === undefined) return { maxEntries: defaultMaxEntries };
  if (typeof value !== "object" || value === null) {
    throw new Error("fast.config.ts cache must be an object, such as { maxEntries: 1000 }.");
  }
  const maxEntries = (value as { maxEntries?: unknown }).maxEntries;
  if (maxEntries === undefined) return { maxEntries: defaultMaxEntries };
  if (typeof maxEntries !== "number" || !Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new Error(
      `fast.config.ts cache.maxEntries must be a positive integer, not ${String(maxEntries)}.`,
    );
  }
  return { maxEntries };
}

// ---------------------------------------------------------------------------
// buildPatchScript: inline script that patches [data-dynamic-id] elements.
// patchDelay (ms) is page-controlled: pages export `pprPatchDelay` to opt in
// to a visible skeleton animation in dev. Zero means instant (production-like).
// ---------------------------------------------------------------------------
function buildPatchScript(holes: Record<string, string>, patchDelay: number): string {
  const holesJson = JSON.stringify(holes);
  const patch = `var root=document.getElementById("root");
if(!root)return;
var els=root.querySelectorAll("[data-dynamic-id]");
for(var i=0;i<els.length;i++){
  var id=els[i].getAttribute("data-dynamic-id");
  if(id&&h[id]!==undefined)els[i].innerHTML=h[id];
}`;
  return patchDelay > 0
    ? `<script>(function(){var h=${holesJson};setTimeout(function(){${patch}},${patchDelay});})();</script>`
    : `<script>(function(){var h=${holesJson};${patch}})();</script>`;
}
