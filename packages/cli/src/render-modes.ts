// ---------------------------------------------------------------------------
// cli/render-modes.ts: render dispatch for the dev and production servers.
//
// renderForMode() selects the correct SSR path based on the page's declared
// renderMode and returns the HTML body content to embed in the page shell.
// The page's loader runs inside the cached unit: a cache hit runs neither the
// loader nor the render, and the cached HTML carries the loader data in its
// hydration state. A fill whose loader or render read the request (a cookie, a header,
// the session) is per-user, so it is served once as BYPASS and never cached.
//
//   "static": render once, cache the result; serve from cache on subsequent
//             requests. Keyed by path alone: the query string is ignored.
//
//   "ppr":    the shell is cached after the first render (keyed by path plus
//             sorted query), with the loader data the holes render from. Holes
//             are rendered fresh on every request, and an inline <script>
//             patches [data-dynamic-id] elements synchronously. The page
//             hydrates the shell and then each hole in place (PRD-103).
//
//   "isr":    stale-while-revalidate through @fast/core's ISR cache.
//
//   "ssr":    call renderToString on every request; never cache.
// ---------------------------------------------------------------------------

// Imported statically: an import() per render costs a resolve and a promise on
// every request. The CLI's other core imports already use the same relative path.
import { DYNAMIC_PATCHED_EVENT, DYNAMIC_READY_ATTRIBUTE } from "../../core/src/dom/dynamic";
import { TRUSTED_HTML_ATTRIBUTE } from "../../core/src/dom/trusted-html";
import type { PageSeo } from "../../core/src/router/seo";
import {
  _attachInlineSources,
  _inlineSourcesOf,
  _PER_REQUEST_MARK,
} from "../../core/src/ssr/inline-sources";
import { _handleISRPage } from "../../core/src/ssr/isr";
import { _renderPPRHolesAndState, renderPPRShell } from "../../core/src/ssr/ppr";
import { renderToString } from "../../core/src/ssr/render";

export type DevRenderMode = "static" | "ppr" | "isr" | "ssr";

/** What a page's loader produced: data to render with, or a Response that answers instead. */
export type PageLoad = { kind: "data"; data: unknown } | { kind: "answer"; response: Response };

/**
 * Watches one cache fill: the loader and the cached render run inside `run`,
 * against `request`, and whatever they read from the request lands in `reads()`.
 */
export interface FillTracker {
  /** The request the loader is handed during the fill. */
  request?: Request;
  run<T>(fn: () => Promise<T>): Promise<T>;
  reads(): readonly string[];
  /** The fill is over: a later read is no longer part of it. */
  seal(): void;
}

export interface CachedPage {
  html: string;
  /** The loader data the HTML was rendered with; PPR holes render from it on a hit. */
  data: unknown;
  /** The document title resolved from that data (PRD-125). */
  title?: string;
  /** The description and image resolved from that data (PRD-127). */
  seo?: PageSeo;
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
  /**
   * Runs the page's loader. Called only when the page is actually rendered, with
   * the fill tracker's request during a cache fill.
   */
  load?: (request?: Request) => Promise<PageLoad>;
  /**
   * Resolves the document title from the loader data, during the fill, so a cached
   * page keeps the title it was rendered with.
   */
  title?: (data: unknown) => string | undefined | Promise<string | undefined>;
  /** Resolves the description and image from the loader data, cached as the title is (PRD-127). */
  seo?: (data: unknown) => PageSeo | undefined | Promise<PageSeo | undefined>;
  /** Starts watching a cache fill. Without it nothing is recorded and every fill is cacheable. */
  track?: () => FillTracker;
  /** A cache fill read the request, so its result was not cached. */
  onRequestRead?: (reads: readonly string[], phase: RequestReadPhase) => void;
  /**
   * Mark the PPR holes patch for the server to seal with the response's nonce
   * (PRD-77). Cached HTML holds no nonce.
   */
  markInline?: boolean;
}

export interface RenderResult {
  content: string;
  fromCache: boolean;
  /** `X-Fast-Cache` and `Cache-Control` for the page response. */
  headers: Record<string, string>;
  /** Set when the loader answered for the page (a redirect, a 404): nothing was rendered or cached. */
  answer?: Response;
  /** The resolved document title, fresh or from the cache entry; undefined without a `title` option. */
  title?: string;
  /** The resolved description and image, as `title`; undefined without a `seo` option. */
  seo?: PageSeo;
}

export const STATIC_CACHE_CONTROL = "public, max-age=0, must-revalidate";

const BYPASS_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "private, no-store",
  "X-Fast-Cache": "BYPASS",
};

type Filled =
  | {
      kind: "page";
      html: string;
      data: unknown;
      title?: string;
      seo?: PageSeo;
      reads: readonly string[];
    }
  | { kind: "answer"; response: Response };

