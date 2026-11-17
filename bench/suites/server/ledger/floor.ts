// The ledger's floor: raw Bun.serve answering each bench route with the least work that
// returns the same bytes. No framework can do less per request, so `framework - floor` is what
// the framework costs. Every route runs JS per request, as Elysia's do.
import {
  expectedSsrMarkup,
  JSON_BODY,
  PLAINTEXT,
  SHELL_HEAD,
  SHELL_TAIL,
  SSR_ITEMS,
  userBody,
} from "../apps/shared/page";

const TEXT = { headers: { "content-type": "text/plain" } };
const HTML = { headers: { "content-type": "text/html" } };

/** The page's list, rendered per request with Bun's own escaping. */
export function renderItems(): string {
  let out = "<main><h1>Items</h1><ul>";
  for (const item of SSR_ITEMS) out += `<li data-id="${item.id}">${Bun.escapeHTML(item.name)}</li>`;
  return `${out}</ul></main>`;
}

if (renderItems() !== expectedSsrMarkup())
  throw new Error("floor: the list does not render as expected");

if (import.meta.main) {
  Bun.serve({
    port: Number(process.env.PORT ?? 3000),
    routes: {
      "/plaintext": { GET: () => new Response(PLAINTEXT, TEXT) },
      "/json": { GET: () => Response.json(JSON_BODY) },
      "/users/:id": { GET: (req) => Response.json(userBody(req.params.id)) },
      "/echo": { POST: async (req) => Response.json(await req.json()) },
      "/ssr": { GET: () => new Response(SHELL_HEAD + renderItems() + SHELL_TAIL, HTML) },
    },
    fetch: () => new Response("Not Found", { status: 404 }),
  });
}
