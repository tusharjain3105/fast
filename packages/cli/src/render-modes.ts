// ---------------------------------------------------------------------------
// cli/render-modes.ts — render dispatch for the dev server.
//
// renderForMode() selects the correct SSR path based on the page's declared
// renderMode and returns the HTML body content to embed in the page shell.
//
//   "static" — render once, cache the result; serve from cache on subsequent
//              requests. Cache is keyed by route path. Invalidated on HMR.
//
//   "ppr"    — shell is cached after the first render (keyed "ppr-shell:<path>"),
//              simulating build-time generation. Holes are rendered fresh on
//              every request (per-request dynamic content). An inline <script>
//              patches [data-dynamic-id] elements synchronously.
//              The SPA is NOT booted for PPR pages — it would wipe the shell.
//
//   "ssr"    — call renderToString on every request; never cache.
// ---------------------------------------------------------------------------

// Core imports are handled dynamically in renderForMode to avoid relative path issues
// when the CLI is executed via node_modules symlinks.

export type DevRenderMode = "static" | "ppr" | "isr" | "ssr";

export interface RenderResult {
  content: string;
  fromCache: boolean;
}

export async function renderForMode(
  factory: () => Node | Promise<Node>,
  mode: DevRenderMode,
  staticCache: Map<string, string>,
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
): Promise<RenderResult> {
  const { renderToString } = await import("../../core/src/ssr/render");
  if (mode === "static") {
    const cached = staticCache.get(cacheKey);
    if (cached !== undefined) {
      return { content: cached, fromCache: true };
    }
    const html = await renderToString(factory, { styles: collectedStyles, state: hydrationState });
    staticCache.set(cacheKey, html);
    return { content: html, fromCache: false };
  }

  if (mode === "ppr") {
    // Shell is cached — renders once and reused across requests, simulating
    // the build-time shell. Keyed separately from static so both can coexist.
    const shellKey = `ppr-shell:${cacheKey}`;
    let shell = staticCache.get(shellKey);
    if (shell === undefined) {
      const { renderPPRShell } = await import("../../core/src/ssr/ppr");
      shell = await renderPPRShell(factory, { styles: collectedStyles });
      staticCache.set(shellKey, shell as string);
    }

    // Holes are always rendered fresh — per-request dynamic content.
    // renderPPRHoles resets dynamic IDs, guaranteeing the same d0/d1/…
    // assignments as the cached shell pass.
    const { renderPPRHoles } = await import("../../core/src/ssr/ppr");
    const holes = await renderPPRHoles(factory);

    const holesObj: Record<string, string> = {};
    for (const [id, html] of holes) {
      holesObj[id] = html;
    }

    return { content: shell + buildPatchScript(holesObj, patchDelay), fromCache: false };
  }

  if (mode === "isr") {
    const { handleISRRequest } = await import("../../core/src/ssr/isr");
    const { html, cacheStatus } = await handleISRRequest(cacheKey, revalidate, () =>
      renderToString(factory, { styles: collectedStyles, state: hydrationState }),
    );
    // "miss" = first render (fresh). "hit" and "stale" both serve cached HTML.
    return { content: html, fromCache: cacheStatus !== "miss" };
  }

  // SSR: fresh render on every call.
  const html = await renderToString(factory, { styles: collectedStyles, state: hydrationState });
  return { content: html, fromCache: false };
}

// ---------------------------------------------------------------------------
// buildPatchScript — inline script that patches [data-dynamic-id] elements.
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
