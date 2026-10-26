import { channel, compute, type Ctx, defineSocket, searchParam } from "@fast/core";

// PRD-141: leaving a page closes the channel it opened. The server counts open
// sockets per test id; GET with Accept: application/json reads the count.

// On globalThis so the socket handlers and GET share it however modules are loaded.
const store = globalThis as { __fastCleanupSockets?: Map<string, number> };
const openSockets = (store.__fastCleanupSockets ??= new Map<string, number>());

function bump(id: string, by: number): void {
  openSockets.set(id, (openSockets.get(id) ?? 0) + by);
}

export const socket = defineSocket({
  upgrade({ url }) {
    return { id: url.searchParams.get("id") ?? "" };
  },
  open(ws) {
    bump(ws.data.id, 1);
  },
  close(ws) {
    bump(ws.data.id, -1);
  },
});

export function GET({ query }: Ctx): { open: number } {
  return { open: openSockets.get(query.id ?? "") ?? 0 };
}

export default function ChannelPage(): Node {
  const id = searchParam("id", { default: "" });
  const room = channel(`/cleanup/channel?id=${encodeURIComponent(id.value)}`);
  return (<p data-testid="channel-state">{compute(() => room.state.value)}</p>) as Node;
}
