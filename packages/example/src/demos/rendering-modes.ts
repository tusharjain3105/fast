import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  _clearISRCache,
  _resetDynamicIds,
  buildStaticPages,
  Dynamic,
  detectRenderMode,
  h,
  handleISRRequest,
  patchDynamicHoles,
  renderPPRHoles,
  renderPPRShell,
  renderStaticPage,
} from "@fast/core";

export async function runRenderingModesDemo(): Promise<void> {
  // -----------------------------------------------------------------------
  // 1. Static SSG — renderStaticPage
  // -----------------------------------------------------------------------
  const staticHtml = await renderStaticPage("/about", () => h("h1", null, "About Us") as Node);
  console.assert(staticHtml.includes("<h1>About Us</h1>"), "[modes] static — h1 rendered");
  console.assert(!staticHtml.includes("data-fast-id"), "[modes] static — no reactive markers");
  console.log("[modes] renderStaticPage OK");

  // -----------------------------------------------------------------------
  // 2. Static SSG — buildStaticPages with params()
  // -----------------------------------------------------------------------
  const outDir = join(tmpdir(), `fast-demo-${Date.now()}`);

  function BlogPage({ slug }: { slug?: string }): Node {
    return h("article", null, `Post: ${slug ?? "?"}`) as Node;
  }
  (BlogPage as { params?: () => Array<Record<string, string>> }).params = () => [
    { slug: "intro" },
    { slug: "advanced" },
  ];

  const results = await buildStaticPages(
    [{ path: "/blog/:slug", page: BlogPage, render: "static" }],
    { outputDir: outDir },
  );
  console.assert(results.length === 2, "[modes] buildStaticPages — 2 files generated");
  const file0 = await Bun.file(results[0].file).text();
  console.assert(file0.includes("Post: intro"), "[modes] buildStaticPages — param injected");
  console.log(`[modes] buildStaticPages OK — ${results.length} files written`);

  // -----------------------------------------------------------------------
  // 3. ISR — stale-while-revalidate
  // -----------------------------------------------------------------------
  _clearISRCache();
  let isrRenderCount = 0;
  const isrRender = async () => `<p>v${++isrRenderCount}</p>`;

  const miss = await handleISRRequest("/demo", 60, isrRender);
  const hit = await handleISRRequest("/demo", 60, isrRender);
  console.assert(miss.cacheStatus === "miss", "[modes] ISR — first request is miss");
  console.assert(hit.cacheStatus === "hit", "[modes] ISR — second request is hit");
  console.assert(isrRenderCount === 1, "[modes] ISR — render called once");
  console.log("[modes] ISR cache OK");

  // -----------------------------------------------------------------------
  // 4. PPR — static shell + dynamic holes
  // -----------------------------------------------------------------------
  const pprFactory = () =>
    h(
      "main",
      null,
      h("h1", null, "Products") as Node,
      h(
        Dynamic,
        { fallback: h("span", null, "Loading reviews...") as Node },
        h("ul", null, h("li", null, "Review 1") as Node) as Node,
      ) as Node,
    ) as Node;

  _resetDynamicIds();
  const shell = await renderPPRShell(pprFactory);
  console.assert(shell.includes("<h1>Products</h1>"), "[modes] PPR shell — static content present");
  console.assert(shell.includes("Loading reviews..."), "[modes] PPR shell — fallback present");
  console.assert(shell.includes("data-dynamic-id="), "[modes] PPR shell — marker present");
  console.assert(!shell.includes("Review 1"), "[modes] PPR shell — dynamic content absent");

  _resetDynamicIds();
  const holes = await renderPPRHoles(pprFactory);
  const [_id, holeHtml] = [...holes.entries()][0];
  console.assert(holeHtml.includes("Review 1"), "[modes] PPR holes — children rendered");

  // DOM patching
  _resetDynamicIds();
  const shellForPatch = await renderPPRShell(pprFactory);
  _resetDynamicIds();
  const holesForPatch = await renderPPRHoles(pprFactory);
  const container = document.createElement("div");
  container.innerHTML = shellForPatch.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
  document.body.appendChild(container);
  patchDynamicHoles(container, holesForPatch);
  console.assert(container.textContent?.includes("Review 1"), "[modes] PPR patch — hole filled");
  console.assert(
    !container.textContent?.includes("Loading reviews..."),
    "[modes] PPR patch — fallback replaced",
  );
  container.remove();

  console.log("[modes] PPR OK");

  // -----------------------------------------------------------------------
  // 5. Auto-detection
  // -----------------------------------------------------------------------
  console.assert(
    detectRenderMode("function About() { return h('h1', null, 'About'); }") === "static",
    "[modes] auto-detect — static",
  );
  console.assert(
    detectRenderMode("function Blog({ id }) { return h('p', null, params.id); }") === "isr",
    "[modes] auto-detect — isr",
  );
  console.assert(
    detectRenderMode("function Dash() { const u = Fast.server.session.user; }") === "ssr",
    "[modes] auto-detect — ssr",
  );
  console.log("[modes] detectRenderMode OK");

  console.log("[modes] all rendering modes demos passed ✓");
}
