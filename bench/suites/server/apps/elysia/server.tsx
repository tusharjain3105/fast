/** @jsxImportSource @kitajs/html */
import { html } from "@elysiajs/html";
import { Elysia } from "elysia";

import {
  JSON_BODY,
  PLAINTEXT,
  PUBLIC_DIR,
  SHELL_HEAD,
  SHELL_TAIL,
  SSR_ITEMS,
  STATIC_IMAGE_PATH,
  STATIC_TEXT_PATH,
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

const ROOM = "bench";

const app = new Elysia()
  .use(html())
  .get("/plaintext", () => PLAINTEXT)
  .get("/json", () => JSON_BODY)
  .get("/users/:id", ({ params }) => userBody(params.id))
  .post("/echo", ({ body }) => body)
  .get("/ssr", ({ html: render }) => render(SHELL_HEAD + Items() + SHELL_TAIL))
  // PRD-106: no static plugin is installed, so the files are Bun.file responses.
  .get(STATIC_TEXT_PATH, () => Bun.file(`${PUBLIC_DIR}${STATIC_TEXT_PATH.slice(1)}`))
  .get(STATIC_IMAGE_PATH, () => Bun.file(`${PUBLIC_DIR}${STATIC_IMAGE_PATH.slice(1)}`))
  // Elysia parses the JSON frame and sends the value back as JSON, as Fast's ws.send does.
  .ws("/ws-echo", {
    message(ws, message) {
      ws.send(message);
    },
  })
  // ws.publish skips the sender; the server's publish reaches the whole room.
  .ws("/ws-broadcast", {
    open(ws) {
      ws.subscribe(ROOM);
    },
    message(_ws, message) {
      app.server?.publish(ROOM, JSON.stringify(message));
    },
  })
  .listen(Number(process.env.PORT ?? 3000));
