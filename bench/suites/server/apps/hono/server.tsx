/** @jsxImportSource hono/jsx */
import { Hono } from "hono";
import { serveStatic } from "hono/bun";

import {
  JSON_BODY,
  PLAINTEXT,
  SHELL_HEAD,
  SHELL_TAIL,
  SSR_ITEMS,
  userBody,
} from "../shared/page.ts";

function Items(): JSX.Element {
  return (
    <main>
      <h1>Items</h1>
      <ul>
        {SSR_ITEMS.map((item) => (
          <li data-id={item.id}>{item.name}</li>
        ))}
      </ul>
    </main>
  );
}

const app = new Hono();
app.get("/plaintext", (c) => c.text(PLAINTEXT));
app.get("/json", (c) => c.json(JSON_BODY));
app.get("/users/:id", (c) => c.json(userBody(c.req.param("id"))));
app.post("/echo", async (c) => c.json(await c.req.json()));
app.get("/ssr", async (c) => c.html(SHELL_HEAD + (await (<Items />).toString()) + SHELL_TAIL));
// PRD-106: the static files, through Hono's own Bun static middleware (root is cwd-relative).
app.use("/*", serveStatic({ root: "../fast/public" }));

Bun.serve({ port: Number(process.env.PORT ?? 3000), fetch: app.fetch });
