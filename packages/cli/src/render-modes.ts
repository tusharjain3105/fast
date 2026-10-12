// ---------------------------------------------------------------------------
// cli/render-modes.ts: render dispatch for the dev and production servers.
//
// renderForMode() selects the correct SSR path based on the page's declared
// renderMode and returns the HTML body content to embed in the page shell.
// The page's loader runs inside the cached unit: a cache hit runs neither the
// loader nor the render, and the cached HTML carries the loader data in its
// hydration state.
//
//   "static": render once, cache the result; serve from cache on subsequent
//              requests. Keyed by path alone: the query string is ignored.
//
//   "ppr": shell is cached after the first render (keyed "ppr-shell:<key>",
//              path plus sorted query), with the loader data the holes render
//              from. Holes are rendered fresh on every request. An inline
//              <script> patches [data-dynamic-id] elements synchronously.
//              The SPA is NOT booted for PPR pages: it would wipe the shell.
//
//   "isr": stale-while-revalidate through @fast/core's ISR cache.
//
//   "ssr": call renderToString on every request; never cache.
// ---------------------------------------------------------------------------

// Core imports are handled dynamically in renderForMode to avoid relative path issues
// when the CLI is executed via node_modules symlinks.

export type DevRenderMode = "static" | "ppr" | "isr" | "ssr";

/** What a page's loader produced: data to render with, or a Response that answers instead. */
export type PageLoad = { kind: "data"; data: unknown } | { kind: "answer"; response: Response };

export interface CachedPage {
  html: string;
  /** The loader data the HTML was rendered with; PPR holes render from it on a hit. */
  data: unknown;
}

export interface PageCache {
  get(key: string): CachedPage | undefined;
  set(key: string, value: CachedPage): void;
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

// Errors that carry a loader's answer out of a render, so ISR stores nothing for it.
const loaderAnswers = new WeakMap<Error, Response>();

export async function renderForMode(
  factory: (data: unknown) => Node | Promise<Node>,
  mode: DevRenderMode,
  staticCache: PageCache,
  cacheKey: string,
  collectedStyles?: Set<string>,
  patchDelay = 0,
  revalidate = 60,
  /**
   * Module-level query() results, keyed `q:<key>`, embedded in the page's
   * hydration state so the client adopts them at import time rather than
   * starting empty and rendering a different tree than the server did.
   */
  hydrationState?: Record<string, unknown>,
  /** Runs the page's loader. Called only when the page is actually rendered. */
  load?: () => Promise<PageLoad>,
): Promise<RenderResult> {
  async function loadData(): Promise<unknown> {
    if (load === undefined) return undefined;
    const outcome = await load();
    if (outcome.kind === "data") return outcome.data;
    const carrier = new Error("The page's loader answered with a Response");
    loaderAnswers.set(carrier, outcome.response);
    throw carrier;
  }

  try {
    return await render();
  } catch (error: unknown) {
    const answer = error instanceof Error ? loaderAnswers.get(error) : undefined;
    if (answer === undefined) throw error;
    return { content: "", fromCache: false, headers: {}, answer };
  }

  async function render(): Promise<RenderResult> {
    const { renderToString } = await import("../../core/src/ssr/render");
    if (mode === "static") {
      const cached = staticCache.get(cacheKey);
      if (cached !== undefined) {
        return { content: cached.html, fromCache: true, headers: staticHeaders("HIT") };
      }
      const data = await loadData();
      const html = await renderToString(() => factory(data), {
        styles: collectedStyles,
        state: hydrationState,
      });
      staticCache.set(cacheKey, { html, data });
      return { content: html, fromCache: false, headers: staticHeaders("MISS") };
    }

    if (mode === "ppr") {
      // Shell is cached: renders once and reused across requests, simulating
      // the build-time shell. Keyed separately from static so both can coexist.
      const shellKey = `ppr-shell:${cacheKey}`;
      let entry = staticCache.get(shellKey);
      const status = entry === undefined ? "MISS" : "HIT";
      if (entry === undefined) {
        const data = await loadData();
        const { renderPPRShell } = await import("../../core/src/ssr/ppr");
        const shell = await renderPPRShell(() => factory(data), {
          styles: collectedStyles,
          state: hydrationState,
        });
        entry = { html: shell, data };
        staticCache.set(shellKey, entry);
      }

      // Holes are always rendered fresh: per-request dynamic content.
      // renderPPRHoles resets dynamic IDs, guaranteeing the same d0/d1/…
      // assignments as the cached shell pass.
      const { renderPPRHoles } = await import("../../core/src/ssr/ppr");
      const shellData = entry.data;
      const holes = await renderPPRHoles(() => factory(shellData));

      const holesObj: Record<string, string> = {};
      for (const [id, html] of holes) {
        holesObj[id] = html;
      }

      // No shared Cache-Control: the holes make every response per-request.
      return {
        content: entry.html + buildPatchScript(holesObj, patchDelay),
        fromCache: false,
        headers: { "X-Fast-Cache": status },
      };
    }

    if (mode === "isr") {
      const { handleISRRequest } = await import("../../core/src/ssr/isr");
      const { html, cacheStatus, headers } = await handleISRRequest(
        cacheKey,
        revalidate,
        async () => {
          const data = await loadData();
          return renderToString(() => factory(data), {
            styles: collectedStyles,
            state: hydrationState,
          });
        },
      );
      // "miss" = first render (fresh). "hit" and "stale" both serve cached HTML.
      return { content: html, fromCache: cacheStatus !== "miss", headers };
    }

    // SSR: fresh render on every call.
    const data = await loadData();
    const html = await renderToString(() => factory(data), {
      styles: collectedStyles,
      state: hydrationState,
    });
    return { content: html, fromCache: false, headers: {} };
  }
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
  /** Entries each of the ISR and PPR caches holds before evicting the least recently used. */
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
