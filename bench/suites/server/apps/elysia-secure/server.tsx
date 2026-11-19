/** @jsxImportSource @kitajs/html */
// The bare Elysia app (../elysia/server.tsx) with the security Fast has by default
// (security.ts): PRD-153's "equal security" comparison. HTTP routes only.
import { html } from "@elysiajs/html";
import { Elysia } from "elysia";

import {
  JSON_BODY,
  PLAINTEXT,
  PUBLIC_DIR,
  SSR_ITEMS,
  STATIC_IMAGE_PATH,
  STATIC_TEXT_PATH,
  userBody,
} from "../shared/page.ts";
import { shell } from "./page.ts";
import { newNonce, pagePolicy, security } from "./security.ts";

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
  .use(security)
  .get("/plaintext", () => PLAINTEXT)
  .get("/json", () => JSON_BODY)
  .get("/users/:id", ({ params }) => userBody(params.id))
  .post("/echo", ({ body }) => body)
  .get("/ssr", ({ html: render, set }) => {
    const nonce = newNonce();
    set.headers["content-security-policy"] = pagePolicy(nonce);
    const { head, tail } = shell(nonce, false);
    return render(head + Items() + tail);
  })
  .get(STATIC_TEXT_PATH, () => Bun.file(`${PUBLIC_DIR}${STATIC_TEXT_PATH.slice(1)}`))
  .get(STATIC_IMAGE_PATH, () => Bun.file(`${PUBLIC_DIR}${STATIC_IMAGE_PATH.slice(1)}`))
  .listen(Number(process.env.PORT ?? 3000));