export async function renderForMode(
  factory: (data: unknown) => Node | Promise<Node>,
  mode: DevRenderMode,
  options: RenderModeOptions,
): Promise<RenderResult> {
  const { caches, cacheKey, styles, hydrationState, load, onRequestRead, track } = options;

  async function titleFor(data: unknown): Promise<string | undefined> {
    return options.title === undefined ? undefined : await options.title(data);
  }

  async function seoFor(data: unknown): Promise<PageSeo | undefined> {
    return options.seo === undefined ? undefined : await options.seo(data);
  }

  async function runLoad(request?: Request): Promise<PageLoad> {
    if (load === undefined) return { kind: "data", data: undefined };
    return load(request);
  }

  // A cache fill: the loader and the render that will be cached, both watched.
  async function fill(render: (data: unknown) => Promise<string>): Promise<Filled> {
    const tracker = track?.();
    async function work(): Promise<Filled> {
      const loaded = await runLoad(tracker?.request);
      if (loaded.kind === "answer") return loaded;
      const html = await render(loaded.data);
      return {
        kind: "page",
        html,
        data: loaded.data,
        title: await titleFor(loaded.data),
        seo: await seoFor(loaded.data),
        reads: [],
      };
    }
    if (tracker === undefined) return work();
    try {
      const filled = await tracker.run(work);
      return filled.kind === "page" ? { ...filled, reads: [...tracker.reads()] } : filled;
    } finally {
      tracker.seal();
    }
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
      return {
        content: cached.html,
        fromCache: true,
        headers: staticHeaders("HIT"),
        title: cached.title,
        seo: cached.seo,
      };
    }
    const filled = await fill(renderPage);
    if (filled.kind === "answer") return answered(filled.response);
    if (filled.reads.length > 0) {
      onRequestRead?.(filled.reads, "fill");
      return {
        content: filled.html,
        fromCache: false,
        headers: { ...BYPASS_HEADERS },
        title: filled.title,
        seo: filled.seo,
      };
    }
    caches.pages.set(cacheKey, {
      html: filled.html,
      data: filled.data,
      title: filled.title,
      seo: filled.seo,
    });
    return {
      content: filled.html,
      fromCache: false,
      headers: staticHeaders("MISS"),
      title: filled.title,
      seo: filled.seo,
    };
  }

  if (mode === "ppr") {
    let entry = caches.shells.get(cacheKey);
    let status: "MISS" | "HIT" | "BYPASS" = entry === undefined ? "MISS" : "HIT";
    if (entry === undefined) {
      // The holes are per-request by design, so only the loader and the shell are watched.
      const filled = await fill((data) =>
        renderPPRShell(() => factory(data), { styles, state: hydrationState }),
      );
      if (filled.kind === "answer") return answered(filled.response);
      entry = { html: filled.html, data: filled.data, title: filled.title, seo: filled.seo };
      // A per-user fill makes the whole page per-user: shell and holes are this request's alone.
      if (filled.reads.length > 0) {
        onRequestRead?.(filled.reads, "fill");
        status = "BYPASS";
      } else {
        caches.shells.set(cacheKey, entry);
      }
    }

    // Holes are always rendered fresh, from the data the shell was rendered with.
    // renderPPRHoles resets dynamic IDs, guaranteeing the same d0/d1/…
    // assignments as the shell pass.
    const shellData = entry.data;
    const { holes, state: holesState } = await _renderPPRHolesAndState(() => factory(shellData));
    const holesObj: Record<string, string> = {};
    for (const [id, html] of holes) {
      holesObj[id] = html;
    }

    // No shared Cache-Control: the holes make every response per-request.
    const headers = Object.is(status, "BYPASS")
      ? { ...BYPASS_HEADERS }
      : { "X-Fast-Cache": status };
    return {
      content:
        entry.html +
        flowStateScript(holesState) +
        buildPatchScript(
          holesObj,
          options.patchDelay ?? 0,
          options.markInline === true ? _PER_REQUEST_MARK : "",
        ),
      fromCache: false,
      headers,
      title: entry.title,
      seo: entry.seo,
    };
  }

  if (mode === "isr") {
    let answer: Response | undefined;
    const result = await _handleISRPage(cacheKey, options.revalidate ?? 60, async (phase) => {
      const filled = await fill(renderPage);
      if (filled.kind === "answer") {
        answer = filled.response;
        return { kind: "answer" };
      }
      const cacheable = filled.reads.length === 0;
      if (!cacheable) onRequestRead?.(filled.reads, phase);
      return {
        kind: "page",
        html: filled.html,
        data: filled.data,
        title: filled.title,
        seo: filled.seo,
        cacheable,
      };
    });
    if (result.kind === "answer") return answered(answer ?? new Response(null, { status: 500 }));
    // "MISS" is a fresh render. "HIT" and "STALE" both serve cached HTML.
    const fromCache = result.status === "HIT" || result.status === "STALE";
    return {
      content: result.html,
      fromCache,
      headers: result.headers,
      title: result.title,
      seo: result.seo,
    };
  }

  // SSR: fresh render on every call, nothing watched.
  const loaded = await runLoad();
  if (loaded.kind === "answer") return answered(loaded.response);
  const content = await renderPage(loaded.data);
  return {
    content,
    fromCache: false,
    headers: {},
    title: await titleFor(loaded.data),
    seo: await seoFor(loaded.data),
  };
}

