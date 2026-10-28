// A plain Bun.serve that passes conformance, for suite tests that should not build the real apps.
// With --broken-ws its WebSocket routes are wrong: the echo is upper-cased and the broadcast
// skips the sender. With --slow-join a client joins the room 500ms after it opens, as Fast's
// first connection does while it imports the route module.
import {
  expectedSsrBody,
  JSON_BODY,
  PLAINTEXT,
  PUBLIC_DIR,
  STATIC_IMAGE_PATH,
  STATIC_TEXT_PATH,
  userBody,
} from "../../apps/shared/page";

const brokenSockets = process.argv.includes("--broken-ws");
const slowJoin = process.argv.includes("--slow-join");
const ROOM = "bench";

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  async fetch(request, bunServer): Promise<Response | undefined> {
    const { pathname } = new URL(request.url);
    if (pathname === "/ws-echo" || pathname === "/ws-broadcast") {
      return bunServer.upgrade(request, { data: { path: pathname } })
        ? undefined
        : new Response("upgrade failed", { status: 400 });
    }
    if (pathname === "/plaintext") return new Response(PLAINTEXT);
    if (pathname === "/json") return Response.json(JSON_BODY);
    if (pathname.startsWith("/users/")) return Response.json(userBody(pathname.slice(7)));
    if (pathname === "/echo") return Response.json(await request.json());
    if (pathname === "/ssr") {
      return new Response(expectedSsrBody(), { headers: { "content-type": "text/html" } });
    }
    if (pathname === STATIC_TEXT_PATH || pathname === STATIC_IMAGE_PATH) {
      return new Response(Bun.file(`${PUBLIC_DIR}${pathname.slice(1)}`));
    }
    return new Response("not found", { status: 404 });
  },
  websocket: {
    data: {} as { path: string },
    open(ws): void {
      if (ws.data.path !== "/ws-broadcast") return;
      if (slowJoin) setTimeout(() => ws.subscribe(ROOM), 500);
      else ws.subscribe(ROOM);
    },
    message(ws, message): void {
      const text = typeof message === "string" ? message : message.toString();
      if (ws.data.path === "/ws-echo") ws.send(brokenSockets ? text.toUpperCase() : text);
      else if (brokenSockets) ws.publish(ROOM, text);
      else server.publish(ROOM, text);
    },
  },
});
