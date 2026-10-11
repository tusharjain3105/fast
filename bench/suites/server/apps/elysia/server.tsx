/** @jsxImportSource @kitajs/html */
import { html } from "@elysiajs/html";
import { Elysia } from "elysia";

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
          <li data-id={item.id} safe>
            {item.name}
          </li>
        ))}
      </ul>
    </main>
  );
}

new Elysia()
  .use(html())
  .get("/plaintext", () => PLAINTEXT)
  .get("/json", () => JSON_BODY)
  .get("/users/:id", ({ params }) => userBody(params.id))
  .post("/echo", ({ body }) => body)
  .get("/ssr", ({ html: render }) => render(SHELL_HEAD + Items() + SHELL_TAIL))
  .listen(Number(process.env.PORT ?? 3000));
