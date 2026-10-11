// Spawned fresh by the cold-start scenario: import Fast, listen, serve one SSR page.
import { h, renderToString } from "@fast/core";

function Page(): Node {
  return h("main", null, h("h1", null, "Cold start"), h("p", null, "Rendered by Fast."));
}

const server = Bun.serve({
  port: 0,
  async fetch(): Promise<Response> {
    const html = await renderToString(Page);
    return new Response(`<!doctype html><html><body>${html}</body></html>`, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
});

console.log(`listening ${server.port}`);
