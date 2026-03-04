import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { compute, h, state } from "@fast/core";
import { hydrate } from "@fast/core/client";
import { registerSSRRoute, renderToString, server, ssrFetch } from "@fast/core/server";

export async function runSSRPipelineDemo(): Promise<void> {
  // -----------------------------------------------------------------------
  // 1. renderToString — static component tree
  // -----------------------------------------------------------------------
  function Greeting({ name }: { name: string }): Node {
    return h("p", { className: "greeting" }, `Hello, ${name}!`) as Node;
  }

  const staticHtml = await renderToString(
    () => h("div", { id: "app" }, h(Greeting, { name: "World" }) as Node) as Node,
  );

  console.assert(staticHtml.includes('<div id="app">'), "[ssr] static — root element rendered");
  console.assert(staticHtml.includes("Hello, World!"), "[ssr] static — text rendered");
  console.assert(!staticHtml.includes("data-fast-id"), "[ssr] static — no reactive markers");
  console.log("[ssr] renderToString static OK");

  // -----------------------------------------------------------------------
  // 2. Reactive boundary markers
  // -----------------------------------------------------------------------
  const username = state("Alice");
  const reactiveHtml = await renderToString(
    () =>
      h(
        "div",
        null,
        h(
          "span",
          null,
          compute(() => username.value),
        ) as Node,
      ) as Node,
  );

  console.assert(reactiveHtml.includes("data-fast-id="), "[ssr] markers — data-fast-id present");
  console.assert(reactiveHtml.includes("<!--fast-->"), "[ssr] markers — fast comment start");
  console.assert(reactiveHtml.includes("Alice"), "[ssr] markers — reactive value inlined");
  console.assert(
    reactiveHtml.includes('<script id="fast-state">'),
    "[ssr] markers — state script emitted",
  );
  console.log("[ssr] reactive boundary markers OK");

  // -----------------------------------------------------------------------
  // 3. Hydration — wires signal subscriptions to server-rendered DOM
  // -----------------------------------------------------------------------
  const hName = state("Server");
  const hSig = compute(() => hName.value);
  const hydrateHtml = await renderToString(() => h("span", null, hSig) as Node);

  const container = document.createElement("div");
  container.innerHTML = hydrateHtml.replace(/<script[^>]*>[\s\S]*?<\/script>/g, "");
  document.body.appendChild(container);

  const idMatch = hydrateHtml.match(/data-fast-id="([^"]+)"/);
  const ssrId = idMatch?.[1] ?? "c0";
  hydrate(container, { [ssrId]: hSig });

  const beforeText = container.textContent ?? "";
  console.assert(beforeText.includes("Server"), "[ssr] hydrate — DOM intact after hydrate");

  hName.value = "Hydrated";
  const afterText = container.textContent ?? "";
  console.assert(afterText.includes("Hydrated"), "[ssr] hydrate — signal update propagated");
  console.log(`[ssr] hydration OK — before: "${beforeText.trim()}", after: "${afterText.trim()}"`);
  container.remove();

  // -----------------------------------------------------------------------
  // 4. Fast.server context
  // -----------------------------------------------------------------------
  let capturedServer: typeof server = null;
  await renderToString(
    () => {
      capturedServer = server;
      return h("div", null) as Node;
    },
    {
      cookies: { token: "demo-token" },
      headers: {},
      session: { role: "admin" },
      request: new Request("http://localhost/"),
    },
  );

  console.assert(capturedServer !== null, "[ssr] server context — populated during render");
  console.assert(server === null, "[ssr] server context — null after render");
  console.log("[ssr] Fast.server context OK");

  // -----------------------------------------------------------------------
  // 5. SSR query short-circuit
  // -----------------------------------------------------------------------
  let handlerCalled = false;
  registerSSRRoute("/api/demo", async () => {
    handlerCalled = true;
    return new Response(JSON.stringify({ message: "direct call" }), {
      headers: { "Content-Type": "application/json" },
    });
  });

  await renderToString(async () => {
    const res = await ssrFetch("http://localhost/api/demo");
    const data = (await res.json()) as { message: string };
    return h("div", null, data.message) as Node;
  });

  console.assert(handlerCalled, "[ssr] short-circuit — handler called directly");
  console.log("[ssr] SSR query short-circuit OK");

  console.log("[ssr] all SSR pipeline demos passed ✓");
}