// The holes' flow payloads (PRD-150): a hole hydrates without the shell's state, and the
// shell is cached, so a visitor's run ships beside the holes, as data the client reads.
function flowStateScript(state: Record<string, unknown>): string {
  const flows: Record<string, unknown> = {};
  for (const key of Object.keys(state).sort()) {
    if (key.startsWith("flow:")) flows[key] = state[key];
  }
  if (Object.is(Object.keys(flows).length, 0)) return "";
  const json = JSON.stringify(flows).replace(/</g, "\\u003c");
  return `<script type="application/json" id="fast-flow-state">${json}</script>`;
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
  const copy = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  const sources = _inlineSourcesOf(response);
  return sources === undefined ? copy : _attachInlineSources(copy, sources);
}

/**
 * Reads `server.origin` from fast.config.ts: the origin cache fills render
 * against. A fill is served to every visitor, so it must not see the Host
 * header one visitor sent. Null when unset: the server then uses the origin
 * it listens on.
 */
export function readFillOrigin(server: unknown): string | null {
  if (server === undefined) return null;
  if (typeof server !== "object" || server === null) {
    throw new Error(
      'fast.config.ts server must be an object, such as { origin: "https://example.com" }.',
    );
  }
  const origin = (server as { origin?: unknown }).origin;
  if (origin === undefined) return null;
  const parsed = typeof origin === "string" && URL.canParse(origin) ? new URL(origin) : null;
  if (
    parsed === null ||
    !(Object.is(parsed.protocol, "http:") || Object.is(parsed.protocol, "https:"))
  ) {
    throw new Error(
      `fast.config.ts server.origin must be an http or https URL, such as "https://example.com", not ${String(origin)}.`,
    );
  }
  return parsed.origin;
}

/** The `cache` block of fast.config.ts. */
export interface CacheConfig {
  /** Entries each page cache (static, ISR, PPR shells) holds before evicting. */
  maxEntries: number;
}

/** Reads `cache` from fast.config.ts; an absent block or field takes the default. */
export function readCacheConfig(cache: unknown, defaultMaxEntries: number): CacheConfig {
  if (cache === undefined) return { maxEntries: defaultMaxEntries };
  if (typeof cache !== "object" || cache === null) {
    throw new Error("fast.config.ts cache must be an object, such as { maxEntries: 1000 }.");
  }
  const maxEntries = (cache as { maxEntries?: unknown }).maxEntries;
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
// Each patched hole is marked ready and the page told, so a hydrated page
// hydrates the hole in place (PRD-103). A hole inside innerHTML content is the
// app's markup, not Fast's, so it is skipped as ppr.ts skips it (PRD-163). The
// holes are rendered per request, so the script is too: `mark` gives it the
// response's nonce, not a hash.
function buildPatchScript(holes: Record<string, string>, patchDelay: number, mark: string): string {
  // Holes are rendered HTML; escaping "<" keeps a "</script>" in one inside the JSON.
  const holesJson = JSON.stringify(holes).replace(/</g, "\\u003c");
  const patch = `var root=document.getElementById("root");
if(!root)return;
var els=root.querySelectorAll("[data-dynamic-id]");
for(var i=0;i<els.length;i++){
  var p=els[i].parentElement;
  if(p&&p.closest(${JSON.stringify(`[${TRUSTED_HTML_ATTRIBUTE}]`)}))continue;
  var id=els[i].getAttribute("data-dynamic-id");
  if(id&&h[id]!==undefined){els[i].innerHTML=h[id];els[i].setAttribute(${JSON.stringify(DYNAMIC_READY_ATTRIBUTE)},"");}
}
document.dispatchEvent(new Event(${JSON.stringify(DYNAMIC_PATCHED_EVENT)}));`;
  return patchDelay > 0
    ? `<script${mark}>(function(){var h=${holesJson};setTimeout(function(){${patch}},${patchDelay});})();</script>`
    : `<script${mark}>(function(){var h=${holesJson};${patch}})();</script>`;
}
