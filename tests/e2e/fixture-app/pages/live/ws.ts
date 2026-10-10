// A websocket route, so the production suite can check an upgrade succeeds in a
// built app and the socket hears from the server.

interface WsContext {
  ws: { send(data: string): number };
}

export const open = ({ ws }: WsContext): void => {
  ws.send(JSON.stringify({ event: "hello", data: { from: "fixture" } }));
};
